import {
  environmentState,
  setAiState,
} from "@lictory/core/ai/provider-settings";
import { modelForWork } from "@lictory/core/gateway/models";
import { getUsage } from "@lictory/core/gateway/usage";
import type { AgentEntity } from "@lictory/core/factory/entities";
import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { and, eq, sql } from "drizzle-orm";
import { noEffects, type Surface } from "@lictory/core/capabilities/core";
import { invoke } from "@lictory/core/capabilities/registry";
import type { PlanUsage } from "@lictory/core/contracts/usage";
import * as s from "@lictory/core/db/schema";
import type { Database } from "@lictory/core/domain/service";
import { stopFactoryListener } from "@lictory/core/factory/signals";
import { factoryWrite } from "@lictory/core/factory/store";
import { closeGateway, grantOf } from "@lictory/core/gateway/calls";
import { refreshDueConnections } from "@lictory/core/gateway/checks";
import {
  forgetFormerMembers,
  removeModelConnection,
  requireOwnCredential,
  setAgentModel,
  type ModelConnectionView,
} from "@lictory/core/gateway/connections";
import {
  addAgent,
  addConnection,
  addMachine,
  addShop,
  claim,
  keyOf,
  openDatabase,
  SECRET,
  waitOf,
  type Shop,
} from "@lictory/core/gateway/gateway.test-helper";
import { revokeModelAccess } from "@lictory/core/gateway/grant";
import {
  bodies,
  json,
  openProvider,
  type Answer,
} from "@lictory/core/gateway/provider.test-helper";
import { serveModels } from "@lictory/core/gateway/serve";
import {
  endSignIn,
  plansFor,
  reportSignIns,
} from "@lictory/core/gateway/sign-ins";
import type { SignInReport } from "@lictory/machine-protocol/sign-ins";

// Connecting models, whose work they serve, and what an attempt gets of
// them. No AI provider of the installation is configured here: an
// organization runs its agents with its own connection alone.

let database: Awaited<ReturnType<typeof openDatabase>>;
let provider: Awaited<ReturnType<typeof openProvider>>;
let db: Database;
let shop: Shop;
// Lists two models, and answers whoever has the key.
const works: Answer = (seen, response) =>
  (seen.headers["x-api-key"] !== SECRET
    ? json(401, {
        error: { message: `no ${String(seen.headers["x-api-key"])}` },
      })
    : seen.path.startsWith("/v1/models")
      ? json(200, { data: [{ id: "big", display_name: "Big" }, { id: "new" }] })
      : json(200, bodies["anthropic-messages"]))(seen, response);
before(async () => {
  for (const name of Object.keys(process.env))
    if (/^AI_|(OPENAI|ANTHROPIC|GOOGLE|OPENROUTER|MISTRAL).*KEY/.test(name))
      Reflect.deleteProperty(process.env, name);
  database = await openDatabase(process.env.SCHEMA_TEST_DATABASE_URL);
  db = database.db;
  provider = await openProvider(works);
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
  provider.answer = works;
});

const run = async <T>(
  name: string,
  input: object,
  userId = shop.owner,
  surface: Surface = "web",
) =>
  (await invoke(
    { db, principal: { userId, surface }, effects: noEffects },
    name,
    { organizationId: shop.organizationId, ...input },
  )) as T;
type One = { connection: ModelConnectionView };
const list = async (userId = shop.owner) =>
  (
    await run<{ connections: ModelConnectionView[] }>(
      "listModelConnections",
      {},
      userId,
    )
  ).connections;
const company = () => ({
  name: "Company",
  personal: false,
  provider: "anthropic",
  baseUrl: provider.url,
  key: SECRET,
  models: [{ id: "big", price: { input: 3, cachedInput: 0.3, output: 15 } }],
});
const plan = { name: "Ada's plan", personal: true, provider: "plan" };
const connect = async (over: object = {}, userId = shop.owner) =>
  (await run<One>("connectModel", { ...company(), ...over }, userId))
    .connection;
async function rejects(
  promise: Promise<unknown>,
  category: string,
  pattern?: RegExp,
) {
  await assert.rejects(promise, (error: unknown) => {
    const { category: is, message } = error as {
      category?: string;
      message: string;
    };
    assert.equal(is, category, message);
    if (pattern) assert.match(message, pattern);
    return true;
  });
}
const stored = (id: string) =>
  db
    .select()
    .from(s.modelConnection)
    .where(eq(s.modelConnection.id, id))
    .then(([row]) => row!);
