import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { and, asc, eq, isNull } from "drizzle-orm";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import { meteredDatabase } from "@lictory/core/benchmarks/metered-database";
import { writePathFixture } from "@lictory/core/benchmarks/write-path";
import { listClaimable } from "@lictory/core/claims/service";
import {
  noEffects,
  type CapabilityContext,
  type CapabilityError,
  type Principal,
} from "@lictory/core/capabilities/core";
import { toCapabilityError } from "@lictory/core/capabilities/errors";
import { getCapability, invoke } from "@lictory/core/capabilities/registry";
import { previousWorkspaceReads } from "@lictory/core/capabilities/workspace-reads.previous.test-helper";
import * as s from "@lictory/core/db/schema";
import type { AgentScope } from "@lictory/core/factory/authority";

// The reads agents make most (getWorkspace, listWorkItems, getWorkItem,
// listLabels, listMilestones, getInsights, listClaimableItems) are served
// from the stored read projections. This holds them to two things as the
// project grows:
//
// - they answer exactly what their previous implementation answered, which
//   recomputed the directory and read the whole project
//   (`workspace-reads.previous.test-helper.ts`, the claims service's
//   `listClaimable`): the same fields and order, the same errors;
// - they cost a fixed number of statements, whatever the size of the
//   project. A read over budget fails with its measured numbers. Lower a
//   budget when a read gets cheaper. READ_PATH_BUDGET_PRINT=1 prints them.

const small = 30;
const large = 60;

// Statements per call through the registry on the MCP surface, the
// membership read and the audit row included. Rows read: a read that grows
// with the project only by the page it returns. One statement is
// `withoutHidden`, sent when the input names an id.
const budget: Record<string, number> = {
  getWorkspace: 3,
  "getWorkspace project": 4,
  listWorkItems: 4,
  "listWorkItems lifecycle": 3,
  "listWorkItems query": 4,
  getWorkItem: 4,
  "getWorkItem key": 3,
  "getWorkItem workItemId key": 5,
  listLabels: 4,
  listMilestones: 4,
  listClaimableItems: 4,
};

// Reads whose rows grow with the project, in one statement still: a title
// search matches every item's title (id, number, title and key, not the
// item), and claimable work weighs every item of the project against its
// blockers and claims.
const growsWithProject = new Set(["listWorkItems query", "listClaimableItems"]);

const adminUrl =
  process.env.SCHEMA_TEST_DATABASE_URL ??
  "postgresql://lictory:lictory@localhost:5432/postgres";
const databaseName = `lictory_read_path_test_${crypto.randomUUID().replaceAll("-", "")}`;
const admin = postgres(adminUrl, { max: 1, onnotice: () => undefined });
const url = new URL(adminUrl);
url.pathname = `/${databaseName}`;
const metered = meteredDatabase(url.toString(), { max: 1 });
const db = metered.db;
let created = false;
before(async () => {
  await admin`CREATE DATABASE ${admin(databaseName)}`;
  created = true;
  await migrate(db, { migrationsFolder: "drizzle" });
});
after(async () => {
  await metered.client.end();
  if (created) await admin`DROP DATABASE ${admin(databaseName)}`;
  await admin.end();
});

const context = (principal: Principal): CapabilityContext => ({
  db,
  principal,
  effects: noEffects,
});

// What a call answered: its output as MCP sends it (JSON), or its error.
type Answer =
  { output: unknown } | { error: { category: string; message: string } };
async function answer(run: () => Promise<unknown>): Promise<Answer> {
  try {
    return { output: JSON.parse(JSON.stringify(await run())) as unknown };
  } catch (error) {
    const e: CapabilityError = toCapabilityError(error);
    return { error: { category: e.category, message: e.message } };
  }
}

