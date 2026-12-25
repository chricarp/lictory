import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { and, eq } from "drizzle-orm";
import * as s from "@lictory/core/db/schema";
import { updateAgent } from "@lictory/core/factory/agents";
import {
  memberChange,
  selectMemberChange,
} from "@lictory/core/factory/machines/candidates";
import {
  keepWork,
  readWork,
  saveChange,
} from "@lictory/core/factory/machines/work";
import { claim } from "@lictory/core/factory/machines/claim";
import {
  addAgent,
  addWorld,
  attemptOf,
  installCodeHost,
  lose,
  removeCodeHost,
  run,
  sessionOf,
  skipWait,
  start,
  sha,
} from "@lictory/core/factory/machines/machines.test-helper";
import {
  answerApproval,
  continueSession,
  interruptSession,
  retrySession,
  sendSessionMessage,
  sessionEvents,
} from "@lictory/core/factory/sessions";
import { recordUsage } from "@lictory/core/gateway/usage";
import { setBudget } from "@lictory/core/gateway/budgets";
import { callFailed, callWorked } from "@lictory/core/gateway/breaker";
import { closeGateway, grantOf } from "@lictory/core/gateway/calls";
import {
  addConnection,
  openDatabase,
  recordsOf,
  until,
} from "@lictory/core/gateway/gateway.test-helper";
import {
  bodies,
  json,
  openProvider,
} from "@lictory/core/gateway/provider.test-helper";
import { serveModels } from "@lictory/core/gateway/serve";
import { MAX_RECOVERIES } from "@lictory/core/factory/machines/recovery";
import type { SessionAgent } from "@lictory/machine-protocol/events";

const database = await openDatabase(process.env.SCHEMA_TEST_DATABASE_URL);
const { db } = database;
before(installCodeHost);
after(async () => {
  removeCodeHost();
  await closeGateway(db);
  await database.close();
});

void test("a crew is scoped to the requester, organization, project and permissions", async () => {
  const w = await addWorld(db);
  const other = await addWorld(db);
  const member = (fields: object) =>
    addAgent(db, w.organizationId, w.ada, { ...fields });
  for (const agent of [
    other.agent,
    await member({ shared: false }),
    await member({ access: "read" }),
    await member({ projectIds: [w.projectId] }),
  ])
    await assert.rejects(
      start(db, w, { crew: [agent.id] }),
      /organization|private|access|project/,
    );
  await assert.rejects(start(db, w, { crew: [w.agent.id] }), /lead/);
  const owned = await member({});
  await assert.rejects(
    updateAgent(db, w.ada, w.organizationId, w.agent.id, { crew: [owned.id] }),
    /owner/,
  );
  await updateAgent(db, w.owner, w.organizationId, w.agent.id, {
    crew: [owned.id],
    way: "compare",
  });
  const session = await start(db, w);
  await updateAgent(db, w.owner, w.organizationId, w.agent.id, {
    way: "solo",
    crew: [],
  });
  await updateAgent(db, w.ada, w.organizationId, owned.id, { shared: false });
  assert.equal(await claim(db, w.first), null);
  assert.match((await sessionOf(db, session.id)).waitingFor!.text, /private/);
});

void test("a missing member is named, compare waits without grants, a mixed crew gets no personal connection or plan", async () => {
  const w = await addWorld(db);
  const absent = await addAgent(db, w.organizationId, w.owner, {
    name: "Dev",
    harness: "codex",
  });
  const id = (await start(db, w, { way: "crew", crew: [absent.id] })).id;
  const a = await run(db, w.first);
  assert.equal(a.given.profile.helpers.length, 0);
  const actor = { userId: w.owner, agent: null };
  assert.match(
    JSON.stringify(
      await sessionEvents(db, actor, {
        organizationId: w.organizationId,
        sessionId: id,
      }),
    ),
    /Dev was left out/,
  );
  await a.end("completed");
  const other = await addAgent(db, w.organizationId, w.ada, { name: "Other" });
  await db
    .update(s.agent)
    .set({ modelConnectionId: w.connectionId })
    .where(eq(s.agent.id, w.agent.id));
  const personal = await addConnection(db, w.shop, null, "anthropic-messages", {
    ownerId: w.owner,
  });
  await db
    .update(s.agent)
    .set({ modelConnectionId: personal })
    .where(eq(s.agent.id, other.id));
  const b = await start(db, w, { crew: [other.id], way: "compare" });
  assert.equal(await claim(db, w.first), null);
  assert.match(
    (await sessionOf(db, b.id)).waitingFor!.text,
    /owned by one person/,
  );
  await db
    .update(s.modelConnection)
    .set({ ownerId: null, provider: "plan", codingTool: "claude" })
    .where(eq(s.modelConnection.id, personal));
  assert.equal(await claim(db, w.first), null);
  assert.match(
    (await sessionOf(db, b.id)).waitingFor!.text,
    /owned by one person/,
  );
  assert.equal(
    (
      await db
        .select()
        .from(s.gatewayKey)
        .where(eq(s.gatewayKey.sessionId, b.id))
    ).length,
    0,
  );
});