const ask = (key: string) =>
  serveModels(
    db,
    new Request("https://lictory.example.test/v1/messages", {
      method: "POST",
      headers: { "x-api-key": key, "content-type": "application/json" },
      body: JSON.stringify({ model: "big", max_tokens: 100 }),
    }),
    "anthropic-messages",
  );

void test("an organization runs an agent with nothing but its own connection", async () => {
  const connection = await connect();
  assert.deepEqual(
    [connection.owner, connection.problem, connection.settings],
    [
      null,
      null,
      { baseUrl: provider.url, wires: ["anthropic-messages"], hasKey: true },
    ],
  );
  assert.deepEqual(connection.models, [
    {
      id: "big",
      label: null,
      ownPrice: true,
      price: { input: 3, cachedInput: 0.3, output: 15 },
    },
  ]);
  // The agent names neither a connection nor a model.
  const at = await claim(db, shop, await addAgent(db, shop));
  assert.ok("key" in at.access);
  assert.deepEqual(
    { ...at.access, key: "" },
    {
      baseUrl: "https://lictory.example.test/api/machine/model",
      key: "",
      wires: ["anthropic-messages"],
      hostsLimited: false,
      pictures: true,
      model: "big",
    },
  );
  assert.ok(!JSON.stringify(at.access).includes(SECRET));
  assert.equal((await ask(keyOf(at.access))).status, 200);
  await factoryWrite(db, shop.organizationId, (tx) =>
    revokeModelAccess(tx, at.attemptId),
  );
  assert.equal((await ask(keyOf(at.access))).status, 401);
});

void test("a key goes in and never comes out", async () => {
  const connection = await connect();
  const input = { connectionId: connection.id };
  const said = [
    connection,
    await list(),
    await run("updateModelConnection", { ...input, name: "Renamed" }),
    await run("checkModelConnection", input),
    await db.select().from(s.auditEvent),
    await db.select().from(s.modelConnection),
  ];
  assert.ok(!JSON.stringify(said).includes(SECRET));
  assert.deepEqual(
    (await list()).map((c) => [c.name, c.settings?.hasKey]),
    [["Renamed", true]],
  );
});

void test("what the provider refuses is not stored, and its reason is plain and without the key", async () => {
  await assert.rejects(connect({ key: "sk-wrong-key" }), (error: Error) => {
    assert.match(error.message, /Anthropic cannot be used.*key was refused/);
    assert.ok(!error.message.includes("sk-wrong-key"));
    return true;
  });
  assert.deepEqual(await list(), []);
  const { id } = await connect();
  await assert.rejects(
    run("updateModelConnection", { connectionId: id, key: "sk-wrong-key" }),
  );
  // The old key stays until the provider accepts another.
  assert.equal((await list())[0]!.problem, null);
  provider.answer = json(401, { error: { message: "revoked" } });
  const { connection } = await run<One>("checkModelConnection", {
    connectionId: id,
  });
  assert.match(connection.problem!, /refused/);
});

void test("a model server's refusal says what is wrong and never repeats its words", async () => {
  const quoted = { error: { message: `${SECRET} at 10.0.0.7` } };
  const lists = { data: [{ id: "tiny" }] };
  const server =
    (get: Answer, post: Answer): Answer =>
    (seen, response) =>
      (seen.method === "GET" ? get : post)(seen, response);
  const input = {
    provider: "self-hosted",
    baseUrl: `${provider.url}/v1`,
    wires: ["openai-chat"],
  };
  for (const [answer, reason] of [
    [json(403, quoted), /key was refused/],
    [
      server(json(200, lists), json(400, quoted)),
      /refused a test request to big/,
    ],
    [
      server(
        json(200, lists),
        json(404, { error: { message: `model big not found ${SECRET}` } }),
      ),
      /no model named big/,
    ],
    [json(200, "<html>welcome</html>"), /not as an OpenAI or Anthropic API/],
    [json(500, quoted), /error of its own/],
  ] as const) {
    provider.answer = answer;
    await assert.rejects(connect(input), (error: Error) => {
      assert.match(error.message, reason);
      assert.doesNotMatch(
        error.message,
        new RegExp(`${SECRET}|10\\.0\\.0\\.7`),
      );
      return true;
    });
  }
  const gone = await openProvider(json(200, lists));
  await gone.close();
  await rejects(
    connect({ ...input, baseUrl: `${gone.url}/v1` }),
    "validation",
    /could not reach it. Nothing listens.*Here localhost/,
  );
});

