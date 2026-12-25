import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { after, before, beforeEach, test } from "node:test";
import { gzipSync } from "node:zlib";
import { and, eq, sql } from "drizzle-orm";
import * as s from "@lictory/core/db/schema";
import type { Database } from "@lictory/core/domain/service";
import { factoryWrite } from "@lictory/core/factory/store";
import { stopFactoryListener } from "@lictory/core/factory/signals";
import {
  recoverCalls,
  releaseHold,
  reserve,
} from "@lictory/core/gateway/budgets";
import {
  callsOf,
  closeGateway,
  gatewayTimes,
} from "@lictory/core/gateway/calls";
import { checkModelConnection } from "@lictory/core/gateway/connections";
import {
  addShop,
  openAttempt,
  openDatabase,
  recordsOf,
  SECRET,
  until,
  type Shop,
} from "@lictory/core/gateway/gateway.test-helper";
import { revokeModelAccess } from "@lictory/core/gateway/grant";
import {
  bodies,
  events,
  json,
  openProvider,
  sent,
  stream,
} from "@lictory/core/gateway/provider.test-helper";
import { google } from "@lictory/core/gateway/providers";
import {
  serveModels,
  type GatewayOperation,
} from "@lictory/core/gateway/serve";
import { upstreamTimes } from "@lictory/core/gateway/upstream";
import type { ModelWire } from "@lictory/machine-protocol/profiles";

// The model gateway in front of a provider that answers as it is told:
// streams pass unchanged and are counted, a key lives as long as its
// attempt, and the provider's key never comes out.

let database: Awaited<ReturnType<typeof openDatabase>>;
let provider: Awaited<ReturnType<typeof openProvider>>;
let db: Database;
let shop: Shop;
const checkMs = gatewayTimes.checkMs;
before(async () => {
  database = await openDatabase(process.env.SCHEMA_TEST_DATABASE_URL);
  db = database.db;
  provider = await openProvider(json(200, {}));
  // Tests have no process-wide database to listen on.
  gatewayTimes.checkMs = 50;
});
after(async () => {
  gatewayTimes.checkMs = checkMs;
  await closeGateway(db);
  await stopFactoryListener();
  await provider.close();
  await database.close();
});
beforeEach(async () => {
  shop = await addShop(db);
  provider.seen.length = 0;
});

const wires = [
  "anthropic-messages",
  "openai-responses",
  "openai-chat",
] as const;
const openAt = (
  wire: ModelWire = "anthropic-messages",
  over?: Parameters<typeof openAttempt>[4],
) => openAttempt(db, shop, provider.url, wire, over);
type At = Awaited<ReturnType<typeof openAt>>;
const call = (
  key: string,
  operation: GatewayOperation = "anthropic-messages",
  body: object | string | ReadableStream = {},
  init: { signal?: AbortSignal; headers?: Record<string, string> } = {},
) =>
  serveModels(
    db,
    new Request("https://lictory.example.test/api/machine/model/v1", {
      method: operation === "models" ? "GET" : "POST",
      signal: init.signal,
      headers: {
        ...(operation === "anthropic-messages"
          ? { "x-api-key": key }
          : { authorization: `Bearer ${key}` }),
        "content-type": "application/json",
        ...init.headers,
      },
      ...(operation !== "models" && {
        body:
          typeof body === "string" || body instanceof ReadableStream
            ? body
            : JSON.stringify({ model: "big", stream: true, ...body }),
        duplex: "half",
      }),
    }),
    operation,
  );
const recorded = (at: At, n: number) =>
  until(
    () => recordsOf(db, at.sessionId),
    (rows) => rows.length === n,
  );
const expire = (at: At) =>
  db
    .update(s.sessionAttempt)
    .set({ leaseExpiresAt: sql`clock_timestamp() - interval '1 second'` })
    .where(eq(s.sessionAttempt.id, at.attemptId));
const spent = {
  model: "big",
  source: "gateway",
  inputTokens: 1200,
  cachedInputTokens: 1000,
  outputTokens: 40,
  // 200 fresh at $3, 1000 cached at $0.30 and 40 out at $15 a million.
  costMicroUsd: 1500,
  estimated: false,
};
const pick = (row: object | undefined, like: object) =>
  Object.fromEntries(
    Object.keys(like).map((key) => [
      key,
      (row as Record<string, unknown> | undefined)?.[key],
    ]),
  );
const bytes = (value: Uint8Array | undefined) =>
  Buffer.from(value ?? []).toString();