void test("a member's own key, usage, budget and trouble end independently of the lead", async () => {
  const w = await addWorld(db);
  const provider = await openProvider(json(200, bodies["anthropic-messages"]));
  try {
    await db
      .update(s.modelConnection)
      .set({ baseUrl: provider.url })
      .where(eq(s.modelConnection.id, w.connectionId));
    const member = await addAgent(db, w.organizationId, w.owner, {
      model: "small",
    });
    const session = await start(db, w, { crew: [member.id], way: "review" });
    const a = await run(db, w.first);
    const { helpers, gateway } = a.given.profile;
    const key = helpers[0]!.gateway!.key;
    const grant = await grantOf(db, key);
    const lead = await grantOf(db, gateway!.key);
    assert.ok(grant && lead);
    assert.equal(grant.agentId, member.id);
    assert.notEqual(key, gateway!.key);
    const call = (model: string) =>
      serveModels(
        db,
        new Request("https://lictory.example.test/api/machine/model/v1", {
          method: "POST",
          headers: { "x-api-key": key, "content-type": "application/json" },
          body: JSON.stringify({
            model,
            max_tokens: 50,
            messages: [{ role: "user", content: "Think." }],
          }),
        }),
        "anthropic-messages",
      );
    assert.ok(!(await call("big")).ok);
    assert.equal(provider.seen.length, 0);
    const reply = await call("small");
    assert.equal(reply.status, 200, await reply.text());
    const [record] = await until(
      () => recordsOf(db, session.id),
      (rows) => rows.length === 1,
    );
    assert.equal(record!.agentId, member.id);
    assert.equal(record!.inputTokens, 1200);
    await setBudget(db, w.owner, {
      organizationId: w.organizationId,
      agentId: member.id,
      period: "day",
      limitTokens: 1,
    });
    assert.equal((await call("small")).status, 402);
    await callFailed(db, lead, { cause: "budget", text: "Lead exhausted." });
    await callWorked(db, grant);
    const attempt = await attemptOf(db, a.given.attemptId);
    assert.equal(attempt.trouble?.text, "Lead exhausted.");
    assert.equal(attempt.crewTrouble[member.id], undefined);
    await a.end("completed");
    assert.equal(await grantOf(db, key), null);
    assert.equal(await grantOf(db, gateway!.key), null);
  } finally {
    await provider.close();
  }
});

const person = (
  id: string,
  kind: SessionAgent["kind"] = "crew",
): SessionAgent => ({
  id,
  parentId: kind === "lead" ? null : "lead",
  name: id,
  kind,
  codingTool: "claude",
  model: "small",
  task: "Check",
  status: "working",
  startedAt: new Date().toISOString(),
  endedAt: null,
  isolated: false,
  tokens: 12,
  canMessage: kind !== "subagent",
  canStop: true,
});