void test("connections that stopped working are found without anybody asking", async () => {
  const { id } = await connect();
  await db
    .update(s.modelConnection)
    .set({ checkedAt: sql`now() - interval '30 days'` })
    .where(eq(s.modelConnection.id, id));
  provider.answer = json(401, { error: { message: "revoked" } });
  const { claimed } = await refreshDueConnections(db, { limit: 10 });
  assert.equal(claimed, 1);
  assert.match((await list())[0]!.problem!, /refused/);
  assert.equal((await refreshDueConnections(db, { limit: 10 })).claimed, 0);
});

void test("only administrators connect models for the organization, and only people do", async () => {
  await rejects(connect({}, shop.ada), "forbidden", /administrators/);
  const { id } = await connect();
  provider.seen.length = 0;
  const input = { connectionId: id };
  for (const [name, over] of [
    ["updateModelConnection", { name: "Mine now" }],
    ["checkModelConnection", {}],
    ["removeModelConnection", {}],
  ] as const)
    await rejects(run(name, { ...input, ...over }, shop.ada), "forbidden");
  const [seen] = await list(shop.ada);
  assert.deepEqual([seen!.settings, seen!.steps], [null, []]);
  const stranger = (await addShop(db)).owner;
  await assert.rejects(list(stranger));
  await assert.rejects(run("removeModelConnection", input, stranger));
  for (const surface of ["mcp", "agent"] as const)
    await assert.rejects(
      run("connectModel", company(), shop.owner, surface),
      /person|people|web|Models/i,
    );
  assert.deepEqual(provider.seen, []);
});

void test("a stored key never follows a changed address", async () => {
  const { id } = await connect();
  const move = (baseUrl: string, key?: string) =>
    run<One>("updateModelConnection", { connectionId: id, baseUrl, key });
  await rejects(
    move(provider.url.replace("127.0.0.1", "localhost")),
    "validation",
    /Enter the key again/,
  );
  await rejects(move(`${provider.url}/another-team`), "validation");
  await move(`${provider.url}/`);
  await move(provider.url.replace("127.0.0.1", "localhost"), SECRET);
});

const own = "openai-chat";
for (const [what, over] of [
  ["no key where one is needed", { key: undefined }],
  ["a key with a line break", { key: "sk-a\nb" }],
  [
    "a metadata address",
    {
      provider: "self-hosted",
      baseUrl: "http://169.254.169.254/v1",
      wires: [own],
    },
  ],
  [
    "the same written as a number",
    { provider: "self-hosted", baseUrl: "http://2852039166/", wires: [own] },
  ],
  [
    "the same inside IPv6",
    {
      provider: "self-hosted",
      baseUrl: "http://[::ffff:169.254.169.254]/",
      wires: [own],
    },
  ],
  ["a key in the address", { baseUrl: "https://user:pass@example.test" }],
  ["a key over plain http", { baseUrl: "http://example.test" }],
  ["a protocol the provider lacks", { wires: [own] }],
  ["no address where one is needed", { provider: "azure", baseUrl: null }],
  [
    "a Google token sent elsewhere",
    { provider: "vertex", baseUrl: "https://example.test" },
  ],
  [
    "a personal plan for everyone",
    {
      provider: "plan",
      key: undefined,
      baseUrl: null,
      models: [],
      codingTool: "claude",
    },
  ],
  [
    "a pasted login of a plan",
    {
      ...plan,
      codingTool: "claude",
      baseUrl: null,
      models: [],
    },
  ],
  ["a model twice", { models: [{ id: "a" }, { id: "a" }] }],
] as const)
  void test(`connecting refuses ${what}`, async () => {
    await rejects(connect(over), "validation");
    assert.deepEqual(provider.seen, []);
    assert.deepEqual(await list(), []);
  });

void test("private addresses need the installation's permission, and a person's own never has it", async () => {
  provider.answer = (seen, response) =>
    (seen.method === "GET"
      ? json(200, { data: [] })
      : json(200, bodies["openai-chat"]))(seen, response);
  const internal = {
    provider: "self-hosted",
    wires: [own],
    baseUrl: `${provider.url}/v1`,
  };
  await connect(internal);
  provider.seen.length = 0;
  const personal = { ...internal, personal: true, name: "Own" };
  await rejects(connect(personal, shop.ada), "validation");
  // A name that leads there is refused when it is looked up.
  const named = {
    ...internal,
    name: "Named",
    baseUrl: `http://localhost:${new URL(provider.url).port}/v1`,
  };
  await rejects(connect({ ...named, personal: true }, shop.ada), "validation");
  process.env.MODELS_ALLOW_PRIVATE_NETWORKS = "false";
  try {
    await rejects(connect({ ...internal, name: "Again" }), "validation");
    await rejects(connect(named), "validation");
  } finally {
    process.env.MODELS_ALLOW_PRIVATE_NETWORKS = "true";
  }
  assert.deepEqual(provider.seen, []);
});