for (const wire of wires) {
  // The answer up to its text, without what it used.
  const broken = (text = "Hello") => {
    const all = events[wire](text);
    return all.slice(
      0,
      all.findIndex((e) => JSON.stringify(e).includes(text)) + 1,
    );
  };

  void test(`${wire}: a stream passes unchanged, with the organization's key, and is counted`, async () => {
    provider.answer = stream(events[wire]());
    const at = await openAt(wire);
    const answer = await call(at.key, wire);
    assert.equal(answer.status, 200);
    assert.equal(await answer.text(), sent(events[wire]()));
    const [asked] = provider.seen;
    assert.ok(JSON.stringify(asked!.headers).includes(SECRET));
    assert.ok(!JSON.stringify(asked).includes(at.key));
    // Written down before the last byte.
    const rows = await recordsOf(db, at.sessionId);
    assert.equal(rows.length, 1);
    assert.deepEqual(pick(rows[0], spent), spent);
    const [day] = await db
      .select()
      .from(s.usageTotal)
      .where(eq(s.usageTotal.organizationId, shop.organizationId));
    const sums = { calls: 1, inputTokens: 1200, costMicroUsd: 1500 };
    assert.deepEqual(pick(day, sums), sums);
  });

  void test(`${wire}: an answer that is not streamed is counted`, async () => {
    provider.answer = json(200, bodies[wire]);
    const at = await openAt(wire);
    const answer = await call(at.key, wire, { stream: false });
    assert.deepEqual(await answer.json(), bodies[wire]);
    const [row] = await recordsOf(db, at.sessionId);
    assert.deepEqual(pick(row, spent), spent);
  });

  void test(`${wire}: each event is handed over as it comes`, async () => {
    let release = () => undefined as void;
    provider.answer = async (_, response) => {
      response.writeHead(200, { "content-type": "text/event-stream" });
      response.write('data: {"first":true}\n\n');
      await new Promise<void>((resolve) => (release = resolve));
      response.end("data: [DONE]\n\n");
    };
    const at = await openAt(wire);
    const reader = (await call(at.key, wire)).body!.getReader();
    // The provider says nothing more until this arrived.
    assert.match(bytes((await reader.read()).value), /first/);
    release();
    assert.match(bytes((await reader.read()).value), /\[DONE\]/);
    assert.equal((await reader.read()).done, true);
  });

  void test(`${wire}: when the agent stops listening the provider's work ends and is estimated`, async () => {
    provider.answer = stream(broken("a".repeat(400)), { end: "hang" });
    const at = await openAt(wire);
    const abort = new AbortController();
    const answer = await call(at.key, wire, {}, { signal: abort.signal });
    const reader = answer.body!.getReader();
    let text = "";
    while (!text.includes("aaaa")) text += bytes((await reader.read()).value);
    abort.abort();
    await provider.seen[0]!.closed;
    const [row] = await recorded(at, 1);
    assert.equal(row!.estimated, true);
    assert.ok(row!.outputTokens >= 100);
    assert.ok(row!.inputTokens > 0);
  });

  void test(`${wire}: a stream the provider breaks off breaks off here too`, async () => {
    provider.answer = stream(broken(), { end: "cut" });
    const at = await openAt(wire);
    await assert.rejects((await call(at.key, wire)).text());
    assert.equal((await recordsOf(db, at.sessionId))[0]?.estimated, true);
  });

  void test(`${wire}: the provider's own error goes through without the key, and costs nothing`, async () => {
    const said = {
      type: "error",
      error: { type: "overloaded_error", message: `Busy (${SECRET})` },
    };
    provider.answer = json(529, said, {
      "retry-after": "7",
      "set-cookie": "a=b",
    });
    const at = await openAt(wire);
    const answer = await call(at.key, wire);
    assert.deepEqual(
      [answer.status, answer.headers.get("retry-after")],
      [529, "7"],
    );
    assert.equal(answer.headers.get("set-cookie"), null);
    const text = await answer.text();
    assert.match(text, /overloaded_error/);
    assert.ok(!text.includes(SECRET));
    assert.deepEqual(await recordsOf(db, at.sessionId), []);
  });

  void test(`${wire}: a stream dies with its attempt's access`, async () => {
    provider.answer = stream(events[wire]().slice(0, 1), { end: "hang" });
    const at = await openAt(wire);
    const rest = (await call(at.key, wire)).text();
    await factoryWrite(db, shop.organizationId, (tx) =>
      revokeModelAccess(tx, at.attemptId),
    );
    await assert.rejects(rest);
    await provider.seen[0]!.closed;
    assert.equal((await call(at.key, wire)).status, 401);
    assert.equal((await recorded(at, 1))[0]!.estimated, true);
  });
}

// ------------------------------------------------------------------- keys

