import assert from "node:assert/strict";
import { test } from "node:test";
import { and, eq, sql } from "drizzle-orm";
import { authenticateAccessToken } from "@lictory/core/capabilities/access-tokens";
import { invoke } from "@lictory/core/capabilities/registry";
import { PROTOCOL } from "@lictory/core/contracts/protocol";
import * as s from "@lictory/core/db/schema";
import { readAuditLog } from "@lictory/core/domain/audit-log";
import { executeMutation } from "@lictory/core/domain/service";
import {
  addWorld,
  report,
  sessionOf,
  start,
  web,
} from "@lictory/core/factory/machines/machines.test-helper";
import { messagesAfter } from "@lictory/core/factory/machines/attempts";
import {
  keepOpen,
  recordOpened,
  sessionWorkspace,
} from "@lictory/core/factory/workspaces/access";
import { gate } from "@lictory/core/factory/workspaces/events";
import { workspaceFixture } from "@lictory/core/factory/workspaces/workspace.test-helper";
import { until } from "@lictory/core/gateway/gateway.test-helper";
import { Window, windowBytes } from "@lictory/machine-protocol/workspaces";
const { hub, db, colleague, inProject, setup } = await workspaceFixture(
  process.env.SCHEMA_TEST_DATABASE_URL,
);

void test("the members of the project open it, and the terminal needs its own permission", async () => {
  const { world, person, as, enter } = await setup();
  const terminal = async (userId: string) =>
    (await enter(await as(userId))).terminal;
  assert.equal(await terminal(person.userId), true);
  // An organization administrator who has nothing to do with the session.
  assert.equal(await terminal(world.ada), true);
  assert.equal(await terminal(await colleague(world)), false);
  assert.equal(await terminal(await colleague(world, "member", true)), true);
  assert.equal(await terminal(await colleague(world, "admin")), true);
  const elsewhere = await as(await colleague(world, null));
  await assert.rejects(enter(elsewhere), /members of this session’s project/);
  assert.deepEqual(await sessionWorkspace(hub, elsewhere), {
    available: false,
    reason:
      "Only the members of this session’s project can open its workspace.",
    keepOpen: false,
  });
  // A member of another project of the same organization is no member of this one.
  const otherProject = crypto.randomUUID();
  await db.insert(s.project).values({
    visibility: "organization",
    id: otherProject,
    organizationId: world.organizationId,
    name: "Payroll",
    slug: "payroll",
    key: "ROLL",
    createdById: world.owner,
  });
  await db.insert(s.projectMember).values({
    organizationId: world.organizationId,
    projectId: otherProject,
    userId: elsewhere.userId,
    role: "admin",
    terminalAccess: true,
  });
  await assert.rejects(enter(elsewhere));
  const other = await addWorld(db);
  await assert.rejects(enter(await as(other.owner)), /no longer open/);
});

void test("without a project it stays with who started it, the agent's owner and administrators", async () => {
  const { world, as, enter } = await setup("t", false);
  await assert.rejects(
    enter(await as(await colleague(world))),
    /agent’s owner/,
  );
  assert.equal((await enter(await as(world.ada))).terminal, true);
});

void test("the web capability uses only the signed-in person and their login", async () => {
  const { person } = await setup();
  const { organizationId, sessionId, loginId, userId } = person;
  const input = { organizationId, sessionId };
  const ctx = web(db, userId);
  const signed = { ...ctx, principal: { ...ctx.principal, loginId } };
  await assert.rejects(invoke(ctx, "sessionWorkspace", input));
  await assert.rejects(
    invoke(
      { ...signed, principal: { ...signed.principal, tokenId: "token" } },
      "sessionWorkspace",
      input,
    ),
  );
  assert.deepEqual(await invoke(signed, "sessionWorkspace", input), {
    available: true,
    reason: null,
    keepOpen: false,
  });
  for (const name of [
    "sessionWorkspace",
    "keepSessionWorkspaceOpen",
    "startModelSignIn",
  ])
    await assert.rejects(
      invoke(
        { ...signed, principal: { ...signed.principal, surface: "mcp" } },
        name,
        input,
      ),
    );
});

