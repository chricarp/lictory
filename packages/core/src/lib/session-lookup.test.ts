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
import type * as Lookup from "@lictory/core/lib/session-lookup";

// The API's own session lookup answers what Better Auth's getSession
// answers, for every kind of cookie: valid, tampered, unknown, revoked,
// expired, due for a refresh, and an account deactivated (its sessions
// deleted). Nothing is cached, so each change shows on the next request.

const adminUrl =
  process.env.SCHEMA_TEST_DATABASE_URL ??
  "postgresql://lictory:lictory@localhost:5432/postgres";
const databaseName = `lictory_session_lookup_test_${crypto.randomUUID().replaceAll("-", "")}`;
const admin = postgres(adminUrl, { max: 1, onnotice: () => undefined });
const url = new URL(adminUrl);
url.pathname = `/${databaseName}`;
const client = postgres(url.toString(), { max: 2, onnotice: () => undefined });
const db = drizzle(client, { schema: s });
const secret = "test-only-session-lookup-secret-not-a-credential";
const cookieName = "better-auth.session_token";
let created = false;

type Modules = {
  auth: typeof Auth.auth;
  closeDatabase: typeof Db.closeDatabase;
  requestSession: typeof Lookup.requestSession;
  verifiedCookieToken: typeof Lookup.verifiedCookieToken;
  readWithoutParameters: typeof Lookup.readWithoutParameters;
  SessionReadError: typeof Lookup.SessionReadError;
};
let m: Modules;

before(async () => {
  await admin`CREATE DATABASE ${admin(databaseName)}`;
  created = true;
  await migrate(db, { migrationsFolder: "drizzle" });
  Object.assign(process.env, {
    DATABASE_URL: url.toString(),
    DATABASE_URL_UNPOOLED: url.toString(),
    PLATFORM_URL: "http://platform.test",
    BETTER_AUTH_SECRET: secret,
  });
  const [{ auth }, { closeDatabase }, lookup] = await Promise.all([
    import("@lictory/core/lib/auth"),
    import("@lictory/core/db"),
    import("@lictory/core/lib/session-lookup"),
  ]);
  m = {
    auth,
    closeDatabase,
    requestSession: lookup.requestSession,
    verifiedCookieToken: lookup.verifiedCookieToken,
    readWithoutParameters: lookup.readWithoutParameters,
    SessionReadError: lookup.SessionReadError,
  };
});
after(async () => {
  await m?.closeDatabase().catch(() => undefined);
  await client.end();
  if (created) await admin`DROP DATABASE ${admin(databaseName)} WITH (FORCE)`;
  await admin.end();
});

const day = 86_400_000;

async function person(expiresInMs = 7 * day, updatedAgoMs = 0) {
  const userId = crypto.randomUUID();
  await db.insert(s.user).values({
    id: userId,
    name: "Ada",
    email: `${userId}@example.test`,
    emailVerified: true,
  });
  const token = crypto.randomUUID().replaceAll("-", "");
  const now = Date.now();
  await db.insert(s.session).values({
    id: crypto.randomUUID(),
    token,
    userId,
    expiresAt: new Date(now + expiresInMs),
    createdAt: new Date(now - updatedAgoMs),
    updatedAt: new Date(now - updatedAgoMs),
  });
  const cookie = (await serializeSignedCookie(cookieName, token, secret)).split(
    ";",
  )[0]!;
  return { userId, token, headers: new Headers({ cookie }) };
}

async function both(headers: Headers) {
  const fast = await m.requestSession(headers);
  const reference = await m.auth.api.getSession({ headers });
  return { fast, reference };
}

void test("a valid session answers the same user and session as Better Auth", async () => {
  const { userId, headers } = await person();
  const { fast, reference } = await both(headers);
  assert.ok(fast && reference);
  assert.equal(fast.user.id, userId);
  assert.equal(fast.session.id, reference.session.id);
  assert.equal(fast.session.token, reference.session.token);
  assert.equal(
    fast.session.expiresAt.getTime(),
    reference.session.expiresAt.getTime(),
  );
  for (const [key, value] of Object.entries(reference.user))
    assert.deepEqual(
      (fast.user as Record<string, unknown>)[key],
      value,
      `user.${key}`,
    );
});

void test("a missing, unsigned, tampered or unknown cookie has no session", async () => {
  const { token } = await person();
  const cases = [
    new Headers(),
    new Headers({ cookie: "other=1" }),
    new Headers({ cookie: `${cookieName}=${token}` }),
    new Headers({
      cookie: (
        await serializeSignedCookie(
          cookieName,
          token,
          "another-secret-entirely",
        )
      ).split(";")[0]!,
    }),
    new Headers({
      cookie: (
        await serializeSignedCookie(cookieName, "unknown-token", secret)
      ).split(";")[0]!,
    }),
  ];
  for (const headers of cases) {
    const { fast, reference } = await both(headers);
    assert.equal(reference, null);
    assert.equal(fast, null);
  }
  // A signature in another alphabet is not the one Better Auth wrote.
  const signed = decodeURIComponent(
    (await serializeSignedCookie(cookieName, token, secret))
      .split(";")[0]!
      .slice(cookieName.length + 1),
  );
  const urlSafe = signed.replaceAll("+", "-").replaceAll("/", "_");
  if (urlSafe !== signed)
    assert.equal(
      m.verifiedCookieToken(
        `${cookieName}=${encodeURIComponent(urlSafe)}`,
        cookieName,
        secret,
      ),
      null,
    );
});