void test("a key is known by its hash only, and opens nothing once its attempt ended", async () => {
  provider.answer = json(200, bodies["anthropic-messages"]);
  const at = await openAt();
  const stored = await db
    .select()
    .from(s.gatewayKey)
    .where(eq(s.gatewayKey.attemptId, at.attemptId));
  assert.equal(stored.length, 1);
  assert.ok(!JSON.stringify(stored).includes(at.key));
  await (await call(at.key)).text();
  await db
    .update(s.sessionAttempt)
    .set({ state: "completed", endedAt: new Date() })
    .where(eq(s.sessionAttempt.id, at.attemptId));
  assert.equal((await call(at.key)).status, 401);
});

void test("a key stops with the lease, also while the call waits for its first byte", async () => {
  provider.answer = () => undefined;
  const at = await openAt();
  const waiting = call(at.key);
  await until(
    () => provider.seen.length,
    (n) => n === 1,
  );
  await expire(at);
  assert.equal((await waiting).status, 401);
  await provider.seen[0]!.closed;
});

void test("a key stops with the deadline, unless the clock stands still", async () => {
  provider.answer = json(200, bodies["anthropic-messages"]);
  const at = await openAt();
  const set = (values: Partial<typeof s.sessionAttempt.$inferInsert>) =>
    db
      .update(s.sessionAttempt)
      .set(values)
      .where(eq(s.sessionAttempt.id, at.attemptId));
  await set({ deadline: new Date(Date.now() - 1000) });
  assert.equal((await call(at.key)).status, 401);
  await set({ clockStoppedAt: new Date(Date.now() - 2000) });
  assert.equal((await call(at.key)).status, 200);
  await set({ stopping: true });
  assert.equal((await call(at.key)).status, 401);
});

void test("an attempt that expires during its upload or its budget wait starts no call", async () => {
  provider.answer = json(200, bodies["anthropic-messages"]);
  const inFlight = (at: At) =>
    until(
      () => callsOf(db).count(at.attemptId),
      (n) => n === 1,
    );
  const uploading = await openAt();
  let finish = () => undefined as void;
  const upload = call(
    uploading.key,
    "anthropic-messages",
    new ReadableStream({
      start(controller) {
        controller.enqueue(Buffer.from('{"model":'));
        finish = () => {
          controller.enqueue(Buffer.from('"big"}'));
          controller.close();
        };
      },
    }),
  );
  await inFlight(uploading);
  await expire(uploading);
  finish();
  assert.equal((await upload).status, 401);

  const waitingFor = await openAt();
  await db.insert(s.budget).values({
    id: crypto.randomUUID(),
    organizationId: shop.organizationId,
    period: "day",
    limitTokens: 10,
    createdById: shop.owner,
  });
  const other = {
    id: crypto.randomUUID(),
    organizationId: shop.organizationId,
    projectId: shop.projectId,
    agentId: waitingFor.agent.id,
    sessionId: waitingFor.sessionId,
    attemptId: waitingFor.attemptId,
    connectionId: waitingFor.connectionId,
    model: "big",
    inputTokens: 0,
  };
  await reserve(db, other, { tokens: 100, microUsd: 0 });
  const waiting = call(waitingFor.key);
  await inFlight(waitingFor);
  await expire(waitingFor);
  await releaseHold(db, other.id);
  assert.equal((await waiting).status, 401);
  assert.equal(provider.seen.length, 0);
});

void test("a connection that is turned off, removed or whose owner left ends its calls", async () => {
  const connection = (id: string) => eq(s.modelConnection.id, id);
  for (const end of [
    (at: At) =>
      db
        .update(s.modelConnection)
        .set({ enabled: false })
        .where(connection(at.connectionId)),
    (at: At) =>
      db
        .update(s.modelConnection)
        .set({ removedAt: new Date(), secret: null })
        .where(connection(at.connectionId)),
    (at: At) =>
      db
        .update(s.modelConnection)
        .set({ ownerId: at.agent.ownerId })
        .where(connection(at.connectionId))
        .then(() => db.delete(s.member).where(eq(s.member.userId, shop.owner))),
  ]) {
    provider.answer = stream(events["openai-chat"]().slice(0, 1), {
      end: "hang",
    });
    const at = await openAt("openai-chat");
    const rest = (await call(at.key, "openai-chat")).text();
    await end(at);
    await assert.rejects(rest);
    assert.equal((await call(at.key, "openai-chat")).status, 401);
  }
});

void test("a made up key opens nothing", async () => {
  for (const key of ["", "lictorymodel_nope", "lict_runner_token"])
    for (const operation of ["anthropic-messages", "models"] as const)
      assert.equal((await call(key, operation)).status, 401);
  assert.deepEqual(provider.seen, []);
});

