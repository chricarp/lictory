import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { eq } from "drizzle-orm";
import { invoke } from "@lictory/core/capabilities/registry";
import * as s from "@lictory/core/db/schema";
import type { SessionEntity } from "@lictory/core/factory/entities";
import { claim } from "@lictory/core/factory/machines/claim";
import { keepConversation } from "@lictory/core/factory/machines/work";
import {
  addAgent,
  addMachine,
  addWorld,
  installCodeHost,
  lose,
  removeCodeHost,
  run,
  sessionOf,
  skipWait,
  start,
  web,
  type World,
} from "@lictory/core/factory/machines/machines.test-helper";
import { retrySession } from "@lictory/core/factory/sessions";
import { removeModelConnection } from "@lictory/core/gateway/connections";
import {
  addConnection,
  openDatabase,
} from "@lictory/core/gateway/gateway.test-helper";
import type { MachineReport } from "@lictory/machine-protocol/protocol";

const database = await openDatabase(process.env.SCHEMA_TEST_DATABASE_URL);
const { db } = database;
before(installCodeHost);
after(async () => {
  removeCodeHost();
  await database.close();
});

const both: MachineReport["harnesses"] = [
  { id: "claude", version: "2.1.0" },
  { id: "codex", version: "1.0.0" },
];
const claude = (connectionId: string, model = "small") => ({
  codingTool: "claude",
  model,
  connectionId,
});
const continued = async (
  world: World,
  sessionId: string,
  fields: object = {},
) =>
  (
    (await invoke(web(db, world.owner), "continueAgentSession", {
      organizationId: world.organizationId,
      sessionId,
      text: "Now the tests.",
      ...fields,
    })) as { session: SessionEntity }
  ).session;

void test("a session without a choice runs with its agent's model, as it is when the machine takes it", async () => {
  const world = await addWorld(db);
  const { id, chosenModel } = await start(db, world);
  assert.equal(chosenModel, null);
  await db
    .update(s.agent)
    .set({ model: "small", toolOptions: { effort: "high" } })
    .where(eq(s.agent.id, world.agent.id));
  const { given } = await run(db, world.first);
  assert.equal(given.job.id, id);
  assert.equal(given.profile.model, "small");
  assert.deepEqual(given.profile.options, { effort: "high" });
});

void test("the chosen model runs this work with the tool that speaks to it, and the agent stays as it is", async () => {
  const world = await addWorld(db);
  world.agent = await addAgent(db, world.organizationId, world.owner, {
    toolOptions: { effort: "high" },
    instructions: "Be brief.",
  });
  const responses = await addConnection(
    db,
    world.shop,
    "http://127.0.0.1:9",
    "openai-responses",
  );
  const choice = {
    codingTool: "codex",
    model: "small",
    connectionId: responses,
  };
  const session = await start(db, world, { model: choice });
  assert.deepEqual(session.chosenModel, choice);
  // Its machines have only the agent's own tool.
  assert.equal(await claim(db, world.first), null);
  const able = await addMachine(db, world.organizationId, world.owner, {
    name: "node-3",
    report: { harnesses: both },
  });
  const { given } = await run(db, able);
  assert.equal(given.job.id, session.id);
  assert.equal(given.profile.harness, "codex");
  assert.equal(given.profile.model, "small");
  assert.deepEqual(given.profile.options, {});
  assert.deepEqual(given.profile.gateway?.wires, ["openai-responses"]);
  assert.match(given.job.prompt, /Be brief\./);
  assert.match(given.job.trailers!.join("\n"), /Lictory-Model: small/);
  const [key] = await db
    .select()
    .from(s.gatewayKey)
    .where(eq(s.gatewayKey.sessionId, session.id));
  assert.deepEqual(
    [key!.connectionId, key!.models, key!.agentId],
    [responses, ["small"], world.agent.id],
  );
  const [agent] = await db
    .select()
    .from(s.agent)
    .where(eq(s.agent.id, world.agent.id));
  assert.deepEqual([agent!.harness, agent!.model], ["claude-code", "big"]);
});