// The previous implementation of a read, run as the registry ran it (input
// parsed, organization resolved), without the registry's membership.
function previous(principal: Principal, name: string, input: unknown) {
  const parsed = getCapability(name, "mcp")!.input.parse(input) as never;
  const ctx = context(principal);
  if (name === "listClaimableItems")
    return () => listClaimable(db, principal.userId, parsed);
  const capability =
    previousWorkspaceReads[name as keyof typeof previousWorkspaceReads];
  return () =>
    (capability.run as (c: CapabilityContext, i: never) => Promise<unknown>)(
      ctx,
      parsed,
    );
}

type Case = { name: string; tool: string; input: Record<string, unknown> };

async function cases(organizationId: string, projectId: string) {
  const items = await db
    .select({
      id: s.workItem.id,
      number: s.workItem.number,
      parentId: s.workItem.parentId,
      statusId: s.workItem.statusId,
      assigneeId: s.workItem.assigneeId,
    })
    .from(s.workItem)
    .where(
      and(
        eq(s.workItem.organizationId, organizationId),
        eq(s.workItem.projectId, projectId),
      ),
    )
    .orderBy(asc(s.workItem.number));
  const [project] = await db
    .select({ key: s.project.key })
    .from(s.project)
    .where(eq(s.project.id, projectId));
  const [team] = await db
    .select({ id: s.team.id })
    .from(s.team)
    .where(eq(s.team.organizationId, organizationId));
  const statuses = [...new Set(items.map((i) => i.statusId))];
  const assignees = [...new Set(items.map((i) => i.assigneeId))];
  const parents = [
    ...new Set(items.flatMap((i) => (i.parentId ? [i.parentId] : []))),
  ];
  const o = { organizationId };
  const list: Case[] = [
    { name: "getWorkspace", tool: "getWorkspace", input: o },
    {
      name: "getWorkspace project",
      tool: "getWorkspace",
      input: { ...o, projectId },
    },
    {
      name: "getWorkspace unknown project",
      tool: "getWorkspace",
      input: { ...o, projectId: crypto.randomUUID() },
    },
    {
      name: "listWorkItems",
      tool: "listWorkItems",
      input: { ...o, projectId },
    },
    { name: "listWorkItems organization", tool: "listWorkItems", input: o },
    {
      name: "listWorkItems page",
      tool: "listWorkItems",
      input: { ...o, projectId, offset: 7, limit: 5 },
    },
    {
      name: "listWorkItems past the end",
      tool: "listWorkItems",
      input: { ...o, projectId, offset: 10_000, limit: 5 },
    },
    {
      name: "listWorkItems archived",
      tool: "listWorkItems",
      input: { ...o, projectId, includeArchived: true, limit: 200 },
    },
    {
      name: "listWorkItems unknown project",
      tool: "listWorkItems",
      input: { ...o, projectId: crypto.randomUUID() },
    },
    {
      name: "listWorkItems query",
      tool: "listWorkItems",
      input: { ...o, projectId, query: "Story 1" },
    },
    {
      name: "listWorkItems query key",
      tool: "listWorkItems",
      input: { ...o, query: `${project!.key.toLowerCase()}-3` },
    },
    {
      name: "listWorkItems unassigned",
      tool: "listWorkItems",
      input: { ...o, projectId, assigneeId: null },
    },
    ...(team
      ? [
          {
            name: "listWorkItems team",
            tool: "listWorkItems",
            input: { ...o, teamId: team.id },
          },
        ]
      : []),
    ...[
      "proposal",
      "refinement",
      "review",
      "ready",
      "committed",
      "underway",
      "completed",
      "canceled",
    ].map((lifecycle) => ({
      name: `listWorkItems lifecycle ${lifecycle}`,
      tool: "listWorkItems",
      input: { ...o, lifecycle, includeArchived: true, limit: 200 },
    })),
    ...["draft", "refinement", "in_review", "ready"].map((state) => ({
      name: `listWorkItems refinement ${state}`,
      tool: "listWorkItems",
      input: { ...o, projectId, refinementState: state },
    })),
    ...statuses.map((statusId) => ({
      name: `listWorkItems status ${statusId}`,
      tool: "listWorkItems",
      input: { ...o, projectId, statusId, limit: 200 },
    })),
    ...assignees.flatMap((assigneeId) =>
      assigneeId
        ? [
            {
              name: `listWorkItems assignee ${assigneeId}`,
              tool: "listWorkItems",
              input: { ...o, assigneeId },
            },
          ]
        : [],
    ),
    ...parents.map((parentId) => ({
      name: `listWorkItems children ${parentId}`,
      tool: "listWorkItems",
      input: { ...o, projectId, parentId, includeArchived: true },
    })),
    ...items.map((i) => ({
      name: `getWorkItem ${i.number}`,
      tool: "getWorkItem",
      input: { ...o, workItemId: i.id, activityLimit: 500 },
    })),
    {
      name: "getWorkItem revisions",
      tool: "getWorkItem",
      input: {
        ...o,
        workItemId: items[1]!.id,
        includeRevisionContent: true,
        activityLimit: 0,
      },
    },
    {
      name: "getWorkItem key",
      tool: "getWorkItem",
      input: { ...o, key: `${project!.key.toLowerCase()}-${items[2]!.number}` },
    },
    {
      name: "getWorkItem unknown number",
      tool: "getWorkItem",
      input: { ...o, key: `${project!.key}-99999` },
    },
    {
      name: "getWorkItem unknown project key",
      tool: "getWorkItem",
      input: { ...o, key: "ZZZZ-1" },
    },
    {
      name: "getWorkItem unknown id",
      tool: "getWorkItem",
      input: { ...o, workItemId: crypto.randomUUID() },
    },
    { name: "listLabels", tool: "listLabels", input: { ...o, projectId } },
    {
      name: "listLabels archived",
      tool: "listLabels",
      input: { ...o, projectId, includeArchived: true },
    },
    {
      name: "listLabels unknown project",
      tool: "listLabels",
      input: { ...o, projectId: crypto.randomUUID() },
    },
    {
      name: "listMilestones",
      tool: "listMilestones",
      input: { ...o, projectId },
    },
    ...["refinement", "delivery", "people"].flatMap((topic) => [
      {
        name: `getInsights ${topic}`,
        tool: "getInsights",
        input: { ...o, topic, projectId },
      },
      {
        name: `getInsights ${topic} organization`,
        tool: "getInsights",
        input: { ...o, topic },
      },
    ]),
    ...(team
      ? [
          {
            name: "getInsights team",
            tool: "getInsights",
            input: { ...o, topic: "people", teamId: team.id },
          },
        ]
      : []),
    {
      name: "getInsights unknown team",
      tool: "getInsights",
      input: { ...o, topic: "delivery", teamId: crypto.randomUUID() },
    },
    {
      name: "listClaimableItems",
      tool: "listClaimableItems",
      input: { ...o, projectId },
    },
    {
      name: "listClaimableItems all",
      tool: "listClaimableItems",
      input: { ...o, projectId, all: true },
    },
    {
      name: "listClaimableItems organization",
      tool: "listClaimableItems",
      input: { ...o, all: true, limit: 7 },
    },
    {
      name: "listClaimableItems unknown project",
      tool: "listClaimableItems",
      input: { ...o, projectId: crypto.randomUUID() },
    },
  ];
  return { list, items, projectKey: project!.key };
}

