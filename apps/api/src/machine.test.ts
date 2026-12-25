import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import * as s from "@lictory/core/db/schema";
import {
  claimResponse,
  enrollResponse,
  heartbeatResponse,
  inputsResponse,
  NODE_API,
} from "@lictory/machine-protocol/protocol";
import { defaults } from "@lictory/core/factory/task-limits";
import type * as Db from "@lictory/core/db";
import type * as App from "@lictory/api/app";
import type * as Registry from "@lictory/core/capabilities/registry";
import type * as Helper from "@lictory/core/factory/machines/machines.test-helper";
import type * as Sessions from "@lictory/core/factory/sessions";

// The machine protocol over HTTP, against the API app and a disposable
// database: enrollment, its own credential, long polls that end when
// something happens, bytes, and errors a machine understands.

const adminUrl =
  process.env.SCHEMA_TEST_DATABASE_URL ??
  "postgresql://lictory:lictory@localhost:5432/postgres";
const databaseName = `lictory_machine_api_test_${crypto.randomUUID().replaceAll("-", "")}`;
const admin = postgres(adminUrl, { max: 1, onnotice: () => undefined });
const url = new URL(adminUrl);
url.pathname = `/${databaseName}`;
const client = postgres(url.toString(), { max: 2, onnotice: () => undefined });
let created = false;

type Modules = {
  app: ReturnType<typeof App.createApp>;
  db: typeof Db.db;
  closeDatabase: typeof Db.closeDatabase;
  invoke: typeof Registry.invoke;
  helper: typeof Helper;
  sendSessionMessage: typeof Sessions.sendSessionMessage;
};
let m: Modules;
before(async () => {
  await admin`CREATE DATABASE ${admin(databaseName)}`;
  created = true;
  await migrate(drizzle(client, { schema: s }), {
    migrationsFolder: "drizzle",
  });
  Object.assign(process.env, {
    DATABASE_URL: url.toString(),
    DATABASE_URL_UNPOOLED: url.toString(),
    PLATFORM_URL: "http://platform.test",
    BETTER_AUTH_SECRET: "test-only-machine-secret-not-a-production-credential",
    DELIVERY_CREDENTIALS_KEY: "machine-test-key-0123456789abcdef",
    ZERO_MUTATE_API_KEY: "zero-test-key",
  });
  const [
    { createApp },
    { closeDatabase, db },
    { invoke },
    { sendSessionMessage },
    helper,
  ] = await Promise.all([
    import("@lictory/api/app"),
    import("@lictory/core/db"),
    import("@lictory/core/capabilities/registry"),
    import("@lictory/core/factory/sessions"),
    import("@lictory/core/factory/machines/machines.test-helper"),
  ]);
  m = {
    app: createApp(),
    db,
    closeDatabase,
    invoke,
    helper,
    sendSessionMessage,
  };
  helper.installCodeHost();
});
after(async () => {
  m?.helper.removeCodeHost();
  await m?.closeDatabase().catch(() => undefined);
  await client.end();
  if (created) await admin`DROP DATABASE ${admin(databaseName)} WITH (FORCE)`;
  await admin.end();
});