void test("removal waits for the agents that name it, then forgets the key and frees the name", async () => {
  const { id } = await connect();
  const agent = await addAgent(db, shop);
  const choose = (connectionId: string | null) =>
    run("setAgentModel", { agentId: agent.id, connectionId, model: null });
  await choose(id);
  assert.deepEqual((await list())[0]!.agents, [
    { id: agent.id, name: agent.name },
  ]);
  const at = await claim(db, shop, agent);
  await rejects(
    run("removeModelConnection", { connectionId: id }),
    "conflict",
    /Forge uses this connection/,
  );
  await rejects(connect(), "conflict", /name/);
  await choose(null);
  await run("removeModelConnection", { connectionId: id });
  assert.equal((await stored(id)).secret, null);
  // Work that still ran on it lost its model at once.
  assert.equal((await ask(keyOf(at.access))).status, 401);
  assert.deepEqual(await list(), []);
  await connect();
});

void test("an agent and the removal of its connection never both succeed", async () => {
  for (let i = 0; i < 5; i++) {
    const { id } = await connect({ name: `C${i}` });
    const agent = await addAgent(db, shop);
    await Promise.allSettled([
      setAgentModel(db, shop.owner, {
        organizationId: shop.organizationId,
        agentId: agent.id,
        connectionId: id,
        model: "big",
      }),
      removeModelConnection(db, shop.owner, {
        organizationId: shop.organizationId,
        connectionId: id,
      }),
    ]);
    const using = await db
      .select()
      .from(s.agent)
      .where(eq(s.agent.modelConnectionId, id));
    assert.equal(using.length, (await stored(id)).removedAt ? 0 : 1);
  }
});

void test("an agent gets what fits it, and says what it is missing", async () => {
  const codex = await addAgent(db, shop, { harness: "codex" });
  const wait = async (agent: typeof codex) => {
    const { text, on, until } = waitOf((await claim(db, shop, agent)).access);
    assert.deepEqual([on, until], ["setup", undefined]);
    return text;
  };
  assert.match(await wait(codex), /Nothing connected has models for Codex/);
  const { id } = await connect();
  assert.match(await wait(codex), /Nothing connected has models for Codex/);
  const claude = await addAgent(db, shop);
  const choose = (over: object, userId = shop.owner) =>
    run(
      "setAgentModel",
      { agentId: claude.id, connectionId: id, model: "big", ...over },
      userId,
    );
  await rejects(choose({ agentId: codex.id }), "validation", /protocol/);
  await rejects(choose({ model: "huge" }), "validation", /no model huge/);
  await rejects(choose({}, shop.ada), "forbidden");
  const neighbor = await addShop(db);
  await rejects(
    choose({ agentId: (await addAgent(db, neighbor)).id }),
    "not_found",
  );
  // With two that fit, a person chooses.
  await connect({ name: "Spare" });
  assert.match(await wait(claude), /Company, Spare/);
  await choose({});
  assert.ok("key" in (await claim(db, shop, claude)).access === false);
  const [chosen] = await db
    .select()
    .from(s.agent)
    .where(eq(s.agent.id, claude.id));
  assert.ok("key" in (await claim(db, shop, chosen!)).access);
  // It cannot lose the model its agent uses, but it can be turned off.
  await rejects(
    run("updateModelConnection", {
      connectionId: id,
      models: [{ id: "small" }],
    }),
    "conflict",
    /Forge would stop working/,
  );
  await run("updateModelConnection", { connectionId: id, enabled: false });
  assert.match(await wait(chosen!), /Company is turned off/);
  await run("updateModelConnection", { connectionId: id, enabled: true });
  assert.ok("key" in (await claim(db, shop, chosen!)).access);
});

// ------------------------------------------------------ a person's own

const machineRow = async (id = shop.runnerId) =>
  (await db.select().from(s.runner).where(eq(s.runner.id, id)))[0]!;