void test("steering never falls back to the lead, even after loss, and one question leaves other work on the clock", async () => {
  const w = await addWorld(db);
  const { organizationId } = w;
  const member = await addAgent(db, organizationId, w.owner);
  const { id: sessionId } = await start(db, w, {
    crew: [member.id],
    way: "crew",
  });
  const session = { organizationId, sessionId };
  const actor = { userId: w.owner, agent: null };
  const a = await run(db, w.first);
  await a.say("agent", person("lead", "lead"));
  await a.say("agent", person("reviewer"));
  await a.say("agent", person("native", "subagent"));
  await assert.rejects(
    sendSessionMessage(db, actor, {
      ...session,
      memberId: "native",
      text: "Stop",
    }),
    /subagent/,
  );
  await interruptSession(db, actor, { ...session, memberId: "native" });
  const to = { ...session, memberId: "reviewer" };
  await sendSessionMessage(db, actor, { ...to, text: "Check totals." });
  assert.deepEqual(
    (await a.inputs()).map((i) => "memberId" in i && i.memberId),
    ["native", "reviewer"],
  );
  const agent = { name: "Reviewer", id: "reviewer", participantId: member.id };
  await a.say("message", { itemId: "r", text: "Only mine", agent });
  await a.say("message", { itemId: "l", text: "Only lead" });
  assert.deepEqual(
    (await sessionEvents(db, actor, to)).map((e) => e.data.text),
    ["Check totals.", "Only mine"],
  );
  await a.say("agent", { ...person("reviewer"), status: "waiting" });
  await a.say("request", {
    agent,
    requestId: "q",
    title: "Which totals?",
    kind: "question",
    options: [],
  });
  const [asked] = await db
    .select()
    .from(s.agentApproval)
    .where(eq(s.agentApproval.sessionId, sessionId));
  assert.match(asked!.title, /Reviewer/);
  await sendSessionMessage(db, actor, { ...to, text: "More review." });
  await sendSessionMessage(db, actor, {
    ...session,
    text: "Lead, keep working.",
  });
  const waiting = await a.inputs();
  assert.ok(
    waiting.some(
      (i) => i.kind === "message" && i.text === "Lead, keep working.",
    ),
  );
  assert.ok(
    !waiting.some((i) => i.kind === "message" && i.text === "More review."),
  );
  assert.equal((await attemptOf(db, a.given.attemptId)).clockStoppedAt, null);
  await answerApproval(db, actor, {
    ...session,
    approvalId: asked!.id,
    decision: "answer",
    note: "All of them.",
  });
  await lose(db, a.given.attemptId);
  const old = await sessionOf(db, sessionId);
  assert.equal(old.workingCount, 0);
  const members = await db
    .select()
    .from(s.factoryEntity)
    .where(
      and(
        eq(s.factoryEntity.sessionId, sessionId),
        eq(s.factoryEntity.organizationId, organizationId),
      ),
    );
  assert.equal(members.length, 3);
  assert.ok(
    members.every((m) => m.data.status === "stopped" && !m.data.canMessage),
  );
  const b = await run(db, w.second);
  assert.doesNotMatch(b.given.job.prompt, /Check totals/);
  assert.ok(
    (await b.inputs()).some(
      (i) =>
        i.kind === "message" &&
        i.memberId === "reviewer" &&
        i.text === "Check totals.",
    ),
  );
});

void test("retry and continuation keep the chosen way and crew", async () => {
  const w = await addWorld(db);
  const { organizationId } = w;
  const actor = { userId: w.owner, agent: null };
  const member = await addAgent(db, organizationId, w.owner);
  const crew = [member.id];
  const { id: sessionId } = await start(db, w, { crew, way: "compare" });
  await (await run(db, w.first)).end("failed", { error: "Failed." });
  await retrySession(db, actor, { organizationId, sessionId });
  const a = await run(db, w.first);
  assert.equal(a.given.profile.way, "compare");
  assert.deepEqual(
    a.given.profile.helpers.map((m) => m.id),
    crew,
  );
  await a.end("completed");
  const next = await continueSession(db, actor, {
    organizationId,
    sessionId,
    text: "Again.",
  });
  assert.equal(next.way, "compare");
  assert.deepEqual(next.crew, crew);
});

