import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { asc, sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  customType,
  date,
  doublePrecision,
  integer,
  jsonb,
  numeric,
  pgTable,
  real,
  text,
  timestamp,
} from "drizzle-orm/pg-core";
import { meteredDatabase } from "@lictory/core/benchmarks/metered-database";
import {
  compiledRead,
  compiledReads,
  readAll,
  readOne,
  typedSql,
} from "@lictory/core/db/compiled-reads";

// Compiled reads map rows back exactly as Drizzle would (`compiled-reads.ts`).
// A statement of several reads carries each row as JSON, which reproduces
// the driver's value only for some types: those are carried, the others are
// refused when the read is built, never mapped differently at run time.

const url =
  process.env.SCHEMA_TEST_DATABASE_URL ??
  "postgresql://lictory:lictory@localhost:5432/postgres";
// One connection: the probe table is temporary.
const metered = meteredDatabase(url, { max: 1 });
const db = metered.db;

const bytes = customType<{ data: Buffer; driverData: Buffer }>({
  dataType: () => "bytea",
});
const probe = pgTable("compiled_reads_probe", {
  id: text("id").notNull(),
  at: timestamp("at"),
  atZone: timestamp("at_zone", { withTimezone: true, mode: "string" }),
  day: date("day"),
  big: bigint("big", { mode: "number" }),
  amount: numeric("amount"),
  flag: boolean("flag"),
  count: integer("count"),
  data: jsonb("data"),
  tags: text("tags").array(),
  ratio: real("ratio"),
  share: doublePrecision("share"),
  blob: bytes("blob"),
});

before(async () => {
  await db.execute(sql`create temporary table compiled_reads_probe (
    id text not null, at timestamp, at_zone timestamptz, day date,
    big bigint, amount numeric, flag boolean, count integer, data jsonb,
    tags text[], ratio real, share double precision, blob bytea)`);
  await db.insert(probe).values([
    {
      id: "a",
      at: new Date("2026-12-16T10:11:12.345Z"),
      atZone: "2026-12-16 10:11:12.345678+00",
      day: "2026-12-16",
      big: 9_007_199_254_740,
      amount: "12.50",
      flag: true,
      count: 4,
      data: { nested: [1, "two", null], quote: 'a "b"' },
    },
    { id: "b" },
    { id: "c", flag: false, count: -1, data: [], amount: "0" },
  ]);
});
after(async () => {
  await metered.client.end();
});

// What every accepted kind reads as, with Drizzle and compiled.
const carried = compiledRead("test.carried", (q) =>
  q
    .select({
      id: probe.id,
      at: probe.at,
      atZone: probe.atZone,
      day: probe.day,
      big: probe.big,
      amount: probe.amount,
      flag: probe.flag,
      count: probe.count,
      data: probe.data,
      total: typedSql<string>("bigint", sql`count(*) over ()`),
      later: typedSql<string>(
        "timestamp with time zone",
        sql`${probe.atZone} + interval '1 day'`,
      ),
      label: typedSql<string | null>("text", sql`${probe.data} ->> 'quote'`),
    })
    .from(probe)
    .orderBy(asc(probe.id)),
);
const drizzleRows = () =>
  db
    .select({
      id: probe.id,
      at: probe.at,
      atZone: probe.atZone,
      day: probe.day,
      big: probe.big,
      amount: probe.amount,
      flag: probe.flag,
      count: probe.count,
      data: probe.data,
      total: typedSql<string>("bigint", sql`count(*) over ()`),
      later: typedSql<string>(
        "timestamp with time zone",
        sql`${probe.atZone} + interval '1 day'`,
      ),
      label: typedSql<string | null>("text", sql`${probe.data} ->> 'quote'`),
    })
    .from(probe)
    .orderBy(asc(probe.id));
const ids = compiledRead("test.ids", (q, p) =>
  q
    .select({ id: probe.id })
    .from(probe)
    .where(sql`${probe.id} <> ${p.skip}`)
    .orderBy(asc(probe.id)),
);

void test("a compiled read carries each accepted type as Drizzle reads it", async () => {
  const expected = await drizzleRows();
  // A count over the window is int8: the driver gives text, so does a
  // typed expression.
  assert.equal(expected[0]!.total, "3");
  assert.deepEqual(await readOne(db, carried, {}), expected);
  const [rows, others] = await readAll(db, [carried, ids], { skip: "b" });
  assert.deepEqual(rows, expected);
  assert.deepEqual(others, [{ id: "a" }, { id: "c" }]);
});

void test("a statement of several reads returns each read's rows as rows", async () => {
  metered.reset();
  const [rows, others] = await readAll(db, [carried, ids], { skip: "a" });
  const counts = metered.read();
  assert.equal(counts.statements, 1);
  // One row per row read, never one value holding a whole read: a large
  // read is as large as its rows, as it would be on its own.
  assert.equal(counts.rows, rows.length + others.length);
  assert.equal(counts.rows, 5);
});

void test("a compiled read refuses what JSON would carry differently", () => {
  const refused = {
    // The driver reads a NULL element of text[] as 'NULL'.
    array: (q) => q.select({ value: probe.tags }).from(probe),
    // NaN and the infinities are strings in JSON.
    real: (q) => q.select({ value: probe.ratio }).from(probe),
    double: (q) => q.select({ value: probe.share }).from(probe),
    binary: (q) => q.select({ value: probe.blob }).from(probe),
    // Untyped expressions: int8 would come back as a number.
    expression: (q) =>
      q.select({ value: sql<number>`count(*) over ()` }).from(probe),
    aliased: (q) =>
      q.select({ value: sql<number>`count(*)`.as("value") }).from(probe),
    mapped: (q) =>
      q.select({ value: sql`count(*)`.mapWith(Number) }).from(probe),
  } satisfies Record<string, Parameters<typeof compiledRead>[1]>;
  for (const [kind, build] of Object.entries(refused))
    assert.throws(
      () => compiledRead(`test.refused.${kind}`, build).compile(),
      /cannot carry|without a stated type/,
      kind,
    );
});

void test("every compiled read of the domain builds", async () => {
  await import("@lictory/core/domain/service");
  const domain = compiledReads.filter((read) => !read.name.startsWith("test."));
  assert.ok(domain.length > 50, `${domain.length} compiled reads`);
  for (const read of domain)
    assert.doesNotThrow(() => read.compile(), read.name);
});