const says = (connectionId: string, over: Partial<SignInReport> = {}) => ({
  connectionId,
  serial: "one",
  state: "signed_in" as const,
  account: "ada@example.test",
  until: null,
  problem: null,
  checkedAt: null,
  ...over,
});
const report = async (reports: SignInReport[], runnerId = shop.runnerId) => {
  const runner = await machineRow(runnerId);
  return factoryWrite(db, shop.organizationId, (tx) =>
    reportSignIns(tx, runner, reports),
  );
};
const addPlan = async () => {
  const { id } = (
    await run<One>("connectModel", { ...plan, codingTool: "claude" }, shop.ada)
  ).connection;
  const agent = await addAgent(db, shop, { ownerId: shop.ada, shared: true });
  return { id, agent };
};
const adas = () => ({ requestedById: shop.ada });

void test("members know when a shared plan is usable without seeing its account", async () => {
  const {
    connection: { id },
  } = await run<One>("connectModel", {
    ...plan,
    personal: false,
    codingTool: "codex",
  });
  assert.equal((await list(shop.bo))[0]!.signedIn, false);
  await report([says(id)]);
  const [shared] = await list(shop.bo);
  assert.equal(shared!.signedIn, true);
  assert.equal(shared!.signIns, null);
  assert.ok(!JSON.stringify(shared).includes("ada@example.test"));
  await run("signOutModelConnection", { connectionId: id });
  assert.equal((await list(shop.bo))[0]!.signedIn, false);
});

void test("plan limits: the newest reading of each account, for the plans one may use", async () => {
  const limits = (hour: string, usedPercent: number) => ({
    checkedAt: `2026-12-31T${hour}:00:00.000Z`,
    windows: [
      {
        kind: "session" as const,
        model: null,
        minutes: 300,
        usedPercent,
        resetsAt: null,
      },
    ],
  });
  const plans = async (as?: string) =>
    (await run<{ plans: PlanUsage[] }>("getPlanLimits", {}, as)).plans;
  const { id: own } = await addPlan();
  const shared = (
    await run<One>("connectModel", {
      ...plan,
      name: "Team plan",
      personal: false,
      codingTool: "codex",
    })
  ).connection.id;
  const second = await addMachine(db, shop.organizationId, shop.owner);
  await report([
    says(shared, { limits: limits("10", 40) }),
    says(own, { limits: limits("10", 5) }),
  ]);
  await report([says(shared, { limits: limits("09", 20) })], second);

  const [seen, ...others] = await plans();
  assert.deepEqual(others, []);
  assert.partialDeepStrictEqual(seen, { id: shared, personal: false });
  assert.deepEqual(seen!.accounts, [
    { account: "ada@example.test", limits: limits("10", 40) },
  ]);
  const [members] = await plans(shop.bo);
  assert.deepEqual(members!.accounts, [
    { account: null, limits: limits("10", 40) },
  ]);
  assert.deepEqual(
    (await plans(shop.ada)).map((p) => [p.id, p.personal]).sort(),
    [
      [own, true],
      [shared, false],
    ].sort(),
  );

  // A machine that was revoked says nothing any more, and an account that
  // signed out is gone.
  await db
    .update(s.runner)
    .set({ revokedAt: new Date() })
    .where(eq(s.runner.id, shop.runnerId));
  assert.equal(
    (await plans())[0]!.accounts[0]!.limits!.windows[0]!.usedPercent,
    20,
  );
  await run("signOutModelConnection", { connectionId: shared });
  assert.deepEqual((await plans())[0]!.accounts, []);
});

void test("a person's own connection is a name to administrators, and nothing to colleagues", async () => {
  const { id } = await addPlan();
  await report([says(id)]);
  const [seen] = await list();
  assert.deepEqual(
    [seen!.name, seen!.owner?.name, seen!.provider, seen!.settings],
    [plan.name, "Ada", null, null],
  );
  assert.deepEqual(seen!.steps, ["sign_out", "remove"]);
  assert.deepEqual(seen!.compatibleTools, []);
  assert.deepEqual((await list(shop.ada))[0]!.compatibleTools, ["claude"]);
  assert.ok(!JSON.stringify(seen).includes("ada@example.test"));
  assert.deepEqual(await list(shop.bo), []);
  const input = { connectionId: id };
  await rejects(
    run("updateModelConnection", { ...input, enabled: false }),
    "forbidden",
  );
  await rejects(run("removeModelConnection", input, shop.bo), "not_found");
  const agent = await addAgent(db, shop);
  await rejects(
    run("setAgentModel", { ...input, agentId: agent.id, model: null }),
    "not_found",
  );
  await run("removeModelConnection", input);
  assert.deepEqual(await list(shop.ada), []);
});