void test("a key reaches only the models of its agent, however the request names them", async () => {
  provider.answer = json(200, bodies["openai-chat"]);
  const at = await openAt("openai-chat");
  const listed = (await (await call(at.key, "models")).json()) as {
    data: { id: string }[];
  };
  assert.deepEqual(
    listed.data.map((m) => m.id),
    ["big"],
  );
  assert.equal(
    (await call(at.key, "openai-chat", { stream: false })).status,
    200,
  );
  provider.seen.length = 0;
  for (const body of [
    { model: "other" },
    { models: ["big", "other"] },
    { fallbacks: [{ model: "other" }] },
    { tools: [{ type: "advisor_20260301", model: "other" }] },
    '{"model":"big","model":"other"}',
    '{"model":"big","\\u006dodel":"other"}',
    '{"model":"big","Model":"other"}',
    '{"model":"big"} {"model":"other"}',
    '[{"model":"big"}]',
    "",
    "{",
  ]) {
    const { status } = await call(at.key, "openai-chat", body);
    assert.ok([400, 404].includes(status), JSON.stringify(body));
  }
  // Nor a protocol its connection does not speak.
  assert.equal((await call(at.key)).status, 404);
  assert.deepEqual(provider.seen, []);
});

void test("a new provider key serves the next call of a running attempt", async () => {
  provider.answer = json(200, bodies["anthropic-messages"]);
  const at = await openAt();
  const { encryptSecret } = await import("@lictory/core/gateway/providers");
  await db
    .update(s.modelConnection)
    .set({
      secret: encryptSecret(
        { id: at.connectionId, organizationId: shop.organizationId },
        "sk-rotated",
      ),
    })
    .where(eq(s.modelConnection.id, at.connectionId));
  await (await call(at.key)).text();
  assert.equal(provider.seen[0]!.headers["x-api-key"], "sk-rotated");
});

// --------------------------------------------------------------- requests

void test("a caller's own keys and headers stay out, the protocol's go through", async () => {
  provider.answer = json(200, bodies["anthropic-messages"]);
  const at = await openAt();
  await call(
    at.key,
    "anthropic-messages",
    { stream: false },
    {
      headers: {
        "anthropic-version": "2023-06-01",
        "anthropic-beta": "new-thing",
        cookie: "session=1",
        "x-forwarded-for": "10.0.0.1",
        "anthropic-workspace-id": "wrkspc_other",
      },
    },
  );
  const { headers } = provider.seen[0]!;
  assert.equal(headers["x-api-key"], SECRET);
  assert.equal(headers["anthropic-version"], "2023-06-01");
  assert.equal(headers["anthropic-beta"], "new-thing");
  for (const name of [
    "cookie",
    "x-forwarded-for",
    "authorization",
    "anthropic-workspace-id",
  ])
    assert.equal(headers[name], undefined, name);
});

void test("counting tokens is not a call that costs", async () => {
  provider.answer = json(200, { input_tokens: 12 });
  const at = await openAt();
  const answer = await call(at.key, "count_tokens", { messages: [] });
  assert.deepEqual(await answer.json(), { input_tokens: 12 });
  assert.equal(provider.seen[0]!.path, "/v1/messages/count_tokens");
  assert.deepEqual(await recordsOf(db, at.sessionId), []);
});

void test("a chat stream is asked for its usage, unless its server refuses that", async () => {
  provider.answer = (seen, response) =>
    "stream_options" in seen.body
      ? json(400, { error: { message: "Unknown field: stream_options" } })(
          seen,
          response,
        )
      : stream(events["openai-chat"]().toSpliced(2, 1))(seen, response);
  const at = await openAt("openai-chat");
  for (let i = 0; i < 2; i++) {
    const answer = await call(at.key, "openai-chat");
    assert.equal(answer.status, 200);
    await answer.text();
  }
  assert.deepEqual(
    provider.seen.map((x) => "stream_options" in x.body),
    [true, false, false],
  );
  assert.deepEqual(
    (await recorded(at, 2)).map((r) => r.estimated),
    [true, true],
  );
});

