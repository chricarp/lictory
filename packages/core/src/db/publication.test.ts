import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";

// Browsers receive exactly the tables in the `lictory_zero` publication.
// Adding one is a security decision: a raw domain table, a credential or a
// private setting in it reaches every synchronized client.

const published = new Set([
  "agent_session_event",
  "channel",
  "channel_external_link",
  "channel_member",
  "channel_message",
  "channel_mirror",
  "channel_promotion",
  "channel_reaction",
  "channel_thread_participant",
  "code_entity",
  // What only the readers of a members-only project are told about an entity
  // several projects share; read through that project.
  "entity_scope",
  "factory_entity",
  "member",
  // Who reads which project, for the queries' access checks. No query returns
  // them (docs/internals/project-access.md).
  "project",
  "project_member",
  // A saved view's name and list query string; the savedViews query
  // returns only the person's own views and shared ones (no secrets).
  "saved_view",
  "space_entity",
  "space_reader",
  "sync_entity",
]);

// Tables published with a column list: exactly these columns reach browsers.
const columns: Record<string, string[]> = {
  member: ["id", "organization_id", "user_id", "role"],
  project: ["id", "organization_id", "visibility"],
  project_member: ["organization_id", "project_id", "user_id"],
};

// Column names that never leave the server.
const secret =
  /token|secret|password|credential|private|api_?key|key_hash|signing|encryption|backup_code|salt|cookie/i;

const adminUrl =
  process.env.SCHEMA_TEST_DATABASE_URL ??
  "postgresql://lictory:lictory@localhost:5432/postgres";
const name = `lictory_publication_test_${crypto.randomUUID().replaceAll("-", "")}`;
const admin = postgres(adminUrl, { max: 1, onnotice: () => undefined });
const url = new URL(adminUrl);
url.pathname = `/${name}`;
const client = postgres(url.toString(), { max: 1, onnotice: () => undefined });
let created = false;
before(async () => {
  await admin`CREATE DATABASE ${admin(name)}`;
  created = true;
  await migrate(drizzle(client), { migrationsFolder: "drizzle" });
});
after(async () => {
  await client.end();
  if (created) await admin`DROP DATABASE ${admin(name)} WITH (FORCE)`;
  await admin.end();
});

const rows = () =>
  client<{ tablename: string; attnames: string[] }[]>`
    select tablename, attnames from pg_publication_tables
    where pubname = 'lictory_zero' order by tablename`;

void test("the Zero publication carries only the reviewed tables", async () => {
  const tables = (await rows()).map((row) => row.tablename);
  assert.deepEqual(
    tables.filter((table) => !published.has(table)),
    [],
    "These tables reached browsers. Publish a projection (sync_entity, space_entity, factory_entity, code_entity) instead of a raw domain table, or, after a security review, add the table to `published` here (docs/internals/synchronization.md).",
  );
  assert.deepEqual(
    [...published].filter((table) => !tables.includes(table)),
    [],
    "These tables left the publication: remove them from `published`.",
  );
});

void test("no published column holds a credential or private configuration", async () => {
  const leaks = (await rows()).flatMap((row) =>
    row.attnames
      .filter((column) => secret.test(column))
      .map((column) => `${row.tablename}.${column}`),
  );
  assert.deepEqual(
    leaks,
    [],
    "These columns reach browsers. Publish a column list without them (ALTER PUBLICATION lictory_zero SET TABLE t (cols)) or keep the table server-side.",
  );
});

void test("tables published with a column list publish exactly those columns", async () => {
  const published = Object.fromEntries(
    (await rows()).map((row) => [row.tablename, row.attnames]),
  );
  for (const [table, expected] of Object.entries(columns))
    assert.deepEqual(
      published[table],
      expected,
      `${table} publishes other columns than its reviewed list. Keep the column list in ALTER PUBLICATION lictory_zero, or update \`columns\` here after a security review.`,
    );
});