void test("no workspace for a review, and none for an engine of another version", async () => {
  const { person, job, node, enter } = await setup();
  const engine = (engineVersion: string | null) =>
    db
      .update(s.runner)
      .set({ report: report({ engineVersion }) })
      .where(eq(s.runner.id, node.id));
  for (const version of ["0.9.0", null]) {
    await engine(version);
    assert.equal(
      (await sessionWorkspace(hub, person)).reason,
      "Update this machine to open the workspace.",
    );
  }
  await engine("1.0.0");
  assert.equal((await sessionWorkspace(hub, person)).available, true);
  await db
    .update(s.agentSession)
    .set({ readOnly: true })
    .where(eq(s.agentSession.id, job.id));
  await assert.rejects(enter(person), /Review/);
});

for (const loss of [
  "login",
  "member",
  "project",
  "lease",
  "renewed",
  "attempt",
  "machine",
  "credential",
])
  void test("nobody stays in a workspace after loss of " + loss, async () => {
    const { world, given, enter, as, attempt, node } = await setup();
    const person = await as(await colleague(world));
    const before = await enter(person);
    if (loss === "login")
      await db.delete(s.session).where(eq(s.session.id, person.loginId));
    if (loss === "member")
      await db.delete(s.member).where(eq(s.member.userId, person.userId));
    if (loss === "project")
      await db
        .delete(s.projectMember)
        .where(eq(s.projectMember.userId, person.userId));
    if (loss === "lease")
      await db
        .update(s.sessionAttempt)
        .set({ leaseExpiresAt: sql`now()` })
        .where(eq(s.sessionAttempt.id, given.attemptId));
    if (loss === "renewed")
      await db
        .update(s.sessionAttempt)
        .set({ leaseHash: "another" })
        .where(eq(s.sessionAttempt.id, given.attemptId));
    if (loss === "attempt") await attempt.end("completed");
    if (loss === "machine")
      await db
        .update(s.runner)
        .set({ state: "quarantined" })
        .where(eq(s.runner.id, node.id));
    if (loss === "credential")
      await db
        .update(s.modelConnection)
        .set({ ownerId: world.ada })
        .where(eq(s.modelConnection.id, world.connectionId));
    await assert.rejects(recordOpened(hub, before));
    if (loss !== "renewed") await assert.rejects(enter(person));
  });

void test("terminal access: who gives it, who always has it, and the record", async () => {
  const { world, as, enter } = await setup();
  const { organizationId, projectId, owner } = world;
  const cam = await colleague(world);
  const lead = await colleague(world, "admin");
  const set = (by: string, userId: string, allowed: boolean) =>
    executeMutation(
      db,
      { userId: by },
      {
        protocol: PROTOCOL,
        id: crypto.randomUUID(),
        organizationId,
        command: { type: "setTerminalAccess", projectId, userId, allowed },
      },
    );
  const access = async () => (await enter(await as(cam))).terminal;
  await assert.rejects(set(cam, cam, true));
  assert.equal(await access(), false);
  await set(lead, cam, true);
  assert.equal(await access(), true);
  await set(owner, cam, false);
  assert.equal(await access(), false);
  await assert.rejects(set(owner, lead, false), /always have terminal access/);
  await assert.rejects(
    set(owner, await colleague(world, null), true),
    /not a member of this project/,
  );
  const { entries } = await readAuditLog(db, owner, organizationId);
  assert.deepEqual(
    entries
      .filter((e) => e.action === "setTerminalAccess")
      .map((e) => [e.actor?.id, e.summary]),
    [
      [owner, "Took Cam's terminal access in Payments away"],
      [lead, "Gave Cam terminal access in Payments"],
    ],
  );
});

void test("keep open and close are delivered only to this attempt", async () => {
  const { person, attempt } = await setup();
  for (const open of [true, false]) {
    await keepOpen(hub, person, open);
    assert.equal((await sessionWorkspace(hub, person)).keepOpen, open);
  }
  assert.deepEqual(
    (await attempt.inputs()).map((i) => i.kind === "keep_open" && i.open),
    [true, false],
  );
});

