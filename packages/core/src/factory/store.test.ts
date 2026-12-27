import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import * as s from "@lictory/core/db/schema";
import {
  factoryWrite,
  retryableWrite,
  updateSession,
} from "@lictory/core/factory/store";

const adminUrl =
  process.env.SCHEMA_TEST_DATABASE_URL ??
  "postgresql://lictory:lictory@localhost:5432/postgres";
const databaseName = `lictory_factory_store_test_${crypto.randomUUID().replaceAll("-", "")}`;
const admin = postgres(adminUrl, { max: 1, onnotice: () => undefined });
const url = new URL(adminUrl);
url.pathname = `/${databaseName}`;
const client = postgres(url.toString(), { max: 1, onnotice: () => undefined });
const db = drizzle(client, { schema: s });
let created = false;

before(async () => {
  await admin`CREATE DATABASE ${admin(databaseName)}`;
  created = true;
  await migrate(db, { migrationsFolder: "drizzle" });
});
after(async () => {
  await client.end();
  if (created) await admin`DROP DATABASE ${admin(databaseName)} WITH (FORCE)`;
  await admin.end();
});

void test("updateSession writes only the session of the given organization", async () => {
  const userId = crypto.randomUUID();
  const organizationId = crypto.randomUUID();
  const otherOrganizationId = crypto.randomUUID();
  const agentId = crypto.randomUUID();
  const sessionId = crypto.randomUUID();

  await db.insert(s.user).values({
    id: userId,
    name: "Ada",
    email: `${userId}@example.test`,
  });
  await db.insert(s.organization).values([
    {
      id: organizationId,
      name: "Northwind",
      slug: organizationId,
      createdAt: new Date(),
    },
    {
      id: otherOrganizationId,
      name: "Contoso",
      slug: otherOrganizationId,
      createdAt: new Date(),
    },
  ]);
  await db.insert(s.agent).values({
    id: agentId,
    organizationId,
    handle: "forge",
    name: "Forge",
    ownerId: userId,
    kind: "hosted",
    createdById: userId,
  });
  await db.insert(s.agentSession).values({
    id: sessionId,
    organizationId,
    agentId,
    requestedById: userId,
    title: "Retry billing",
    prompt: "Retry billing",
  });

  await assert.rejects(
    () =>
      db.transaction((tx) =>
        updateSession(
          tx,
          { id: sessionId, organizationId: otherOrganizationId },
          { title: "Hijacked" },
        ),
      ),
    /No agent session/,
  );

  const [unchanged] = await db
    .select({ title: s.agentSession.title })
    .from(s.agentSession)
    .where(eq(s.agentSession.id, sessionId));
  assert.equal(unchanged?.title, "Retry billing");

  const updated = await db.transaction((tx) =>
    updateSession(
      tx,
      { id: sessionId, organizationId },
      { title: "Retry billing twice" },
    ),
  );
  assert.equal(updated.title, "Retry billing twice");
});

void test("only repeatable writes retry aborted transactions, at most twice", async () => {
  for (const [retry, code, expected] of [
    [true, "40P01", 3],
    [true, "40001", 3],
    [true, "23505", 1],
    [false, "40001", 1],
  ] as const) {
    let calls = 0;
    await assert.rejects(
      (retry ? retryableWrite : factoryWrite)(
        db,
        crypto.randomUUID(),
        async (tx) => {
          calls++;
          await tx.execute(
            sql.raw(
              `do $$ begin raise exception 'test' using errcode = '${code}'; end $$`,
            ),
          );
        },
      ),
    );
    assert.equal(calls, expected);
  }
});