void test("a plan runs where it is signed in, one session at a time, and only its owner's work", async () => {
  const { id, agent } = await addPlan();
  const waits = async (over: object = adas()) => {
    const at = await claim(db, shop, agent, over);
    const wait = waitOf(at.access);
    await db
      .update(s.sessionAttempt)
      .set({ state: "failed", endedAt: new Date() })
      .where(eq(s.sessionAttempt.id, at.attemptId));
    return wait;
  };
  assert.equal((await waits()).on, "sign_in");
  await report([says(id, { state: "checking" })]);
  assert.equal((await waits()).on, "sign_in");
  await report([says(id)]);
  const first = await claim(db, shop, agent, adas());
  assert.deepEqual(first.access, {
    signIn: { connectionId: id, serial: "one" },
    pictures: true,
    model: null,
  });
  assert.deepEqual(await waits(), {
    on: "slot",
    text: `Another session uses ${plan.name} on this machine. A plan does one at a time.`,
    connectionId: id,
  });
  // Another machine is another sign-in.
  const second = await addMachine(db, shop.organizationId, shop.owner);
  await report([says(id, { serial: "two" })], second);
  const there = await claim(db, { ...shop, runnerId: second }, agent, adas());
  assert.ok("signIn" in there.access && there.access.signIn.serial === "two");

  await db
    .update(s.sessionAttempt)
    .set({ state: "completed", endedAt: new Date() })
    .where(eq(s.sessionAttempt.id, first.attemptId));
  // Somebody else's work never gets it, nor what a colleague steered.
  assert.equal((await waits({ requestedById: shop.owner })).on, "setup");
  assert.match(
    (await waits({ ...adas(), steeredBy: [shop.bo] })).text,
    /one person's own connection|Nothing connected/,
  );
  await factoryWrite(db, shop.organizationId, (tx) =>
    endSignIn(tx, shop.organizationId, shop.runnerId, id, "Refused"),
  );
  assert.match((await waits()).text, /ended\. Sign in again/);
  // The machine may not know yet what a session found out.
  await report([says(id)]);
  assert.equal((await waits()).on, "sign_in");
  await report([says(id, { serial: "three" })]);
  assert.ok("signIn" in (await claim(db, shop, agent, adas())).access);
});

void test("a machine forgets a sign-in that was ended, and never adds one to another organization's plan", async () => {
  const { id } = await addPlan();
  assert.deepEqual(await report([says(id)]), []);
  await run("signOutModelConnection", { connectionId: id }, shop.ada);
  assert.equal((await list(shop.ada))[0]!.signIns![0]!.leaving, true);
  assert.deepEqual(await report([says(id)]), ["one"]);
  assert.deepEqual(await report([]), []);
  assert.equal((await list(shop.ada))[0]!.signIns![0]!.state, "none");
  assert.deepEqual(await report([says(id, { serial: "new" })]), []);
  const neighbor = await addShop(db);
  const theirs = await machineRow(neighbor.runnerId);
  assert.deepEqual(
    await factoryWrite(db, neighbor.organizationId, (tx) =>
      reportSignIns(tx, theirs, [says(id, { serial: "x" })]),
    ),
    ["x"],
  );
  await run("removeModelConnection", { connectionId: id }, shop.ada);
  assert.deepEqual(await report([says(id, { serial: "new" })]), ["new"]);
});