void test("a colleague's message is on record under their own name, never fed back to this engine", async () => {
  const { world, job, attempt, enter, as } = await setup();
  const person = await as(await colleague(world));
  const reached: string[] = [];
  const calls = gate(hub, await enter(person), {
    engine: (data) =>
      reached.push(
        (JSON.parse(data.toString()) as { payload: { commandId: string } })
          .payload.commandId,
      ),
    browser: () => undefined,
    busy: () => undefined,
    fail: () => reached.push("failed"),
  });
  for (const [id, commandId] of [
    "unanswered",
    "rejected",
    "accepted",
    "accepted",
  ].entries())
    calls.sent(
      Buffer.from(
        JSON.stringify({
          _tag: "Request",
          id,
          tag: "orchestration.dispatchCommand",
          payload: {
            type: "message.dispatch",
            commandId,
            threadId: "t",
            messageId: "message" + id,
            text: "Check this.",
            attachments: [],
            dispatchMode: { type: "start_immediately" },
          },
        }),
      ),
      false,
    );
  assert.deepEqual(
    await until(
      () => reached,
      (r) => r.length === 4,
    ),
    ["unanswered", "rejected", "accepted", "accepted"],
  );
  const kept = () =>
    messagesAfter(db, { id: job.id, organizationId: person.organizationId }, 0);
  assert.equal((await kept()).length, 3);
  calls.received(
    Buffer.from(
      JSON.stringify({ _tag: "Exit", requestId: 1, exit: { _tag: "Failure" } }),
    ),
  );
  assert.equal((await until(kept, (r) => r.length === 2)).length, 2);
  assert.deepEqual(await attempt.inputs(), []);
  const saved = await db
    .select()
    .from(s.agentSessionInput)
    .where(eq(s.agentSessionInput.sessionId, person.sessionId));
  assert.deepEqual(
    saved.map((r) => [r.data.memberId, r.createdById]),
    Array.from({ length: 3 }, () => ["t", person.userId]),
  );
  // Whose words the agent followed decides later who may approve its change.
  assert.ok((await sessionOf(db, job.id)).steeredBy?.includes(person.userId));
  await attempt.end("completed");
  assert.equal((await sessionOf(db, job.id)).status, "completed");
});

void test("colleagues of the project talk to a session in Activity, others do not", async () => {
  const world = await addWorld(db);
  const { organizationId } = world;
  const { id: sessionId } = await start(db, world);
  await inProject(world, sessionId);
  const say = async (userId: string) =>
    invoke(web(db, userId), "sendAgentSessionMessage", {
      organizationId,
      sessionId,
      text: "Mind the discount.",
    });
  const cam = await colleague(world);
  await say(cam);
  assert.ok((await sessionOf(db, sessionId)).steeredBy?.includes(cam));
  await assert.rejects(
    say(await colleague(world, null)),
    /members of this session's project/,
  );
  // To end it stays with who answers for it.
  await assert.rejects(
    invoke(web(db, cam), "cancelAgentSession", { organizationId, sessionId }),
    /owner can do this/,
  );
  await db
    .delete(s.projectMember)
    .where(
      and(
        eq(s.projectMember.organizationId, organizationId),
        eq(s.projectMember.userId, cam),
      ),
    );
  await assert.rejects(say(cam));
});

void test("a private agent reaches only the project once a colleague steers it", async () => {
  const { world, job, given } = await setup();
  const { organizationId, projectId, agent } = world;
  const scope = async () =>
    (await authenticateAccessToken(db, given.lictory!.token))!.agent!
      .projectIds;
  const say = (userId: string) =>
    invoke(web(db, userId), "sendAgentSessionMessage", {
      organizationId,
      sessionId: job.id,
      text: "Look again.",
    });
  const cam = await colleague(world);
  await say(cam);
  // Its owner shared it, with all that they may do.
  assert.equal(await scope(), null);
  await db
    .update(s.agent)
    .set({ shared: false })
    .where(eq(s.agent.id, agent.id));
  assert.deepEqual(await scope(), [projectId]);
  await db
    .update(s.agentSession)
    .set({ steeredBy: [world.owner] })
    .where(eq(s.agentSession.id, job.id));
  assert.equal(await scope(), null);
});

void test("a full window never stalls a different stream", () => {
  const slow = new Window(),
    fast = new Window();
  slow.send(windowBytes);
  for (let i = 0; i < 100; i++) {
    fast.send(50);
    assert.equal(fast.full, false);
    fast.ack();
  }
  assert.ok(slow.full);
  slow.ack();
  assert.ok(!slow.full);
  assert.throws(() => slow.ack());
});
