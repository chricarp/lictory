import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import { zeroDrizzle } from "@rocicorp/zero/server/adapters/drizzle";
import * as s from "@lictory/core/db/schema";
import { PROTOCOL, type Command } from "@lictory/core/contracts/protocol";
import { seedOrganization } from "@lictory/core/domain/organization";
import { executeMutation } from "@lictory/core/domain/service";
import { queries } from "@lictory/zero/queries";
import { schema } from "@lictory/zero/schema";

// The `savedViews` synced query, compiled by Zero to SQL and run against a
// disposable database: what each person's subscription would contain. My
// own views and shared ones reach me; another person's personal view never
// does, nothing crosses organizations, and leaving removes the rows.

const adminUrl =
  process.env.SCHEMA_TEST_DATABASE_URL ??
  "postgresql://lictory:lictory@localhost:5432/postgres";
const databaseName = `lictory_saved_view_query_test_${crypto.randomUUID().replaceAll("-", "")}`;
const admin = postgres(adminUrl, { max: 1, onnotice: () => undefined });
const url = new URL(adminUrl);
url.pathname = `/${databaseName}`;
const client = postgres(url.toString(), { max: 4, onnotice: () => undefined });
const db = drizzle(client, { schema: s });
const zql = zeroDrizzle(schema, db);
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

async function subscribe(userID: string, organizationId: string) {
  const query = (
    queries.savedViews as {
      fn: (input: { args: unknown; ctx: { userID: string } }) => unknown;
    }
  ).fn({ args: { organizationId }, ctx: { userID } });
  const rows = (await zql.run(query as Parameters<typeof zql.run>[0])) as {
    name: string;
  }[];
  return rows.map((r) => r.name).sort();
}

async function user(name: string) {
  const id = crypto.randomUUID();
  await db.insert(s.user).values({ id, name, email: `${id}@example.test` });
  return id;
}

async function organization(members: [string, string][]) {
  const organizationId = crypto.randomUUID();
  await db.insert(s.organization).values({
    id: organizationId,
    name: "Workspace",
    slug: `org-${organizationId.slice(0, 8)}`,
    createdAt: new Date(),
  });
  for (const [userId, role] of members)
    await db.insert(s.member).values({
      id: crypto.randomUUID(),
      organizationId,
      userId,
      role,
      createdAt: new Date(),
    });
  await seedOrganization(db, organizationId);
  return organizationId;
}

void test("saved views reach their author, and shared ones every member", async () => {
  const [owner, bo, outsider] = await Promise.all(
    ["Owner", "Bo", "Outsider"].map(user),
  );
  const organizationId = await organization([
    [owner!, "owner"],
    [bo!, "member"],
  ]);
  const elsewhere = await organization([[outsider!, "owner"]]);
  const run = (actor: string, command: Command, org = organizationId) =>
    executeMutation(
      db,
      { userId: actor },
      {
        protocol: PROTOCOL,
        id: crypto.randomUUID(),
        organizationId: org,
        command,
      },
    );
  const projectId = crypto.randomUUID();
  await run(owner!, {
    type: "createProject",
    visibility: "organization",
    projectId,
    name: "Payments",
    key: "PAY",
  });
  const save = async (
    actor: string,
    name: string,
    project = projectId,
    org = organizationId,
  ) => {
    const viewId = crypto.randomUUID();
    await run(
      actor,
      { type: "saveView", viewId, projectId: project, name, query: "" },
      org,
    );
    return viewId;
  };
  const team = await save(owner!, "Team triage");
  await run(owner!, { type: "setViewShared", viewId: team, shared: true });
  await save(owner!, "Owner's own");
  await save(bo!, "Bo's own");
  const theirProject = crypto.randomUUID();
  await run(
    outsider!,
    {
      type: "createProject",
      visibility: "organization",
      projectId: theirProject,
      name: "Theirs",
      key: "THR",
    },
    elsewhere,
  );
  const theirs = await save(
    outsider!,
    "Theirs shared",
    theirProject,
    elsewhere,
  );
  await run(
    outsider!,
    { type: "setViewShared", viewId: theirs, shared: true },
    elsewhere,
  );

  assert.deepEqual(await subscribe(owner!, organizationId), [
    "Owner's own",
    "Team triage",
  ]);
  assert.deepEqual(await subscribe(bo!, organizationId), [
    "Bo's own",
    "Team triage",
  ]);
  // Arguments only narrow: naming another organization returns nothing.
  assert.deepEqual(await subscribe(outsider!, organizationId), []);
  assert.deepEqual(await subscribe(bo!, elsewhere), []);
  assert.deepEqual(await subscribe(outsider!, elsewhere), ["Theirs shared"]);

  // Leaving the organization removes every row, shared ones included.
  await db
    .delete(s.member)
    .where(
      and(
        eq(s.member.organizationId, organizationId),
        eq(s.member.userId, bo!),
      ),
    );
  assert.deepEqual(await subscribe(bo!, organizationId), []);
});