void test("a slow reader slows the provider down instead of filling memory", async () => {
  let written = 0;
  provider.answer = async (seen, response) => {
    response.writeHead(200, { "content-type": "text/event-stream" });
    const block = `data: ${"x".repeat(64 * 1024)}\n\n`;
    for (let i = 0; i < 2000 && !response.destroyed; i++) {
      written += block.length;
      if (!response.write(block))
        await Promise.race([
          new Promise((resolve) => response.once("drain", resolve)),
          seen.closed,
        ]);
    }
    response.end();
  };
  const at = await openAt("openai-chat");
  const reader = (await call(at.key, "openai-chat")).body!.getReader();
  await reader.read();
  await new Promise((resolve) => setTimeout(resolve, 700));
  // Of 128 MB only what the sockets between them hold.
  assert.ok(written < 24 * 1024 * 1024, String(written));
  await reader.cancel();
  await provider.seen[0]!.closed;
});

void test("a provider that redirects, refuses, is silent or gone is an error the agent can read", async () => {
  const at = await openAt();
  provider.answer = json(302, "", { location: "http://169.254.169.254/" });
  assert.equal((await call(at.key)).status, 502);
  provider.answer = json(401, {
    error: { message: `Bad key ${SECRET.slice(0, 12)}` },
  });
  const refused = await call(at.key);
  assert.equal(refused.status, 401);
  assert.ok(!(await refused.text()).includes(SECRET.slice(0, 12)));
  const [row] = await db
    .select()
    .from(s.modelConnection)
    .where(eq(s.modelConnection.id, at.connectionId));
  assert.match(row!.problem!, /refused/);
  const silence = upstreamTimes.silenceMs;
  upstreamTimes.silenceMs = 100;
  try {
    provider.answer = () => undefined;
    assert.equal((await call(at.key)).status, 502);
  } finally {
    upstreamTimes.silenceMs = silence;
  }
  // It had the whole request, so it may have worked on it.
  assert.equal((await recordsOf(db, at.sessionId)).length, 1);
  await db
    .update(s.modelConnection)
    .set({ baseUrl: "http://127.0.0.1:1" })
    .where(eq(s.modelConnection.id, at.connectionId));
  const gone = await call(at.key);
  assert.equal(gone.status, 502);
  const body = (await gone.json()) as { type: string; error: { type: string } };
  assert.deepEqual([body.type, body.error.type], ["error", "api_error"]);
  // Nothing left this process, so nothing was used.
  assert.equal((await recordsOf(db, at.sessionId)).length, 1);
});

void test("a private address is refused when the installation does not allow it", async () => {
  provider.answer = json(200, bodies["anthropic-messages"]);
  const at = await openAt();
  process.env.MODELS_ALLOW_PRIVATE_NETWORKS = "false";
  try {
    const answer = await call(at.key);
    assert.equal(answer.status, 502);
    assert.match(await answer.text(), /not a public internet address/);
    // Also when a name leads there.
    await db
      .update(s.modelConnection)
      .set({ baseUrl: provider.url.replace("127.0.0.1", "localhost") })
      .where(eq(s.modelConnection.id, at.connectionId));
    const named = await call(at.key);
    assert.equal(named.status, 502);
    assert.match(await named.text(), /not a public internet address/);
  } finally {
    process.env.MODELS_ALLOW_PRIVATE_NETWORKS = "true";
  }
  assert.deepEqual(provider.seen, []);
});

void test("an unknown price or tier makes the cost unknown, never zero", async () => {
  provider.answer = json(200, bodies["openai-chat"]);
  const unpriced = await openAt("openai-chat", { model: "other" });
  await (
    await call(unpriced.key, "openai-chat", { model: "other", stream: false })
  ).text();
  assert.equal((await recorded(unpriced, 1))[0]!.costMicroUsd, null);
  const premium = await openAt("openai-chat");
  await (
    await call(premium.key, "openai-chat", {
      stream: false,
      service_tier: "priority",
    })
  ).text();
  assert.equal((await recorded(premium, 1))[0]!.costMicroUsd, null);
});

void test("a request sent on a reused connection is never repeated on a lost response", async () => {
  const local = await openProvider(json(200, bodies["anthropic-messages"]));
  try {
    const at = await openAttempt(db, shop, local.url);
    await (await call(at.key)).text();
    local.answer = (_, response) => response.destroy();
    assert.equal((await call(at.key)).status, 502);
    assert.equal(local.seen.length, 2);
    assert.equal((await recordsOf(db, at.sessionId)).length, 2);
  } finally {
    await local.close();
  }
});

void test("compressed replies are read even when the provider ignores what was asked", async () => {
  const at = await openAt("openai-chat");
  provider.answer = (_, response) =>
    response
      .writeHead(200, {
        "content-type": "text/event-stream",
        "content-encoding": "gzip",
      })
      .end(gzipSync(sent(events["openai-chat"]())));
  assert.match(await (await call(at.key, "openai-chat")).text(), /Hello/);
  assert.deepEqual(pick((await recordsOf(db, at.sessionId))[0], spent), spent);
});

