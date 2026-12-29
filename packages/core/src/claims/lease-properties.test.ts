import assert from "node:assert/strict";
import { after, afterEach, before, test } from "node:test";
import { and, desc, eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import fc from "fast-check";
import { checkProperty } from "@lictory/core/lib/property.test-helper";
import * as s from "@lictory/core/db/schema";
import { PROTOCOL, type Command } from "@lictory/core/contracts/protocol";
import {
  DomainError,
  directory,
  executeMutation,
  lock,
  type Actor,
} from "@lictory/core/domain/service";
import { seedOrganization } from "@lictory/core/domain/organization";
import { projectionDrift } from "@lictory/core/domain/projection-reader.test-helper";
import {
  configureClaimPorts,
  resetClaimPorts,
  type CodeEvidence,
  type FactoryAgent,
  type SessionLaunch,
} from "@lictory/core/claims/ports";
import {
  askQuestion,
  claimItem,
  isHeld,
  projectClaims,
  releaseClaim,
  renewClaim,
  retryDispatch,
  setAutonomyPolicy,
} from "@lictory/core/claims/service";
import { runDispatcher } from "@lictory/core/claims/dispatcher";
import {
  defaultAutonomyPolicy,
  liveClaimStates,
} from "@lictory/core/claims/contracts";
import { followCodeEvidence } from "@lictory/core/code/follow";
import { claimOrganizationEntities } from "@lictory/core/claims/projections";

// Property: however agents claim, renew, release and ask, leases run out,
// people assign, move, release and retry work, code evidence sends agents
// back, and dispatchers run (alone or concurrently with an agent), these
// hold after every step:
// - at most one live claim (starting, active or waiting) per item;
// - the dispatcher never starts work a person holds: assigned to someone
//   other than the agent's owner, moved to a started or closed status by a
//   person, or held until a person retries (after taking it back);
// - one follow-up per claim and pull request head, never two;
// - a claim ends as expired only once its lease ran out;
// and at the end the claim projections equal a rebuild. Steps name items and
// agents by index, so fast-check shrinks a failure to its shortest sequence.
// Fixed seed and bounded runs (docs/operations/agent-first-sdlc.md, step
// 3.2).

const adminUrl =
  process.env.SCHEMA_TEST_DATABASE_URL ??
  "postgresql://lictory:lictory@localhost:5432/postgres";
const databaseName = `lictory_lease_properties_test_${crypto.randomUUID().replaceAll("-", "")}`;
const admin = postgres(adminUrl, { max: 1, onnotice: () => undefined });
const url = new URL(adminUrl);
url.pathname = `/${databaseName}`;
const client = postgres(url.toString(), { max: 8, onnotice: () => undefined });
const db = drizzle(client, { schema: s });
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
afterEach(() => resetClaimPorts());

const SEED = 20261216;
const RUNS = 8;
const LIMIT_MS = 150_000;
const SHRINK_MS = 150_000;
// Lengths uniform up to the maximum (no bias toward short sequences), and
// shrinkable down to one step.
const STEPS = { minLength: 1, maxLength: 30, size: "max" } as const;
const ITEMS = 3;

// ------------------------------------------------------------------ model

const item = fc.nat({ max: ITEMS - 1 });
// Forge and Anvil act for Ada, who sets the policy; Rogue acts for Bo, who
// reviews but does not change properties.
const agentNames = ["forge", "anvil", "rogue"] as const;
const agent = fc.nat({ max: agentNames.length - 1 });

// Steps an agent or a dispatcher takes on an item, alone or two at once on
// the same item (the races a lease must survive).
const racingKind = fc.oneof(
  { weight: 3, arbitrary: fc.constant("claim" as const) },
  { weight: 1, arbitrary: fc.constant("renew" as const) },
  { weight: 1, arbitrary: fc.constant("release" as const) },
  { weight: 2, arbitrary: fc.constant("dispatch" as const) },
);
const racer = fc.record({ k: racingKind, agent });
const step = fc.oneof(
  { weight: 5, arbitrary: fc.record({ k: racingKind, item, agent }) },
  {
    weight: 4,
    arbitrary: fc.record({
      k: fc.constant("pair" as const),
      item,
      first: racer,
      second: racer,
    }),
  },
  // Time passes for one claim: its lease runs out.
  {
    weight: 2,
    arbitrary: fc.record({ k: fc.constant("lapse" as const), item }),
  },
  // A dispatcher runs twenty minutes from now: every lease ran out.
  { weight: 1, arbitrary: fc.record({ k: fc.constant("late" as const) }) },
  {
    weight: 2,
    arbitrary: fc.record({ k: fc.constant("question" as const), item, agent }),
  },
  {
    weight: 2,
    arbitrary: fc.record({ k: fc.constant("answer" as const), item }),
  },
  {
    // The claim's agent pushed a head: red or green CI, maybe changes
    // requested. The next dispatcher run may send the agent back.
    weight: 3,
    arbitrary: fc.record({
      k: fc.constant("push" as const),
      item,
      head: fc.nat({ max: 3 }),
      red: fc.boolean(),
      changes: fc.boolean(),
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      k: fc.constant("assign" as const),
      item,
      to: fc.constantFrom("bo", "ada", null),
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      k: fc.constant("move" as const),
      item,
      to: fc.constantFrom("Backlog", "Todo", "In Progress", "Done"),
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      k: fc.constant("takeBack" as const),
      item,
      by: fc.constantFrom("ada", "bo"),
    }),
  },
  {
    weight: 1,
    arbitrary: fc.record({ k: fc.constant("retry" as const), item }),
  },
);
type Step = typeof step extends fc.Arbitrary<infer T> ? T : never;

// ------------------------------------------------------------ the system

const description =
  "## Behavior\n\nRefunds over the API reuse the original transaction ID.\n\n## Acceptance criteria\n\n- A retry never charges twice.";

async function world() {
  const organizationId = crypto.randomUUID();
  const ada = crypto.randomUUID();
  const bo = crypto.randomUUID();
  await db.insert(s.user).values([
    { id: ada, name: "Ada", email: `${ada}@example.test` },
    { id: bo, name: "Bo", email: `${bo}@example.test` },
  ]);
  await db.insert(s.organization).values({
    id: organizationId,
    name: "Factory",
    slug: organizationId,
    createdAt: new Date(),
  });
  await db.insert(s.member).values([
    {
      id: crypto.randomUUID(),
      organizationId,
      userId: ada,
      role: "owner",
      createdAt: new Date(),
    },
    {
      id: crypto.randomUUID(),
      organizationId,
      userId: bo,
      role: "member",
      createdAt: new Date(),
    },
  ]);
  await seedOrganization(db, organizationId);
  const run = (command: Command, userId = ada) =>
    executeMutation(
      db,
      { userId },
      { protocol: PROTOCOL, id: crypto.randomUUID(), organizationId, command },
    );
  const projectId = crypto.randomUUID();
  await run({
    type: "createProject",
    visibility: "organization",
    projectId,
    name: "Payments",
    key: "PAY",
  });
  const seeded = await directory(db, ada, organizationId);
  const disciplines = Object.fromEntries(
    seeded.disciplines
      .filter((d) => d.projectId === projectId)
      .map((d) => [d.name, d.id]),
  );
  // Bo reviews (Engineering) but does not change properties.
  await run({
    type: "updateDiscipline",
    projectId,
    disciplineId: disciplines.Engineering!,
    capabilities: {
      editSpecifications: false,
      changeProperties: false,
      requestReviews: true,
      review: true,
    },
  });
  await run({
    type: "setDisciplineMember",
    projectId,
    disciplineId: disciplines.Engineering!,
    userId: bo,
    member: true,
  });
  const storyType = seeded.types.find((t) => t.name === "Story")!.id;
  const statuses = seeded.statuses.filter((x) => x.projectId === projectId);
  const statusId = (name: string) => statuses.find((x) => x.name === name)!.id;
  const categoryOf = (id: string) =>
    statuses.find((x) => x.id === id)?.category;
  // Agreed Stories: Ada accepted their scope. Readiness does not gate
  // starting work here, which spares each item a review round.
  await run({ type: "updateProject", projectId, readinessPolicy: "off" });
  const items: string[] = [];
  for (let index = 0; index < ITEMS; index++) {
    const workItemId = crypto.randomUUID();
    await run({
      type: "createWorkItem",
      projectId,
      workItemId,
      typeId: storyType,
      parentId: null,
      title: `Refunds ${index + 1}`,
      description,
    });
    const [revision] = await db
      .select({ id: s.specificationRevision.id })
      .from(s.specificationRevision)
      .where(eq(s.specificationRevision.workItemId, workItemId));
    await run({
      type: "acceptDeliveryScope",
      workItemId,
      baseRevisionId: revision!.id,
    });
    items.push(workItemId);
  }

  // Ports: the factory's agents (in this organization only), a launcher
  // that starts one session per idempotency key like the Factory's, and the
  // code host's mirror, which `push` steps change and then follow like the
  // Code module's ingest.
  const factoryAgents: FactoryAgent[] = [
    ["forge", "Forge", ada],
    ["anvil", "Anvil", ada],
    ["rogue", "Rogue", bo],
  ].map(([id, name, ownerId]) => ({
    id: id!,
    name: name!,
    ownerId: ownerId!,
    projectIds: null,
    dispatchable: true,
    spareSessions: 3,
    runnable: true,
  }));
  const launched: SessionLaunch[] = [];
  const sessions = new Map<string, string>();
  const evidence = new Map<string, CodeEvidence>();
  configureClaimPorts({
    agents: {
      agents: (_tx, org) =>
        Promise.resolve(org === organizationId ? factoryAgents : []),
    },
    launcher: {
      launch: (request) => {
        launched.push(request);
        let sessionId = sessions.get(request.idempotencyKey);
        if (!sessionId) {
          sessionId = `session-${organizationId.slice(0, 8)}-${sessions.size + 1}`;
          sessions.set(request.idempotencyKey, sessionId);
        }
        return Promise.resolve({ started: true, sessionId });
      },
    },
    evidence: {
      evidence: (_tx, _org, ids) =>
        Promise.resolve(
          new Map(
            ids.map((id) => [
              id,
              evidence.get(id) ?? { connected: true, pullRequests: [] },
            ]),
          ),
        ),
    },
  });
  await setAutonomyPolicy(
    db,
    { userId: ada },
    {
      organizationId,
      projectId,
      policy: {
        ...defaultAutonomyPolicy,
        level: "build",
        implementerAgentIds: ["forge", "anvil"],
        maxConcurrentSessions: 2,
      },
    },
  );
  return {
    organizationId,
    projectId,
    ada,
    bo,
    items,
    run,
    statusId,
    categoryOf,
    launched,
    evidence,
    actor: (index: number): Actor => {
      const id = agentNames[index]!;
      return {
        userId: id === "rogue" ? bo : ada,
        surface: "mcp",
        agentId: id,
        agentName: id[0]!.toUpperCase() + id.slice(1),
        client: "property test",
      };
    },
  };
}
type World = Awaited<ReturnType<typeof world>>;

const liveStates = new Set<string>(liveClaimStates);

async function claimsOf(w: World) {
  return db
    .select()
    .from(s.workItemClaim)
    .where(eq(s.workItemClaim.organizationId, w.organizationId))
    .orderBy(desc(s.workItemClaim.createdAt));
}

// The item's newest claim, live or not.
async function claimOn(w: World, index: number) {
  return (await claimsOf(w)).find((c) => c.workItemId === w.items[index]);
}

// What a person holds, per item, before a step: an assignee, a status a
// person moved it to (started or closed without a live claim; a claim's own
// start may be undone by its release within the step), a hold until a person
// retries.
async function personHolds(w: World) {
  const [items, backoff, claims] = await Promise.all([
    db
      .select({
        id: s.workItem.id,
        assigneeId: s.workItem.assigneeId,
        statusId: s.workItem.statusId,
      })
      .from(s.workItem)
      .where(
        and(
          eq(s.workItem.organizationId, w.organizationId),
          inArray(s.workItem.id, w.items),
        ),
      ),
    db
      .select()
      .from(s.dispatchBackoff)
      .where(eq(s.dispatchBackoff.organizationId, w.organizationId)),
    claimsOf(w),
  ]);
  return new Map(
    items.map((i) => {
      const category = w.categoryOf(i.statusId);
      const claimed = claims.some(
        (c) => c.workItemId === i.id && liveStates.has(c.state),
      );
      return [
        i.id,
        {
          assigneeId: i.assigneeId,
          movedTo:
            category === "backlog" || category === "unstarted" || claimed
              ? null
              : category,
          held: backoff.some((b) => b.workItemId === i.id && isHeld(b)),
        },
      ];
    }),
  );
}

async function act(w: World, step: Exclude<Step, { k: "pair" }>) {
  const target = "item" in step ? w.items[step.item]! : undefined;
  switch (step.k) {
    case "claim":
      return claimItem(db, w.actor(step.agent), {
        organizationId: w.organizationId,
        workItemId: target!,
      });
    case "renew": {
      const claim = await claimOn(w, step.item);
      if (!claim) return;
      return renewClaim(db, w.actor(step.agent), {
        organizationId: w.organizationId,
        claimId: claim.id,
      });
    }
    case "release": {
      const claim = await claimOn(w, step.item);
      if (!claim) return;
      return releaseClaim(db, w.actor(step.agent), {
        organizationId: w.organizationId,
        claimId: claim.id,
        note: "Cannot run the migration.",
      });
    }
    case "dispatch":
      return runDispatcher(db);
    case "late":
      return runDispatcher(db, {
        now: () => new Date(Date.now() + 20 * 60_000),
      });
    case "lapse": {
      const claim = await claimOn(w, step.item);
      if (!claim) return;
      // The test's clock: the lease ended a second ago. Written like the
      // claims module writes a lease, projection included.
      return db.transaction(async (tx) => {
        await lock(tx, w.organizationId);
        const before = await claimOrganizationEntities(
          tx,
          w.organizationId,
          w.projectId,
        );
        await tx
          .update(s.workItemClaim)
          .set({ leaseExpiresAt: new Date(Date.now() - 1000) })
          .where(
            and(
              eq(s.workItemClaim.organizationId, w.organizationId),
              eq(s.workItemClaim.id, claim.id),
            ),
          );
        await projectClaims(tx, w.organizationId, w.projectId, before);
      });
    }
    case "question": {
      const claim = await claimOn(w, step.item);
      if (!claim) return;
      return askQuestion(db, w.actor(step.agent), {
        organizationId: w.organizationId,
        claimId: claim.id,
        question: "Does a partial refund also reuse the original ID?",
        section: "Behavior",
        quote: "reuse the original transaction ID",
      });
    }
    case "answer": {
      const [thread] = await db
        .select({ id: s.thread.id })
        .from(s.thread)
        .where(
          and(
            eq(s.thread.organizationId, w.organizationId),
            eq(s.thread.workItemId, target!),
          ),
        )
        .orderBy(desc(s.thread.createdAt))
        .limit(1);
      if (!thread) return;
      return w.run(
        {
          type: "setThreadState",
          workItemId: target!,
          threadId: thread.id,
          resolved: true,
          blocking: true,
        },
        w.bo,
      );
    }
    case "push": {
      const claim = await claimOn(w, step.item);
      w.evidence.set(target!, {
        connected: true,
        pullRequests: [
          {
            id: `pr-${step.item}`,
            title: `acme/payments#${step.item + 1} Reuse transaction IDs`,
            url: `https://code.example/pr/${step.item + 1}`,
            state: "open",
            headSha: `h${step.head}`,
            checks: {
              required: 2,
              failing: step.red ? ["test"] : [],
              pending: [],
            },
            approvals: [],
            mergeable: true,
            number: step.item + 1,
            openedByAgent: true,
            agentId: claim?.agentId ?? "forge",
            branch: {
              repositoryId: "repo-1",
              head: `lictory/pay-${step.item + 1}`,
              base: "main",
            },
            draft: false,
            changesRequested: step.changes
              ? [
                  {
                    agentId: null,
                    agentName: null,
                    userId: w.bo,
                    body: "Add a test.",
                  },
                ]
              : [],
            hostChangesRequested: false,
          },
        ],
      });
      // As the Code module's ingest does, in the transaction that mirrors
      // the change.
      return db.transaction((tx) =>
        followCodeEvidence(tx, w.organizationId, {
          pullRequestIds: new Set(),
          workItemIds: new Set([target!]),
        }),
      );
    }
    case "assign":
      return w.run({
        type: "updateWorkItem",
        workItemId: target!,
        assigneeId: step.to === null ? null : w[step.to],
      });
    case "move":
      return w.run({
        type: "updateWorkItem",
        workItemId: target!,
        statusId: w.statusId(step.to),
      });
    case "takeBack": {
      const claim = await claimOn(w, step.item);
      if (!claim) return;
      return releaseClaim(
        db,
        { userId: w[step.by] },
        { organizationId: w.organizationId, claimId: claim.id },
      );
    }
    case "retry":
      return retryDispatch(
        db,
        { userId: w.ada },
        { organizationId: w.organizationId, workItemId: target! },
      );
  }
}

// A refusal is an outcome; anything else is a defect.
const refusal = (outcome: PromiseSettledResult<unknown>) => {
  if (outcome.status === "fulfilled") return false;
  if (outcome.reason instanceof DomainError) return true;
  throw outcome.reason;
};

async function invariants(
  w: World,
  heldBefore: Awaited<ReturnType<typeof personHolds>>,
  seenClaims: Set<string>,
) {
  const claims = await claimsOf(w);
  // One live claim per item.
  const live = new Map<string, number>();
  for (const c of claims)
    if (liveStates.has(c.state))
      live.set(c.workItemId, (live.get(c.workItemId) ?? 0) + 1);
  for (const [workItemId, count] of live)
    assert.equal(count, 1, `${count} live claims hold item ${workItemId}.`);
  // The dispatcher started nothing a person held when the step began.
  for (const c of claims) {
    if (seenClaims.has(c.id)) continue;
    seenClaims.add(c.id);
    if (c.source !== "dispatcher") continue;
    const held = heldBefore.get(c.workItemId)!;
    assert.ok(
      held.assigneeId === null || held.assigneeId === c.ownerId,
      `The dispatcher started ${c.workItemId}, assigned to another person.`,
    );
    assert.equal(
      held.movedTo,
      null,
      `The dispatcher started ${c.workItemId}, which a person moved to ${held.movedTo}.`,
    );
    assert.ok(
      !held.held,
      `The dispatcher started ${c.workItemId}, held until a person retries.`,
    );
  }
  // Expired only after the lease ran out.
  for (const c of claims)
    if (c.endReason === "expired")
      assert.ok(
        c.endedAt && c.endedAt.getTime() >= c.leaseExpiresAt.getTime(),
        `Claim ${c.id} expired before its lease ended.`,
      );
  // One follow-up per claim and head.
  const followUps = await db
    .select({ detail: s.activity.detail })
    .from(s.activity)
    .where(
      and(
        eq(s.activity.organizationId, w.organizationId),
        eq(s.activity.action, "claim_follow_up"),
      ),
    );
  const keys = followUps.map(
    (f) =>
      `${String(f.detail?.claimId)}:${String(f.detail?.pullRequestId)}:${String(f.detail?.headSha)}`,
  );
  assert.deepEqual(
    keys.filter((key, index) => keys.indexOf(key) !== index),
    [],
    "A claim was sent back twice for one head.",
  );
  return followUps.length;
}

// A passing run takes 20 to 50 s depending on the host's load. A failure is
// shrunk for up to SHRINK_MS more (checkProperty).
void test(
  "claims, leases, questions and follow-ups keep one holder per item and people's work with people",
  { timeout: LIMIT_MS + SHRINK_MS + 30_000 },
  async () => {
    const seen = { applied: 0, refused: 0, dispatched: 0, followUps: 0 };
    await checkProperty(
      fc.asyncProperty(fc.noBias(fc.array(step, STEPS)), async (steps) => {
        const w = await world();
        const seenClaims = new Set<string>();
        try {
          for (const current of steps) {
            const heldBefore = await personHolds(w);
            const outcomes = await Promise.allSettled(
              current.k === "pair"
                ? [
                    act(w, { ...current.first, item: current.item }),
                    act(w, { ...current.second, item: current.item }),
                  ]
                : [act(w, current)],
            );
            for (const outcome of outcomes)
              if (refusal(outcome)) seen.refused++;
              else seen.applied++;
            seen.followUps = Math.max(
              seen.followUps,
              await invariants(w, heldBefore, seenClaims),
            );
          }
          seen.dispatched += w.launched.filter((l) => !l.followUp).length;
          assert.deepEqual(await projectionDrift(db, w.organizationId), []);
        } finally {
          // Leave later runs' dispatchers nothing to start here.
          await db
            .delete(s.autonomyPolicy)
            .where(eq(s.autonomyPolicy.organizationId, w.organizationId));
        }
      }),
      {
        seed: SEED,
        numRuns: RUNS,
        limitMs: LIMIT_MS,
        shrinkMs: SHRINK_MS,
      },
    );
    // Not vacuous: work was dispatched, agents were sent back, and some
    // steps were refused.
    assert.ok(seen.dispatched > 0, JSON.stringify(seen));
    assert.ok(seen.followUps > 0, JSON.stringify(seen));
    assert.ok(seen.refused > 0, JSON.stringify(seen));
    assert.ok(seen.applied > seen.refused, JSON.stringify(seen));
  },
);
