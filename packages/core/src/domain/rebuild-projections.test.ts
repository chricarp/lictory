import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { and, eq, isNull, sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import * as s from "@lictory/core/db/schema";
import { meteredDatabase } from "@lictory/core/benchmarks/metered-database";
import { writePathFixture } from "@lictory/core/benchmarks/write-path";
import {
  expectedProjectionChunks,
  rebuildProjections,
  writeOperations,
} from "@lictory/core/domain/projections";
import { projectionDrift } from "@lictory/core/domain/projection-reader.test-helper";

// The operator's rebuild (`rebuildProjections`) works a chunk of items at a
// time: no read holds more than its chunk's specifications, however large
// the organization, and the result is the same as comparing everything at
// once (the projection invariant, `projectionDrift`).

const adminUrl =
  process.env.SCHEMA_TEST_DATABASE_URL ??
  "postgresql://lictory:lictory@localhost:5432/postgres";
const databaseName = `lictory_rebuild_test_${crypto.randomUUID().replaceAll("-", "")}`;
const admin = postgres(adminUrl, { max: 1, onnotice: () => undefined });
const url = new URL(adminUrl);
url.pathname = `/${databaseName}`;
const metered = meteredDatabase(url.toString(), { max: 1, sizes: true });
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

const specificationBytes = 20_000;
const items = 30;
const chunkSize = 4;

void test("a rebuild reads and repairs a chunk of items at a time", async () => {
  const f = await writePathFixture(db, { members: 3, specificationBytes });
  await f.grow(items);
  // History on some items: discussions and replies, reviews with their
  // assignments, a pull request, a relation, a live claim.
  for (const name of [
    "createThread",
    "replyToThread",
    "requestReview",
    "decideReview",
    "createPullRequest",
    "addRelation",
    "claimItem",
  ])
    await f.sample(
      f.scenarios.find((scenario) => scenario.name === name)!,
      0,
      (execute) => execute().then(() => undefined),
    );
  assert.deepEqual(await projectionDrift(db, f.organizationId), []);

  // Damage: rows missing (a summary, an item's revision, a message), one
  // changed, one of an item that does not exist, one nothing expects.
  const stored = await db
    .select()
    .from(s.syncEntity)
    .where(eq(s.syncEntity.organizationId, f.organizationId));
  const one = (type: string) => stored.find((row) => row.type === type)!;
  const missing = [one("workItem"), one("revision"), one("message")];
  for (const row of missing)
    await db.delete(s.syncEntity).where(eq(s.syncEntity.key, row.key));
  const changed = one("readiness");
  await db
    .update(s.syncEntity)
    .set({ data: { ...(changed.data as object), checks: [] } })
    .where(eq(s.syncEntity.key, changed.key));
  const summary = one("workItem");
  const strays = [
    {
      ...one("activity"),
      key: `activity:${crypto.randomUUID()}`,
      workItemId: crypto.randomUUID(),
    },
    { ...summary, key: `workItem:${crypto.randomUUID()}` },
  ];
  await db.insert(s.syncEntity).values(strays);
  // And two rows filed under each other's item, the items in different
  // chunks: whichever chunk comes first, each row ends under its own item.
  const chunks: string[][] = [];
  await db.transaction(async (tx) => {
    for await (const chunk of expectedProjectionChunks(
      tx,
      f.organizationId,
      chunkSize,
    ))
      if (chunk.workItemIds.length) chunks.push(chunk.workItemIds);
  });
  assert.ok(chunks.length > 2);
  const rest = stored.filter(
    (row) => !missing.includes(row) && row.key !== changed.key,
  );
  const ofChunk = (ids: string[]) =>
    rest.find((row) => row.workItemId && ids.includes(row.workItemId))!;
  const [first, last] = [ofChunk(chunks[0]!), ofChunk(chunks.at(-1)!)];
  for (const [row, to] of [
    [first, last],
    [last, first],
  ] as const)
    await db
      .update(s.syncEntity)
      .set({ workItemId: to.workItemId })
      .where(eq(s.syncEntity.key, row.key));

  metered.reset();
  const repaired = await rebuildProjections(db, f.organizationId, {
    chunkSize,
  });
  // The moved row the earlier chunk expects is rewritten in place; the
  // other is deleted by the earlier chunk and written again by its own.
  assert.equal(repaired.upserted, missing.length + 1 + 2);
  assert.equal(repaired.deleted, strays.length + 1);
  assert.deepEqual(await projectionDrift(db, f.organizationId), []);

  // Nothing left to do, and no statement returned more than about a
  // chunk's specifications (the history and the current revision of each
  // item of the chunk), far less than the organization's.
  metered.reset();
  const again = await rebuildProjections(db, f.organizationId, { chunkSize });
  assert.deepEqual(
    { upserted: again.upserted, deleted: again.deleted },
    { upserted: 0, deleted: 0 },
  );
  const { largestResult } = metered.read();
  const organization = items * specificationBytes;
  const chunk = 2 * chunkSize * specificationBytes;
  assert.ok(
    largestResult < chunk * 1.5,
    `largest result ${largestResult} characters, ${chunk} for a chunk, ${organization} for the organization`,
  );
  // And the summaries are those of every item.
  const summaries = await db
    .select({ key: s.syncEntity.key })
    .from(s.syncEntity)
    .where(
      and(
        eq(s.syncEntity.organizationId, f.organizationId),
        eq(s.syncEntity.type, "workItem"),
        isNull(s.syncEntity.workItemId),
      ),
    );
  const workItems = await db
    .select({ id: s.workItem.id })
    .from(s.workItem)
    .where(eq(s.workItem.organizationId, f.organizationId));
  assert.ok(workItems.length >= items);
  assert.equal(summaries.length, workItems.length);
});

void test("an upsert that changes nothing writes nothing, and a key of another organization is refused", async () => {
  const f = await writePathFixture(db, { members: 2 });
  const other = await writePathFixture(db, { members: 2 });
  const [row] = await db
    .select()
    .from(s.syncEntity)
    .where(
      and(
        eq(s.syncEntity.organizationId, f.organizationId),
        eq(s.syncEntity.type, "project"),
      ),
    );
  // xmin moves with a new row version, xmax with a row lock (which a
  // skipped `on conflict do update` would still take).
  const version = async () =>
    (
      await db
        .select({
          xmin: sql<string>`xmin::text`,
          xmax: sql<string>`xmax::text`,
          at: s.syncEntity.updatedAt,
        })
        .from(s.syncEntity)
        .where(eq(s.syncEntity.key, row!.key))
    )[0];
  const before = await version();
  const upsert = (organizationId: string, data: object) =>
    db.transaction((tx) =>
      writeOperations(tx, organizationId, [
        {
          operation: "upsert",
          row: {
            key: row!.key,
            organizationId,
            projectId: row!.projectId!,
            workItemId: null,
            type: row!.type,
            // The same document, its keys in another order.
            data: Object.fromEntries(Object.entries(data).reverse()),
          },
        },
      ]),
    );
  await upsert(f.organizationId, row!.data);
  assert.deepEqual(await version(), before);
  await assert.rejects(
    upsert(other.organizationId, { ...row!.data, organizationId: "x" }),
    /already used by another organization/,
  );
  await assert.rejects(
    upsert(other.organizationId, row!.data),
    /already used by another organization/,
  );
  assert.deepEqual(await version(), before);
  await upsert(f.organizationId, { ...row!.data, name: "Renamed" });
  assert.notDeepEqual(await version(), before);
});
