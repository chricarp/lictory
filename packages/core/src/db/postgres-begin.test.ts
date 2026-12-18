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
  const sql = postgres(url, { max: 2 });
  try {
    // Hold one connection and warm the other. execute() dispatches each
    // query in order before any responses arrive. With one active query
    // and 99 waiting, BEGIN fills the driver's 100-entry sent queue.
    const held = await sql.reserve();
    try {
      await sql`select 1`;
      const work = Array.from({ length: 100 }, () => sql`select 1`.execute());
      await Promise.all([...work, sql.begin((tx) => tx`select 1`)]);
      await sql`insert into ${sql(table)} values (1)`;
    } finally {
      held.release();
    }
    const [row] = await watch<{ count: number }[]>`
      select count(*)::int as count from ${watch(table)}`;
    assert.equal(row?.count, 1);
  } finally {
    await sql.end({ timeout: 1 });
    await watch`drop table if exists ${watch(table)}`;
    await watch.end();
  }
});
