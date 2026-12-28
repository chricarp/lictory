import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { and, desc, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import fc from "fast-check";
import { checkProperty } from "@lictory/core/lib/property.test-helper";
import * as s from "@lictory/core/db/schema";
import { writePathFixture } from "@lictory/core/benchmarks/write-path";
import {
  DomainError,
  directory,
  executeMutation,
  type Database,
} from "@lictory/core/domain/service";
import { rebuildProjections } from "@lictory/core/domain/projections";
import { projectionDrift } from "@lictory/core/domain/projection-reader.test-helper";
import { PROTOCOL, type Command } from "@lictory/core/contracts/protocol";

// Property: any sequence of domain commands, across two organizations, leaves
// the incrementally written read projections (`sync_entity`) equal to a
// rebuild from the domain rows (`rebuildProjections`, what
// scripts/rebuild-projections.ts runs), and no projection row of one
// organization names an entity of the other. Steps name entities by index
// (`pick`), so fast-check shrinks a failure to a short sequence that still
// drifts. Refused commands are part of the property: a refusal must leave the
// projections as they were. Fixed seed and bounded runs, so a failure
// reproduces and a passing run stays under a minute
// (docs/operations/agent-first-sdlc.md, step 3.1).

const adminUrl =
  process.env.SCHEMA_TEST_DATABASE_URL ??
  "postgresql://lictory:lictory@localhost:5432/postgres";
const databaseName = `lictory_projection_properties_test_${crypto.randomUUID().replaceAll("-", "")}`;
const admin = postgres(adminUrl, { max: 1, onnotice: () => undefined });
const url = new URL(adminUrl);
url.pathname = `/${databaseName}`;
const client = postgres(url.toString(), { max: 5, onnotice: () => undefined });
const db: Database = drizzle(client, { schema: s });
let created = false;
before(async () => {
  await admin`CREATE DATABASE ${admin(databaseName)}`;
  created = true;
  await migrate(db, { migrationsFolder: "drizzle" });
});
after(async () => {
  await client.end();
  if (created) await admin`DROP DATABASE ${admin(databaseName)}`;
  await admin.end();
});

const SEED = 20261215;
const RUNS = 8;
const LIMIT_MS = 150_000;
const SHRINK_MS = 150_000;
// Lengths uniform up to the maximum (no bias toward short sequences), and
// shrinkable down to one step.
const STEPS = { minLength: 1, maxLength: 24, size: "max" } as const;

// ------------------------------------------------------------------ model

// Which organization a step acts in (0 or 1), and whether one reference it
// makes is taken from the other organization (a cross-tenant id a client
// could send).
const org = fc.constantFrom(0, 1);
const ref = fc.nat({ max: 7 });
const foreign = fc.oneof(
  { weight: 4, arbitrary: fc.constant(false) },
  { weight: 1, arbitrary: fc.constant(true) },
);
const itemType = fc.constantFrom("Epic", "Story", "Task", "Bug", "Subtask");
const category = fc.constantFrom(
  "backlog",
  "unstarted",
  "started",
  "done",
  "canceled",
);

const step = fc.oneof(
  {
    weight: 8,
    arbitrary: fc.record({
      k: fc.constant("create" as const),
      org,
      type: itemType,
      parent: fc.option(ref, { nil: null }),
      project: fc.nat({ max: 1 }),
      foreign,
    }),
  },
  {
    weight: 5,
    arbitrary: fc.record({
      k: fc.constant("update" as const),
      org,
      item: ref,
      field: fc.constantFrom(
        "estimate",
        "priority",
        "status",
        "parent",
        "assignee",
        "labels",
        "milestone",
        "type",
      ),
      value: ref,
      category,
      type: itemType,
      foreign,
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      k: fc.constant("archive" as const),
      org,
      item: ref,
      archived: fc.boolean(),
    }),
  },
  {
    weight: 3,
    arbitrary: fc.record({
      k: fc.constant("relate" as const),
      org,
      from: ref,
      to: ref,
      kind: fc.constantFrom("blocks", "relates", "duplicates"),
      foreign,
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      k: fc.constant("unrelate" as const),
      org,
      relation: ref,
      side: fc.boolean(),
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      k: fc.constant("reorder" as const),
      org,
      item: ref,
      before: fc.option(ref, { nil: null }),
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      k: fc.constant("rank" as const),
      org,
      item: ref,
      after: fc.option(ref, { nil: null }),
      before: fc.option(ref, { nil: null }),
      foreign,
    }),
  },
  {
    weight: 1,
    arbitrary: fc.record({ k: fc.constant("label" as const), org }),
  },
  {
    weight: 1,
    arbitrary: fc.record({
      k: fc.constant("labelArchive" as const),
      org,
      label: ref,
      archived: fc.boolean(),
    }),
  },
  {
    weight: 1,
    arbitrary: fc.record({ k: fc.constant("milestone" as const), org }),
  },
  {
    weight: 1,
    arbitrary: fc.record({
      k: fc.constant("milestoneArchive" as const),
      org,
      milestone: ref,
      archived: fc.boolean(),
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      k: fc.constant("specify" as const),
      org,
      item: ref,
      stale: fc.boolean(),
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      k: fc.constant("discuss" as const),
      org,
      item: ref,
      blocking: fc.boolean(),
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      k: fc.constant("resolve" as const),
      org,
      thread: ref,
      resolved: fc.boolean(),
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      k: fc.constant("review" as const),
      org,
      item: ref,
      decision: fc.constantFrom("approve", "changes_requested", "revoke"),
    }),
  },
  {
    weight: 1,
    arbitrary: fc.record({
      k: fc.constant("accept" as const),
      org,
      item: ref,
    }),
  },
  {
    // A member of the other organization sends a command here.
    weight: 1,
    arbitrary: fc.record({
      k: fc.constant("stranger" as const),
      org,
      item: ref,
    }),
  },
);
type Step = typeof step extends fc.Arbitrary<infer T> ? T : never;

// ------------------------------------------------------------ the system

type Tenant = Awaited<ReturnType<typeof tenant>>;

async function tenant() {
  const f = await writePathFixture(db, { members: 2 });
  const roster = await directory(db, f.ownerId, f.organizationId);
  const reviewerId = roster.members.find((m) => m.id !== f.ownerId)!.id;
  const second = crypto.randomUUID();
  await f.run({
    type: "createProject",
    visibility: "organization",
    projectId: second,
    name: "Second",
    key: `S${f.organizationId
      .slice(0, 5)
      .toUpperCase()
      .replace(/[^A-Z]/g, "X")}`,
  });
  const after = await directory(db, f.ownerId, f.organizationId);
  const engineering = after.disciplines.find(
    (d) => d.projectId === f.projectId && d.name === "Engineering",
  )!.id;
  const types = Object.fromEntries(after.types.map((t) => [t.name, t.id]));
  // A small world to start from, so early steps have something to act on:
  // an Epic with a Story and its Task, and a Bug.
  const items: string[] = [];
  for (const [type, parent] of [
    ["Epic", null],
    ["Story", 0],
    ["Task", 1],
    ["Bug", null],
  ] as const) {
    const workItemId = crypto.randomUUID();
    await f.run({
      type: "createWorkItem",
      projectId: f.projectId,
      workItemId,
      typeId: types[type]!,
      parentId: parent === null ? null : items[parent]!,
      title: type,
      description: "## Behaviour\n\nRetries reuse the original transaction id.",
    });
    items.push(workItemId);
  }
  const labels = await db
    .select({ id: s.label.id })
    .from(s.label)
    .where(eq(s.label.organizationId, f.organizationId));
  return {
    ...f,
    reviewerId,
    projects: [f.projectId, second],
    types,
    statuses: after.statuses,
    engineering,
    items,
    labels: labels.map((l) => l.id),
    milestones: [] as string[],
    relations: [] as { id: string; from: string; to: string }[],
    threads: [] as { id: string; item: string }[],
    reviews: [] as { id: string; item: string; revision: string }[],
  };
}

// Counted back from the newest: 0 is the latest item, relation or thread.
// Removing an unrelated earlier step while shrinking keeps what a later step
// names, and fast-check shrinks the index toward the latest.
const pick = <T>(pool: T[], index: number | null) =>
  index === null || !pool.length
    ? undefined
    : pool[pool.length - 1 - (index % pool.length)];

async function revisionOf(t: Tenant, workItemId: string, first = false) {
  const [row] = await db
    .select({ id: s.specificationRevision.id })
    .from(s.specificationRevision)
    .where(
      and(
        eq(s.specificationRevision.organizationId, t.organizationId),
        eq(s.specificationRevision.workItemId, workItemId),
      ),
    )
    .orderBy(
      first
        ? s.specificationRevision.number
        : desc(s.specificationRevision.number),
    )
    .limit(1);
  return row?.id;
}

// The command a step sends, or none when it names nothing that exists yet.
// `on` records what a successful command created.
async function commandFor(
  step: Step,
  t: Tenant,
  other: Tenant,
): Promise<
  | { command: Command; actor?: "owner" | "reviewer"; on?: () => void }
  | undefined
> {
  const items = (cross: boolean) => (cross ? other.items : t.items);
  switch (step.k) {
    case "create": {
      const workItemId = crypto.randomUUID();
      const parentId = pick(items(step.foreign), step.parent) ?? null;
      return {
        command: {
          type: "createWorkItem",
          projectId: t.projects[step.project]!,
          workItemId,
          typeId: t.types[step.type]!,
          parentId,
          title: `${step.type} ${t.items.length + 1}`,
          description:
            "## Behaviour\n\nRetries reuse the original transaction id.\n\n## Acceptance criteria\n\n- Customers are charged once",
        },
        on: () => t.items.push(workItemId),
      };
    }
    case "update": {
      const workItemId = pick(t.items, step.item);
      if (!workItemId) return undefined;
      const base = { type: "updateWorkItem" as const, workItemId };
      const [row] = await db
        .select({ projectId: s.workItem.projectId })
        .from(s.workItem)
        .where(
          and(
            eq(s.workItem.organizationId, t.organizationId),
            eq(s.workItem.id, workItemId),
          ),
        );
      const statusId = t.statuses.find(
        (x) => x.projectId === row?.projectId && x.category === step.category,
      )?.id;
      const command: Command =
        step.field === "estimate"
          ? { ...base, estimate: step.value === 0 ? null : step.value }
          : step.field === "priority"
            ? {
                ...base,
                priority: (["low", "medium", "high", "urgent"] as const)[
                  step.value % 4
                ]!,
              }
            : step.field === "status"
              ? { ...base, statusId: statusId ?? t.statuses[0]!.id }
              : step.field === "parent"
                ? {
                    ...base,
                    parentId: pick(items(step.foreign), step.value) ?? null,
                  }
                : step.field === "assignee"
                  ? {
                      ...base,
                      assigneeId:
                        step.value % 3 === 0
                          ? null
                          : step.foreign
                            ? other.ownerId
                            : step.value % 3 === 1
                              ? t.ownerId
                              : t.reviewerId,
                    }
                  : step.field === "labels"
                    ? {
                        ...base,
                        labelIds: [
                          pick(
                            step.foreign ? other.labels : t.labels,
                            step.value,
                          ),
                        ].filter((x): x is string => Boolean(x)),
                      }
                    : step.field === "milestone"
                      ? {
                          ...base,
                          milestoneId:
                            pick(
                              step.foreign ? other.milestones : t.milestones,
                              step.value,
                            ) ?? null,
                        }
                      : { ...base, typeId: t.types[step.type]! };
      return { command };
    }
    case "archive": {
      const workItemId = pick(t.items, step.item);
      if (!workItemId) return undefined;
      return {
        command: {
          type: "archiveWorkItem",
          workItemId,
          archived: step.archived,
        },
      };
    }
    case "relate": {
      const from = pick(t.items, step.from);
      // Offset by one: an item relating to itself is rarely worth a step.
      const to = pick(items(step.foreign), step.from + 1 + step.to);
      if (!from || !to) return undefined;
      const relationId = crypto.randomUUID();
      return {
        command: {
          type: "addRelation",
          workItemId: from,
          relationId,
          toId: to,
          kind: step.kind,
        },
        on: () => t.relations.push({ id: relationId, from, to }),
      };
    }
    case "unrelate": {
      const relation = pick(t.relations, step.relation);
      if (!relation) return undefined;
      return {
        command: {
          type: "removeRelation",
          workItemId: step.side ? relation.from : relation.to,
          relationId: relation.id,
        },
      };
    }
    case "reorder": {
      const workItemId = pick(t.items, step.item);
      if (!workItemId) return undefined;
      return {
        command: {
          type: "reorderWorkItem",
          workItemId,
          beforeId: pick(t.items, step.before) ?? null,
        },
      };
    }
    case "rank": {
      const workItemId = pick(t.items, step.item);
      if (!workItemId) return undefined;
      return {
        command: {
          type: "rankWorkItem",
          workItemId,
          afterId: pick(items(step.foreign), step.after) ?? null,
          beforeId: pick(t.items, step.before) ?? null,
        },
      };
    }
    case "label": {
      const labelId = crypto.randomUUID();
      return {
        command: {
          type: "createLabel",
          projectId: t.projectId,
          labelId,
          name: `label ${t.labels.length + 1}`,
          color: "green",
        },
        on: () => t.labels.push(labelId),
      };
    }
    case "labelArchive": {
      const labelId = pick(t.labels, step.label);
      if (!labelId) return undefined;
      return {
        command: {
          type: "updateLabel",
          projectId: t.projectId,
          labelId,
          archived: step.archived,
        },
      };
    }
    case "milestone": {
      const milestoneId = crypto.randomUUID();
      return {
        command: {
          type: "createMilestone",
          projectId: t.projectId,
          milestoneId,
          name: `milestone ${t.milestones.length + 1}`,
          targetDate: null,
        },
        on: () => t.milestones.push(milestoneId),
      };
    }
    case "milestoneArchive": {
      const milestoneId = pick(t.milestones, step.milestone);
      if (!milestoneId) return undefined;
      return {
        command: {
          type: "updateMilestone",
          projectId: t.projectId,
          milestoneId,
          archived: step.archived,
        },
      };
    }
    case "specify": {
      const workItemId = pick(t.items, step.item);
      const baseRevisionId =
        workItemId && (await revisionOf(t, workItemId, step.stale));
      if (!workItemId || !baseRevisionId) return undefined;
      return {
        command: {
          type: "updateSpecification",
          workItemId,
          baseRevisionId,
          title: `Revised ${workItemId.slice(0, 6)}`,
          content:
            "## Behaviour\n\nRetries reuse the original transaction id and log the attempt.\n\n## Acceptance criteria\n\n- Customers are charged once",
        },
      };
    }
    case "discuss": {
      const workItemId = pick(t.items, step.item);
      const baseRevisionId = workItemId && (await revisionOf(t, workItemId));
      if (!workItemId || !baseRevisionId) return undefined;
      const threadId = crypto.randomUUID();
      return {
        command: {
          type: "createThread",
          workItemId,
          baseRevisionId,
          threadId,
          messageId: crypto.randomUUID(),
          body: "Does a partial refund reuse the id too?",
          blocking: step.blocking,
          section: "",
        },
        on: () => t.threads.push({ id: threadId, item: workItemId }),
      };
    }
    case "resolve": {
      const thread = pick(t.threads, step.thread);
      if (!thread) return undefined;
      return {
        command: {
          type: "setThreadState",
          workItemId: thread.item,
          threadId: thread.id,
          resolved: step.resolved,
          blocking: true,
        },
      };
    }
    case "review": {
      const existing = t.reviews.find(
        (r) => r.item === pick(t.items, step.item),
      );
      if (existing)
        return {
          actor: "reviewer",
          command: {
            type: "decideReview",
            workItemId: existing.item,
            baseRevisionId: existing.revision,
            reviewId: existing.id,
            decision: step.decision,
          },
        };
      const workItemId = pick(t.items, step.item);
      const baseRevisionId = workItemId && (await revisionOf(t, workItemId));
      if (!workItemId || !baseRevisionId) return undefined;
      const reviewId = crypto.randomUUID();
      return {
        command: {
          type: "requestReview",
          workItemId,
          baseRevisionId,
          reviewId,
          disciplineId: t.engineering,
          userId: t.reviewerId,
          required: true,
        },
        on: () =>
          t.reviews.push({
            id: reviewId,
            item: workItemId,
            revision: baseRevisionId,
          }),
      };
    }
    case "accept": {
      const workItemId = pick(t.items, step.item);
      const baseRevisionId = workItemId && (await revisionOf(t, workItemId));
      if (!workItemId || !baseRevisionId) return undefined;
      return {
        command: { type: "acceptDeliveryScope", workItemId, baseRevisionId },
      };
    }
    case "stranger": {
      const workItemId = pick(t.items, step.item);
      if (!workItemId) return undefined;
      return {
        command: { type: "updateWorkItem", workItemId, priority: "urgent" },
      };
    }
  }
}

// Every id a projection row of `t` could name, as text: rows, their keys and
// the organization's members.
async function idsOf(t: Tenant) {
  const rows = await db
    .select({ key: s.syncEntity.key })
    .from(s.syncEntity)
    .where(eq(s.syncEntity.organizationId, t.organizationId));
  const members = await db
    .select({ userId: s.member.userId })
    .from(s.member)
    .where(eq(s.member.organizationId, t.organizationId));
  return new Set([
    t.organizationId,
    ...rows.map((r) => r.key.slice(r.key.indexOf(":") + 1)),
    ...members.map((m) => m.userId),
    ...t.items,
    ...t.labels,
    ...t.milestones,
    ...t.relations.map((r) => r.id),
    ...t.threads.map((r) => r.id),
    ...t.reviews.map((r) => r.id),
  ]);
}

// Projection rows of `t` that name an entity of `other`.
async function leaks(t: Tenant, other: Tenant) {
  const theirs = await idsOf(other);
  const rows = await db
    .select()
    .from(s.syncEntity)
    .where(eq(s.syncEntity.organizationId, t.organizationId));
  const found: string[] = [];
  for (const row of rows) {
    const text = `${row.key} ${row.projectId} ${row.workItemId} ${JSON.stringify(row.data)}`;
    for (const id of theirs)
      if (text.includes(id)) found.push(`${row.key} names ${id}`);
  }
  return found;
}

// A passing run takes 15 to 40 s depending on the host's load. A failure is
// shrunk for up to SHRINK_MS more (checkProperty).
void test(
  "random command sequences keep projections equal to a rebuild, per organization",
  { timeout: LIMIT_MS + SHRINK_MS + 30_000 },
  async () => {
    const sent = { applied: 0, refused: 0 };
    await checkProperty(
      fc.asyncProperty(fc.noBias(fc.array(step, STEPS)), async (steps) => {
        // Fresh organizations per run: earlier runs never interfere, and the
        // database is dropped at the end.
        const tenants = await Promise.all([tenant(), tenant()]);
        // What each step sent, to name the steps behind a drifted row.
        const log: string[] = [];
        for (const [index, current] of steps.entries()) {
          const t = tenants[current.org];
          const other = tenants[1 - current.org]!;
          const next = await commandFor(current, t, other);
          if (!next) continue;
          log[index] = JSON.stringify(next.command);
          const userId =
            current.k === "stranger"
              ? other.ownerId
              : next.actor === "reviewer"
                ? t.reviewerId
                : t.ownerId;
          try {
            await executeMutation(
              db,
              { userId },
              {
                protocol: PROTOCOL,
                id: crypto.randomUUID(),
                organizationId: t.organizationId,
                command: next.command,
              },
            );
            assert.notEqual(
              current.k,
              "stranger",
              "A member of another organization changed this one.",
            );
            next.on?.();
            sent.applied++;
          } catch (error) {
            // A refusal is an outcome; anything else is a defect.
            if (!(error instanceof DomainError)) throw error;
            sent.refused++;
          }
        }
        // Checked once per sequence (a full comparison costs more than a
        // command); the message names the steps behind each drifted row.
        for (const [index, t] of tenants.entries()) {
          const drift = await projectionDrift(db, t.organizationId);
          assert.deepEqual(
            drift,
            [],
            `The projections of organization ${index} differ from a rebuild. ${drift
              .map((row) => {
                const id = row.slice(row.indexOf(":") + 1);
                const named = log.flatMap((command, at) =>
                  command.includes(id) ? [`${at} (${steps[at]!.k})`] : [],
                );
                return `${row}: named by step ${named.join(", ") || "none"}`;
              })
              .join("; ")}.`,
          );
          assert.deepEqual(
            await leaks(t, tenants[1 - index]!),
            [],
            "A projection names another organization's entity.",
          );
          // The operator's rebuild finds nothing to repair.
          const rebuilt = await rebuildProjections(db, t.organizationId);
          assert.deepEqual(
            [
              rebuilt.upserted,
              rebuilt.deleted,
              rebuilt.spaces.upserted,
              rebuilt.spaces.deleted,
              rebuilt.code.upserted,
              rebuilt.code.deleted,
            ],
            [0, 0, 0, 0, 0, 0],
          );
        }
      }),
      {
        seed: SEED,
        numRuns: RUNS,
        limitMs: LIMIT_MS,
        shrinkMs: SHRINK_MS,
      },
    );
    // Not vacuous: most commands are applied, some refused.
    assert.ok(
      sent.applied > sent.refused,
      `applied ${sent.applied}, refused ${sent.refused}`,
    );
    assert.ok(sent.refused > 0);
  },
);