async function compare(principal: Principal, list: Case[]) {
  const differences: string[] = [];
  for (const c of list) {
    const now = await answer(() => invoke(context(principal), c.tool, c.input));
    const before = await answer(previous(principal, c.tool, c.input));
    try {
      assert.deepStrictEqual(now, before);
    } catch (error) {
      differences.push(
        `${c.name}: ${error instanceof Error ? error.message.slice(0, 1500) : String(error)}`,
      );
    }
  }
  return differences;
}

void test("agent reads answer as before and cost the same at any project size", async () => {
  const fixture = await writePathFixture(db);
  const principal: Principal = { userId: fixture.ownerId, surface: "mcp" };
  // Every command of the benchmark once, so items have history: threads,
  // reviews, relations, branches and pull requests, claims, archived items.
  await fixture.grow(small);
  for (const scenario of fixture.scenarios)
    await fixture.sample(scenario, 0, (execute) =>
      execute().then(() => undefined),
    );

  const costs = async () => {
    const { list, items, projectKey } = await cases(
      fixture.organizationId,
      fixture.projectId,
    );
    const o = { organizationId: fixture.organizationId };
    const story = items.find((i) => i.parentId)!;
    const measured: Record<string, { statements: number; rows: number }> = {};
    const measure = async (name: string, tool: string, input: object) => {
      // The first call prepares what later calls reuse.
      await invoke(context(principal), tool, input);
      metered.reset();
      await invoke(context(principal), tool, input);
      const { statements, rows } = metered.read();
      measured[name] = { statements, rows };
    };
    await measure("getWorkspace", "getWorkspace", o);
    await measure("getWorkspace project", "getWorkspace", {
      ...o,
      projectId: fixture.projectId,
    });
    await measure("listWorkItems", "listWorkItems", {
      ...o,
      projectId: fixture.projectId,
      limit: 10,
    });
    await measure("listWorkItems lifecycle", "listWorkItems", {
      ...o,
      lifecycle: "refinement",
      limit: 10,
    });
    await measure("listWorkItems query", "listWorkItems", {
      ...o,
      query: "story 2",
      limit: 10,
    });
    await measure("getWorkItem", "getWorkItem", {
      ...o,
      workItemId: story.id,
    });
    await measure("getWorkItem key", "getWorkItem", {
      ...o,
      key: `${projectKey}-${story.number}`,
    });
    await measure("getWorkItem workItemId key", "getWorkItem", {
      ...o,
      workItemId: `${projectKey}-${story.number}`,
    });
    await measure("listLabels", "listLabels", {
      ...o,
      projectId: fixture.projectId,
    });
    await measure("listMilestones", "listMilestones", {
      ...o,
      projectId: fixture.projectId,
    });
    await measure("listClaimableItems", "listClaimableItems", {
      ...o,
      projectId: fixture.projectId,
    });
    return { list, measured };
  };

  const atSmall = await costs();
  assert.deepEqual(await compare(principal, atSmall.list), []);
  await fixture.grow(large);
  const atLarge = await costs();
  assert.deepEqual(await compare(principal, atLarge.list), []);

  if (process.env.READ_PATH_BUDGET_PRINT)
    console.log(
      JSON.stringify({ small: atSmall.measured, large: atLarge.measured }),
    );
  const over = Object.entries(atLarge.measured).flatMap(([name, cost]) => [
    ...(cost.statements > budget[name]!
      ? [`${name}: ${cost.statements} statements, budget ${budget[name]}`]
      : []),
    ...(cost.statements !== atSmall.measured[name]!.statements
      ? [
          `${name}: ${atSmall.measured[name]!.statements} statements at ${small} items, ${cost.statements} at ${large}`,
        ]
      : []),
    // Rows: the page, the item and its history, not the project.
    ...(!growsWithProject.has(name) &&
    cost.rows - atSmall.measured[name]!.rows > 5
      ? [
          `${name}: read ${atSmall.measured[name]!.rows} rows at ${small} items, ${cost.rows} at ${large}`,
        ]
      : []),
  ]);
  assert.deepEqual(over, []);
});

