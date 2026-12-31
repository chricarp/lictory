import { generateText, streamText } from "ai";
import { workModel } from "@lictory/core/ai/work-model";
import { chooseWorkModel } from "@lictory/core/gateway/connections";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { after, before, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import { and, eq } from "drizzle-orm";
import * as s from "@lictory/core/db/schema";
import type { UsageGroup } from "@lictory/core/contracts/usage";
import { seedTypes } from "@lictory/core/domain/delivery";
import type { Database } from "@lictory/core/domain/service";
import { stopFactoryListener } from "@lictory/core/factory/signals";
import { closeGateway } from "@lictory/core/gateway/calls";
import {
  addAgent,
  addConnection,
  addShop,
  claim,
  keyOf,
  openAttempt,
  openDatabase,
  recordsOf,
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
  getUsage,
  getUsageReport,
  recordReportedUsage,
  recordUsage,
} from "@lictory/core/gateway/usage";

// What agents used and who may see it, against real rows.

let database: Awaited<ReturnType<typeof openDatabase>>;
let provider: Awaited<ReturnType<typeof openProvider>>;
let db: Database;
let shop: Shop;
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
const failsAs = (category: string) => (error: unknown) =>
  (error as { category?: string }).category === category;
void test("usage is grouped for administrators, and is one's own for everyone else", async () => {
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
  const read = (group: UsageGroup, userId = shop.owner, over: object = {}) =>
    getUsage(db, userId, {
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
    cacheReadUsd: 0.0009,
    cacheWriteUsd: 0,
    outputUsd: 0.0018,
    cacheSavedUsd: 0.0081,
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
      await getUsage(db, elsewhere.owner, {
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
    cachedInputTokens: 1000,
    cacheWriteTokens: 0,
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
        {
          inputTokens: 500,
          cachedInputTokens: 400,
          outputTokens: 20,
          turns: 3,
          model: "claude-sonnet-4-6",
        },
      ),
    );
  await Promise.all([report(other), report(other), report(at)]);
  const rows = await recordsOf(db, other.sessionId);
  assert.deepEqual(
    rows.map((r) => [
      r.source,
      r.tool,
      r.inputTokens,
      r.cachedInputTokens,
      r.outputTokens,
      r.costMicroUsd,
    ]),
    // What the vendor's API charges: $3, $0.30 and $15 a million.
    [["harness", "claude", 500, 400, 20, 720]],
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
  assert.deepEqual([day!.inputTokens, day!.calls, day!.unpriced], [500, 1, 0]);
});

void test("Litto's calls are counted under Litto, with what the cache saved", async () => {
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
  provider.answer = (_, response) => {
    response.writeHead(200, { "content-type": "text/event-stream" });
    response.end(sent(events["openai-chat"]()));
  };
  try {
    const reply = streamText({ model, prompt: "Hello", maxRetries: 0 });
    assert.equal(await reply.text, "Hello");
    const { rows, total } = await getUsage(db, owner, {
      organizationId,
      group: "purpose",
    });
    assert.equal(rows[0]?.key, "litto");
    // 200 fresh at $3, 1000 cached at $0.30 and 40 out at $15 a million.
    assert.partialDeepStrictEqual(total, {
      inputTokens: 1200,
      cachedInputTokens: 1000,
      outputTokens: 40,
      costUsd: 0.0015,
      cacheReadUsd: 0.0003,
      outputUsd: 0.0006,
      cacheSavedUsd: 0.0027,
    });
    const { buckets, sessions } = await getUsageReport(db, owner, {
      organizationId,
      window: "24h",
    });
    assert.deepEqual(
      buckets.map((b) => [b.tool, b.plan, b.model, b.costUsd]),
      [[null, false, "big", 0.0015]],
    );
    assert.equal(sessions.total, 0);
  } finally {
    provider.answer = json(200, bodies["anthropic-messages"]);
  }
});

void test("a team's members see what their team used, without who asked for it", async () => {
  const { organizationId, projectId, owner, bo } = shop;
  const at = await openAttempt(db, shop, provider.url);
  const [teamId, itemId] = [crypto.randomUUID(), crypto.randomUUID()];
  await db
    .insert(s.team)
    .values({ id: teamId, organizationId, projectId, name: "Checkout" });
  await db.insert(s.teamMember).values({ organizationId, teamId, userId: bo });
  const [status] = await db
    .insert(s.workflowStatus)
    .values({ organizationId, projectId, name: "Todo", category: "unstarted" })
    .returning();
  await seedTypes(db, organizationId);
  const [type] = await db
    .select()
    .from(s.workItemType)
    .where(eq(s.workItemType.organizationId, organizationId));
  await db.insert(s.workItem).values({
    id: itemId,
    organizationId,
    projectId,
    teamId,
    number: 1,
    statusId: status!.id,
    typeId: type!.id,
    rank: "i",
    title: "Refund",
    createdById: owner,
  });
  await ask(at.key);
  await db
    .update(s.agentSession)
    .set({ workItemId: itemId })
    .where(eq(s.agentSession.id, at.sessionId));
  await ask(at.key);
  const read = (userId: string, group: "team" | "person", over: object = {}) =>
    getUsage(db, userId, { organizationId, group, ...over });
  assert.deepEqual(
    (await read(owner, "team")).rows.map((r) => [r.key, r.label, r.calls]),
    [
      [null, null, 1],
      [teamId, "Checkout", 1],
    ].toSorted((a, b) => String(a[1]).localeCompare(String(b[1]))),
  );
  assert.equal((await read(owner, "team", { teamId })).total.calls, 1);
  const team = await read(bo, "team");
  assert.equal(team.everyone, false);
  assert.deepEqual(
    team.rows.map((r) => [r.key, r.label, r.calls]),
    [[teamId, "Checkout", 1]],
  );
  assert.deepEqual(
    (await read(bo, "person")).rows.map((r) => [r.key, r.label, r.calls]),
    [[null, null, 1]],
  );
  // The team is counted as it was: moving the item changes nothing.
  await db
    .update(s.workItem)
    .set({ teamId: null })
    .where(eq(s.workItem.id, itemId));
  assert.equal((await read(bo, "team")).total.calls, 1);
  // A project closed to Bo closes its teams' numbers too.
  await db
    .update(s.project)
    .set({ visibility: "members" })
    .where(eq(s.project.id, projectId));
  assert.equal((await read(bo, "team")).total.calls, 0);
});

void test("the report has every hour or day of its window, by tool and model", async () => {
  const { organizationId, owner } = shop;
  const at = await openAttempt(db, shop, provider.url);
  const now = Date.now();
  const used = (daysAgo: number, model: string, costUsd: number | null) =>
    db.transaction((tx) =>
      recordUsage(tx, {
        id: crypto.randomUUID(),
        organizationId,
        projectId: shop.projectId,
        agentId: at.agent.id,
        sessionId: at.sessionId,
        attemptId: at.attemptId,
        connectionId: at.connectionId,
        requestedById: owner,
        model,
        source: daysAgo ? "harness" : "gateway",
        inputTokens: 100,
        cachedInputTokens: 0,
        cacheWriteTokens: 0,
        outputTokens: 10,
        cost: costUsd === null ? null : { costMicroUsd: costUsd * 1e6 },
        estimated: false,
        createdAt: new Date(now - daysAgo * 86_400_000),
      }),
    );
  await used(0, "big", 1);
  await used(0, "big", 2);
  await used(0, "odd", null);
  await used(5, "big", 4);
  await used(40, "big", 8);
  const read = (window: "24h" | "7d" | "30d" | "90d") =>
    getUsageReport(db, owner, { organizationId, window });
  const day = await read("24h");
  assert.equal(day.periods.length, 24);
  assert.deepEqual(
    day.buckets.map((b) => [b.at, b.tool, b.plan, b.model, b.costUsd, b.calls]),
    [
      [day.periods.at(-1), "claude", false, "big", 3, 2],
      [day.periods.at(-1), "claude", false, "odd", null, 1],
    ],
  );
  assert.deepEqual(day.sessions, {
    total: 1,
    byTool: [{ tool: "claude", count: 1 }],
  });
  const week = await read("7d");
  assert.equal(week.periods.length, 7);
  assert.equal(week.periods.at(-1), new Date(now).toISOString().slice(0, 10));
  assert.deepEqual(
    week.buckets.map((b) => [b.at, b.plan, b.costUsd]),
    [
      [week.periods[1], true, 4],
      [week.periods[6], false, 3],
      [week.periods[6], false, null],
    ],
  );
  assert.equal((await read("30d")).buckets.length, 3);
  assert.equal((await read("90d")).buckets.length, 4);
  assert.equal(
    (
      await getUsage(db, owner, {
        organizationId,
        group: "tool",
        window: "24h",
      })
    ).total.calls,
    3,
  );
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
      (await getUsage(db, owner, { organizationId, group: "purpose" })).total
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
    const spend = await getUsage(db, owner, {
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

void test("higher cumulative reports after readoption add the difference once, including money", async () => {
  const at = await openAttempt(db, shop, provider.url);
  const report = (n: number) =>
    db.transaction((tx) =>
      recordReportedUsage(
        tx,
        {
          organizationId: shop.organizationId,
          projectId: shop.projectId,
          agentId: at.agent.id,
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
    const { total } = await getUsage(db, shop.owner, {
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
});