void test("nobody else directs work that runs on a person's own connection", async () => {
  const { id, agent } = await addPlan();
  await report([says(id)]);
  const at = await claim(db, shop, agent, adas());
  assert.ok("signIn" in at.access);
  const steer = (userId: string) =>
    db.transaction((tx) =>
      requireOwnCredential(
        tx,
        {
          id: at.sessionId,
          organizationId: shop.organizationId,
          agentId: agent.id,
        },
        userId,
      ),
    );
  await steer(shop.ada);
  await rejects(steer(shop.bo), "conflict", /one person's own connection/);
  await rejects(steer(shop.owner), "conflict");
});

void test("a person's own connection ends with their membership", async () => {
  const { id, agent } = await addPlan();
  await report([says(id)]);
  assert.equal(await forgetFormerMembers(db, { limit: 10 }), 0);
  await db
    .delete(s.member)
    .where(
      and(
        eq(s.member.userId, shop.ada),
        eq(s.member.organizationId, shop.organizationId),
      ),
    );
  assert.equal(await forgetFormerMembers(db, { limit: 10 }), 1);
  assert.ok((await stored(id)).removedAt);
  assert.ok("wait" in (await claim(db, shop, agent, adas())).access);
  assert.deepEqual(await report([says(id)]), ["one"]);
});

void test("each coding tool gets its preferred compatible wire from the only matching connection", async () => {
  const connection = await addConnection(db, shop, null, "openai-chat", {
    wires: ["anthropic-messages", "openai-chat", "openai-responses"],
  });
  for (const [harness, wire] of [
    ["claude-code", "anthropic-messages"],
    ["codex", "openai-responses"],
    ["copilot", "openai-responses"],
    ["opencode", "openai-chat"],
    ["pi", "openai-chat"],
  ] as const) {
    const agent = await addAgent(db, shop, { harness });
    const { access, attemptId } = await claim(db, shop, agent);
    assert.ok("key" in access);
    assert.deepEqual(access.wires, [wire]);
    const [attempt] = await db
      .select()
      .from(s.sessionAttempt)
      .where(eq(s.sessionAttempt.id, attemptId));
    assert.equal(attempt!.connectionId, connection);
  }
});

void test("an explicit personal connection never discloses its name to a different requester", async () => {
  const modelConnectionId = await addConnection(
    db,
    shop,
    null,
    "anthropic-messages",
    { ownerId: shop.ada, name: "Ada's private account" },
  );
  const agent = await addAgent(db, shop, {
    modelConnectionId,
    ownerId: shop.ada,
  });
  const wait = waitOf((await claim(db, shop, agent)).access);
  assert.equal(wait.on, "setup");
  assert.doesNotMatch(wait.text, /Ada's private account/);
});

void test("hiring and editing save a compatible tool and connection together, never another person's plan", async () => {
  const personal = await connect(
    { ...plan, codingTool: "codex", key: undefined, baseUrl: undefined },
    shop.ada,
  );
  const fields = {
    kind: "runner",
    name: "Builder",
    handle: "builder",
    harness: "codex",
    access: "write",
    modelConnectionId: personal.id,
    runtimeMode: "auto-accept-edits",
    toolOptions: { reasoningEffort: "high" },
    maxWorkMinutes: 45,
  };
  await rejects(run("createAgent", fields), "not_found");
  const { agent } = await run<{
    agent: AgentEntity;
  }>("createAgent", fields, shop.ada);
  assert.equal(agent.modelConnectionId, personal.id);
  assert.equal(agent.runtimeMode, "auto-accept-edits");
  assert.deepEqual(agent.toolOptions, fields.toolOptions);
  assert.equal(agent.maxWorkMinutes, 45);
  const connection = await connect();
  const updates = {
    agentId: agent.id,
    harness: "claude-code",
    modelConnectionId: connection.id,
    model: "big",
    toolOptions: { effort: "medium" },
  };
  await rejects(run("updateAgent", updates), "forbidden");
  await rejects(
    run(
      "updateAgent",
      { ...updates, harness: "codex", toolOptions: {} },
      shop.ada,
    ),
    "validation",
  );
  await rejects(
    run(
      "updateAgent",
      { ...updates, toolOptions: { effort: "unknown" } },
      shop.ada,
    ),
    "validation",
  );
  await run("updateAgent", updates, shop.ada);
  const [saved] = await db
    .select()
    .from(s.agent)
    .where(
      and(
        eq(s.agent.organizationId, shop.organizationId),
        eq(s.agent.id, agent.id),
      ),
    );
  assert.equal(saved?.modelConnectionId, connection.id);
  assert.deepEqual(saved?.toolOptions, updates.toolOptions);
  assert.equal(saved?.runtimeMode, "auto-accept-edits");
  const other = await addShop(db);
  const foreign = await addConnection(
    db,
    other,
    provider.url,
    "anthropic-messages",
  );
  await rejects(
    run("updateAgent", { ...updates, modelConnectionId: foreign }, shop.ada),
    "not_found",
  );
});

void test("the installation model is private, requires machine consent and never pools usage across organizations", async () => {
  const other = await addShop(db);
  setAiState(
    environmentState({
      LICTORY_AI_PROVIDER: "anthropic",
      LICTORY_AI_MODEL: "big",
      LICTORY_AI_BASE_URL: provider.url + "/v1",
      LICTORY_AI_API_KEY: SECRET,
    }),
  );
  try {
    const [shared] = await list();
    assert.ok(shared?.installation);
    assert.equal(shared.enabled, false);
    assert.equal(shared.settings, null);
    assert.deepEqual(shared.steps, []);
    assert.ok(!JSON.stringify(shared).includes(SECRET));
    assert.ok(!JSON.stringify(shared).includes(provider.url));
    await rejects(
      run("removeModelConnection", { connectionId: shared.id }),
      "not_found",
    );
    const agent = await addAgent(db, shop);
    assert.ok("wait" in (await claim(db, shop, agent)).access);
    await db
      .insert(s.instanceAiSetting)
      .values({ id: "instance", machines: true });
    const access = (await claim(db, shop, agent)).access;
    const key = keyOf(access);
    assert.ok(!JSON.stringify(access).includes(SECRET));
    provider.answer = json(
      200,
      {
        type: "message",
        usage: { input_tokens: 10, output_tokens: 2 },
        content: [{ type: "text", text: provider.url + " " + SECRET }],
      },
      {
        "x-ratelimit-remaining": "123",
      },
    );
    const response = await ask(key);
    assert.equal(response.status, 200);
    const body = await response.text();
    assert.ok(!body.includes(SECRET));
    assert.ok(!body.includes(provider.url));
    assert.equal(provider.seen[0]?.headers["x-api-key"], SECRET);
    assert.equal(response.headers.get("x-ratelimit-remaining"), null);
    assert.equal(
      (
        await getUsage(db, shop.owner, {
          organizationId: shop.organizationId,
          group: "purpose",
        })
      ).total.calls,
      1,
    );
    assert.equal(
      (
        await getUsage(db, other.owner, {
          organizationId: other.organizationId,
          group: "purpose",
        })
      ).total.calls,
      0,
    );
    // A model of their own comes first, and leaves nothing to choose.
    const company = await addConnection(db, shop, provider.url);
    const own = keyOf((await claim(db, shop, agent)).access);
    assert.equal((await grantOf(db, own))?.connection.id, company);
    await db.update(s.instanceAiSetting).set({ machines: false });
    assert.equal((await ask(key)).status, 401);
  } finally {
    setAiState(undefined);
    await db.delete(s.instanceAiSetting);
  }
});

void test("only the administrator can choose a shared key of this organization for Work", async () => {
  const shared = await connect();
  const other = await addShop(db);
  const foreign = await addConnection(db, other, provider.url);
  const own = await addConnection(
    db,
    shop,
    provider.url,
    "anthropic-messages",
    { ownerId: shop.owner },
  );
  const coding = await addConnection(db, shop, null, "anthropic-messages", {
    provider: "plan",
    codingTool: "codex",
    secret: null,
  });
  const choose = (connectionId: string, user = shop.owner) =>
    run("chooseWorkModel", { connectionId, model: "big" }, user);
  await rejects(choose(own), "validation");
  await rejects(choose(coding), "validation");
  await rejects(choose(foreign), "not_found");
  await rejects(choose(shared.id, shop.ada), "forbidden");
  assert.equal(await modelForWork(db, shop.organizationId), null);
  // A server that asks for no key serves Work as it serves agents.
  const keyless = await addConnection(db, shop, provider.url, "openai-chat", {
    provider: "self-hosted",
    secret: null,
  });
  await choose(keyless);
  assert.equal((await modelForWork(db, shop.organizationId))?.id, keyless);
  await choose(shared.id);
  assert.equal((await modelForWork(db, shop.organizationId))?.id, shared.id);
  assert.equal(await modelForWork(db, other.organizationId), null);
  await rejects(
    run("removeModelConnection", { connectionId: shared.id }),
    "validation",
  );
  await rejects(
    run("updateModelConnection", { connectionId: shared.id, enabled: false }),
    "validation",
  );
});

void test("machines list only usable plans in their scope", async () => {
  const planFor = (
    ownerId: string | null,
    codingTool: "claude" | "codex" | "copilot",
    enabled = true,
  ) =>
    addConnection(db, shop, null, "anthropic-messages", {
      ownerId,
      codingTool,
      provider: "plan",
      enabled,
      secret: null,
      wires: [],
      models: [],
    });
  const shared = await planFor(null, "codex");
  const mine = await planFor(shop.ada, "claude");
  const theirs = await planFor(shop.bo, "claude");
  await planFor(null, "codex", false);
  await planFor(shop.ada, "copilot");
  const runner = await machineRow();
  const ids = async (ownerId: string | null) =>
    (await plansFor(db, { ...runner, ownerId })).map((p) => p.id).sort();
  assert.deepEqual(await ids(shop.ada), [shared, mine].sort());
  assert.deepEqual(await ids(null), [shared]);
  assert.deepEqual(
    await db.transaction((tx) =>
      reportSignIns(tx, { ...runner, ownerId: shop.ada }, [says(theirs)]),
    ),
    ["one"],
  );
});