// ---------------------------------------------------------------- secrets

void test("the provider's key never comes back, in headers, JSON or across chunks", async () => {
  const at = await openAt();
  provider.answer = json(
    400,
    JSON.stringify({ error: { message: SECRET } }).replace("sk-", "\\u0073k-"),
    { "x-request-id": SECRET },
  );
  const refused = await call(at.key);
  assert.ok(
    !JSON.stringify([
      Object.fromEntries(refused.headers),
      await refused.json(),
    ]).includes(SECRET),
  );
  provider.answer = async (_, response) => {
    response.writeHead(200, { "content-type": "text/event-stream" });
    response.write(
      `data: {"type":"error","error":{"message":"${SECRET.slice(0, 12)}`,
    );
    await new Promise((resolve) => setTimeout(resolve, 30));
    response.end(`${SECRET.slice(12)}"}}\n\n`);
  };
  const text = await (await call(at.key)).text();
  assert.match(text, /\*\*\*/);
  assert.ok(!text.includes(SECRET));
});

void test("Vertex gets a Google token, asked for once, never the key itself", async () => {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const secret = JSON.stringify({
    client_email: "agents@example.iam.gserviceaccount.com",
    private_key: privateKey.export({ type: "pkcs8", format: "pem" }),
    token_uri: "https://attacker.example",
  });
  const official = { ...google };
  Object.assign(google, {
    tokenUrl: `${provider.url}/token`,
    network: "private",
  });
  try {
    provider.answer = (seen, response) =>
      (seen.path === "/token"
        ? json(200, { access_token: "ya29.token", expires_in: 3600 })
        : json(200, bodies["openai-chat"]))(seen, response);
    const at = await openAt("openai-chat", {
      connection: {
        provider: "vertex",
        secret,
        baseUrl: `${provider.url}/v1/endpoints/openapi`,
      },
    });
    await Promise.all(
      [1, 2].map(async () =>
        (await call(at.key, "openai-chat", { stream: false })).text(),
      ),
    );
    assert.deepEqual(provider.seen.map((x) => x.path).toSorted(), [
      "/token",
      "/v1/endpoints/openapi/chat/completions",
      "/v1/endpoints/openapi/chat/completions",
    ]);
    for (const asked of provider.seen.filter((x) => x.path !== "/token"))
      assert.equal(asked.headers.authorization, "Bearer ya29.token");
    provider.answer = json(403, { error: { message: "refused ya29.token" } });
    const view = await checkModelConnection(db, shop.owner, {
      organizationId: shop.organizationId,
      connectionId: at.connectionId,
    });
    assert.match(view.problem!, /refused/);
    assert.ok(!view.problem!.includes("ya29.token"));
  } finally {
    Object.assign(google, official);
  }
});

void test("each provider is asked at its own address, with its own header", async () => {
  for (const [name, wire, path, header] of [
    ["azure", "openai-responses", "/openai/v1/responses", "api-key"],
    ["azure", "anthropic-messages", "/anthropic/v1/messages", "x-api-key"],
    ["bedrock", "anthropic-messages", "/anthropic/v1/messages", "x-api-key"],
    ["bedrock", "openai-chat", "/v1/chat/completions", "authorization"],
    ["openrouter", "openai-chat", "/api/v1/chat/completions", "authorization"],
    ["openrouter", "anthropic-messages", "/api/v1/messages", "authorization"],
  ] as const) {
    provider.answer = json(200, bodies[wire]);
    provider.seen.length = 0;
    const at = await openAt(wire, {
      connection: {
        provider: name,
        baseUrl:
          name === "openrouter" ? `${provider.url}/api/v1` : provider.url,
      },
    });
    await (await call(at.key, wire, { stream: false })).text();
    assert.equal(provider.seen[0]!.path, path);
    assert.ok(String(provider.seen[0]!.headers[header]).includes(SECRET));
  }
});

// -------------------------------------------------------- what is recorded

void test("what a call used is written down when the client sees its last event, before the end", async () => {
  const at = await openAt("openai-responses");
  provider.answer = stream(events["openai-responses"](), { end: "hang" });
  const reader = (await call(at.key, "openai-responses")).body!.getReader();
  let text = "";
  while (!text.includes("response.completed"))
    text += bytes((await reader.read()).value);
  assert.deepEqual(pick((await recordsOf(db, at.sessionId))[0], spent), spent);
  await reader.cancel();
});