void test("nobody works with a model that is not theirs, or that does not fit", async () => {
  const world = await addWorld(db);
  const other = await addWorld(db);
  const adas = await addConnection(
    db,
    world.shop,
    "http://127.0.0.1:9",
    "anthropic-messages",
    { ownerId: world.ada },
  );
  const off = await addConnection(
    db,
    world.shop,
    "http://127.0.0.1:9",
    "anthropic-messages",
    { enabled: false },
  );
  const { id } = await start(db, world);
  await (await run(db, world.first)).end("completed");
  const count = async () =>
    (
      await db
        .select({ id: s.agentSession.id })
        .from(s.agentSession)
        .where(eq(s.agentSession.organizationId, world.organizationId))
    ).length;
  const before = await count();
  for (const [model, why] of [
    [claude(adas), /no longer available to you/],
    [claude(other.connectionId), /no longer available to you/],
    [claude(crypto.randomUUID()), /no longer available to you/],
    [claude(off), /turned off/],
    [claude(world.connectionId, "gone"), /no model gone/],
    [
      { ...claude(world.connectionId), codingTool: "codex" },
      /share no protocol/,
    ],
  ] as const) {
    await assert.rejects(start(db, world, { model }), why);
    await assert.rejects(continued(world, id, { model }), why);
  }
  assert.equal(await count(), before);
  // Her own work may use it, also with an agent somebody else owns.
  const hers = await start(db, world, { model: claude(adas) }, world.ada);
  const { given } = await run(db, world.first);
  assert.equal(given.job.id, hers.id);
  // And nobody else directs that work.
  await assert.rejects(
    invoke(web(db, world.owner), "sendAgentSessionMessage", {
      organizationId: world.organizationId,
      sessionId: hers.id,
      text: "Stop there.",
    }),
    /one person's own connection/,
  );
});

void test("the choice stays with its work: a lost machine, a retry and a continuation keep it", async () => {
  const world = await addWorld(db);
  const choice = claude(world.connectionId);
  const { id } = await start(db, world, { model: choice });
  const first = await run(db, world.first);
  assert.equal(first.given.profile.model, "small");
  await lose(db, first.given.attemptId);
  await skipWait(db, id);
  const second = await run(db, world.second);
  assert.equal(second.given.job.id, id);
  assert.equal(second.given.profile.model, "small");
  await second.end("failed", { cause: "setup", error: "No." });
  const { organizationId, owner } = world;
  await retrySession(db, { userId: owner }, { organizationId, sessionId: id });
  const third = await run(db, world.first);
  assert.equal(third.given.profile.model, "small");
  await third.end("completed");

  const next = await continued(world, id);
  assert.deepEqual(next.chosenModel, choice);
  const fourth = await run(db, world.first);
  assert.equal(fourth.given.profile.model, "small");
  await fourth.end("completed");
  const own = await continued(world, next.id, { model: null });
  assert.equal(own.chosenModel, null);
  assert.equal((await run(db, world.first)).given.profile.model, "big");
});

void test("a removed connection leaves its work waiting, and other work of the agent goes on", async () => {
  const world = await addWorld(db);
  const extra = await addConnection(db, world.shop, "http://127.0.0.1:9");
  await db
    .update(s.agent)
    .set({ modelConnectionId: world.connectionId })
    .where(eq(s.agent.id, world.agent.id));
  const { id } = await start(db, world, { model: claude(extra) });
  const usual = await start(db, world);
  const later = await start(db, world);
  await removeModelConnection(db, world.owner, {
    organizationId: world.organizationId,
    connectionId: extra,
  });
  const { given } = await run(db, world.first);
  assert.equal(given.job.id, usual.id);
  assert.equal(given.profile.model, "big");
  // The reason belongs to the work with that model alone.
  assert.equal((await sessionOf(db, later.id)).waitingFor, null);
  assert.equal((await run(db, world.first)).given.job.id, later.id);
  assert.equal(await claim(db, world.first), null);
  const waiting = await sessionOf(db, id);
  assert.equal(waiting.status, "queued");
  assert.match(waiting.waitingFor!.text, /was removed.*another model/s);
  assert.equal((await sessionOf(db, usual.id)).waitingFor, null);
});

void test("a conversation goes on with another model, and never with another coding tool", async () => {
  const world = await addWorld(db);
  await addConnection(db, world.shop, "http://127.0.0.1:9", "openai-responses");
  const machine = await addMachine(db, world.organizationId, world.owner, {
    name: "node-3",
    report: { harnesses: both },
  });
  const inherits = async (model: object | undefined) => {
    const { id } = await start(db, world);
    const a = await run(db, machine);
    await keepConversation(
      db,
      machine,
      a.lease,
      { inputSeq: 0 },
      Buffer.from("conversation"),
    );
    await a.end("completed");
    await continued(world, id, { model });
    const b = await run(db, machine);
    await b.end("completed");
    return b.given.job.conversationOf === id;
  };
  assert.equal(await inherits(undefined), true);
  assert.equal(await inherits(claude(world.connectionId)), true);
  assert.equal(await inherits({ codingTool: "codex", model: "small" }), false);
});
