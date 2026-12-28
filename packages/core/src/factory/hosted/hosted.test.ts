import { connectMachine } from "@lictory/core/factory/machine.test-helper";
import { claim as machineClaim } from "@lictory/core/factory/machines/claim";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { and, asc, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import { MockLanguageModelV4 } from "ai/test";
import type { LanguageModelV4CallOptions } from "@ai-sdk/provider";
import * as s from "@lictory/core/db/schema";
import { PROTOCOL, type Command } from "@lictory/core/contracts/protocol";
import { seedOrganization } from "@lictory/core/domain/organization";
import { executeMutation } from "@lictory/core/domain/service";
import {
  noEffects,
  type CapabilityContext,
  type Principal,
} from "@lictory/core/capabilities/core";
import { capabilitiesFor, invoke } from "@lictory/core/capabilities/registry";
import { postMessage } from "@lictory/core/channels/writer";
import { installFactoryLoop } from "@lictory/core/factory/loop";
import {
  setSessionLeaseListener,
  setSessionThreadPublisher,
} from "@lictory/core/factory/ports";
import { resetClaimPorts } from "@lictory/core/claims/ports";
import { registerAgentDirectory } from "@lictory/core/channels/agents";
import { sessionCardId } from "@lictory/core/factory/thread-ids";
import {
  ensureHostedRunner,
  renewHostedLease,
} from "@lictory/core/factory/runners";
import {
  appendHostedEvents,
  recoverExpiredSessions,
  startHostedRun,
} from "@lictory/core/factory/sessions";
import type {
  AgentEntity,
  SessionEntity,
} from "@lictory/core/factory/entities";
import { carriedByRetry } from "@lictory/core/factory/hosted/executor";
import { rebuildRun } from "@lictory/core/factory/hosted/conversation";
import { replayable } from "@lictory/core/factory/hosted/tools";
import {
  nextHostedWork,
  processHostedSessions,
} from "@lictory/core/factory/hosted/work";
import type { HostedConfig } from "@lictory/core/factory/hosted/config";
import {
  setAgentConnectors,
  setConnectorTool,
  type ConnectorView,
} from "@lictory/core/connectors/connectors";
import { mockServer } from "@lictory/core/connectors/mock-mcp.test-helper";

// Hosted agents (docs/internals/factory.md#hosted-sessions): sessions that
// Lictory's worker runs with the organization's model, through the
// Factory's own session machinery. The model is a script; everything else
// (the log, leases, approvals, capabilities, cards) is the real thing.

const adminUrl =
  process.env.SCHEMA_TEST_DATABASE_URL ??
  "postgresql://lictory:lictory@localhost:5432/postgres";
const databaseName = `lictory_hosted_test_${crypto.randomUUID().replaceAll("-", "")}`;
const admin = postgres(adminUrl, { max: 1, onnotice: () => undefined });
const url = new URL(adminUrl);
url.pathname = `/${databaseName}`;
const client = postgres(url.toString(), { max: 8, onnotice: () => undefined });
const db = drizzle(client, { schema: s });
let created = false;
// A provider is configured (a key that is never used: the model is a
// script); the developer's own AI settings never change the outcome.
const aiSettings = Object.keys(process.env).filter(
  (k) => k.startsWith("LICTORY_AI_") || k.startsWith("OPENAI_"),
);
const saved = Object.fromEntries(aiSettings.map((k) => [k, process.env[k]]));
before(async () => {
  for (const k of aiSettings) delete process.env[k];
  process.env.OPENAI_API_KEY = "test-key-not-a-credential";
  // Connector credentials are sealed; the mock MCP server is on loopback.
  process.env.DELIVERY_CREDENTIALS_KEY ??= "hosted-test-key-0123456789abcdef";
  process.env.CONNECTORS_ALLOW_PRIVATE_NETWORKS = "true";
  await admin`CREATE DATABASE ${admin(databaseName)}`;
  created = true;
  await migrate(db, { migrationsFolder: "drizzle" });
  installFactoryLoop(db);
});
after(async () => {
  delete process.env.OPENAI_API_KEY;
  for (const k of aiSettings)
    if (saved[k] !== undefined) process.env[k] = saved[k];
  resetClaimPorts();
  registerAgentDirectory({
    agents: async () => [],
    search: async () => [],
    actingAgent: async () => null,
  });
  setSessionThreadPublisher(null);
  setSessionLeaseListener(null);
  await client.end();
  if (created) await admin`DROP DATABASE ${admin(databaseName)} WITH (FORCE)`;
  await admin.end();
});

const context = (principal: Principal): CapabilityContext => ({
  db,
  principal,
  effects: noEffects,
});
const web = (userId: string) => context({ userId, surface: "web" });

const config: HostedConfig = {
  perOrganization: 2,
  perWorker: 2,
  maxSteps: 8,
  maxWorkMs: 60_000,
};

// ----------------------------------------------------------- the model

type Turn = {
  text?: string;
  calls?: { name: string; input: unknown }[];
  // Holds the step until released (or aborted).
  hold?: Promise<void>;
};

// A model that plays turns in order and records what it was sent.
function scripted(turns: Turn[]) {
  const prompts: LanguageModelV4CallOptions[] = [];
  let entered: () => void = () => undefined;
  const started = new Promise<void>((resolve) => (entered = resolve));
  const model = new MockLanguageModelV4({
    doStream: async (options) => {
      const index = prompts.length;
      prompts.push(options);
      const turn = turns[index] ?? { text: "Nothing more to do." };
      entered();
      if (turn.hold)
        await Promise.race([
          turn.hold,
          new Promise((_, reject) =>
            options.abortSignal?.addEventListener("abort", () =>
              reject(
                new Error("aborted", { cause: options.abortSignal!.reason }),
              ),
            ),
          ),
        ]);
      const parts: unknown[] = [];
      if (turn.text)
        parts.push(
          { type: "text-start", id: "t" },
          { type: "text-delta", id: "t", delta: turn.text },
          { type: "text-end", id: "t" },
        );
      (turn.calls ?? []).forEach((call, n) =>
        parts.push({
          type: "tool-call",
          toolCallId: `call_${index}_${n}`,
          toolName: call.name,
          input: JSON.stringify(call.input),
        }),
      );
      parts.push({
        type: "finish",
        finishReason: {
          unified: turn.calls?.length ? "tool-calls" : "stop",
          raw: "stop",
        },
        usage: {
          inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
          outputTokens: { total: 1, text: 1, reasoning: 0 },
        },
      });
      return {
        stream: new ReadableStream({
          start(controller) {
            for (const part of parts) controller.enqueue(part as never);
            controller.close();
          },
        }),
      };
    },
  });
  return { model, prompts, started };
}

// What the model was sent, as text, for assertions.
const said = (options: LanguageModelV4CallOptions) =>
  JSON.stringify(options.prompt);
const toolNames = (options: LanguageModelV4CallOptions) =>
  (options.tools ?? []).map((t) => t.name);

// --------------------------------------------------------- the fixture

async function fixture(
  agentFields: Record<string, unknown> = {},
  name = "Northwind",
) {
  const organizationId = crypto.randomUUID();
  const [ada, bo] = [crypto.randomUUID(), crypto.randomUUID()] as const;
  await db.insert(s.user).values(
    [
      [ada, "Ada"],
      [bo, "Bo"],
    ].map(([id, userName]) => ({
      id: id!,
      name: userName!,
      email: `${id}@example.test`,
    })),
  );
  await db.insert(s.organization).values({
    id: organizationId,
    name,
    slug: `hosted-${organizationId.slice(0, 8)}`,
    createdAt: new Date(),
  });
  await db.insert(s.member).values(
    [ada, bo].map((userId, index) => ({
      id: crypto.randomUUID(),
      organizationId,
      userId,
      role: index === 0 ? "owner" : "member",
      createdAt: new Date(),
    })),
  );
  await seedOrganization(db, organizationId);
  const run = (command: Command, userId: string = ada) =>
    executeMutation(
      db,
      { userId },
      {
        protocol: PROTOCOL,
        id: crypto.randomUUID(),
        organizationId,
        command,
      },
    );
  const pay = crypto.randomUUID();
  const ops = crypto.randomUUID();
  await run({
    type: "createProject",
    visibility: "organization",
    projectId: pay,
    name: "Payments",
    key: "PAY",
  });
  await run({
    type: "createProject",
    visibility: "organization",
    projectId: ops,
    name: "Operations",
    key: "OPS",
  });
  const workspace = (await invoke(web(ada), "getWorkspace", {
    organizationId,
  })) as { types: { id: string; name: string }[] };
  const story = workspace.types.find((t) => t.name === "Story")!.id;
  const { agent } = (await invoke(web(ada), "createAgent", {
    organizationId,
    kind: "hosted",
    name: "Scribe",
    handle: `scribe_${organizationId.slice(0, 6)}`,
    access: "write",
    ...agentFields,
  })) as { agent: AgentEntity };
  const start = async (fields: Record<string, unknown> = {}) =>
    (
      (await invoke(web(ada), "startAgentSession", {
        organizationId,
        agentId: agent.id,
        prompt: "Write the acceptance criteria for refunds.",
        ...fields,
      })) as { session: SessionEntity }
    ).session;
  const session = async (id: string) =>
    (
      await db.select().from(s.agentSession).where(eq(s.agentSession.id, id))
    )[0]!;
  const events = (id: string) =>
    db
      .select()
      .from(s.agentSessionEvent)
      .where(eq(s.agentSessionEvent.sessionId, id))
      .orderBy(asc(s.agentSessionEvent.sequence));
  return {
    organizationId,
    ada,
    bo,
    pay,
    ops,
    story,
    agent,
    run,
    start,
    session,
    events,
  };
}

const work = (model: MockLanguageModelV4, extra: object = {}) =>
  processHostedSessions(db, { model, config, watchMs: 20, ...extra });

const data = (event: { data: unknown }) =>
  event.data as Record<string, unknown>;

// ----------------------------------------------------------------- tests

void test("a hosted agent works with Lictory's tools as itself, within its scope, and finishes", async () => {
  const f = await fixture();
  // Scoped to Payments: Operations is outside what it may touch.
  await invoke(web(f.ada), "updateAgent", {
    organizationId: f.organizationId,
    agentId: f.agent.id,
    projectIds: [f.pay],
  });
  const item = {
    typeId: f.story,
    parentId: null,
    title: "Refund acceptance criteria",
    description: "Given a settled payment, when a refund is requested…",
  };
  const { model, prompts } = scripted([
    {
      text: "I will write it down in Payments.",
      calls: [
        { name: "createWorkItem", input: { ...item, projectId: f.pay } },
        { name: "createWorkItem", input: { ...item, projectId: f.ops } },
      ],
    },
    { calls: [{ name: "finish", input: { summary: "Wrote PAY-1." } }] },
  ]);
  const session = await f.start();
  // No machine is involved: nothing waits for a runner.
  assert.equal(session.status, "queued");
  assert.deepEqual(await work(model), { claimed: 1, completed: 1 });

  // Its tools: Lictory's operations for its principal (never a person's
  // decisions), plus the session's own two.
  const tools = toolNames(prompts[0]!);
  assert.ok(tools.includes("createWorkItem"));
  assert.ok(tools.includes("ask_person") && tools.includes("finish"));
  assert.ok(!tools.includes("answerAgentApproval"));
  // It asks with its own ask_person, not the runner agents' askPerson.
  assert.ok(!tools.includes("askPerson"));
  assert.ok(!tools.includes("listOrganizations"));
  // The organization is filled in, never the model's to choose.
  const create = prompts[0]!.tools!.find((t) => t.name === "createWorkItem")!;
  assert.ok(
    !(
      "organizationId" in
      ((create as { inputSchema: { properties: object } }).inputSchema
        .properties ?? {})
    ),
  );
  // The system prompt: who it is, the rule about instructions, its scope.
  const system = said(prompts[0]!);
  assert.match(system, /working inside Lictory/);
  assert.match(system, /projects PAY/);

  const done = await f.session(session.id);
  assert.equal(done.status, "completed");
  assert.equal(done.resultSummary, "Wrote PAY-1.");
  const items = await db
    .select()
    .from(s.workItem)
    .where(eq(s.workItem.organizationId, f.organizationId));
  // Payments got its item; Operations was refused by the agent's scope.
  assert.deepEqual(
    items.map((i) => i.projectId),
    [f.pay],
  );
  const log = await f.events(session.id);
  const results = log.filter((e) => e.type === "tool_result");
  assert.equal(results.length, 2);
  assert.equal(data(results[0]!).isError, undefined);
  assert.equal(data(results[1]!).isError, true);
  assert.match(String(data(results[1]!).output), /"ok":false/);
  // Calls are recorded before they run, with a retry key.
  const calls = log.filter((e) => e.type === "tool_call");
  assert.ok(
    calls.every(
      (c) =>
        typeof (data(c).input as { mutationId?: unknown }).mutationId ===
        "string",
    ),
  );
  assert.ok(calls[0]!.sequence < results[0]!.sequence);
  // The model read each result before finishing.
  assert.match(said(prompts[1]!), /Refund acceptance criteria/);
  // Recorded as the agent, via its owner.
  const audit = await db
    .select()
    .from(s.agentSessionEvent)
    .where(
      and(
        eq(s.agentSessionEvent.sessionId, session.id),
        eq(s.agentSessionEvent.type, "message"),
      ),
    );
  assert.equal(data(audit[0]!).text, "I will write it down in Payments.");
});

void test("rarely used tools reach the model once it loads their family", async () => {
  const f = await fixture();
  const { model, prompts } = scripted([
    {
      calls: [
        {
          name: "createIteration",
          input: {
            projectId: f.pay,
            iterationId: crypto.randomUUID(),
            name: "Sprint 1",
            goal: null,
            startsAt: "2026-12-14",
            endsAt: "2026-12-27",
          },
        },
        { name: "load_tools", input: { families: ["planning"] } },
      ],
    },
    { calls: [{ name: "finish", input: { summary: "Ready to plan." } }] },
  ]);
  const session = await f.start();
  assert.deepEqual(await work(model), { claimed: 1, completed: 1 });

  const [first, second] = [toolNames(prompts[0]!), toolNames(prompts[1]!)];
  assert.ok(!first.includes("createIteration") && first.includes("load_tools"));
  assert.ok(first.includes("createWorkItem"));
  assert.ok(second.includes("createIteration"));
  assert.ok(second.length > first.length);
  // A tool of an unloaded family is not run, even with a valid input; its
  // answer is recorded with the call, so no later settle can run it.
  const log = await f.events(session.id);
  const results = log
    .filter((e) => e.type === "tool_result")
    .map((e) => String(data(e).output));
  const refused = log.findIndex(
    (e) =>
      e.type === "tool_result" &&
      String(data(e).output).includes("createIteration is one"),
  );
  assert.equal(log[refused - 1]!.type, "tool_call");
  assert.equal(data(log[refused - 1]!).name, "createIteration");
  assert.match(
    results[0]!,
    /createIteration is one of the planning tools: call load_tools/,
  );
  assert.match(results[1]!, /^Loaded .*createIteration/);
  const iterations = await db
    .select()
    .from(s.iteration)
    .where(eq(s.iteration.organizationId, f.organizationId));
  assert.equal(iterations.length, 0);
});

void test("a hosted agent is refused a repository or a runner", async () => {
  const f = await fixture();
  await assert.rejects(
    f.start({ repositoryUrl: "https://github.com/acme/payments.git" }),
    /works in Lictory and has no repository; use an agent that works on a machine to change code/,
  );
  await assert.rejects(
    f.start({ baseBranch: "main" }),
    /works in Lictory and has no repository/,
  );
});

void test("ask_person waits on the person; their answer resumes the session where it was", async () => {
  const f = await fixture();
  const { model, prompts } = scripted([
    {
      calls: [
        {
          name: "ask_person",
          input: {
            question: "Are partial refunds in scope?",
            why: "The story does not say.",
          },
        },
      ],
    },
    {
      calls: [
        { name: "finish", input: { summary: "Covered partial refunds." } },
      ],
    },
  ]);
  const session = await f.start();
  assert.deepEqual(await work(model), { claimed: 1, parked: 1 });
  let row = await f.session(session.id);
  assert.equal(row.status, "waiting");
  const used = () =>
    db
      .select({
        inputTokens: s.usageRecord.inputTokens,
        outputTokens: s.usageRecord.outputTokens,
        purpose: s.usageRecord.purpose,
      })
      .from(s.usageRecord)
      .where(
        and(
          eq(s.usageRecord.organizationId, f.organizationId),
          eq(s.usageRecord.sessionId, session.id),
        ),
      );
  const step = { inputTokens: 1, outputTokens: 1, purpose: "hosted" };
  assert.deepEqual(await used(), [step]);
  // Parked: no lease to expire, and nothing for a worker to do.
  assert.equal(row.leaseExpiresAt, null);
  assert.equal(await nextHostedWork(db), null);
  const [approval] = await db
    .select()
    .from(s.agentApproval)
    .where(eq(s.agentApproval.sessionId, session.id));
  assert.equal(approval!.title, "Are partial refunds in scope?");
  assert.equal(approval!.status, "pending");
  // A recovery pass never requeues a parked session.
  await recoverExpiredSessions(db, { now: new Date(Date.now() + 3_600_000) });
  assert.equal((await f.session(session.id)).status, "waiting");

  await invoke(web(f.ada), "answerAgentApproval", {
    organizationId: f.organizationId,
    sessionId: session.id,
    approvalId: approval!.id,
    decision: "answer",
    note: "Yes, partial refunds too.",
  });
  assert.deepEqual(await work(model), { claimed: 1, completed: 1 });
  row = await f.session(session.id);
  assert.equal(row.status, "completed");
  assert.equal(row.resultSummary, "Covered partial refunds.");
  // The answer reached the model as the question's result.
  assert.equal(prompts.length, 2);
  assert.match(said(prompts[1]!), /Ada answered: Yes, partial refunds too\./);
  // One attempt: waiting used none.
  assert.equal(row.attempts, 1);
  // The resumed run adds its step to the same run's total.
  assert.deepEqual(await used(), [step, step]);
});

void test("a mention starts a hosted session; its summary is posted to the thread and the card follows", async () => {
  const f = await fixture();
  const channelId = crypto.randomUUID();
  await f.run({
    type: "createChannel",
    channelId,
    kind: "public",
    name: `refunds-${channelId.slice(0, 6)}`,
  });
  const messageId = crypto.randomUUID();
  await db.transaction((tx) =>
    postMessage(
      tx,
      { userId: f.ada },
      {
        organizationId: f.organizationId,
        channelId,
        messageId,
        threadRootId: null,
        body: `@[${f.agent.handle}](agent:${f.agent.id}) draft refund criteria`,
      },
    ),
  );
  const [session] = await db
    .select()
    .from(s.agentSession)
    .where(eq(s.agentSession.organizationId, f.organizationId));
  assert.ok(session, "the mention started a session");
  assert.equal(session.repositoryId, null);
  const { model, prompts } = scripted([
    {
      calls: [
        { name: "finish", input: { summary: "Drafted the refund criteria." } },
      ],
    },
  ]);
  assert.deepEqual(await work(model), { claimed: 1, completed: 1 });
  // The channel's context is part of the system prompt.
  assert.match(said(prompts[0]!), /What Lictory tells you about this session/);
  const thread = await db
    .select()
    .from(s.channelMessage)
    .where(eq(s.channelMessage.threadRootId, messageId))
    .orderBy(asc(s.channelMessage.sequence));
  const card = thread.find((m) => m.id === sessionCardId(session.id));
  assert.equal((card!.payload as { status: string }).status, "completed");
  assert.ok(
    thread.some(
      (m) =>
        m.kind !== "card" && m.body.includes("Drafted the refund criteria."),
    ),
    "the summary is the agent's reply in the thread",
  );
});

void test("cancel stops a hosted session at once; interrupt stops it after the step", async () => {
  const f = await fixture();
  // Cancel: the model call in flight is abandoned.
  let release!: () => void;
  const held = scripted([
    { hold: new Promise<void>((r) => (release = r)), text: "never" },
  ]);
  const session = await f.start();
  const running = work(held.model);
  await held.started;
  await invoke(web(f.ada), "cancelAgentSession", {
    organizationId: f.organizationId,
    sessionId: session.id,
  });
  assert.deepEqual(await running, { claimed: 1, stopped: 1 });
  release();
  assert.equal((await f.session(session.id)).status, "canceled");
  assert.ok(!(await f.events(session.id)).some((e) => e.type === "message"));

  // Interrupt: the step finishes (its calls run), then it waits.
  let go!: () => void;
  const steps = scripted([
    {
      hold: new Promise<void>((r) => (go = r)),
      text: "Reading the workspace.",
      calls: [{ name: "getWorkspace", input: {} }],
    },
    {
      calls: [{ name: "finish", input: { summary: "Did it the short way." } }],
    },
  ]);
  const second = await f.start();
  const working = work(steps.model);
  await steps.started;
  await invoke(web(f.ada), "interruptAgentSession", {
    organizationId: f.organizationId,
    sessionId: second.id,
  });
  go();
  assert.deepEqual(await working, { claimed: 1, parked: 1 });
  assert.equal((await f.session(second.id)).status, "waiting");
  const log = await f.events(second.id);
  assert.ok(
    log.some((e) => e.type === "tool_result"),
    "the step's call ran",
  );
  assert.equal(steps.prompts.length, 1);
  // The next message resumes it, and the model reads it.
  await invoke(web(f.ada), "sendAgentSessionMessage", {
    organizationId: f.organizationId,
    sessionId: second.id,
    text: "Skip the workspace; keep it short.",
  });
  assert.deepEqual(await work(steps.model), { claimed: 1, completed: 1 });
  assert.match(said(steps.prompts[1]!), /Skip the workspace; keep it short\./);
  assert.equal(
    (await f.session(second.id)).resultSummary,
    "Did it the short way.",
  );
});

void test("a stopped worker's session resumes from its log: safe calls run again, uncertain ones never", async () => {
  const f = await fixture();
  const session = await f.start();
  // A worker takes the session, records a step with two calls and stops
  // before recording their results.
  const first = (await nextHostedWork(db))!;
  assert.equal(first.session.id, session.id);
  await startHostedRun(db, first.runner, session.id, first.leaseToken);
  // The session's agent, as the executor acts.
  const principal: Principal = {
    userId: f.ada,
    surface: "mcp",
    tokenId: (await f.session(session.id)).accessTokenId,
    client: "Lictory (hosted)",
    agentName: f.agent.name,
    agent: {
      id: f.agent.id,
      organizationId: f.organizationId,
      name: f.agent.name,
      handle: f.agent.handle,
      access: "write",
      projectIds: null,
      sessionId: session.id,
    },
    access: "write",
  };
  const risky = capabilitiesFor(principal).find((c) => !replayable(c))!;
  assert.ok(risky, "some capability is not safe to repeat");
  const mutationId = crypto.randomUUID();
  const input = {
    mutationId,
    projectId: f.pay,
    typeId: f.story,
    parentId: null,
    title: "Partial refunds",
    description: "",
  };
  await appendHostedEvents(db, first.runner, session.id, first.leaseToken, [
    {
      seq: 1,
      type: "status",
      at: new Date().toISOString(),
      data: { phase: "model_step" },
    },
    {
      seq: 2,
      type: "tool_call",
      at: new Date().toISOString(),
      data: { callId: "c1", name: "createWorkItem", input },
    },
    {
      seq: 3,
      type: "tool_call",
      at: new Date().toISOString(),
      data: { callId: "c2", name: risky.name, input: {} },
    },
    // The calls had started to run.
    {
      seq: 4,
      type: "status",
      at: new Date().toISOString(),
      data: { phase: "settling" },
    },
  ]);
  // The first call had run (its result was lost with the worker).
  await invoke(context(principal), "createWorkItem", {
    organizationId: f.organizationId,
    ...input,
  });
  // The lease runs out; recovery requeues it (an attempt is used).
  await db
    .update(s.agentSession)
    .set({ leaseExpiresAt: new Date(Date.now() - 1000) })
    .where(eq(s.agentSession.id, session.id));
  assert.equal(
    await renewHostedLease(db, first.runner, session.id, first.leaseToken),
    false,
  );
  await assert.rejects(
    startHostedRun(db, first.runner, session.id, first.leaseToken),
    /no longer holds/,
  );
  await recoverExpiredSessions(db);
  assert.equal((await f.session(session.id)).status, "queued");

  const { model, prompts } = scripted([
    {
      calls: [{ name: "finish", input: { summary: "Resumed and finished." } }],
    },
  ]);
  assert.deepEqual(await work(model), { claimed: 1, completed: 1 });
  const row = await f.session(session.id);
  assert.equal(row.attempts, 2);
  // The retried create replayed: one item, not two.
  const items = await db
    .select()
    .from(s.workItem)
    .where(eq(s.workItem.organizationId, f.organizationId));
  assert.equal(items.length, 1);
  // The uncertain call was not run again, and both the log and the model
  // were told so.
  const log = await f.events(session.id);
  const results = new Map(
    log
      .filter((e) => e.type === "tool_result")
      .map((e) => [data(e).callId, data(e)]),
  );
  assert.equal(results.get("c1")!.isError, undefined);
  assert.equal(results.get("c2")!.isError, true);
  assert.match(String(results.get("c2")!.output), /outcome is uncertain/);
  assert.ok(
    log.some(
      (e) =>
        e.type === "error" &&
        String(data(e).message).includes("outcome is uncertain"),
    ),
  );
  assert.match(said(prompts[0]!), /outcome is uncertain/);
  // One model call: the recorded step was never asked again.
  assert.equal(prompts.length, 1);
});

void test("a connector tool that asks first waits for a person; approved it runs once, declined never", async () => {
  const f = await fixture();
  const token = "sk-live-hosted-connector-0123456789";
  const server = await mockServer({ token });
  server.state.tools = [
    {
      name: "export_users",
      description: "Export users.",
      result: (args) => `exported ${String(args.query)}`,
    },
  ];
  try {
    const { connector } = (await invoke(web(f.ada), "createConnector", {
      organizationId: f.organizationId,
      name: "PostHog",
      url: server.url,
      auth: { kind: "bearer", secret: token },
    })) as { connector: ConnectorView };
    await setConnectorTool(db, f.ada, {
      organizationId: f.organizationId,
      connectorId: connector.id,
      tool: "export_users",
      enabled: true,
      asksFirst: true,
    });
    await setAgentConnectors(db, f.ada, {
      organizationId: f.organizationId,
      agentId: f.agent.id,
      connectorIds: [connector.id],
    });
    const call = {
      name: "posthog__export_users",
      input: { query: "churned last week" },
    };
    const pending = async (sessionId: string) => {
      const rows = await db
        .select()
        .from(s.agentApproval)
        .where(
          and(
            eq(s.agentApproval.sessionId, sessionId),
            eq(s.agentApproval.status, "pending"),
          ),
        );
      assert.equal(rows.length, 1);
      return rows[0]!;
    };

    // Approved: the call waits for the person, then runs once.
    const approved = scripted([
      { calls: [call] },
      { calls: [{ name: "finish", input: { summary: "Exported." } }] },
    ]);
    const first = await f.start();
    assert.deepEqual(await work(approved.model), { claimed: 1, parked: 1 });
    assert.ok(toolNames(approved.prompts[0]!).includes(call.name));
    assert.equal((await f.session(first.id)).status, "waiting");
    const request = await pending(first.id);
    assert.equal(request.title, "Call export_users on PostHog");
    // Nothing reached the outside system before the person decided.
    assert.equal(server.state.calls.length, 0);
    await invoke(web(f.ada), "answerAgentApproval", {
      organizationId: f.organizationId,
      sessionId: first.id,
      approvalId: request.id,
      decision: "approve",
    });
    assert.deepEqual(await work(approved.model), {
      claimed: 1,
      completed: 1,
    });
    assert.deepEqual(server.state.calls, [
      { name: "export_users", args: { query: "churned last week" } },
    ]);
    // The result reached the model as outside data.
    assert.equal(approved.prompts.length, 2);
    assert.match(said(approved.prompts[1]!), /exported churned last week/);
    const results = (await f.events(first.id)).filter(
      (e) => e.type === "tool_result",
    );
    assert.equal(results.length, 1);
    assert.equal(data(results[0]!).isError, undefined);

    // Declined: the call is never made, and the model is told.
    const declined = scripted([
      { calls: [call] },
      { calls: [{ name: "finish", input: { summary: "Did not export." } }] },
    ]);
    const second = await f.start();
    assert.deepEqual(await work(declined.model), { claimed: 1, parked: 1 });
    await invoke(web(f.ada), "answerAgentApproval", {
      organizationId: f.organizationId,
      sessionId: second.id,
      approvalId: (await pending(second.id)).id,
      decision: "deny",
    });
    assert.deepEqual(await work(declined.model), {
      claimed: 1,
      completed: 1,
    });
    assert.equal(server.state.calls.length, 1);
    assert.match(said(declined.prompts[1]!), /A person declined this call/);
  } finally {
    await server.close();
  }
});

void test("without a usable model a hosted session fails before anything is sent", async () => {
  const f = await fixture();
  const session = await f.start();
  delete process.env.OPENAI_API_KEY;
  try {
    const { model, prompts } = scripted([{ text: "never" }]);
    assert.deepEqual(await work(model), { claimed: 1, failed: 1 });
    assert.equal(prompts.length, 0);
    const row = await f.session(session.id);
    assert.equal(row.status, "failed");
    assert.match(row.error ?? "", /Organization settings → Models/);
    // And none can be started until an instance administrator connects one.
    await assert.rejects(f.start(), /Organization settings → Models/);
  } finally {
    process.env.OPENAI_API_KEY = "test-key-not-a-credential";
  }
});

void test("machines never take hosted sessions, and Lictory never takes a machine session", async () => {
  const f = await fixture();
  const { agent: forge } = (await invoke(web(f.ada), "createAgent", {
    organizationId: f.organizationId,
    kind: "runner",
    name: "Forge",
    handle: `forge_${f.organizationId.slice(0, 6)}`,
    harness: "claude-code",
    access: "write",
  })) as { agent: AgentEntity };
  const machine = await connectMachine(db, f.organizationId, f.ada);
  const hostedSession = await f.start();
  // The machine has nothing it may take.
  assert.equal(await machineClaim(db, machine), null);
  const { session: coding } = (await invoke(web(f.ada), "startAgentSession", {
    organizationId: f.organizationId,
    agentId: forge.id,
    prompt: "Implement refunds.",
  })) as { session: SessionEntity };
  // Lictory takes only its own: the hosted session.
  const taken = (await nextHostedWork(db))!;
  assert.equal(taken.session.id, hostedSession.id);
  assert.equal(await nextHostedWork(db), null);
  const lease = (await machineClaim(db, machine))!;
  assert.equal(lease.job.id, coding.id);
  // Lictory's runner has no credential and cannot be revoked.
  const hosted = await ensureHostedRunner(db, f.organizationId);
  assert.equal(hosted.credentialHash, null);
  await assert.rejects(
    invoke(web(f.ada), "revokeRunner", {
      organizationId: f.organizationId,
      runnerId: hosted.id,
    }),
    /cannot be revoked/,
  );
  // Leave nothing for the next test's worker.
  await invoke(web(f.ada), "cancelAgentSession", {
    organizationId: f.organizationId,
    sessionId: hostedSession.id,
  });
});

void test("organizations are isolated: a hosted agent reaches only its own", async () => {
  const north = await fixture({}, "Northwind");
  const contoso = await fixture({}, "Contoso");
  await invoke(web(contoso.ada), "createWorkItem", {
    organizationId: contoso.organizationId,
    mutationId: crypto.randomUUID(),
    projectId: contoso.pay,
    typeId: contoso.story,
    parentId: null,
    title: "Contoso's secret plan",
    description: "",
  });
  const { model, prompts } = scripted([
    {
      calls: [
        // The model names the other organization; the session's own is used.
        {
          name: "getWorkItem",
          input: { organizationId: contoso.organizationId, key: "PAY-1" },
        },
      ],
    },
    { calls: [{ name: "finish", input: { summary: "Nothing there." } }] },
  ]);
  const session = await north.start();
  assert.deepEqual(await work(model), { claimed: 1, completed: 1 });
  assert.doesNotMatch(said(prompts[1]!), /secret plan/);
  const [result] = (await north.events(session.id)).filter(
    (e) => e.type === "tool_result",
  );
  assert.equal(data(result!).isError, true);
  // Each organization has its own hosted runner.
  const a = await ensureHostedRunner(db, north.organizationId);
  const b = await ensureHostedRunner(db, contoso.organizationId);
  assert.notEqual(a.id, b.id);
  assert.equal(
    (await ensureHostedRunner(db, north.organizationId)).id,
    a.id,
    "created once",
  );
});

void test("the conversation is rebuilt from the log; a retry carries each message once", () => {
  const run = rebuildRun({
    task: "Do it.",
    carried: [],
    events: [
      { sequence: 1, type: "user_message", data: { text: "Do it." } },
      { sequence: 2, type: "status", data: { phase: "queued" } },
      { sequence: 3, type: "user_message", data: { text: "Early note." } },
      { sequence: 4, type: "status", data: { phase: "model_step" } },
      {
        sequence: 5,
        type: "tool_call",
        data: { callId: "a", name: "getWorkspace", input: {} },
      },
      {
        sequence: 6,
        type: "user_message",
        data: { text: "While it thought." },
      },
      { sequence: 7, type: "tool_result", data: { callId: "a", output: "{}" } },
    ],
  });
  // The task once; the early note before the first step; the message that
  // came during the step after its results.
  const roles = run.messages.map((m) =>
    m.role === "user" && typeof m.content === "string"
      ? `user:${m.content}`
      : m.role,
  );
  assert.deepEqual(roles, [
    "user:Do it.",
    "user:Early note.",
    "assistant",
    "tool",
    "user:While it thought.",
  ]);
  assert.equal(run.steps, 1);
  assert.equal(run.undelivered, true);
  assert.deepEqual(run.pending, []);

  assert.deepEqual(
    carriedByRetry([
      { text: "one" },
      { text: "one", carried: true },
      { text: "two" },
      { text: "one", carried: true },
      { text: "two", carried: true },
      { text: "three" },
    ]),
    ["one", "two"],
  );
  assert.deepEqual(carriedByRetry([{ text: "one" }]), []);
});
