import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { and, eq, inArray } from "drizzle-orm";
import postgres from "postgres";
import * as s from "@lictory/core/db/schema";
import { writePathFixture } from "@lictory/core/benchmarks/write-path";
import {
  DomainError,
  auditMutations,
  directory,
  type Database,
} from "@lictory/core/domain/service";
import {
  auditProjections,
  projectionDrift,
} from "@lictory/core/domain/projection-reader.test-helper";
import type { Command, EntityOf } from "@lictory/core/contracts/protocol";

// A command is snapshotted over the part of its project it can change
// (docs/internals/synchronization.md). These are the commands whose effects
// reach past their own item: parents, descendants, siblings, relations in
// another project. After every one of them the stored projections must equal
// a rebuild from the domain rows.

const adminUrl =
  process.env.SCHEMA_TEST_DATABASE_URL ??
  "postgresql://lictory:lictory@localhost:5432/postgres";
const databaseName = `lictory_projection_scope_test_${crypto.randomUUID().replaceAll("-", "")}`;
const admin = postgres(adminUrl, { max: 1, onnotice: () => undefined });
const url = new URL(adminUrl);
url.pathname = `/${databaseName}`;
const client = postgres(url.toString(), { max: 5, onnotice: () => undefined });
const db = drizzle(client, { schema: s }) as Database;
let created = false;
before(async () => {
  await admin`CREATE DATABASE ${admin(databaseName)}`;
  created = true;
  await migrate(db, { migrationsFolder: "drizzle" });
  // Every mutation of this file is checked inside its own transaction.
  auditProjections();
});
after(async () => {
  auditMutations(undefined);
  await client.end();
  if (created) await admin`DROP DATABASE ${admin(databaseName)}`;
  await admin.end();
});

async function fixture() {
  const f = await writePathFixture(db, { members: 2 });
  const roster = await directory(db, f.ownerId, f.organizationId);
  const types = Object.fromEntries(roster.types.map((t) => [t.name, t.id]));
  const status = (category: string, projectId = f.projectId) =>
    roster.statuses.find(
      (x) => x.projectId === projectId && x.category === category,
    )!.id;
  // Applies a command and holds the invariant where it ran.
  const apply = async (command: Command) => {
    const result = await f.run(command);
    assert.deepEqual(await projectionDrift(db, f.organizationId), []);
    return result;
  };
  const create = async (
    type: string,
    parentId: string | null = null,
    projectId = f.projectId,
  ) => {
    const workItemId = crypto.randomUUID();
    await apply({
      type: "createWorkItem",
      projectId,
      workItemId,
      typeId: types[type]!,
      parentId,
      title: `${type} ${workItemId.slice(0, 8)}`,
      description: "## Behaviour\n\nRetries reuse the transaction id.",
    });
    return workItemId;
  };
  const projected = async <T extends "workItem" | "readiness" | "relation">(
    type: T,
    id: string,
  ) => {
    const [row] = await db
      .select({ data: s.syncEntity.data })
      .from(s.syncEntity)
      .where(
        and(
          eq(s.syncEntity.organizationId, f.organizationId),
          eq(s.syncEntity.key, `${type}:${id}`),
        ),
      );
    return row?.data as EntityOf<T> | undefined;
  };
  const item = async (id: string) => (await projected("workItem", id))!;
  return { ...f, types, status, apply, create, projected, item };
}