void test("a stopping server lets answers finish, then writes down the calls it cuts off", async () => {
  provider.answer = stream(events["anthropic-messages"](), { everyMs: 25 });
  const finishing = await openAt();
  const whole = (await call(finishing.key)).text();
  await closeGateway(db, 2000);
  assert.match(await whole, /Hello/);
  assert.equal((await recordsOf(db, finishing.sessionId))[0]!.estimated, false);
  provider.answer = stream(events["anthropic-messages"]().slice(0, 2), {
    end: "hang",
  });
  const cut = await openAt();
  const rest = (await call(cut.key)).text().catch(() => "cut");
  await closeGateway(db);
  assert.equal((await recordsOf(db, cut.sessionId))[0]!.estimated, true);
  assert.equal(await rest, "cut");
  assert.deepEqual(await db.select().from(s.modelCall), []);
});

void test("a stopping server keeps a new call until the others are done, then has it sent again", async () => {
  provider.answer = stream(events["anthropic-messages"](), { everyMs: 25 });
  const at = await openAt();
  const order: string[] = [];
  const first = (await call(at.key))
    .text()
    .then((text) => order.push(text.includes("Hello") ? "whole" : "cut"));
  const closing = closeGateway(db, 5000);
  const leaving = new AbortController();
  const gone = call(at.key, undefined, {}, { signal: leaving.signal });
  const late = call(at.key).then((answer) => {
    order.push("late");
    return answer;
  });
  leaving.abort();
  assert.equal((await gone).status, 503);
  const answer = await late;
  await Promise.all([first, closing]);
  assert.deepEqual(order, ["whole", "late"]);
  assert.deepEqual(
    [
      answer.status,
      answer.headers.get("retry-after"),
      answer.headers.get("x-should-retry"),
    ],
    [503, "1", "true"],
  );
  assert.equal(provider.seen.length, 1);
  assert.equal(await troubleOf(at), null);

  // One that the provider had not begun to answer is sent again as well.
  provider.answer = () => undefined;
  const silent = call(at.key);
  await until(
    () => Promise.resolve(provider.seen),
    (seen) => seen.length === 2,
  );
  await closeGateway(db);
  assert.equal((await silent).status, 503);
});

void test("a server that died leaves an estimate, once across workers and late settlement", async () => {
  provider.answer = stream([], { end: "hang" });
  const at = await openAt();
  const rest = (await call(at.key)).text().catch(() => "cut");
  await db
    .update(s.modelCall)
    .set({ expiresAt: sql`now() - interval '1 second'` });
  await Promise.all([
    recoverCalls(db, { limit: 10 }),
    recoverCalls(db, { limit: 10 }),
  ]);
  const [row] = await recordsOf(db, at.sessionId);
  assert.deepEqual(
    pick(row, { estimated: true, model: "big", outputTokens: 0 }),
    { estimated: true, model: "big", outputTokens: 0 },
  );
  assert.ok(row!.inputTokens > 0);
  await closeGateway(db);
  await rest;
  assert.equal((await recordsOf(db, at.sessionId)).length, 1);
});

void test("where hosts are limited the provider goes no further, and the session says so once", async () => {
  provider.answer = json(200, bodies["anthropic-messages"]);
  const search = {
    stream: false,
    tools: [{ type: "web_search_20250305", name: "web_search" }],
  };
  const free = await openAt();
  assert.equal((await call(free.key, undefined, search)).status, 200);
  provider.seen.length = 0;
  const held = await openAt("anthropic-messages", { hostsLimited: true });
  for (let i = 0; i < 2; i++)
    assert.equal((await call(held.key, undefined, search)).status, 400);
  assert.equal(
    (await call(held.key, undefined, { stream: false })).status,
    200,
  );
  assert.equal(provider.seen.length, 1);
  const said = await db
    .select({ data: s.agentSessionEvent.data })
    .from(s.agentSessionEvent)
    .where(
      and(
        eq(s.agentSessionEvent.sessionId, held.sessionId),
        eq(s.agentSessionEvent.type, "error"),
      ),
    );
  assert.equal(said.length, 1);
  assert.match(JSON.stringify(said[0]!.data), /web_search_20250305/);
});

// ------------------------------------------------------ failing providers

const downUntil = async (at: At) =>
  (
    await db.select().from(s.breaker).where(eq(s.breaker.key, at.connectionId))
  )[0]?.until ?? null;
const troubleOf = async (at: At) =>
  (
    await db
      .select({ trouble: s.sessionAttempt.trouble })
      .from(s.sessionAttempt)
      .where(eq(s.sessionAttempt.id, at.attemptId))
  )[0]!.trouble;
const ask = async (at: At, body: object = {}) =>
  (await call(at.key, undefined, body)).text().catch(() => undefined);