void test("a guest uses the lead's budget and a saved candidate is kept across continuation", async () => {
  const w = await addWorld(db);
  const { organizationId } = w;
  const actor = { userId: w.owner, agent: null };
  const { id: sessionId } = await start(db, w, {
    way: "compare",
    crew: [
      { codingTool: "claude", model: "small", connectionId: w.connectionId },
    ],
  });
  const a = await run(db, w.first);
  const guest = a.given.profile.helpers[0]!;
  assert.equal((await grantOf(db, guest.gateway!.key))!.agentId, w.agent.id);
  const member = {
    id: "builder",
    path: "example/one",
    branch: "one",
    ref: null,
  };
  const input = {
    organizationId,
    sessionId,
    generation: a.given.generation,
    memberId: member.id,
  };
  await a.say("agent", {
    ...person(member.id),
    participantId: guest.id,
    isolated: true,
  });
  const change = { base: sha(1), head: sha(2) };
  const bundle = Buffer.from("candidate commits");
  await keepWork(db, w.first, a.lease, { ...change, member }, bundle);
  await saveChange(db, w.first, a.lease, {
    ...change,
    memberId: member.id,
    patch: "candidate patch",
    files: [],
    truncated: false,
  });
  await a.say("command", {
    agent: { id: "builder", name: "Guest" },
    itemId: "one",
    command: "bun test",
    check: true,
    status: "completed",
    exitCode: 0,
  });
  await a.end("completed");
  const result = await memberChange(db, actor, input);
  assert.equal(result.patch, "candidate patch");
  assert.deepEqual(result.checks, [{ command: "bun test", exitCode: 0 }]);
  await assert.rejects(
    memberChange(db, actor, { ...input, organizationId: crypto.randomUUID() }),
  );
  const next = await selectMemberChange(db, actor, input);
  const b = await run(db, w.second);
  assert.equal(b.given.job.id, next.sessionId);
  assert.ok(b.given.job.prompt.includes(sha(2)));
  const [tree] = b.given.repository.worktrees!;
  assert.equal(tree!.head, change.head);
  assert.deepEqual(await readWork(db, w.second, b.lease, tree), bundle);
});

void test("a refused member plan leaves the lead connected and records the member's reported usage", async () => {
  const w = await addWorld(db);
  const { organizationId } = w;
  const plan = await addConnection(db, w.shop, null, "anthropic-messages", {
    provider: "plan",
    secret: null,
    wires: [],
    models: [],
    codingTool: "claude",
    ownerId: w.owner,
  });
  const member = await addAgent(db, organizationId, w.owner, { model: null });
  await db
    .update(s.agent)
    .set({ modelConnectionId: plan })
    .where(eq(s.agent.id, member.id));
  await db
    .update(s.agent)
    .set({ modelConnectionId: w.connectionId })
    .where(eq(s.agent.id, w.agent.id));
  await db.insert(s.machineSignIn).values({
    organizationId,
    connectionId: plan,
    runnerId: w.first.id,
    serial: "serial-1",
    state: "signed_in",
  });
  const session = await start(db, w, { way: "review", crew: [member.id] });
  const a = await run(db, w.first);
  assert.equal(a.given.profile.helpers[0]?.signIn?.connectionId, plan);
  const agent = { name: "Reviewer", id: "reviewer", participantId: member.id };
  await a.say("agent", {
    ...person("reviewer"),
    participantId: member.id,
    usage: { inputTokens: 10, cachedInputTokens: 1, outputTokens: 20 },
  });
  await a.say("error", {
    agent,
    message: "Sign in again",
    signInRefused: true,
  });
  const held = await attemptOf(db, a.given.attemptId);
  assert.equal(held.trouble, null);
  assert.equal(held.crewTrouble[member.id]?.on, "sign_in");
  await a.end("completed");
  const [usage] = await recordsOf(db, session.id);
  assert.equal(usage!.agentId, member.id);
  assert.equal(usage!.inputTokens, 11);
  assert.equal(usage!.connectionId, plan);
});