void test("revoking a session or deactivating its account ends it on the next request", async () => {
  const revoked = await person();
  assert.ok(await m.requestSession(revoked.headers));
  await db.delete(s.session).where(eq(s.session.token, revoked.token));
  assert.equal(await m.requestSession(revoked.headers), null);

  // Deactivation deletes the account's sessions (instance-admin.ts).
  const deactivated = await person();
  assert.ok(await m.requestSession(deactivated.headers));
  await db
    .update(s.user)
    .set({ deactivatedAt: new Date() })
    .where(eq(s.user.id, deactivated.userId));
  await db.delete(s.session).where(eq(s.session.userId, deactivated.userId));
  assert.equal(await m.requestSession(deactivated.headers), null);

  // A changed profile shows at once.
  const renamed = await person();
  await db
    .update(s.user)
    .set({ name: "Grace" })
    .where(eq(s.user.id, renamed.userId));
  assert.equal((await m.requestSession(renamed.headers))?.user.name, "Grace");
});

void test("an expired session is deleted and answers null, as Better Auth does", async () => {
  const { token, headers } = await person(-60_000);
  assert.equal(await m.requestSession(headers), null);
  const rows = await db
    .select()
    .from(s.session)
    .where(eq(s.session.token, token));
  assert.equal(rows.length, 0);
});

void test("a session past its refresh age is extended by Better Auth", async () => {
  // Default expiresIn 7 days, updateAge 1 day: 5 days left is due.
  const { token, headers } = await person(5 * day, 2 * day);
  const session = await m.requestSession(headers);
  assert.ok(session);
  const [row] = await db
    .select()
    .from(s.session)
    .where(eq(s.session.token, token));
  assert.ok(row!.expiresAt.getTime() > Date.now() + 6 * day);
});

void test("a failed read never carries the session token into its error", async () => {
  const driver = Object.assign(new Error("connect ECONNREFUSED"), {
    code: "ECONNREFUSED",
  });
  const failure = new Error(
    'Failed query: select "token" from "session" where "session"."token" = $1\nparams: secret-session-token,1',
    { cause: driver },
  );
  const thrown = await m
    .readWithoutParameters(() => Promise.reject(failure))
    .catch((error: unknown) => error);
  assert.ok(thrown instanceof m.SessionReadError);
  assert.equal(thrown.code, "ECONNREFUSED");
  assert.equal(thrown.cause, undefined);
  assert.doesNotMatch(
    `${thrown.message}\n${thrown.stack}`,
    /secret-session-token/,
  );
});

void test("the collaboration service's session reader names, signs and answers like Better Auth", async () => {
  const { sessionCookie, sessionReader } =
    await import("@lictory/core/lib/session-cookie");
  const { db: pool } = await import("@lictory/core/db");
  const { getCookies } = await import("better-auth/cookies");
  const ctx = await m.auth.$context;
  assert.deepEqual(sessionCookie(), {
    name: ctx.authCookies.sessionToken.name,
    secret: ctx.secret,
  });
  for (const origin of ["http://platform.test", "https://platform.test"])
    assert.equal(
      sessionCookie({ PLATFORM_URL: origin }).name,
      getCookies({ baseURL: origin }).sessionToken.name,
    );
  const read = sessionReader(pool);
  const valid = await person();
  const dueForRefresh = await person(day, 2 * day);
  const expired = await person(-60_000);
  for (const { headers } of [valid, dueForRefresh]) {
    const reference = await m.auth.api.getSession({ headers });
    assert.deepEqual(await read(headers), {
      session: { id: reference!.session.id, userId: reference!.user.id },
    });
  }
  assert.equal(await read(expired.headers), null);
  assert.equal(
    await read(new Headers({ cookie: `${cookieName}=${valid.token}` })),
    null,
  );
  await db.delete(s.session).where(eq(s.session.token, valid.token));
  assert.equal(await read(valid.headers), null);
  // A database failure is an error, never "signed out" (which the service
  // would keep for the socket and answer as no access), and its message
  // leaves the token out.
  const failing = sessionReader({
    execute: () =>
      Promise.reject(
        Object.assign(
          new Error(`Failed query: params: ${dueForRefresh.token}`),
          {
            code: "57P01",
          },
        ),
      ),
  } as never);
  await assert.rejects(failing(dueForRefresh.headers), (error: Error) => {
    assert.match(
      error.message,
      /could not be read from the database \(57P01\)/,
    );
    assert.ok(!error.message.includes(dueForRefresh.token));
    return true;
  });
});