void test("projection reads stay inside the caller's organization and an agent's projects", async () => {
  const a = await writePathFixture(db);
  const b = await writePathFixture(db);
  await a.grow(5);
  await b.grow(5);
  const otherProjectId = crypto.randomUUID();
  await a.run({
    type: "createProject",
    visibility: "organization",
    projectId: otherProjectId,
    name: "Other",
    key: `O${a.organizationId
      .slice(0, 4)
      .toUpperCase()
      .replace(/[^A-Z]/g, "X")}`,
  });
  const itemOf = async (organizationId: string, projectId: string) =>
    (
      await db
        .select({ id: s.workItem.id, number: s.workItem.number })
        .from(s.workItem)
        .where(
          and(
            eq(s.workItem.organizationId, organizationId),
            eq(s.workItem.projectId, projectId),
            isNull(s.workItem.archivedAt),
          ),
        )
        .orderBy(asc(s.workItem.number))
        .limit(1)
    )[0]!;
  const ownItem = await itemOf(a.organizationId, a.projectId);
  const foreignItem = await itemOf(b.organizationId, b.projectId);
  const person: Principal = { userId: a.ownerId, surface: "mcp" };
  const call = (principal: Principal, tool: string, input: object) =>
    answer(() => invoke(context(principal), tool, input));
  const refused = (result: Answer) =>
    "error" in result ? result.error.category : "answered";

  // Another organization's item, named under the caller's organization,
  // does not exist there; its own organization is not the caller's.
  assert.equal(
    refused(
      await call(person, "getWorkItem", {
        organizationId: a.organizationId,
        workItemId: foreignItem.id,
      }),
    ),
    "not_found",
  );
  for (const [tool, input] of [
    ["getWorkItem", { workItemId: foreignItem.id }],
    ["listWorkItems", {}],
    ["getWorkspace", {}],
    ["listLabels", { projectId: b.projectId }],
    ["listClaimableItems", {}],
  ] as const)
    assert.equal(
      refused(
        await call(person, tool, {
          organizationId: b.organizationId,
          ...input,
        }),
      ),
      "forbidden",
      tool,
    );
  // The same domain reads called without the registry check membership
  // themselves.
  const web: Principal = { userId: a.ownerId, surface: "web" };
  assert.equal(
    refused(
      await call(web, "listWorkItems", { organizationId: b.organizationId }),
    ),
    "forbidden",
  );
  // A listing never carries the other organization's rows.
  const listed = (await call(person, "listWorkItems", {
    organizationId: a.organizationId,
    includeArchived: true,
    limit: 200,
  })) as { output: { items: { id: string; organizationId: string }[] } };
  assert.ok(listed.output.items.length > 0);
  assert.ok(
    listed.output.items.every((i) => i.organizationId === a.organizationId),
  );

  // An agent limited to the other project reads only there.
  const agent: AgentScope = {
    id: crypto.randomUUID(),
    organizationId: a.organizationId,
    name: "Scout",
    handle: "scout",
    access: "read",
    projectIds: [otherProjectId],
    sessionId: null,
  };
  const scoped: Principal = {
    userId: a.ownerId,
    surface: "mcp",
    access: "read",
    agent,
  };
  for (const [tool, input] of [
    ["getWorkItem", { workItemId: ownItem.id }],
    [
      "getWorkItem",
      { key: `${await projectKey(a.projectId)}-${ownItem.number}` },
    ],
    ["listWorkItems", { projectId: a.projectId }],
    ["listWorkItems", {}],
    ["listLabels", { projectId: a.projectId }],
    ["listClaimableItems", { projectId: a.projectId }],
    ["listClaimableItems", {}],
    ["getInsights", { topic: "delivery", projectId: a.projectId }],
  ] as const)
    assert.equal(
      refused(
        await call(scoped, tool, {
          organizationId: a.organizationId,
          ...input,
        }),
      ),
      "forbidden",
      `${tool} ${JSON.stringify(input)}`,
    );
  assert.equal(
    refused(
      await call(scoped, "listWorkItems", {
        organizationId: a.organizationId,
        projectId: otherProjectId,
      }),
    ),
    "answered",
  );
  // Another organization is outside an agent whatever it names.
  assert.equal(
    refused(
      await call(scoped, "getWorkItem", {
        organizationId: b.organizationId,
        workItemId: foreignItem.id,
      }),
    ),
    "forbidden",
  );
});

async function projectKey(projectId: string) {
  const [row] = await db
    .select({ key: s.project.key })
    .from(s.project)
    .where(eq(s.project.id, projectId));
  return row!.key;
}
