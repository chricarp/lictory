import assert from "node:assert/strict";
import { test } from "node:test";
import { eq, sql } from "drizzle-orm";
import { invoke } from "@lictory/core/capabilities/registry";
import * as s from "@lictory/core/db/schema";
import {
  web,
  addWorld,
  sessionOf,
} from "@lictory/core/factory/machines/machines.test-helper";
import { messagesAfter } from "@lictory/core/factory/machines/attempts";
import {
  authorize,
  exchange,
  sessionWorkspace,
  ticket,
  keepOpen,
  origin,
} from "@lictory/core/factory/workspaces/access";
import { gate } from "@lictory/core/factory/workspaces/events";
import { workspaceFixture } from "@lictory/core/factory/workspaces/workspace.test-helper";
import { until } from "@lictory/core/gateway/gateway.test-helper";
import { Window, windowBytes } from "@lictory/machine-protocol/workspaces";
const { hub, db, login, setup } = await workspaceFixture(
  process.env.SCHEMA_TEST_DATABASE_URL,
);

void test("one login, session and redemption, even on racing API replicas", async () => {
  const { job, person, secret, enter } = await setup();
  await assert.rejects(
    exchange(hub, job.id, secret, "ticket", await login(person.userId)),
  );
  await assert.rejects(
    exchange(hub, crypto.randomUUID(), secret, "ticket", person.loginId),
  );
  const winners = (await Promise.allSettled([enter(), enter()])).filter(
    (r) => r.status === "fulfilled",
  );
  assert.equal(winners.length, 1);
  const entry = winners[0]!.value;
  const cookie = await exchange(hub, job.id, entry, "entry");
  await assert.rejects(exchange(hub, job.id, entry, "entry"));
  assert.equal(
    (await authorize(hub, job.id, cookie)).binding.loginId,
    person.loginId,
  );
  const actions = await db
    .select()
    .from(s.auditEvent)
    .where(eq(s.auditEvent.targetId, job.id));
  assert.equal(
    actions.filter((r) => r.action === "agent_session.workspace_opened").length,
    1,
  );
});

void test("the web capability uses only the signed-in person and their login", async () => {
  const { person } = await setup();
  const { organizationId, sessionId, loginId, userId } = person;
  const input = { organizationId, sessionId };
  const ctx = web(db, userId);
  const signed = { ...ctx, principal: { ...ctx.principal, loginId } };
  const before = process.env.WORKSPACE_DOMAIN;
  try {
    process.env.WORKSPACE_DOMAIN = "workspace.other.test";
    await assert.rejects(
      invoke(ctx, "openSessionWorkspace", { ...input, userId, loginId }),
    );
    await assert.rejects(
      invoke(
        { ...signed, principal: { ...signed.principal, tokenId: "token" } },
        "openSessionWorkspace",
        input,
      ),
    );
    assert.deepEqual(await invoke(signed, "sessionWorkspace", input), {
      configured: true,
      available: true,
      reason: null,
      keepOpen: false,
      embeddable: true,
    });
    const link = await invoke(signed, "openSessionWorkspace", input);
    assert.ok(
      link &&
        typeof link === "object" &&
        "url" in link &&
        typeof link.url === "string",
    );
    await exchange(
      hub,
      sessionId,
      new URL(link.url).hash.slice(1),
      "ticket",
      loginId,
    );
  } finally {
    if (before === undefined) delete process.env.WORKSPACE_DOMAIN;
    else process.env.WORKSPACE_DOMAIN = before;
  }
});

void test("no admin override, foreign tenant, token, review or disabled installation", async () => {
  const { world, person, job } = await setup();
  await assert.rejects(
    ticket(hub, {
      ...person,
      userId: world.ada,
      loginId: await login(world.ada),
    }),
    /owner/,
  );
  const other = await addWorld(db);
  await assert.rejects(
    ticket(hub, {
      ...person,
      organizationId: other.organizationId,
      userId: other.owner,
      loginId: await login(other.owner),
    }),
  );
  const ctx = web(db, person.userId);
  for (const name of [
    "sessionWorkspace",
    "openSessionWorkspace",
    "keepSessionWorkspaceOpen",
    "startModelSignIn",
  ]) {
    await assert.rejects(
      invoke(
        { ...ctx, principal: { ...ctx.principal, surface: "mcp" } },
        name,
        {},
      ),
    );
  }
  const off = { ...hub, domain: undefined };
  const disabled = await sessionWorkspace(off, person);
  assert.equal(disabled.configured, false);
  assert.equal(disabled.available, false);
  await assert.rejects(ticket(off, person), /domain/);
  await db
    .update(s.agentSession)
    .set({ readOnly: true })
    .where(eq(s.agentSession.id, job.id));
  assert.equal((await sessionWorkspace(hub, person)).configured, true);
  await assert.rejects(ticket(hub, person), /Review/);
});

for (const loss of [
  "login",
  "member",
  "lease",
  "renewed",
  "attempt",
  "machine",
  "credential",
])
  void test("revokes a browser grant on loss of " + loss, async () => {
    const { person, job, world, given, enter, attempt, node } = await setup();
    const cookie = await exchange(hub, job.id, await enter(), "entry");
    await authorize(hub, job.id, cookie);
    if (loss === "login")
      await db.delete(s.session).where(eq(s.session.id, person.loginId));
    if (loss === "member")
      await db.delete(s.member).where(eq(s.member.userId, person.userId));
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
    await assert.rejects(authorize(hub, job.id, cookie));
  });

void test("an independent site even on shared hosting and country suffixes", () => {
  const at = (platform: string, domain: string) =>
    origin({ platform, domain }, "00000000-0000-0000-0000-000000000001");
  assert.throws(() => at("https://app.example.com", "work.example.com"));
  assert.throws(() => at("https://example.co.uk", "work.example.co.uk"));
  assert.throws(() => at("https://me.github.io", "work.me.github.io"));
  assert.ok(
    at("https://app.example.co.uk", "work.another.co.uk").endsWith(
      ".work.another.co.uk",
    ),
  );
  assert.ok(
    at("http://intranet.local:3002", "work.lan").endsWith(".work.lan:3002"),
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

void test("one record per workspace message, including the thread, never fed back to this engine", async () => {
  const { person, job, attempt, enter } = await setup();
  const cookie = await exchange(hub, job.id, await enter(), "entry");
  const reached: string[] = [];
  const calls = gate(hub, await authorize(hub, job.id, cookie), {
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
    saved.map((r) => r.data.memberId),
    ["t", "t", "t"],
  );
  await attempt.end("completed");
  assert.equal((await sessionOf(db, job.id)).status, "completed");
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
