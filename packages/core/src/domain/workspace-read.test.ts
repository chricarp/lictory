import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { eq } from "drizzle-orm";
import postgres from "postgres";
import * as s from "@lictory/core/db/schema";
import { writePathFixture } from "@lictory/core/benchmarks/write-path";
import {
  DomainError,
  readWorkspace,
  snapshot,
  type Database,
} from "@lictory/core/domain/service";
import { canonicalJson } from "@lictory/core/domain/projections";
import {
  entityKey,
  type Entity,
  type EntityOf,
  type Scope,
} from "@lictory/core/contracts/protocol";

// Agents read a scope from the stored projections instead of recomputing it
// (readWorkspace). What they read must be what a snapshot of the scope
// computes from the domain tables, entity for entity, and in the snapshot's
// order wherever it has one: agents take the first revision as the newest.

const adminUrl =
  process.env.SCHEMA_TEST_DATABASE_URL ??
  "postgresql://lictory:lictory@localhost:5432/postgres";
const databaseName = `lictory_workspace_read_test_${crypto.randomUUID().replaceAll("-", "")}`;
const admin = postgres(adminUrl, { max: 1, onnotice: () => undefined });
const url = new URL(adminUrl);
url.pathname = `/${databaseName}`;
const client = postgres(url.toString(), { max: 5, onnotice: () => undefined });
const db = drizzle(client, { schema: s }) as unknown as Database;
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

// The orders a snapshot gives, which readers rely on: revisions and Lictory
// Intelligence runs newest first, items, activity and messages oldest first.
const at = (e: Entity) => ("createdAt" in e ? String(e.createdAt) : "");
const ordered: Record<string, (a: Entity, b: Entity) => number> = {
  revision: (a, b) =>
    (b as EntityOf<"revision">).number - (a as EntityOf<"revision">).number,
  aiRun: (a, b) => at(b).localeCompare(at(a)),
  workItem: (a, b) => at(a).localeCompare(at(b)),
  activity: (a, b) => at(a).localeCompare(at(b)),
  message: (a, b) => at(a).localeCompare(at(b)),
};

const recomputed = (scope: Scope) =>
  db.transaction((tx) => snapshot(tx, scope), {
    isolationLevel: "repeatable read",
    accessMode: "read only",
  });

void test("agents read exactly what a snapshot computes", async () => {
  const f = await writePathFixture(db, { members: 3 });
  await f.grow(12);
  // Every kind of write the benchmark knows, so items carry threads, reviews,
  // revisions, branches, relations, drafts and history.
  for (const scenario of f.scenarios)
    await f.sample(scenario, 0, async (execute) => {
      await execute();
    });

  const items = await db
    .select({ id: s.workItem.id })
    .from(s.workItem)
    .where(eq(s.workItem.projectId, f.projectId));
  const scopes: Scope[] = [
    { organizationId: f.organizationId },
    { organizationId: f.organizationId, projectId: f.projectId },
    ...items.flatMap(({ id }) => [
      { organizationId: f.organizationId, workItemId: id },
      {
        organizationId: f.organizationId,
        projectId: f.projectId,
        workItemId: id,
      },
    ]),
  ];
  let itemsWithHistory = 0;
  for (const scope of scopes) {
    const read = await readWorkspace(db, f.ownerId, scope);
    const want = await recomputed(scope);
    const byKey = (entities: Entity[]) =>
      new Map(entities.map((e) => [entityKey(e), canonicalJson(e)]));
    assert.deepEqual(byKey(read.entities), byKey(want), JSON.stringify(scope));
    // Where the snapshot orders a type, the read is in that order too.
    for (const [type, compare] of Object.entries(ordered)) {
      const of = read.entities.filter((e) => e.type === type);
      of.slice(1).forEach((entity, index) =>
        assert.ok(compare(of[index]!, entity) <= 0, `${type} order`),
      );
    }
    if (want.some((e) => e.type === "revision" || e.type === "thread"))
      itemsWithHistory += 1;
  }
  // The comparison covered items that have a history, not only bare ones.
  assert.ok(itemsWithHistory > 2, `${itemsWithHistory} scopes with history`);
});

void test("an item outside the organization is not found", async () => {
  const f = await writePathFixture(db, { members: 2 });
  const other = await writePathFixture(db, { members: 2 });
  await other.grow(1);
  const [item] = await db
    .select({ id: s.workItem.id })
    .from(s.workItem)
    .where(eq(s.workItem.projectId, other.projectId));
  await assert.rejects(
    readWorkspace(db, f.ownerId, {
      organizationId: f.organizationId,
      workItemId: item!.id,
    }),
    DomainError,
  );
});
