import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { and, eq, inArray, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { invoke } from "@lictory/core/capabilities/registry";
import * as s from "@lictory/core/db/schema";
import { claim, stoppedEarly } from "@lictory/core/factory/machines/claim";
import {
  authenticateMachine,
  changeMachine,
  enroll,
} from "@lictory/core/factory/machines/enroll";
import type { RunnerEntity } from "@lictory/core/factory/entities";
import { heartbeat } from "@lictory/core/factory/machines/heartbeat";
import { revokeRunner } from "@lictory/core/factory/runners";
import {
  addAgent,
  addMachine,
  addWorld,
  attemptOf,
  beat,
  holds,
  installCodeHost,
  openRequests,
  removeCodeHost,
  report,
  run,
  sessionOf,
  sha,
  silence,
  skipWait,
  start,
  startMany,
  web,
} from "@lictory/core/factory/machines/machines.test-helper";
import { started, takeEvents } from "@lictory/core/factory/machines/progress";
import {
  answerApproval,
  sendSessionMessage,
} from "@lictory/core/factory/sessions";
import { defaults } from "@lictory/core/factory/task-limits";
import {
  addConnection,
  openDatabase,
  recordsOf,
  until,
} from "@lictory/core/gateway/gateway.test-helper";
import {
  eventsRequest,
  finishRequest,
  heartbeatRequest,
  releaseRequest,
} from "@lictory/machine-protocol/protocol";

// Who has a session, and since when: claims never overlap, a lease is worth
// nothing once somebody else has it, and the log has no gap.

const database = await openDatabase(process.env.SCHEMA_TEST_DATABASE_URL);
const { db } = database;
before(installCodeHost);
after(async () => {
  removeCodeHost();
  await database.close();
});

const kind = (kind: string) => (error: unknown) => {
  assert.equal((error as { kind?: string }).kind, kind, String(error));
  return true;
};
const at = () => new Date().toISOString();

// ------------------------------------------------------------ enrollment

void test("a machine enrolls once, with a token made for machines", async () => {
  const world = await addWorld(db);
  const { organizationId } = world;
  const registration = async () =>
    (
      (await invoke(web(db, world.owner), "createRunnerRegistration", {
        organizationId,
        personal: false,
      })) as { token: string }
    ).token;
  const token = await registration();
  const { credential } = await enroll(db, {
    token,
    name: "node-3",
    machine: report(),
  });
  assert.match(credential, /^lmachine_/);
  const machine = await authenticateMachine(db, credential);
  assert.equal(machine?.organizationId, organizationId);
  assert.equal(machine?.protocol, 2);
  // Only a hash of it is kept.
  assert.doesNotMatch(JSON.stringify(machine), new RegExp(credential));
  await assert.rejects(
    enroll(db, { token, name: "again", machine: report() }),
    /already used/,
  );
});

void test("only an administrator or a personal machine's owner changes a machine", async () => {
  const world = await addWorld(db);
  const { organizationId } = world;
  const mia = crypto.randomUUID();
  await db
    .insert(s.user)
    .values({ id: mia, name: "Mia", email: `${mia}@example.test` });
  await db.insert(s.member).values({
    id: crypto.randomUUID(),
    organizationId,
    userId: mia,
    role: "member",
    createdAt: new Date(),
  });
  const drain = (userId: string, runnerId: string, org = organizationId) =>
    changeMachine(
      db,
      { userId },
      { organizationId: org, runnerId, step: "drain" },
    );
  await assert.rejects(drain(mia, world.first.id), /administrator/);
  const own = await addMachine(db, organizationId, mia, { personal: true });
  await drain(mia, own.id);
  const other = await addWorld(db);
  await assert.rejects(
    drain(other.owner, world.first.id, other.organizationId),
    /does not exist/,
  );
  // Drained: it takes nothing new.
  await drain(world.owner, world.first.id);
  await start(db, world);
  assert.equal(await claim(db, world.first), null);
  assert.equal((await beat(db, world.first)).acceptsWork, false);
  assert.ok(await claim(db, world.second));
});

// ---------------------------------------------------------------- claims

void test("concurrent machines never get the same session, and the agent's limit holds", async () => {
  const world = await addWorld(db);
  await db
    .update(s.agent)
    .set({ maxConcurrentSessions: 3 })
    .where(eq(s.agent.id, world.agent.id));
  for (let i = 0; i < 6; i++) await start(db, world);
  const given = await Promise.all(
    Array.from({ length: 8 }, (_, i) =>
      claim(db, i % 2 ? world.first : world.second),
    ),
  );
  const ids = given.flatMap((g) => (g ? [g.job.id] : []));
  assert.equal(new Set(ids).size, ids.length);
  // Some look away while another holds the lock; asking again fills up.
  while ((await claim(db, world.first)) !== null) ids.push("more");
  assert.equal(ids.length, 3);
});

void test("a machine gets no more sessions than it has slots, however often it asks at once", async () => {
  const world = await addWorld(db);
  const small = await addMachine(db, world.organizationId, world.owner, {
    name: "small",
    report: { slots: 2 },
  });
  for (let i = 0; i < 5; i++) await start(db, world);
  const given = await Promise.all(
    Array.from({ length: 5 }, () => claim(db, small)),
  );
  let n = given.filter(Boolean).length;
  while ((await claim(db, small)) !== null) n++;
  assert.equal(n, 2);
});

void test("a machine of another organization, one without the coding tool and somebody's own get nothing", async () => {
  const world = await addWorld(db);
  const { organizationId } = world;
  await start(db, world);
  const other = await addWorld(db);
  assert.equal(await claim(db, other.first), null);
  const codex = await addMachine(db, organizationId, world.owner, {
    name: "codex",
    report: { harnesses: [{ id: "codex", version: "1.0.0" }] },
  });
  assert.equal(await claim(db, codex), null);
  // Ada's own machine runs only what Ada's agents do.
  const own = await addMachine(db, organizationId, world.ada, {
    name: "laptop",
    personal: true,
  });
  assert.equal(await claim(db, own), null);
  assert.ok(await claim(db, world.first));
});

void test("answers go before older work, and what has begun before anything new", async () => {
  const world = await addWorld(db);
  const { id } = await start(db, world);
  const a = await run(db, world.first);
  await a.ask("question", "Which?");
  await a.release({ parked: true });
  const begun = await start(db, world);
  await (await run(db, world.first)).release({ cause: "node" });
  await start(db, world);
  await skipWait(db, begun.id);
  await db
    .update(s.agentSession)
    .set({ createdAt: sql`now() + interval '1 hour'` })
    .where(eq(s.agentSession.id, id));
  await answerApproval(
    db,
    { userId: world.owner },
    {
      organizationId: world.organizationId,
      sessionId: id,
      approvalId: (await openRequests(db, id))[0]!.id,
      decision: "answer",
      note: "Both",
    },
  );
  assert.equal((await claim(db, world.first))?.job.id, id);
  assert.equal((await claim(db, world.first))?.job.id, begun.id);
});

void test("a session that has to wait says why and does not hold up the others", async () => {
  const world = await addWorld(db);
  const unfit = await addAgent(db, world.organizationId, world.owner, {
    model: "nobody-has-this",
  });
  const waits = await start(db, world, { agentId: unfit.id });
  const seed = await sessionOf(db, waits.id);
  await db.insert(s.agentSession).values(
    Array.from({ length: 499 }, () => {
      const id = crypto.randomUUID();
      return { ...seed, id, rootSessionId: id };
    }),
  );
  const next = await start(db, world);
  // Ready to start: nothing holds it.
  assert.equal((await sessionOf(db, next.id)).waitingFor, null);
  const given = await claim(db, world.first);
  assert.equal(given?.job.id, next.id);
  const { waitingFor, status } = await sessionOf(db, waits.id);
  assert.equal(status, "queued");
  assert.equal(waitingFor?.on, "setup");
  assert.ok(waitingFor.text);
  // Nothing was written for the attempt that did not come to be.
  const attempts = await db
    .select()
    .from(s.sessionAttempt)
    .where(eq(s.sessionAttempt.sessionId, waits.id));
  assert.deepEqual(attempts, []);
});

// The statements of what runs with this database.
async function watched() {
  const [row] = await db.execute<{ name: string }>(
    sql`select current_database() as name`,
  );
  const url = new URL(
    process.env.SCHEMA_TEST_DATABASE_URL ??
      "postgresql://lictory:lictory@localhost:5432/postgres",
  );
  url.pathname = `/${row!.name}`;
  const said: string[] = [];
  const client = postgres(url.toString(), {
    max: 1,
    onnotice: () => undefined,
    debug: (_, query) => void said.push(query),
  });
  const watching = drizzle(client, { schema: s });
  await watching.execute(sql`select 1`);
  return {
    db: watching,
    statements: () => said.splice(0),
    close: () => client.end(),
  };
}
void test("a claim asks no more of the database when more sessions wait for the same reasons", async () => {
  const watch = await watched();
  const ask = async (each: number) => {
    const world = await addWorld(db);
    await db
      .update(s.agent)
      .set({ projectIds: ["another"] })
      .where(eq(s.agent.id, world.agent.id));
    const ids = [
      ...(await startMany(db, world, each, { projectId: world.projectId })),
      // Nobody to compare with.
      ...(await startMany(db, world, each, { way: "compare" })),
    ];
    // Of the same agent and person, and nothing holds it up.
    const next = await start(db, world);
    watch.statements();
    assert.equal((await claim(watch.db, world.first))?.job.id, next.id);
    const first = watch.statements().length;
    assert.equal(await claim(watch.db, world.first), null);
    const second = watch.statements().length;
    const rows = await db
      .select({ waitingFor: s.agentSession.waitingFor })
      .from(s.agentSession)
      .where(inArray(s.agentSession.id, ids));
    for (const { waitingFor } of rows)
      assert.match(waitingFor!.text, /its scope|needs another agent/);
    return [first, second];
  };
  assert.deepEqual(await ask(100), await ask(3));
  await watch.close();
});

void test("a claim tries a few sessions, each by itself, and the next one goes on behind them", async () => {
  const watch = await watched();
  const world = await addWorld(db);
  // Each could wait for a reason of its own.
  await startMany(db, world, 45, { way: "compare", taskLimits: defaults });
  const next = await start(db, world);
  let given = null;
  let claims = 0;
  while (!given && claims < 5) {
    given = await claim(watch.db, world.first);
    claims++;
    assert.equal(stoppedEarly(world.first), !given);
    // The machine is free between two tries, so its heartbeat never waits
    // for a queue.
    let tries = 0;
    for (const statement of watch.statements())
      if (/^begin/i.test(statement)) tries = 0;
      else if (/^savepoint/i.test(statement)) assert.equal(++tries, 1);
  }
  assert.equal(given?.job.id, next.id);
  assert.equal(claims, 3);
  await watch.close();
});

void test("a plan that is not signed in on one machine leaves the session to another", async () => {
  const world = await addWorld(db);
  const plan = await addConnection(db, world.shop, null, "anthropic-messages", {
    provider: "plan",
    secret: null,
    wires: [],
    models: [],
    codingTool: "claude",
    ownerId: world.owner,
  });
  const agent = await addAgent(db, world.organizationId, world.owner, {
    model: null,
  });
  await db
    .update(s.agent)
    .set({ modelConnectionId: plan })
    .where(eq(s.agent.id, agent.id));
  const { id } = await start(db, world, { agentId: agent.id });
  assert.equal(await claim(db, world.first), null);
  const now = await sessionOf(db, id);
  const [shown] = await db
    .select()
    .from(s.factoryEntity)
    .where(eq(s.factoryEntity.key, "session:" + id));
  assert.equal(shown!.data.updatedAt, now.updatedAt.toISOString());
  assert.equal(now.waitingFor?.on, "sign_in", JSON.stringify(now.waitingFor));
  assert.equal(now.notBefore, null);
  await db.insert(s.machineSignIn).values({
    organizationId: world.organizationId,
    connectionId: plan,
    runnerId: world.second.id,
    serial: "serial-1",
    state: "signed_in",
  });
  const given = await claim(db, world.second);
  assert.equal(given?.job.id, id);
  assert.equal(given.profile.signIn?.connectionId, plan);
  assert.equal(given.profile.gateway, null);
});

void test("the assignment has what the machine needs and no secret it must not have", async () => {
  const world = await addWorld(db);
  const { id } = await start(db, world);
  const given = (await claim(db, world.first))!;
  assert.equal(given.job.id, id);
  assert.equal(
    given.repository.cloneUrl,
    "https://code.example.test/acme/payments.git",
  );
  assert.equal(given.repository.baseBranch, "main");
  assert.equal(given.repository.fresh, true);
  assert.match(given.job.prompt, /Totals are off by a cent\./);
  assert.ok(
    given.job.trailers?.some((t) => t.startsWith("Lictory-Agent: Forge")),
  );
  assert.match(given.profile.gateway!.key, /^lictorymodel_/);
  assert.ok(given.lictory?.token);
  assert.doesNotMatch(JSON.stringify(given), /sk-the-company-key|one-hour/);
  // What the database keeps of its lease is a hash.
  const { leaseHash } = await attemptOf(db, given.attemptId);
  assert.notEqual(leaseHash, given.leaseToken);
});

// ---------------------------------------------------------------- leases

void test("after Lictory was away a machine writes nothing until its heartbeat holds the attempt again", async () => {
  const world = await addWorld(db);
  await start(db, world);
  const a = await run(db, world.first);
  await silence(db, a.given.attemptId);
  await assert.rejects(a.end("completed"), kind("unavailable"));
  assert.deepEqual(await holds(db, world.first, [a.lease]), [true]);
  await a.end("completed");
});

void test("a stalled machine cannot keep an attempt past its deadline by renewing, but may save its work", async () => {
  const world = await addWorld(db);
  await start(db, world);
  const a = await run(db, world.first);
  const deadline = (seconds: number) =>
    db
      .update(s.sessionAttempt)
      .set({
        deadline: sql`clock_timestamp() - make_interval(secs => ${seconds})`,
      })
      .where(eq(s.sessionAttempt.id, a.given.attemptId));
  await deadline(20);
  assert.deepEqual(await holds(db, world.first, [a.lease]), [true]);
  await deadline(600);
  assert.deepEqual(await holds(db, world.first, [a.lease]), [false]);
});

void test("renewing a lease does not wait on a writer checking its machine foreign key", async () => {
  const world = await addWorld(db);
  await start(db, world);
  const a = await run(db, world.first);
  let pending!: ReturnType<typeof holds>;
  let renewed = false;
  const blocked = await db.transaction(async (tx) => {
    await tx
      .select({ id: s.runner.id })
      .from(s.runner)
      .where(eq(s.runner.id, world.first.id))
      .for("key share");
    pending = holds(db, world.first, [a.lease]).then((result) => {
      renewed = true;
      return result;
    });
    await until(
      () =>
        tx.execute(
          sql`select pid from pg_locks where not granted and pg_backend_pid() = any(pg_blocking_pids(pid))`,
        ),
      (rows) => renewed || rows.length > 0,
    );
    return !renewed;
  });
  assert.deepEqual(await pending, [true]);
  assert.equal(blocked, false);
});

void test("a heartbeat queued on a locked attempt cannot revive one another machine has", async () => {
  const world = await addWorld(db);
  await start(db, world);
  const a = await run(db, world.first);
  const mine = eq(s.sessionAttempt.id, a.given.attemptId);
  let pending!: ReturnType<typeof holds>;
  await db.transaction(async (tx) => {
    await tx.select().from(s.sessionAttempt).where(mine).for("update");
    pending = holds(db, world.first, [a.lease]);
    await until(
      () =>
        db.execute(
          sql`select pid from pg_stat_activity where datname = current_database() and cardinality(pg_blocking_pids(pid)) > 0`,
        ),
      (rows) => rows.length > 0,
    );
    await tx
      .update(s.sessionAttempt)
      .set({ state: "lost", endedAt: new Date() })
      .where(mine);
    await tx
      .update(s.agentSession)
      .set({ generation: 2 })
      .where(eq(s.agentSession.id, a.given.job.id));
  });
  assert.deepEqual(await pending, [false]);
});

void test("only the machine with the lease, and only with its token, says anything", async () => {
  const world = await addWorld(db);
  await start(db, world);
  const a = await run(db, world.first);
  const event = {
    seq: 1,
    type: "message" as const,
    at: at(),
    data: { itemId: "1", text: "Hello" },
  };
  await assert.rejects(
    takeEvents(db, world.second, a.lease, { events: [event] }),
    kind("lease_lost"),
  );
  await assert.rejects(
    takeEvents(
      db,
      world.first,
      { ...a.lease, leaseToken: "lease_guessed" },
      { events: [event] },
    ),
    kind("lease_lost"),
  );
  const other = await addWorld(db);
  await assert.rejects(
    takeEvents(db, other.first, a.lease, { events: [event] }),
    kind("lease_lost"),
  );
});

void test("events are taken once and never with a gap", async () => {
  const world = await addWorld(db);
  const { id } = await start(db, world);
  const a = await run(db, world.first);
  const events = (...seqs: number[]) =>
    takeEvents(db, world.first, a.lease, {
      events: seqs.map((seq) => ({
        seq,
        type: "message",
        at: at(),
        data: { itemId: String(seq), text: `step ${seq}` },
      })),
    });
  assert.deepEqual(await events(1, 2), { acked: 2 });
  assert.deepEqual(await events(1, 2, 3), { acked: 3 });
  await assert.rejects(events(5), (error: unknown) => {
    assert.equal((error as { kind: string }).kind, "sequence_gap");
    assert.equal((error as { acked: number }).acked, 3);
    return true;
  });
  const said = await db
    .select({ data: s.agentSessionEvent.data })
    .from(s.agentSessionEvent)
    .where(
      and(
        eq(s.agentSessionEvent.sessionId, id),
        eq(s.agentSessionEvent.type, "message"),
      ),
    )
    .orderBy(s.agentSessionEvent.sequence);
  assert.deepEqual(
    said.map((e) => e.data.text),
    ["step 1", "step 2", "step 3"],
  );
  // It cannot end before Lictory has everything it said.
  await assert.rejects(
    a.end("completed", { lastSeq: 9 }),
    kind("sequence_gap"),
  );
});

void test("preparation stops the clock until the first turn", async () => {
  const world = await addWorld(db);
  await start(db, world);
  const a = await run(db, world.first);
  await a.say("status", { phase: "preparing" });
  const prepared = await attemptOf(db, a.given.attemptId);
  assert.ok(prepared.clockStoppedAt);
  await a.say("status", { phase: "working" });
  const working = await attemptOf(db, a.given.attemptId);
  assert.equal(working.clockStoppedAt, null);
  assert.ok(working.deadline > prepared.deadline);
});

void test("browsers keep hearing about a machine that reports often and never changes", async () => {
  const world = await addWorld(db);
  const beat = () =>
    heartbeat(
      db,
      world.first,
      heartbeatRequest.parse({ machine: world.first.report, attempts: [] }),
    );
  const shown = async () => {
    const [entity] = await db
      .select({ data: s.factoryEntity.data })
      .from(s.factoryEntity)
      .where(eq(s.factoryEntity.key, "runner:" + world.first.id));
    return (entity!.data as RunnerEntity).lastSeenAt!;
  };
  await beat();
  // The last report was seconds ago, in the period before this one.
  const lastSeenAt = new Date(Math.floor(Date.now() / 40_000) * 40_000 - 1);
  await db
    .update(s.runner)
    .set({ lastSeenAt })
    .where(eq(s.runner.id, world.first.id));
  const before = await shown();
  await beat();
  assert.ok((await shown()) > before);
});

void test("text the database cannot hold costs neither the machine nor the session", async () => {
  const world = await addWorld(db);
  const odd = "a\0b\ud83d";
  await heartbeat(
    db,
    world.first,
    heartbeatRequest.parse({
      machine: world.first.report,
      attempts: [],
      lastError: { message: odd, at: at() },
    }),
  );
  await start(db, world);
  const given = (await claim(db, world.first))!;
  const lease = { attemptId: given.attemptId, leaseToken: given.leaseToken };
  await started(db, world.first, lease, { baseSha: sha(1) });
  await takeEvents(
    db,
    world.first,
    lease,
    eventsRequest.parse({
      ...lease,
      events: [
        {
          seq: 1,
          type: "tool",
          at: at(),
          data: { itemId: "1", name: odd, status: "running" },
        },
      ],
    }),
  );
  const { finished, released } =
    await import("@lictory/core/factory/machines/ending");
  await finished(
    db,
    world.first,
    lease,
    finishRequest.parse({
      ...lease,
      outcome: "failed",
      summary: odd,
      error: odd,
      pushed: null,
      lastSeq: 1,
      usage: null,
    }),
  );
  await start(db, world);
  const b = await run(db, world.first);
  await released(
    db,
    world.first,
    b.lease,
    releaseRequest.parse({ ...b.lease, reason: odd, lastSeq: 0 }),
  );
});

void test("an agent's own count of what it used is taken once, however late a report comes", async () => {
  const world = await addWorld(db);
  const { id } = await start(db, world);
  const a = await run(db, world.first);
  for (const n of [12, 25])
    await takeEvents(db, world.first, a.lease, {
      events: [],
      usage: { inputTokens: n, cachedInputTokens: 0, outputTokens: n },
    });
  await a.end("completed");
  const records = await recordsOf(db, id);
  assert.equal(records.length, 1);
  assert.equal(records[0]!.inputTokens, 25);
  assert.equal(records[0]!.source, "harness");
});

void test("a message too long for the prompt is delivered whole", async () => {
  const world = await addWorld(db);
  const { id } = await start(db, world);
  for (const text of [..."abcde"].map(
    (c) => `${c.repeat(7_000)} the end of ${c}`,
  ))
    await sendSessionMessage(
      db,
      { userId: world.owner },
      { organizationId: world.organizationId, sessionId: id, text },
    );
  const a = await run(db, world.first);
  const heard = a.given.job.prompt + JSON.stringify(await a.inputs());
  for (const c of "abcde")
    assert.equal(heard.split(`the end of ${c}`).length, 2, c);
});

void test("a finished or released attempt may say so again", async () => {
  const world = await addWorld(db);
  await start(db, world);
  const a = await run(db, world.first);
  await a.end("completed");
  await a.end("completed");
  assert.equal((await sessionOf(db, a.given.job.id)).status, "completed");
  await start(db, world);
  const b = await run(db, world.first);
  await b.release({ cause: "node" });
  await b.release({ cause: "node" });
  const attempts = await db
    .select()
    .from(s.sessionAttempt)
    .where(eq(s.sessionAttempt.sessionId, b.given.job.id));
  assert.equal(attempts.length, 1);
});

for (const step of ["revoke", "quarantine"] as const)
  void test(`${step} waits for a heartbeat's attempts before locking the machine`, async () => {
    const w = await addWorld(db);
    await start(db, w);
    const a = await run(db, w.first);
    let change: Promise<unknown> | undefined;
    try {
      await db.transaction(async (tx) => {
        await tx
          .select()
          .from(s.sessionAttempt)
          .where(eq(s.sessionAttempt.id, a.given.attemptId))
          .for("update");
        const [self] = await tx.execute<{ pid: number }>(
          sql`select pg_backend_pid() as pid`,
        );
        change =
          step === "revoke"
            ? revokeRunner(db, w.owner, w.organizationId, w.first.id)
            : changeMachine(
                db,
                { userId: w.owner },
                {
                  organizationId: w.organizationId,
                  runnerId: w.first.id,
                  step,
                },
              );
        const blocked = await until(
          async () =>
            (
              await db.execute(
                sql`select 1 from pg_stat_activity where datname=current_database() and ${self!.pid} = any(pg_blocking_pids(pid))`,
              )
            ).length,
          (n) => n > 0,
        );
        assert.ok(blocked);
        await db.transaction(async (other) => {
          await other
            .select()
            .from(s.runner)
            .where(eq(s.runner.id, w.first.id))
            .for("no key update", { noWait: true });
        });
      });
    } finally {
      await change;
    }
  });
