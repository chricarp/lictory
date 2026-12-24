import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { serializeSignedCookie } from "better-call";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import * as s from "@lictory/core/db/schema";
import type * as Db from "@lictory/core/db";
import type * as Auth from "@lictory/core/lib/auth";

// Deleting an account through Better Auth's own endpoint: the row stays, and
// the person is told it worked.

const adminUrl =
  process.env.SCHEMA_TEST_DATABASE_URL ??
  "postgresql://lictory:lictory@localhost:5432/postgres";
const databaseName = `lictory_auth_adapter_test_${crypto.randomUUID().replaceAll("-", "")}`;
const admin = postgres(adminUrl, { max: 1, onnotice: () => undefined });
const url = new URL(adminUrl);
url.pathname = `/${databaseName}`;
const client = postgres(url.toString(), { max: 2, onnotice: () => undefined });
const db = drizzle(client, { schema: s });
const secret = "test-only-auth-adapter-secret-not-a-credential";
const origin = "http://platform.test";
const password = "a-test-only-password";
let created = false;
let auth: typeof Auth.auth;
let closeDatabase: typeof Db.closeDatabase | undefined;

before(async () => {
  await admin`CREATE DATABASE ${admin(databaseName)}`;
  created = true;
  await migrate(db, { migrationsFolder: "drizzle" });
  Object.assign(process.env, {
    DATABASE_URL: url.toString(),
    DATABASE_URL_UNPOOLED: url.toString(),
    PLATFORM_URL: origin,
    BETTER_AUTH_SECRET: secret,
  });
  ({ auth } = await import("@lictory/core/lib/auth"));
  ({ closeDatabase } = await import("@lictory/core/db"));
});
after(async () => {
  await closeDatabase?.().catch(() => undefined);
  await client.end();
  if (created) await admin`DROP DATABASE ${admin(databaseName)} WITH (FORCE)`;
  await admin.end();
});

async function person() {
  const id = crypto.randomUUID();
  const email = `${id}@example.test`;
  const token = crypto.randomUUID().replaceAll("-", "");
  await db
    .insert(s.user)
    .values({ id, name: "Ada", email, emailVerified: true });
  await db.insert(s.account).values({
    id: crypto.randomUUID(),
    accountId: id,
    providerId: "credential",
    userId: id,
    password: await (await auth.$context).password.hash(password),
  });
  await db.insert(s.session).values({
    id: crypto.randomUUID(),
    token,
    userId: id,
    expiresAt: new Date(Date.now() + 86_400_000),
  });
  const signed = await serializeSignedCookie(
    "better-auth.session_token",
    token,
    secret,
  );
  return { id, email, cookie: signed.split(";")[0]! };
}

const deleteWith = (cookie: string, given: string) =>
  auth.handler(
    new Request(`${origin}/api/auth/delete-user`, {
      method: "POST",
      headers: { "content-type": "application/json", origin, cookie },
      body: JSON.stringify({ password: given }),
    }),
  );

const rowOf = async (id: string) =>
  (await db.select().from(s.user).where(eq(s.user.id, id)))[0];

void test("deleting an account answers success, signs out and keeps the row", async () => {
  const ada = await person();
  const response = await deleteWith(ada.cookie, password);
  assert.equal(response.status, 200, await response.clone().text());
  assert.match(
    response.headers.get("set-cookie") ?? "",
    /session_token=;[^,]*Max-Age=0/,
  );
  const row = await rowOf(ada.id);
  assert.ok(row?.deletedAt);
  assert.equal(row.name, "Ada");
  assert.notEqual(row.email, ada.email);
  assert.equal(
    await (await auth.$context).internalAdapter.findUserById(ada.id),
    null,
  );
});

void test("a wrong password deletes nothing", async () => {
  const ada = await person();
  const response = await deleteWith(ada.cookie, "not-the-password");
  assert.equal(response.status, 400);
  assert.equal((await rowOf(ada.id))?.deletedAt, null);
  assert.ok(await (await auth.$context).internalAdapter.findUserById(ada.id));
});