void test("three failures in a row hold back the connection, and an answer lets it go on", async () => {
  for (const [answer, streams] of [
    [json(503, {}), false],
    [stream(events["anthropic-messages"]().slice(0, 2), { end: "cut" }), true],
  ] as const) {
    const at = await openAt();
    provider.answer = answer;
    await ask(at, { stream: streams });
    await ask(at, { stream: streams });
    assert.equal(await downUntil(at), null);
    await ask(at, { stream: streams });
    assert.ok(await downUntil(at));
    assert.equal((await troubleOf(at))?.on, "provider");
    provider.answer = json(200, bodies["anthropic-messages"]);
    await ask(at, { stream: false });
    assert.equal(await downUntil(at), null);
    assert.equal(await troubleOf(at), null);
  }
});

void test("a rate limit is waited out as long as the provider says, a refused key holds at once", async () => {
  const limited = await openAt();
  provider.answer = json(429, {}, { "retry-after": "600" });
  await ask(limited);
  const wait = (await troubleOf(limited))!;
  assert.equal(wait.on, "rate_limit");
  const seconds = (Date.parse(wait.until!) - Date.now()) / 1000;
  assert.ok(seconds > 580 && seconds < 601);
  const refused = await openAt();
  provider.answer = json(401, {});
  await ask(refused);
  assert.ok(await downUntil(refused));
});

void test("a request the provider does not like is the agent's to fix", async () => {
  const at = await openAt();
  provider.answer = json(400, {
    error: { message: "max_tokens is too large" },
  });
  for (let i = 0; i < 4; i++) await ask(at);
  assert.equal(await downUntil(at), null);
  assert.equal(await troubleOf(at), null);
});

void test("a call that Lictory refuses says nothing about its provider", async () => {
  const at = await openAt();
  process.env.MODELS_ALLOW_PRIVATE_NETWORKS = "false";
  try {
    for (let i = 0; i < 4; i++) assert.equal((await call(at.key)).status, 502);
  } finally {
    process.env.MODELS_ALLOW_PRIVATE_NETWORKS = "true";
  }
  assert.equal(provider.seen.length, 0);
  assert.equal(await downUntil(at), null);
  assert.equal(await troubleOf(at), null);
});

void test("only provider account errors pause a connection for credit", async () => {
  for (const [wire, vendor, status, error, empty] of [
    [
      "anthropic-messages",
      "anthropic",
      400,
      {
        type: "invalid_request_error",
        message:
          "tools.0: Invalid schema for function 'create_billing_invoice'",
      },
      false,
    ],
    [
      "anthropic-messages",
      "anthropic",
      400,
      {
        type: "invalid_request_error",
        message:
          "Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits.",
      },
      true,
    ],
    [
      "anthropic-messages",
      "anthropic",
      400,
      { type: "billing_error", message: "Your account has no funds." },
      true,
    ],
    [
      "openai-responses",
      "openai",
      400,
      {
        type: "invalid_request_error",
        code: "invalid_function_parameters",
        message: "Invalid schema for 'insufficient_quota'.",
      },
      false,
    ],
    [
      "openai-responses",
      "openai",
      429,
      {
        type: "insufficient_quota",
        code: "insufficient_quota",
        message:
          "You exceeded your current quota, please check your plan and billing details.",
      },
      true,
    ],
    [
      "openai-chat",
      "self-hosted",
      400,
      {
        type: "invalid_request_error",
        code: "billing_hard_limit_reached",
        message: "Billing hard limit has been reached.",
      },
      true,
    ],
    [
      "openai-chat",
      "google",
      400,
      {
        code: 400,
        status: "INVALID_ARGUMENT",
        message: "Invalid field: billing",
      },
      false,
    ],
    [
      "openai-chat",
      "google",
      403,
      {
        code: 403,
        status: "PERMISSION_DENIED",
        details: [
          {
            "@type": "type.googleapis.com/google.rpc.ErrorInfo",
            reason: "BILLING_DISABLED",
            domain: "googleapis.com",
          },
        ],
      },
      true,
    ],
    [
      "openai-chat",
      "google",
      429,
      { code: 429, status: "RESOURCE_EXHAUSTED", message: "Quota exceeded" },
      false,
    ],
  ] as const) {
    const at = await openAt(wire, { connection: { provider: vendor } });
    provider.answer = json(status, { error });
    await (await call(at.key, wire)).text();
    const trouble = await troubleOf(at);
    assert.equal(
      trouble?.text.includes("no credit") ?? false,
      empty,
      JSON.stringify(error),
    );
    if (status === 400 && !empty) assert.equal(await downUntil(at), null);
  }
});