void test("a child's changes reach the summaries and readiness of its old and new parent", async () => {
  const f = await fixture();
  const first = await f.create("Epic");
  const second = await f.create("Epic");
  const story = await f.create("Story", first);
  assert.equal((await f.item(first)).childCount, 1);
  await f.apply({ type: "updateWorkItem", workItemId: story, estimate: 5 });
  assert.equal((await f.item(first)).childEstimate, 5);
  // An Epic's readiness counts its child specifications.
  const countsChildren = async (epic: string) =>
    JSON.stringify((await f.projected("readiness", epic))!.checks).includes(
      "child specification",
    );
  assert.equal(await countsChildren(first), true);
  assert.equal(await countsChildren(second), false);
  await f.apply({
    type: "updateWorkItem",
    workItemId: story,
    parentId: second,
  });
  assert.equal((await f.item(first)).childCount, 0);
  assert.equal((await f.item(first)).childEstimate, 0);
  assert.equal((await f.item(second)).childCount, 1);
  assert.equal((await f.item(second)).childEstimate, 5);
  // The evidence moved with the child.
  assert.equal(await countsChildren(first), false);
  assert.equal(await countsChildren(second), true);
  await f.apply({ type: "archiveWorkItem", workItemId: story, archived: true });
  assert.equal((await f.item(second)).childCount, 0);
  await f.apply({
    type: "archiveWorkItem",
    workItemId: story,
    archived: false,
  });
  assert.equal((await f.item(second)).childCount, 1);
  await f.apply({ type: "updateWorkItem", workItemId: story, parentId: null });
  assert.equal((await f.item(second)).childCount, 0);
});

void test("archiving a parent archives its active descendants at every depth", async () => {
  const f = await fixture();
  const epic = await f.create("Epic");
  const story = await f.create("Story", epic);
  const task = await f.create("Task", story);
  const subtask = await f.create("Subtask", task);
  const other = await f.create("Story", epic);
  // An archived item that still has an active child: archive the task (its
  // subtask follows), then restore the subtask alone.
  await f.apply({ type: "archiveWorkItem", workItemId: task, archived: true });
  assert.ok((await f.item(subtask)).archivedAt);
  await f.apply({
    type: "archiveWorkItem",
    workItemId: subtask,
    archived: false,
  });
  assert.equal((await f.item(task)).childCount, 1);
  await f.apply({ type: "archiveWorkItem", workItemId: epic, archived: true });
  for (const id of [epic, story, task, subtask, other])
    assert.ok((await f.item(id)).archivedAt, id);
  assert.equal((await f.item(epic)).childCount, 0);
  assert.equal((await f.item(story)).childCount, 0);
  assert.equal((await f.item(task)).childCount, 0);
  // Restoring the parent never revives a child unseen.
  await f.apply({ type: "archiveWorkItem", workItemId: epic, archived: false });
  assert.equal((await f.item(epic)).archivedAt, null);
  assert.ok((await f.item(story)).archivedAt);
});

void test("a relation into another project is projected and removed from either side", async () => {
  const f = await fixture();
  const otherProject = crypto.randomUUID();
  await f.apply({
    type: "createProject",
    visibility: "organization",
    projectId: otherProject,
    name: "Other",
    key: `O${f.organizationId
      .slice(0, 4)
      .toUpperCase()
      .replace(/[^A-Z]/g, "X")}`,
  });
  const from = await f.create("Story");
  const to = crypto.randomUUID();
  await f.apply({
    type: "createWorkItem",
    projectId: otherProject,
    workItemId: to,
    typeId: f.types.Story!,
    parentId: null,
    title: "Target",
    description: "",
  });
  for (const side of [from, to]) {
    const relationId = crypto.randomUUID();
    await f.apply({
      type: "addRelation",
      workItemId: from,
      relationId,
      toId: to,
      kind: "blocks",
    });
    // A relation lives in the project of the item it leaves.
    assert.equal(
      (await f.projected("relation", relationId))?.projectId,
      f.projectId,
    );
    await f.apply({ type: "removeRelation", workItemId: side, relationId });
    assert.equal(await f.projected("relation", relationId), undefined);
  }
});

