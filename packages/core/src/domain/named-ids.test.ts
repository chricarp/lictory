import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import * as s from "@lictory/core/db/schema";
import { hiddenProject } from "@lictory/core/domain/hidden-project.test-helper";
import {
  childTables,
  projectTables,
  withoutHidden,
} from "@lictory/core/domain/named-ids";

// An id of a members-only project is one nobody ever had, to whoever is not
// in it (docs/internals/project-access.md#named-ids).

const adminUrl =
  process.env.SCHEMA_TEST_DATABASE_URL ??
  "postgresql://lictory:lictory@localhost:5432/postgres";
const databaseName = `lictory_named_ids_test_${crypto.randomUUID().replaceAll("-", "")}`;
const admin = postgres(adminUrl, { max: 1, onnotice: () => undefined });
const url = new URL(adminUrl);
url.pathname = `/${databaseName}`;
const client = postgres(url.toString(), { max: 4, onnotice: () => undefined });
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

// Tables whose rows have an id and concern something a project may hold, but
// need no line, and why.
const elsewhere: Record<string, string> = {
  // `entity_scope` says who gets them.
  agent: "shared row",
  code_repository: "shared row",
  code_pull_request: "shared row",
  code_issue: "shared row",
  // Read through a repository or pull request the person reads.
  code_branch: "of a repository",
  code_commit: "of a repository",
  code_review: "of a pull request",
  // Its `team_id` is Slack's.
  slack_installation: "of the organization",
  // Read with a condition of their own.
  connector: "connectorReadable",
  notification: "the person's own, read with rowReadable",
  audit_event: "listAuditLog",
  configuration_audit: "listAuditLog",
  // The person's own.
  access_token: "the person's own",
  agent_event_subscription: "the person's own",
  // No operation takes their id.
  capability_invocation: "never named",
  channel_member: "never named",
  channel_reaction: "never named",
  connector_call: "never named",
  model_call: "never named",
  usage_record: "never named",
};

void test("every table that holds something of a project is found by its ids", async () => {
  const listed = new Set<string>([
    ...projectTables,
    ...childTables.map(([table]) => table),
  ]);
  const held = new Set([
    ...[...listed].map((table) => `${table}_id`),
    ...childTables.map(([, column]) => column),
    ...["project_id", "agent_id", "agent_session_id", "repository_id"],
  ]);
  const tables = await client<{ name: string; columns: string[] }[]>`
    select table_name as name, array_agg(column_name::text) as columns
    from information_schema.columns
    where table_schema = 'public' group by 1 order by 1`;
  const missing = tables
    .filter(
      ({ name, columns }) =>
        !listed.has(name) &&
        !(name in elsewhere) &&
        columns.includes("id") &&
        columns.some((column) => held.has(column)),
    )
    .map(({ name }) => name);
  assert.deepEqual(missing, []);
  // And no exemption outlives its table.
  assert.deepEqual(
    Object.keys(elsewhere).filter(
      (name) => !tables.some((table) => table.name === name),
    ),
    [],
  );
});

void test("an id of a hidden project becomes one nobody had, for outsiders alone", async () => {
  const f = await hiddenProject(db);
  const input = {
    organizationId: f.organizationId,
    workItemId: f.ids.workItemId!,
    fields: { labelIds: [f.ids.labelId!], title: f.ids.labelId! },
    open: { id: f.open.itemId },
  };
  for (const userId of [f.olga, f.ben]) {
    const { input: asked, restore } = await withoutHidden(
      db,
      userId,
      f.organizationId,
      input,
    );
    assert.notEqual(asked.workItemId, input.workItemId);
    assert.notEqual(asked.fields.labelIds[0], input.fields.labelIds[0]);
    // Words are not ids, and an open item stays what it is.
    assert.equal(asked.fields.title, input.fields.title);
    assert.deepEqual(asked.open, input.open);
    assert.equal(asked.organizationId, input.organizationId);
    assert.equal(restore(asked.workItemId), input.workItemId);
  }
  assert.deepEqual(
    (await withoutHidden(db, f.cleo, f.organizationId, input)).input,
    input,
  );
  // A team's context names the team alone.
  const entryId = crypto.randomUUID();
  const versionId = crypto.randomUUID();
  await db.insert(s.intelligenceContextEntry).values({
    id: entryId,
    organizationId: f.organizationId,
    scope: "team",
    kind: "note",
    teamId: f.ids.teamId!,
    createdById: f.ada,
  });
  await db.insert(s.intelligenceContextVersion).values({
    id: versionId,
    organizationId: f.organizationId,
    entryId,
    number: 1,
    title: "Heliotrope team",
    content: "Words.",
    authorId: f.ada,
  });
  for (const id of [entryId, versionId])
    assert.notEqual(
      (await withoutHidden(db, f.ben, f.organizationId, { id })).input.id,
      id,
    );
  // Named by no operation, or in `elsewhere`.
  const apart = [
    "channelMemberId",
    "codeBranchId",
    // Sent for a pull request everyone reads.
    "codeMergeId",
    "connectorId",
    "usageRecordId",
  ];
  for (const [name, id] of Object.entries(f.ids))
    if (!apart.includes(name))
      assert.notEqual(
        (await withoutHidden(db, f.ben, f.organizationId, { id })).input.id,
        id,
        name,
      );
});
