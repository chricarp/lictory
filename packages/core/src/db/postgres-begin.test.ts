import assert from "node:assert/strict";
import { test } from "node:test";
import postgres from "postgres";

// postgres.js 3.4.9 reserved a transaction's connection only when its BEGIN
// was written without backpressure and inside the pipeline limit (100
// queries in flight on the connection). Otherwise the BEGIN failed with
// UNSAFE_TRANSACTION and the connection went back to the pool inside the
// open transaction: autocommit queries that ran on it later were never
// committed. patches/postgres@3.4.9.patch reserves it once the BEGIN is
// written. A busy collaboration service hit this (two of 1,000 rooms).

const url =
  process.env.SCHEMA_TEST_DATABASE_URL ??
  "postgresql://lictory:lictory@localhost:5432/postgres";

void test("a transaction started behind a full pipeline keeps its connection, and later writes commit", async () => {
  const table = `begin_${crypto.randomUUID().replaceAll("-", "")}`;
  const watch = postgres(url, { max: 1, onnotice: () => undefined });
  await watch`create table ${watch(table)} (n int)`;
  const outcomes = { ok: 0, failed: [] as string[] };
  let writes = 0;
  try {
    // However many queries are in flight, some BEGIN lands exactly at the
    // limit on one of the two connections.
    for (let queued = 95; queued <= 210; queued++) {
      const sql = postgres(url, { max: 2, onnotice: () => undefined });
      try {
        await Promise.all([sql`select 1 as warm`, sql`select 2 as warm`]);
        const work: Promise<unknown>[] = [];
        for (let i = 0; i < queued; i++) work.push(sql`select ${i}::int as i`);
        work.push(
          sql
            .begin((tx) => tx`select 1`)
            .then(
              () => outcomes.ok++,
              (error: { code?: string }) =>
                outcomes.failed.push(error.code ?? "error"),
            ),
        );
        await Promise.all(work);
        await Promise.all([
          sql`insert into ${sql(table)} values (${queued})`,
          sql`insert into ${sql(table)} values (${queued})`,
        ]);
        writes += 2;
      } finally {
        await sql.end({ timeout: 1 });
      }
    }
    assert.deepEqual(outcomes.failed, []);
    const [row] = await watch<{ count: number }[]>`
      select count(*)::int as count from ${watch(table)}`;
    assert.equal(row?.count, writes);
  } finally {
    await watch`drop table if exists ${watch(table)}`;
    await watch.end();
  }
});