void test("reordering renumbers siblings whose positions collide", async () => {
  const f = await fixture();
  const epic = await f.create("Epic");
  const stories = [
    await f.create("Story", epic),
    await f.create("Story", epic),
    await f.create("Story", epic),
  ];
  const order = async (ids: string[]) =>
    (
      await db
        .select({ id: s.workItem.id })
        .from(s.workItem)
        .where(
          and(
            eq(s.workItem.organizationId, f.organizationId),
            inArray(s.workItem.id, ids),
          ),
        )
        .orderBy(s.workItem.position, s.workItem.number)
    ).map((row) => row.id);
  // Every new item starts at the same position: the first move between two
  // of them has no gap to use.
  await f.apply({
    type: "reorderWorkItem",
    workItemId: stories[2]!,
    beforeId: stories[0]!,
  });
  assert.deepEqual(await order(stories), [stories[2], stories[0], stories[1]]);
  const positions = await Promise.all(
    stories.map(async (id) => (await f.item(id)).position),
  );
  assert.equal(new Set(positions).size, 3);
  await f.apply({
    type: "reorderWorkItem",
    workItemId: stories[2]!,
    beforeId: null,
  });
  assert.deepEqual(await order(stories), [stories[0], stories[1], stories[2]]);
  // Items without a parent are siblings of each other.
  const roots = [epic, await f.create("Epic"), await f.create("Epic")];
  await f.apply({
    type: "reorderWorkItem",
    workItemId: roots[2]!,
    beforeId: roots[0]!,
  });
  assert.equal((await order(roots))[0], roots[2]);
  await assert.rejects(
    f.run({
      type: "reorderWorkItem",
      workItemId: stories[0]!,
      beforeId: roots[1]!,
    }),
    /not a sibling/,
  );
});

void test("ranking places an item between its neighbours and never reuses a rank", async () => {
  const f = await fixture();
  const [a, b, c, d] = [
    await f.create("Story"),
    await f.create("Story"),
    await f.create("Story"),
    await f.create("Story"),
  ];
  const rank = async (id: string) => (await f.item(id)).rank;
  assert.ok((await rank(a)) < (await rank(b)));
  await f.apply({
    type: "rankWorkItem",
    workItemId: c,
    afterId: a,
    beforeId: b,
  });
  assert.ok((await rank(a)) < (await rank(c)));
  assert.ok((await rank(c)) < (await rank(b)));
  // A stale board asks for the same gap again: the occupied rank is skipped.
  await f.apply({
    type: "rankWorkItem",
    workItemId: d,
    afterId: a,
    beforeId: b,
  });
  assert.notEqual(await rank(d), await rank(c));
  assert.ok((await rank(a)) < (await rank(d)));
  assert.ok((await rank(d)) < (await rank(b)));
  // No neighbours: after everything else in the project.
  await f.apply({
    type: "rankWorkItem",
    workItemId: a,
    afterId: null,
    beforeId: null,
  });
  for (const id of [b, c, d]) assert.ok((await rank(id)) < (await rank(a)));
  // Top of the list.
  await f.apply({
    type: "rankWorkItem",
    workItemId: a,
    afterId: null,
    beforeId: c,
  });
  for (const id of [b, c, d]) assert.ok((await rank(a)) < (await rank(id)));
  const elsewhere = crypto.randomUUID();
  await f.apply({
    type: "createProject",
    visibility: "organization",
    projectId: elsewhere,
    name: "Elsewhere",
    key: `E${f.organizationId
      .slice(0, 4)
      .toUpperCase()
      .replace(/[^A-Z]/g, "X")}`,
  });
  const foreign = await f.create("Story", null, elsewhere);
  await assert.rejects(
    f.run({
      type: "rankWorkItem",
      workItemId: a,
      afterId: foreign,
      beforeId: null,
    }),
    /neighbouring item is unavailable/,
  );
  await assert.rejects(
    f.run({
      type: "rankWorkItem",
      workItemId: a,
      afterId: b,
      beforeId: c,
    }),
    /already in order/,
  );
});

void test("plain work inherits the readiness of a specification further up than its parent", async () => {
  const f = await fixture();
  const story = await f.create("Story");
  const task = await f.create("Task", story);
  const subtask = await f.create("Subtask", task);
  await f.apply({
    type: "updateProject",
    projectId: f.projectId,
    readinessPolicy: "block",
  });
  const storyItem = await f.item(story);
  await assert.rejects(
    f.run({
      type: "updateWorkItem",
      workItemId: subtask,
      statusId: f.status("started"),
    }),
    (error: unknown) =>
      error instanceof DomainError &&
      error.message.includes(
        `-${storyItem.number} is not ready (${storyItem.readinessPassed}/${storyItem.readinessTotal} checks pass)`,
      ),
  );
  await f.apply({
    type: "updateProject",
    projectId: f.projectId,
    readinessPolicy: "warn",
  });
  await f.apply({
    type: "updateWorkItem",
    workItemId: subtask,
    statusId: f.status("started"),
  });
  assert.equal((await f.item(subtask)).statusId, f.status("started"));
  assert.ok((await f.item(subtask)).committedRevisionId);
});

