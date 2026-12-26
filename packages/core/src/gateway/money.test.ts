import { generateText, streamText } from "ai";
import { workModel } from "@lictory/core/ai/work-model";
import { chooseWorkModel } from "@lictory/core/gateway/connections";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { after, before, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import { and, eq, sql } from "drizzle-orm";
import * as s from "@lictory/core/db/schema";
import type { Database } from "@lictory/core/domain/service";
import { stopFactoryListener } from "@lictory/core/factory/signals";
import {
  budgetWait,
  listBudgets,
  removeBudget,
  renewHolds,
  reserve,
  setBudget,
} from "@lictory/core/gateway/budgets";
import { closeGateway, gatewayTimes } from "@lictory/core/gateway/calls";
import {
  addAgent,
  addConnection,
  addProject,
  addShop,
  claim,
  keyOf,
  openAttempt,
  openDatabase,
  recordsOf,
  waitOf,
  type Shop,
} from "@lictory/core/gateway/gateway.test-helper";
import {
  bodies,
  events,
  sent,
  json,
  openProvider,
} from "@lictory/core/gateway/provider.test-helper";
import { serveModels } from "@lictory/core/gateway/serve";
import {
  attemptUsage,
  getSpend,
  recordReportedUsage,
} from "@lictory/core/gateway/usage";

// What agents may spend and what they spent, against real rows.

let database: Awaited<ReturnType<typeof openDatabase>>;
let provider: Awaited<ReturnType<typeof openProvider>>;
let db: Database;
let shop: Shop;
const { waitMs } = gatewayTimes;
before(async () => {
  database = await openDatabase(process.env.SCHEMA_TEST_DATABASE_URL);
  db = database.db;
  provider = await openProvider(json(200, bodies["anthropic-messages"]));
});
after(async () => {
  await closeGateway(db);
  await stopFactoryListener();
  await provider.close();
  await database.close();
});
beforeEach(async () => {
  shop = await addShop(db);
  provider.seen.length = 0;
  gatewayTimes.waitMs = waitMs;
});

const ask = async (key: string, body: object = {}) => {
  const answer = await serveModels(
    db,
    new Request("https://lictory.example.test/v1/messages", {
      method: "POST",
      headers: { "x-api-key": key, "content-type": "application/json" },
      body: JSON.stringify({ model: "big", max_tokens: 1000, ...body }),
    }),
    "anthropic-messages",
  );
  return {
    status: answer.status,
    headers: answer.headers,
    text: await answer.text(),
  };
};
const set = (
  over: Partial<Parameters<typeof setBudget>[2]> = {},
  userId = shop.owner,
) =>
  setBudget(db, userId, {
    organizationId: shop.organizationId,
    period: "day",
    limitTokens: 5000,
    ...over,
  });
const spend = (
  agentId: string,
  tokens: number,
  day = sql<string>`(now() at time zone 'utc')::date`,
) =>
  db.insert(s.usageTotal).values({
    organizationId: shop.organizationId,
    projectId: shop.projectId,
    day,
    agentId,
    inputTokens: tokens,
    calls: 1,
  });
const failsAs = (category: string) => (error: unknown) =>
  (error as { category?: string }).category === category;
const starts = async (
  agent: typeof s.agent.$inferSelect,
  over: Parameters<typeof claim>[3] = {},
  at = shop,
) => {
  const { access } = await claim(db, at, agent, over);
  return "key" in access || "signIn" in access;
};

void test("a budget lets calls through until it is spent, and waiting work starts again when it is raised", async () => {
  const at = await openAttempt(db, shop, provider.url);
  await set({ limitTokens: 2000 });
  // 1240 tokens each: the second passes the limit, the third finds it passed.
  assert.equal((await ask(at.key)).status, 200);
  assert.equal((await ask(at.key)).status, 200);
  const refused = await ask(at.key);
  assert.equal(refused.status, 402);
  assert.equal(refused.headers.get("x-should-retry"), "false");
  assert.match(refused.text, /billing_error/);
  assert.match(refused.text, /The daily budget of 2,000 tokens/);
  assert.equal(provider.seen.length, 2);

  const next = await claim(db, shop, at.agent);
  const wait = waitOf(next.access);
  assert.equal(wait.on, "budget");
  assert.match(wait.text, /Work goes on at 00:00 UTC/);
  const midnight = new Date();
  midnight.setUTCHours(24, 0, 0, 0);
  assert.equal(wait.until, midnight.toISOString());
  await db
    .update(s.agentSession)
    .set({
      status: "queued",
      notBefore: midnight,
      waitingFor: {
        ...wait,
        until: wait.until ?? null,
        runnerId: shop.runnerId,
        at: new Date().toISOString(),
      },
    })
    .where(eq(s.agentSession.id, next.sessionId));
  await set({ limitTokens: 9000 });
  const [session] = await db
    .select({ notBefore: s.agentSession.notBefore })
    .from(s.agentSession)
    .where(eq(s.agentSession.id, next.sessionId));
  assert.equal(session!.notBefore, null);
  assert.equal((await ask(at.key)).status, 200);
  assert.equal(
    (await listBudgets(db, shop.owner, shop.organizationId)).length,
    1,
  );
});

void test("many calls at once pass a budget by no more than one", async () => {
  const at = await openAttempt(db, shop, provider.url);
  await set();
  gatewayTimes.waitMs = 15_000;
  const answers = await Promise.all(
    Array.from({ length: 12 }, () => ask(at.key)),
  );
  // 5000 / 1240: four calls stay below, the fifth passes the limit.
  assert.deepEqual(
    answers.map((a) => a.status).toSorted((a, b) => a - b),
    [...Array<number>(5).fill(200), ...Array<number>(7).fill(402)],
  );
  assert.equal((await recordsOf(db, at.sessionId)).length, 5);
  assert.deepEqual(await db.select().from(s.modelCall), []);
});

void test("calls in flight count, on every server, until they end or their server dies", async () => {
  const at = await openAttempt(db, shop, provider.url);
  await set();
  const call = (tokens = 6000) =>
    reserve(
      db,
      {
        id: crypto.randomUUID(),
        organizationId: shop.organizationId,
        projectId: shop.projectId,
        agentId: at.agent.id,
        sessionId: at.sessionId,
        attemptId: at.attemptId,
        connectionId: at.connectionId,
        model: "big",
        inputTokens: 0,
      },
      { tokens, microUsd: 0 },
    );
  const answers = await Promise.all([call(), call(), call()]);
  assert.equal(answers.filter((a) => "held" in a).length, 1);
  assert.equal(answers.filter((a) => "wait" in a).length, 2);
  // A call that waited too long is told to come back.
  gatewayTimes.waitMs = 100;
  const late = await ask(at.key);
  assert.deepEqual([late.status, late.headers.get("retry-after")], [429, "30"]);
  const [held] = await db.select().from(s.modelCall);
  await renewHolds(db, [held!.id]);
  assert.deepEqual(await call(), { wait: true });
  await db
    .update(s.modelCall)
    .set({ expiresAt: sql`now() - interval '1 second'` });
  assert.deepEqual(await call(), { held: true });
  await db.delete(s.modelCall);
});

void test("a budget holds for its project, its agent or the whole organization, and no other", async () => {
  await addConnection(db, shop, provider.url);
  const [one, two] = [await addAgent(db, shop), await addAgent(db, shop)];
  const ledger = await addProject(
    db,
    shop.organizationId,
    "Ledger",
    shop.owner,
  );
  const elsewhere = { projectId: ledger };
  await spend(one.id, 5000);
  await set({ projectId: shop.projectId });
  assert.equal(await starts(one), false);
  assert.equal(await starts(one, elsewhere), true);
  await set({ agentId: one.id });
  assert.equal(await starts(one, elsewhere), false);
  assert.equal(await starts(two, elsewhere), true);
  await set();
  assert.equal(await starts(two, elsewhere), false);
  const neighbor = await addShop(db);
  await addConnection(db, neighbor, provider.url);
  assert.equal(await starts(await addAgent(db, neighbor), {}, neighbor), true);
});

void test("a budget starts again with its day or month", async () => {
  await addConnection(db, shop, provider.url);
  const agent = await addAgent(db, shop);
  await spend(
    agent.id,
    9000,
    sql`(date_trunc('month', now() at time zone 'utc') - interval '1 day')::date`,
  );
  await set();
  await set({ period: "month" });
  assert.equal(await starts(agent), true);
});

void test("under a cost budget work of unknown price waits, and is never counted as free", async () => {
  const priced = await openAttempt(db, shop, provider.url);
  const blind = await openAttempt(
    db,
    shop,
    provider.url,
    "anthropic-messages",
    {
      model: "other",
    },
  );
  const budget = await set({ limitUsd: 1, limitTokens: null });
  assert.deepEqual(
    budget.unpricedAgents.map((a) => a.id),
    [blind.agent.id],
  );
  const refused = await ask(blind.key, { model: "other" });
  assert.equal(refused.status, 402);
  assert.match(refused.text, /price of other is unknown/i);
  assert.equal(
    (await ask(priced.key, { service_tier: "priority" })).status,
    402,
  );
  assert.deepEqual(provider.seen, []);
  assert.equal((await ask(priced.key)).status, 200);
  const wait = waitOf((await claim(db, shop, blind.agent)).access);
  // No date helps: somebody has to set the price.
  assert.deepEqual([wait.on, wait.until], ["setup", undefined]);
  assert.match(wait.text, /The price of other is unknown\. Set it on /);
  assert.equal(await starts(priced.agent), true);
});

void test("what a call of unknown cost may have cost still counts after its record is gone", async () => {
  const at = await openAttempt(db, shop, provider.url);
  await db.insert(s.usageTotal).values({
    organizationId: shop.organizationId,
    projectId: shop.projectId,
    day: sql`(now() at time zone 'utc')::date`,
    agentId: at.agent.id,
    unpricedMicroUsd: 1_000_000,
    calls: 1,
    unpriced: 1,
  });
  const budget = await set({ limitUsd: 1, limitTokens: null });
  assert.deepEqual([budget.reached, budget.spentUsd], [true, 1]);
  assert.equal((await ask(at.key)).status, 402);
  const { total } = await getSpend(db, shop.owner, {
    organizationId: shop.organizationId,
    group: "day",
  });
  assert.deepEqual([total.calls, total.unpriced, total.costUsd], [1, 1, null]);
});

void test("only administrators set budgets, within their organization", async () => {
  const { organizationId, ada } = shop;
  const agent = await addAgent(db, shop, { ownerId: ada });
  const { id } = await set({ projectId: shop.projectId });
  const own = await set({ agentId: agent.id });
  await assert.rejects(set({}, ada), failsAs("forbidden"));
  await assert.rejects(
    removeBudget(db, ada, { organizationId, budgetId: id }),
    failsAs("forbidden"),
  );
  assert.deepEqual(
    (await listBudgets(db, ada, organizationId)).map((b) => b.id),
    [own.id],
  );
  const stranger = await addShop(db);
  await assert.rejects(listBudgets(db, stranger.owner, organizationId));
  await assert.rejects(
    removeBudget(db, stranger.owner, {
      organizationId: stranger.organizationId,
      budgetId: id,
    }),
    failsAs("not_found"),
  );
  await assert.rejects(
    setBudget(db, stranger.owner, {
      organizationId: stranger.organizationId,
      projectId: shop.projectId,
      period: "day",
      limitTokens: 1,
    }),
    failsAs("not_found"),
  );
  for (const wrong of [
    { limitTokens: null },
    { limitTokens: 0 },
    { projectId: shop.projectId, agentId: agent.id },
  ])
    await assert.rejects(set(wrong), failsAs("validation"));
  await removeBudget(db, shop.owner, { organizationId, budgetId: id });
  assert.deepEqual(
    (await listBudgets(db, shop.owner, organizationId)).map((b) => b.id),
    [own.id],
  );
  const audited = await db
    .select({ action: s.auditEvent.action })
    .from(s.auditEvent)
    .where(eq(s.auditEvent.organizationId, organizationId));
  assert.deepEqual(audited.map((a) => a.action).toSorted(), [
    "budget.removed",
    "budget.set",
    "budget.set",
  ]);
});

void test("spend is grouped for administrators, and is one's own for everyone else", async () => {
  const at = await openAttempt(db, shop, provider.url);
  await ask(at.key);
  const small = await openAttempt(
    db,
    shop,
    provider.url,
    "anthropic-messages",
    { model: "small" },
  );
  await ask(small.key, { model: "small" });
  const adas = await claim(db, shop, at.agent, { requestedById: shop.ada });
  await ask(keyOf(adas.access));
  const read = (
    group: Parameters<typeof getSpend>[2]["group"],
    userId = shop.owner,
    over: object = {},
  ) =>
    getSpend(db, userId, {
      organizationId: shop.organizationId,
      group,
      ...over,
    });
  assert.deepEqual((await read("day")).total, {
    inputTokens: 3600,
    cachedInputTokens: 3000,
    cacheWriteTokens: 0,
    outputTokens: 120,
    calls: 3,
    unpriced: 0,
    estimated: 0,
    costUsd: 0.0045,
  });
  const labels = async (...args: Parameters<typeof read>) =>
    (await read(...args)).rows.map((r) => [r.label, r.calls]);
  assert.deepEqual(await labels("model"), [
    ["big", 2],
    ["small", 1],
  ]);
  assert.deepEqual(await labels("person"), [
    ["Olivia Owner", 2],
    ["Ada", 1],
  ]);
  assert.deepEqual(await labels("project"), [["Payments", 3]]);
  assert.deepEqual(
    (await read("agent")).rows.map((r) => r.key).toSorted(),
    [at.agent.id, small.agent.id].toSorted(),
  );
  const sessions = await read("session");
  assert.equal(sessions.rows.length, 3);
  assert.equal(sessions.total.costUsd, 0.0045);
  assert.equal(
    (await read("day", shop.owner, { sessionId: at.sessionId })).total.calls,
    1,
  );
  // A task a session started, and what continues that task, are its cost too.
  const [adasSession] = sessions.rows
    .map((r) => r.key!)
    .filter((id) => ![at.sessionId, small.sessionId].includes(id));
  await db
    .update(s.agentSession)
    .set({ startedBySessionId: at.sessionId })
    .where(eq(s.agentSession.id, small.sessionId));
  await db
    .update(s.agentSession)
    .set({ parentSessionId: small.sessionId })
    .where(eq(s.agentSession.id, adasSession!));
  const whole = { sessionId: at.sessionId, tasks: true };
  assert.equal((await read("task", shop.owner, whole)).total.calls, 3);
  assert.equal((await read("task", shop.ada, whole)).total.calls, 1);
  const elsewhere = await addShop(db);
  assert.equal(
    (
      await getSpend(db, elsewhere.owner, {
        organizationId: elsewhere.organizationId,
        group: "task",
        ...whole,
      })
    ).total.calls,
    0,
  );
  // Ada started one, and owns no agent. Bo did neither.
  assert.deepEqual(await labels("person", shop.ada), [["Ada", 1]]);
  assert.equal((await read("day", shop.ada)).everyone, false);
  assert.deepEqual(await labels("day", shop.bo), []);
  const stranger = await addShop(db);
  await assert.rejects(read("day", stranger.owner));
  await assert.rejects(
    read("day", shop.owner, { from: "2020-01-01" }),
    failsAs("validation"),
  );
  assert.deepEqual(await attemptUsage(db, shop.organizationId, at.attemptId), {
    inputTokens: 1200,
    outputTokens: 40,
    turns: 1,
    model: "big",
    costUsd: 0.0015,
  });
});

void test("a coding tool's own count is taken once, and only where no call passed the gateway", async () => {
  const at = await openAttempt(db, shop, provider.url);
  const other = await openAttempt(db, shop, provider.url);
  await ask(at.key);
  const report = ({ agent, sessionId, attemptId, connectionId }: typeof at) =>
    db.transaction((tx) =>
      recordReportedUsage(
        tx,
        {
          organizationId: shop.organizationId,
          projectId: shop.projectId,
          agentId: agent.id,
          sessionId,
          attemptId,
          connectionId,
          requestedById: shop.owner,
        },
        { inputTokens: 500, outputTokens: 20, turns: 3 },
      ),
    );
  await Promise.all([report(other), report(other), report(at)]);
  const rows = await recordsOf(db, other.sessionId);
  assert.deepEqual(
    rows.map((r) => [r.source, r.inputTokens, r.outputTokens, r.costMicroUsd]),
    [["harness", 500, 20, null]],
  );
  assert.deepEqual(
    (await recordsOf(db, at.sessionId)).map((r) => r.source),
    ["gateway"],
  );
  const [day] = await db
    .select()
    .from(s.usageTotal)
    .where(
      and(
        eq(s.usageTotal.organizationId, shop.organizationId),
        eq(s.usageTotal.agentId, other.agent.id),
      ),
    );
  assert.deepEqual([day!.inputTokens, day!.calls, day!.unpriced], [500, 1, 1]);
  // Its cost is unknown, but nobody is billed for it by the token.
  await set({ limitUsd: 1, limitTokens: null });
  assert.equal(
    await budgetWait(
      db,
      {
        organizationId: shop.organizationId,
        projectId: shop.projectId,
        agentId: other.agent.id,
      },
      null,
    ),
    null,
  );
});

void test("Litto and a machine cannot both spend the last money", async () => {
  const at = await openAttempt(db, shop, provider.url);
  const { organizationId, owner } = shop;
  const connectionId = await addConnection(
    db,
    shop,
    provider.url,
    "openai-chat",
  );
  await chooseWorkModel(db, owner, {
    organizationId,
    connectionId,
    model: "big",
  });
  const { model } = await workModel({
    db,
    organizationId,
    requestedById: owner,
    purpose: "litto",
  });
  const release = Promise.withResolvers<void>();
  provider.answer = async (_, response) => {
    const [first, ...rest] = events["openai-chat"]();
    response.writeHead(200, { "content-type": "text/event-stream" });
    response.write(sent([first]));
    await release.promise;
    response.end(sent(rest));
  };
  try {
    await set({ limitUsd: 0.000001, limitTokens: null });
    gatewayTimes.waitMs = 50;
    const reply = streamText({ model, prompt: "Hello", maxRetries: 0 });
    // The first words reach Litto while the upstream is still waiting.
    const reader = reply.textStream.getReader();
    assert.equal((await reader.read()).value, "Hello");
    const waiting = await ask(at.key);
    assert.equal(waiting.status, 429);
    release.resolve();
    assert.equal((await reader.read()).done, true);
    assert.equal((await ask(at.key)).status, 402);
    await assert.rejects(
      generateText({ model, prompt: "Again", maxRetries: 0 }),
      /budget .* spent/,
    );
    assert.equal(provider.seen.length, 1);
    const spend = await getSpend(db, owner, {
      organizationId,
      group: "purpose",
    });
    assert.equal(spend.rows[0]?.key, "litto");
    assert.equal(spend.total.inputTokens, 1200);
    assert.equal(spend.total.cachedInputTokens, 1000);
    assert.equal(spend.total.outputTokens, 40);
    assert.equal(spend.total.costUsd, 0.0015);
  } finally {
    release.resolve();
    provider.answer = json(200, bodies["anthropic-messages"]);
  }
});

void test("Work connections use the gateway's address policy at call time", async () => {
  const { organizationId, owner } = shop;
  const connectionId = await addConnection(
    db,
    shop,
    provider.url,
    "openai-chat",
  );
  await chooseWorkModel(db, owner, {
    organizationId,
    connectionId,
    model: "big",
  });
  const { model } = await workModel({
    db,
    organizationId,
    requestedById: owner,
    purpose: "analysis",
  });
  process.env.MODELS_ALLOW_PRIVATE_NETWORKS = "false";
  try {
    for (let i = 0; i < 4; i++)
      await assert.rejects(
        generateText({ model, prompt: "Hello", maxRetries: 0 }),
      );
    assert.equal(provider.seen.length, 0);
    // Lictory refused it, so it says nothing about the provider.
    assert.deepEqual(
      await db
        .select()
        .from(s.breaker)
        .where(eq(s.breaker.organizationId, organizationId)),
      [],
    );
    assert.equal(
      (await getSpend(db, owner, { organizationId, group: "purpose" })).total
        .calls,
      0,
    );
  } finally {
    process.env.MODELS_ALLOW_PRIVATE_NETWORKS = "true";
  }
});

void test("a refused key pauses one connection across purposes and leaves another usable", async () => {
  const { organizationId, owner } = shop;
  async function select() {
    const connectionId = await addConnection(
      db,
      shop,
      provider.url,
      "openai-chat",
    );
    await chooseWorkModel(db, owner, {
      organizationId,
      connectionId,
      model: "big",
    });
  }
  async function askFor(purpose: "analysis" | "summary") {
    const { model } = await workModel({
      db,
      organizationId,
      requestedById: owner,
      purpose,
    });
    return generateText({ model, prompt: "Hello", maxRetries: 0 });
  }
  try {
    await select();
    provider.answer = json(401, {
      error: { message: "Key refused", type: "invalid_api_key" },
    });
    await assert.rejects(askFor("analysis"));
    await assert.rejects(askFor("summary"), /refuses its key/);
    assert.equal(provider.seen.length, 1);
    await select();
    provider.answer = json(200, bodies["openai-chat"]);
    await askFor("summary");
    assert.equal(provider.seen.length, 2);
    const spend = await getSpend(db, owner, {
      organizationId,
      group: "purpose",
    });
    assert.equal(spend.total.calls, 1);
    assert.equal(spend.rows[0]?.key, "summary");
  } finally {
    provider.answer = json(200, bodies["anthropic-messages"]);
  }
});

void test("Lictory's own calls pause a connection by the rule of the machines' calls", async () => {
  const { organizationId, owner } = shop;
  const busy = { error: { message: "Later", type: "rate_limit_error" } };
  try {
    for (const [answer, calls, paused] of [
      [json(403, { error: { message: "Moderated" } }), 1, false],
      [json(403, { error: { message: "Moderated" } }), 3, true],
      [json(429, busy), 1, false],
      [json(429, busy, { "retry-after": "600" }), 1, true],
      [json(400, { error: { message: "Too long" } }), 4, false],
      [json(402, { error: { message: "Pay" } }), 1, true],
      [
        json(400, {
          error: {
            code: "insufficient_quota",
            message: "No credit",
            type: "insufficient_quota",
          },
        }),
        1,
        true,
      ],
      [json(503, {}), 2, false],
      [json(503, {}), 3, true],
    ] as const) {
      const connectionId = await addConnection(
        db,
        shop,
        provider.url,
        "openai-chat",
      );
      await chooseWorkModel(db, owner, {
        organizationId,
        connectionId,
        model: "big",
      });
      const { model } = await workModel({
        db,
        organizationId,
        requestedById: owner,
        purpose: "analysis",
      });
      provider.answer = answer;
      provider.seen.length = 0;
      for (let i = 0; i < calls; i++)
        await assert.rejects(
          generateText({ model, prompt: "Hello", maxRetries: 0 }),
        );
      assert.equal(provider.seen.length, calls);
      const [row] = await db
        .select()
        .from(s.breaker)
        .where(eq(s.breaker.key, connectionId));
      const until = row?.until?.getTime() ?? 0;
      assert.equal(until > 0, paused, row?.text);
      if (row?.cause === "rate_limit" && paused)
        assert.ok(until - Date.now() > 580_000);
    }
  } finally {
    provider.answer = json(200, bodies["anthropic-messages"]);
  }
});

void test("what sessions used before the ledger is copied to it once", async () => {
  await addConnection(db, shop, provider.url);
  const agent = await addAgent(db, shop);
  const createdAt = new Date("2026-01-31T23:59:00Z");
  const used = { inputTokens: 100, outputTokens: 10, turns: 1, model: "big" };
  await claim(db, shop, agent, {
    createdAt,
    usage: {
      one: { ...used, costUsd: 0.25 },
      two: used,
    },
  });
  await claim(db, shop, agent, { createdAt });
  const backfill = fileURLToPath(
    import.meta.resolve("../../../../scripts/backfills/session-usage.ts"),
  );
  for (let i = 0; i < 2; i++) {
    execFileSync("bun", [backfill], {
      env: {
        ...process.env,
        DATABASE_MIGRATION_TARGET: "test",
        DATABASE_MIGRATION_URL: database.url,
      },
    });
    const totals = await db
      .select()
      .from(s.usageTotal)
      .where(eq(s.usageTotal.organizationId, shop.organizationId));
    assert.deepEqual(
      totals.map((t) => [
        t.day,
        t.purpose,
        t.agentId,
        t.inputTokens,
        t.outputTokens,
        t.costMicroUsd,
        t.calls,
        t.unpriced,
      ]),
      [["2026-01-31", "legacy", agent.id, 200, 20, 250_000, 2, 1]],
    );
  }
});

void test("higher cumulative reports after readoption charge the difference once, including money", async () => {
  const at = await openAttempt(db, shop, provider.url);
  const scope = {
    organizationId: shop.organizationId,
    projectId: shop.projectId,
    agentId: at.agent.id,
  };
  const report = (n: number) =>
    db.transaction((tx) =>
      recordReportedUsage(
        tx,
        {
          ...scope,
          requestedById: shop.owner,
          attemptId: at.attemptId,
          sessionId: at.sessionId,
          connectionId: at.connectionId,
        },
        { inputTokens: n, outputTokens: n / 2, turns: 1, costUsd: n / 1000 },
      ),
    );
  await report(100);
  await Promise.all([report(1000), report(500), report(1000)]);
  await report(100);
  for (const group of ["session", "day"] as const) {
    const { total } = await getSpend(db, shop.owner, {
      organizationId: shop.organizationId,
      group,
    });
    assert.partialDeepStrictEqual(total, {
      inputTokens: 1000,
      outputTokens: 500,
      costUsd: 1,
      calls: 1,
      unpriced: 0,
    });
  }
  await set({ limitTokens: 1500 });
  assert.ok(await budgetWait(db, scope, null));
  await set({ limitUsd: 1, limitTokens: null });
  assert.ok(await budgetWait(db, scope, null));
});