const post = async (
  path: string,
  body: unknown,
  credential?: string,
  headers: Record<string, string> = {},
) =>
  m.app.request(`${NODE_API}${path}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(credential && { Authorization: `Bearer ${credential}` }),
      ...headers,
    },
    body: Buffer.isBuffer(body) ? new Uint8Array(body) : JSON.stringify(body),
  });
const kindOf = async (response: Response) =>
  ((await response.json()) as { error: { kind: string } }).error.kind;

void test("a machine enrolls, waits for a session, hears people, hands over bytes and finishes", async () => {
  const { helper } = m;
  const world = await helper.addWorld(m.db);
  const { token } = (await m.invoke(
    helper.web(m.db, world.owner),
    "createRunnerRegistration",
    { organizationId: world.organizationId, personal: false },
  )) as { token: string };
  const enrolled = await post("/enroll", {
    token,
    name: "node-3",
    machine: helper.report(),
  });
  assert.equal(enrolled.status, 200);
  const { credential } = enrollResponse.parse(await enrolled.json());
  const again = await post("/enroll", {
    token,
    name: "again",
    machine: helper.report(),
  });
  assert.equal(again.status, 400);

  const beat = await post(
    "/heartbeat",
    { machine: helper.report(), attempts: [], lastError: null },
    credential,
  );
  assert.equal(heartbeatResponse.parse(await beat.json()).acceptsWork, true);

  // It asks before there is anything, and hears of the session at once.
  const waiting = post("/claim", { wait: 10, freeSlots: 1 }, credential);
  const began = Date.now();
  await new Promise((resolve) => setTimeout(resolve, 300));
  const session = await helper.start(m.db, world);
  const { assignment } = claimResponse.parse(await (await waiting).json());
  assert.equal(assignment?.job.id, session.id);
  assert.ok(Date.now() - began < 8_000);
  const { leaseToken } = assignment;
  const on = (action: string) => `/attempts/${assignment.attemptId}/${action}`;

  const begin = await post(
    on("start"),
    { leaseToken, baseSha: helper.sha(1) },
    credential,
  );
  assert.equal(begin.status, 200);

  // A steering message ends the long poll.
  const listening = post(
    on("inputs"),
    { leaseToken, after: assignment.inputCursor, wait: 10 },
    credential,
  );
  await new Promise((resolve) => setTimeout(resolve, 300));
  await m.sendSessionMessage(
    m.db,
    { userId: world.owner },
    {
      organizationId: world.organizationId,
      sessionId: session.id,
      text: "Use cents.",
    },
  );
  const { inputs } = inputsResponse.parse(await (await listening).json());
  assert.ok(inputs[0]?.kind === "message" && inputs[0].text === "Use cents.");

  // One line of JSON, then the bytes, whatever they are.
  const content = Buffer.from([0, 10, 255, 10, 1]);
  const about = (more: object) =>
    Buffer.from(`${JSON.stringify({ leaseToken, ...more })}\n`);
  const file = await post(
    on("files"),
    Buffer.concat([about({ name: "totals.bin" }), content]),
    credential,
  );
  assert.equal(file.status, 200);
  const { id } = (await file.json()) as { id: string };
  const read = await post(on("files/read"), { leaseToken, id }, credential);
  assert.equal(read.headers.get("content-type"), "application/octet-stream");
  assert.deepEqual(Buffer.from(await read.arrayBuffer()), content);
  const bare = await post(on("files"), content, credential);
  assert.equal(await kindOf(bare), "invalid");

  const git = await post(
    on("git-credential"),
    { leaseToken, purpose: "read" },
    credential,
  );
  assert.equal(git.headers.get("cache-control"), "no-store");
  assert.equal(((await git.json()) as { username: string }).username, "x");

  const done = await post(
    on("finish"),
    {
      leaseToken,
      outcome: "completed",
      summary: "Done.",
      error: null,
      pushed: null,
      lastSeq: 0,
      usage: null,
    },
    credential,
  );
  assert.equal(done.status, 200);
  const late = await post(
    on("events"),
    {
      leaseToken,
      events: [
        {
          seq: 1,
          type: "message",
          at: new Date().toISOString(),
          data: { itemId: "1", text: "Late" },
        },
      ],
    },
    credential,
  );
  assert.equal(late.status, 409);
  assert.equal(await kindOf(late), "lease_lost");
});

void test("one long poll finds the session behind many that wait", async () => {
  const { helper } = m;
  const world = await helper.addWorld(m.db);
  const { token } = (await m.invoke(
    helper.web(m.db, world.owner),
    "createRunnerRegistration",
    { organizationId: world.organizationId, personal: false },
  )) as { token: string };
  const enrolled = await post("/enroll", {
    token,
    name: "node-4",
    machine: helper.report(),
  });
  const { credential } = enrollResponse.parse(await enrolled.json());
  // More than one claim looks at, each with a reason of its own.
  await helper.startMany(m.db, world, 30, {
    way: "compare",
    taskLimits: defaults,
  });
  const next = await helper.start(m.db, world);
  const began = Date.now();
  const answer = await post("/claim", { wait: 25, freeSlots: 1 }, credential);
  const { assignment } = claimResponse.parse(await answer.json());
  assert.equal(assignment?.job.id, next.id);
  // Not only when it looks again by itself.
  assert.ok(Date.now() - began < 12_000);
});

void test("only a machine's own credential opens the protocol", async () => {
  const beat = {
    machine: m.helper.report(),
    attempts: [],
    lastError: null,
  };
  for (const credential of [undefined, "lmachine_guessed", "lrn_other"]) {
    const refused = await post("/heartbeat", beat, credential);
    assert.equal(refused.status, 401);
    assert.equal(await kindOf(refused), "unauthorized");
  }
  const world = await m.helper.addWorld(m.db);
  const { token } = (await m.invoke(
    m.helper.web(m.db, world.owner),
    "createRunnerRegistration",
    { organizationId: world.organizationId, personal: false },
  )) as { token: string };
  const { credential } = enrollResponse.parse(
    await (
      await post("/enroll", {
        token,
        name: "node-3",
        machine: m.helper.report(),
      })
    ).json(),
  );
  const odd = await post("/heartbeat", { machine: "?" }, credential);
  assert.equal(odd.status, 400);
  assert.equal(await kindOf(odd), "invalid");
});