void test("a plan lead and a gateway member both count, and a second sign-in for the same tool stays out", async () => {
  const w = await addWorld(db);
  const { organizationId } = w;
  const plan = () =>
    addConnection(db, w.shop, null, "anthropic-messages", {
      provider: "plan",
      secret: null,
      wires: [],
      models: [],
      codingTool: "claude",
      ownerId: w.owner,
    });
  const first = await plan(),
    second = await plan();
  const lead = await addAgent(db, organizationId, w.owner, { model: null });
  const reviewer = await addAgent(db, organizationId, w.owner, { model: null });
  for (const [agentId, modelConnectionId] of [
    [lead.id, first],
    [reviewer.id, second],
    [w.agent.id, w.connectionId],
  ] as const)
    await db
      .update(s.agent)
      .set({ modelConnectionId })
      .where(eq(s.agent.id, agentId));
  await db.insert(s.machineSignIn).values(
    [first, second].map((connectionId) => ({
      organizationId,
      connectionId,
      runnerId: w.first.id,
      serial: connectionId,
      state: "signed_in" as const,
    })),
  );
  const session = await start(db, w, {
    agentId: lead.id,
    way: "crew",
    crew: [w.agent.id, reviewer.id],
  });
  const a = await run(db, w.first);
  assert.equal(a.given.profile.signIn?.connectionId, first);
  assert.equal(a.given.profile.helpers.length, 1);
  assert.match(a.given.profile.missing!.join(" "), /another sign-in/);
  const held = await attemptOf(db, a.given.attemptId);
  assert.equal(held.connectionId, first);
  assert.deepEqual(held.plans, [first]);
  assert.deepEqual(held.crewConnections, { [w.agent.id]: w.connectionId });
  await a.say("agent", {
    ...person("lead", "lead"),
    usage: { inputTokens: 9, cachedInputTokens: 1, outputTokens: 4 },
  });
  await db.transaction((tx) =>
    recordUsage(tx, {
      organizationId,
      requestedById: w.owner,
      projectId: null,
      id: crypto.randomUUID(),
      source: "gateway",
      attemptId: held.id,
      sessionId: session.id,
      agentId: w.agent.id,
      participantId: w.agent.id,
      connectionId: w.connectionId,
      model: "big",
      estimated: false,
      atMostMicroUsd: 100,
      costMicroUsd: 40,
      inputTokens: 12,
      cachedInputTokens: 1,
      cacheWriteTokens: 0,
      outputTokens: 4,
    }),
  );
  await a.end("completed");
  const records = await recordsOf(db, session.id);
  assert.equal(records.length, 2);
  assert.equal(records.find((r) => r.agentId === lead.id)?.inputTokens, 10);
  assert.equal(
    (await sessionOf(db, session.id)).usage?.[held.id]?.inputTokens,
    22,
  );
});

void test("a shared checkout, renamed branch and removed member stay settled across attempts", async () => {
  const w = await addWorld(db);
  await start(db, w);
  const a = await run(db, w.first);
  const member = { id: "builder", path: "one", branch: "candidate", ref: null };
  const save = (id: string, path: string, branch: string) =>
    keepWork(
      db,
      w.first,
      a.lease,
      { base: sha(1), head: sha(2), member: { ...member, id, path, branch } },
      Buffer.from("earlier"),
    );
  await save("builder", "one", "candidate");
  await save("old", "two", "renamed");
  await a.say("status", {
    phase: "worktree",
    message: "The builder draft is on machine A.",
  });
  await a.release({ cause: "node" });
  const b = await run(db, w.second);
  assert.match(b.given.job.prompt, /builder draft is on machine A/);
  assert.match(b.given.job.continuation!, /builder draft is on machine A/);
  await keepWork(
    db,
    w.second,
    b.lease,
    {
      base: sha(1),
      head: sha(3),
      member: { ...member, id: "child", branch: "renamed" },
    },
    Buffer.from("latest"),
  );
  await b.release({ cause: "node" });
  const c = await run(db, w.first);
  assert.deepEqual(
    c.given.repository.worktrees?.map((t) => t.id),
    ["child"],
  );
  const removed = {
    ...member,
    id: "child",
    branch: "renamed",
    removed: true as const,
  };
  await keepWork(
    db,
    w.first,
    c.lease,
    { base: sha(1), head: sha(3), member: removed },
    Buffer.alloc(0),
  );
  await c.release({ cause: "node" });
  const d = await run(db, w.second);
  assert.deepEqual(d.given.repository.worktrees, []);
  assert.equal(
    (
      await readWork(db, w.second, d.lease, { id: "child", generation: 2 })
    )?.toString(),
    "latest",
  );
});

void test("a repeatedly missing ref stops only its session with the Git reason", async () => {
  const w = await addWorld(db);
  const { id } = await start(db, w);
  for (let n = 0; n <= MAX_RECOVERIES; n++) {
    await skipWait(db, id);
    const attempt = await run(db, w.first);
    await attempt.release({
      cause: "setup",
      reason: "The code host no longer has the commit.",
    });
  }
  const ended = await sessionOf(db, id);
  assert.equal(ended.status, "failed");
  assert.match(ended.error!, /no longer has the commit/);
  const other = await start(db, w);
  assert.equal((await run(db, w.second)).given.job.id, other.id);
});
