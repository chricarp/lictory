import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import postgres from "postgres";
import type * as Realtime from "@lictory/core/domain/realtime";
import type * as Signals from "@lictory/core/factory/signals";

// The API's ephemeral signals (presence, inbox refetch, runner wake-ups)
// arrive over the process's one shared LISTEN connection.

const adminUrl =
  process.env.SCHEMA_TEST_DATABASE_URL ??
  "postgresql://lictory:lictory@localhost:5432/postgres";
const databaseName = `lictory_realtime_test_${crypto.randomUUID().replaceAll("-", "")}`;
const admin = postgres(adminUrl, { max: 1, onnotice: () => undefined });
const url = new URL(adminUrl);
url.pathname = `/${databaseName}`;
const client = postgres(url.toString(), { max: 1, onnotice: () => undefined });
let created = false;
let m: {
  realtime: typeof Realtime.realtime;
  waitForSignal: typeof Signals.waitForSignal;
};

before(async () => {
  await admin`CREATE DATABASE ${admin(databaseName)}`;
  created = true;
  Object.assign(process.env, {
    DATABASE_URL: url.toString(),
    DATABASE_URL_UNPOOLED: url.toString(),
  });
  const [{ realtime }, { waitForSignal }] = await Promise.all([
    import("@lictory/core/domain/realtime"),
    import("@lictory/core/factory/signals"),
  ]);
  m = { realtime, waitForSignal };
});
after(async () => {
  await m?.realtime.close();
  await client.end();
  if (created) await admin`DROP DATABASE ${admin(databaseName)} WITH (FORCE)`;
  await admin.end();
});

const until = async (check: () => boolean | Promise<boolean>) => {
  const deadline = Date.now() + 5_000;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error("Timed out waiting");
    await new Promise((r) => setTimeout(r, 10));
  }
};

void test("presence, inbox and runner signals share one LISTEN connection", async () => {
  const presence: unknown[] = [];
  const inbox: unknown[] = [];
  const stopPresence = await m.realtime.subscribePresence((e) =>
    presence.push(e),
  );
  const stopInbox = await m.realtime.subscribeNotifications((e) =>
    inbox.push(e),
  );
  const woken = m.waitForSignal(
    (signal) => signal.organizationId === "org",
    10_000,
  );
  const event = {
    organizationId: "org",
    workItemId: null,
    userId: "u",
    at: 1,
  };
  await client`select pg_notify('lictory_presence', ${JSON.stringify(event)})`;
  await client`select pg_notify('lictory_notification', ${JSON.stringify({ organizationId: "org", userIds: ["u"] })})`;
  await until(() => presence.length === 1 && inbox.length === 1);
  assert.deepEqual(presence, [event]);
  assert.deepEqual(inbox, [{ organizationId: "org", userIds: ["u"] }]);
  // The runner wake-up channel joins the same connection on first use.
  await until(async () => {
    await client`select pg_notify('lictory_factory', ${JSON.stringify({ organizationId: "org" })})`;
    return Promise.race([
      woken.then(() => true),
      new Promise<boolean>((r) => setTimeout(() => r(false), 50)),
    ]);
  });
  const [{ connections }] = await client<{ connections: number }[]>`
    select count(*)::int as connections from pg_stat_activity
     where datname = current_database() and pid <> pg_backend_pid()`;
  assert.equal(connections, 1);
  stopPresence();
  stopInbox();
});