void test("labels, milestones and type changes keep the projections exact", async () => {
  const f = await fixture();
  const epic = await f.create("Epic");
  const story = await f.create("Story", epic);
  const labelId = crypto.randomUUID();
  const milestoneId = crypto.randomUUID();
  await f.apply({
    type: "createLabel",
    projectId: f.projectId,
    labelId,
    name: "payments",
    color: "green",
  });
  await f.apply({
    type: "createMilestone",
    projectId: f.projectId,
    milestoneId,
    name: "Launch",
    targetDate: null,
  });
  await f.apply({
    type: "updateWorkItem",
    workItemId: story,
    labelIds: [labelId],
    milestoneId,
  });
  assert.deepEqual((await f.item(story)).labelIds, [labelId]);
  assert.equal((await f.item(story)).milestoneId, milestoneId);
  await f.apply({
    type: "updateLabel",
    projectId: f.projectId,
    labelId,
    name: "billing",
    archived: true,
  });
  await f.apply({
    type: "updateMilestone",
    projectId: f.projectId,
    milestoneId,
    name: "Launch 2",
    archived: true,
  });
  await assert.rejects(
    f.run({
      type: "updateWorkItem",
      workItemId: epic,
      labelIds: [labelId],
    }),
    /label is unavailable/,
  );
  await assert.rejects(
    f.run({ type: "updateWorkItem", workItemId: epic, milestoneId }),
    /milestone is unavailable/,
  );
  await f.apply({
    type: "updateWorkItem",
    workItemId: story,
    labelIds: [],
    milestoneId: null,
  });
  // A parent cannot become a type its children cannot sit under.
  await assert.rejects(
    f.run({
      type: "updateWorkItem",
      workItemId: epic,
      typeId: f.types.Story!,
    }),
    /children that cannot sit under/,
  );
  await f.apply({ type: "archiveWorkItem", workItemId: story, archived: true });
  await f.apply({
    type: "updateWorkItem",
    workItemId: epic,
    typeId: f.types.Story!,
  });
  assert.equal((await f.item(epic)).typeId, f.types.Story);
});

void test("configuration no item depends on compares the project alone and stays exact", async () => {
  const f = await fixture();
  const epic = await f.create("Epic");
  const story = await f.create("Story", epic);
  const started = f.status("started");
  const teamId = crypto.randomUUID();
  const iterationId = crypto.randomUUID();
  await f.apply({
    type: "updateProject",
    projectId: f.projectId,
    iterationMode: "manual",
  });
  await f.apply({
    type: "createTeam",
    projectId: f.projectId,
    teamId,
    name: "Payments",
  });
  await f.apply({
    type: "createIteration",
    projectId: f.projectId,
    iterationId,
    name: "Sprint 1",
    goal: null,
    startsAt: "2030-01-07",
    endsAt: "2030-01-20",
  });
  await f.apply({
    type: "updateWorkItem",
    workItemId: story,
    statusId: started,
    teamId,
    iterationId,
  });
  const summary = JSON.stringify(await f.item(story));
  // Every one of these leaves the items' entities as they were.
  for (const command of [
    { type: "updateStatus", statusId: started, name: "Doing", color: "red" },
    { type: "updateStatus", statusId: started, beforeId: null },
    {
      type: "createStatus",
      statusId: crypto.randomUUID(),
      name: "Waiting",
      color: "gray",
      category: "started",
    },
    { type: "updateTeam", teamId, name: "Billing", description: "Invoices" },
    { type: "updateTeam", teamId, archived: true },
    { type: "updateIteration", iterationId, name: "Sprint one", goal: "Pay" },
  ] as const)
    await f.apply({ ...command, projectId: f.projectId });
  assert.equal(JSON.stringify(await f.item(story)), summary);
  // A category change is not one of them: the item leaves progress.
  await f.apply({
    type: "updateStatus",
    projectId: f.projectId,
    statusId: started,
    category: "unstarted",
  });
});
