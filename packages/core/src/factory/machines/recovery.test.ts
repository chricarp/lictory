import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { and, eq, sql } from "drizzle-orm";
import * as s from "@lictory/core/db/schema";
import { claim } from "@lictory/core/factory/machines/claim";
import { changeMachine } from "@lictory/core/factory/machines/enroll";
import {
  addMachine,
  addWorld,
  attemptOf,
  beat,
  holds,
  installCodeHost,
  lose,
  openRequests,
  removeCodeHost,
  run,
  sessionOf,
  silence,
  skipWait,
  start,
  type World,
} from "@lictory/core/factory/machines/machines.test-helper";
import {
  keepPresence,
  MAX_RECOVERIES,
  recoverLostAttempts,
} from "@lictory/core/factory/machines/recovery";
import {
  answerApproval,
  cancelSession,
  interruptSession,
  retrySession,
  sendSessionMessage,
} from "@lictory/core/factory/sessions";
import { leaveRetiredMachines } from "@lictory/core/factory/retired";
import { listRunners } from "@lictory/core/factory/runners";
import { openDatabase } from "@lictory/core/gateway/gateway.test-helper";
import type { Cause } from "@lictory/machine-protocol/causes";

// What becomes of a session when its machine, its agent, Lictory or a person
// goes away: nothing is lost, nothing is done twice, and it never runs in
// circles.

const database = await openDatabase(process.env.SCHEMA_TEST_DATABASE_URL);
const { db } = database;
before(installCodeHost);
after(async () => {
  removeCodeHost();
  await database.close();
});

const answer = (
  world: World,
  sessionId: string,
  approvalId: string,
  decision: "approve" | "deny" | "answer",
  note?: string,
  userId = world.owner,
) =>
  answerApproval(
    db,
    { userId },
    {
      organizationId: world.organizationId,
      sessionId,
      approvalId,
      decision,
      note,
    },
  );

void test("a computer of the program before machines is kept for a rollback, and nothing waits for it", async () => {
  const w = await addWorld(db);
  const { organizationId, owner, agent } = w;
  const old = crypto.randomUUID();
  // As the release before machines writes it.
  await db.execute(
    sql`insert into runner (id, organization_id, name, os, arch, version, labels, credential_hash, credential_prefix, created_by_id) values (${old}, ${organizationId}, 'old', 'linux', 'x64', '1', '{gpu}', ${old}, 'lrn_', ${owner})`,
  );
  const listed = await listRunners(db, owner, organizationId);
  assert.deepEqual(
    listed.map((r) => r.id).toSorted(),
    [w.first.id, w.second.id].toSorted(),
  );
  await assert.rejects(start(db, w, { runnerId: old }));

  const { id } = await start(db, w);
  await db
    .update(s.agentSession)
    .set({ requestedRunnerId: old })
    .where(eq(s.agentSession.id, id));
  await db
    .update(s.agent)
    .set({ defaultRunnerId: old })
    .where(eq(s.agent.id, agent.id));
  assert.equal(await claim(db, w.first), null);
  assert.deepEqual(await leaveRetiredMachines(db), { left: 2 });
  assert.deepEqual(await leaveRetiredMachines(db), { left: 0 });
  await skipWait(db, id);
  assert.equal((await run(db, w.first)).given.job.id, id);
  await start(db, w);
});

const say = (world: World, sessionId: string, text: string) =>
  sendSessionMessage(
    db,
    { userId: world.owner },
    { organizationId: world.organizationId, sessionId, text },
  );
const first = async (sessionId: string) =>
  (await openRequests(db, sessionId))[0]!;
const times = (text: string | null, part: string) =>
  text!.split(part).length - 1;

for (const cause of [
  "node",
  "hub",
  "host",
  "provider",
] as const satisfies Cause[])
  void test(`a session given back over ${cause} waits, however often, and is never failed for it`, async () => {
    const world = await addWorld(db);
    const { id } = await start(db, world);
    for (let i = 0; i < MAX_RECOVERIES + 2; i++) {
      await db
        .delete(s.breaker)
        .where(eq(s.breaker.organizationId, world.organizationId));
      await skipWait(db, id);
      await (await run(db, world.first)).release({ cause, reason: "Away." });
    }
    const now = await sessionOf(db, id);
    assert.equal(now.status, "queued");
    assert.equal(now.recoveries, 0);
    assert.equal(now.waitingFor?.on, cause);
  });

void test("the first machine a session loses costs it no pause", async () => {
  const world = await addWorld(db);
  const { id } = await start(db, world);
  await lose(db, (await run(db, world.first)).given.attemptId);
  const given = await claim(db, world.second);
  assert.equal(given?.job.id, id);
  assert.equal(given?.generation, 2);
});

void test("a session that keeps saving something new may lose the same machine any number of times", async () => {
  const world = await addWorld(db);
  const { id } = await start(db, world);
  for (let i = 1; i <= MAX_RECOVERIES + 2; i++) {
    await skipWait(db, id);
    const a = await run(db, world.first);
    await a.save(i + 1);
    await lose(db, a.given.attemptId);
  }
  assert.equal((await sessionOf(db, id)).status, "queued");
});

void test("a session that takes one machine after another down waits longer each time and then stops, whatever it saves", async () => {
  const world = await addWorld(db);
  const { id } = await start(db, world);
  const pauses: number[] = [];
  for (let i = 1; i <= MAX_RECOVERIES + 1; i++) {
    await skipWait(db, id);
    const machine = await addMachine(db, world.organizationId, world.owner, {
      name: `lost-${i}`,
    });
    const a = await run(db, machine);
    await a.save(i + 1);
    await lose(db, a.given.attemptId);
    const now = await sessionOf(db, id);
    if (now.status === "queued")
      pauses.push(now.notBefore ? now.notBefore.getTime() - Date.now() : 0);
  }
  assert.equal(pauses[0], 0);
  assert.ok(pauses[2]! > pauses[1]!);
  const now = await sessionOf(db, id);
  assert.equal(now.status, "failed");
  assert.match(now.error!, /Lictory stopped/);
});

void test("a cause that does not pass by itself fails the session after a few times", async () => {
  const world = await addWorld(db);
  const { id } = await start(db, world);
  for (let i = 0; i <= MAX_RECOVERIES; i++) {
    await skipWait(db, id);
    await (
      await run(db, world.first)
    ).release({ cause: "memory", reason: "It ran out of memory." });
  }
  const now = await sessionOf(db, id);
  assert.equal(now.status, "failed");
  assert.equal(now.cause, "memory");
});

// ------------------------------------------------- waiting for a person

void test("a parked session keeps its question, gives its slot back and goes on anywhere with the answer", async () => {
  const world = await addWorld(db);
  await db
    .update(s.agent)
    .set({ maxConcurrentSessions: 1 })
    .where(eq(s.agent.id, world.agent.id));
  const { id } = await start(db, world);
  const a = await run(db, world.first);
  await a.save(2);
  await a.ask("question", "Cents or euros?");
  await a.release({ parked: true });
  const parked = await sessionOf(db, id);
  assert.equal(parked.status, "waiting");
  assert.ok(parked.parkedAt);
  assert.equal(parked.runnerId, null);
  const other = await start(db, world);
  const b = await run(db, world.second);
  assert.equal(b.given.job.id, other.id);
  await b.end("completed");

  await answer(world, id, (await first(id)).id, "answer", "Cents");
  const again = await claim(db, world.second);
  assert.equal(again?.job.id, id);
  assert.match(again.repository.resumeRef!, new RegExp(id));
  for (const text of [again.job.prompt, again.job.continuation!]) {
    assert.match(text, /Cents or euros\?/);
    assert.match(text, /Cents/);
  }
});

for (const acked of [false, true])
  void test(`after a lost machine, only an unacknowledged answer carries (acked ${acked})`, async () => {
    const world = await addWorld(db);
    const { id } = await start(db, world);
    const a = await run(db, world.first);
    await a.ask("permission", "npm test");
    await answer(world, id, (await first(id)).id, "approve");
    const [given] = await a.inputs();
    assert.equal(given?.kind, "answer");
    if (acked) await a.inputs(given.seq);
    await lose(db, a.given.attemptId);
    await skipWait(db, id);
    const b = await run(db, world.second);
    await b.ask("permission", "npm test");
    assert.equal((await openRequests(db, id)).length, acked ? 1 : 0);
    if (!acked) {
      const last = (await b.inputs()).at(-1);
      assert.ok(last?.kind === "answer" && last.decision === "approve");
    }
  });

void test("a permission given while no agent was there covers the same request once, and no other", async () => {
  const world = await addWorld(db);
  const { id } = await start(db, world);
  const a = await run(db, world.first);
  await a.ask("permission", "make deploy");
  await a.release({ parked: true });
  await answer(world, id, (await first(id)).id, "approve");
  const b = await run(db, world.first);
  await b.ask("permission", "make destroy");
  assert.equal((await openRequests(db, id)).length, 1);
  await answer(world, id, (await first(id)).id, "deny");
  await b.ask("permission", "make deploy");
  assert.equal((await openRequests(db, id)).length, 0);
  assert.equal((await sessionOf(db, id)).status, "running");
  const last = (await b.inputs()).at(-1);
  assert.ok(last?.kind === "answer" && last.decision === "approve");
  await b.ask("permission", "make deploy");
  assert.equal((await openRequests(db, id)).length, 1);
});

void test("a permission of someone who may no longer give it is asked again", async () => {
  const world = await addWorld(db);
  // Ada started it, so Ada may answer.
  const { id } = await start(db, world, {}, world.ada);
  const a = await run(db, world.first);
  await a.ask("permission", "make deploy");
  await a.release({ parked: true });
  await answer(
    world,
    id,
    (await first(id)).id,
    "approve",
    undefined,
    world.ada,
  );
  await db.delete(s.member).where(eq(s.member.userId, world.ada));
  await db
    .update(s.agentSession)
    .set({ requestedById: world.owner })
    .where(eq(s.agentSession.id, id));
  await (await run(db, world.first)).ask("permission", "make deploy");
  assert.equal((await openRequests(db, id)).length, 1);
});

void test("an answer that crosses the parking is not lost", async () => {
  const world = await addWorld(db);
  const { id } = await start(db, world);
  const a = await run(db, world.first);
  await a.ask("question", "Which?");
  await answer(world, id, (await first(id)).id, "answer", "Both");
  await a.release({ parked: true });
  assert.match((await claim(db, world.first))!.job.continuation!, /Both/);
});

void test("losing the machine of a session that waits runs no agent until somebody speaks", async () => {
  const world = await addWorld(db);
  const { id } = await start(db, world);
  const a = await run(db, world.first);
  await a.idle();
  await lose(db, a.given.attemptId);
  assert.equal((await sessionOf(db, id)).status, "waiting");
  assert.equal(await claim(db, world.second), null);
  await say(world, id, "Go on.");
  assert.match((await claim(db, world.second))!.job.continuation!, /Go on\./);
});

void test("the time limit does not run while it waits", async () => {
  const world = await addWorld(db);
  const { id } = await start(db, world);
  const a = await run(db, world.first);
  await a.ask("question", "Which?");
  await db
    .update(s.sessionAttempt)
    .set({
      clockStoppedAt: sql`now() - interval '10 hours'`,
      deadline: sql`now() - interval '9 hours'`,
    })
    .where(eq(s.sessionAttempt.id, a.given.attemptId));
  assert.deepEqual(await holds(db, world.first, [a.lease]), [true]);
  await answer(world, id, (await first(id)).id, "answer", "x");
  const { deadline } = await attemptOf(db, a.given.attemptId);
  assert.ok(deadline.getTime() - Date.now() > 50 * 60_000);
});

// ------------------------------------------------- speaking to an agent

void test("a message leaves open requests open and reaches the agent after the last answer", async () => {
  for (const kind of ["permission", "question"] as const) {
    const world = await addWorld(db);
    const { id } = await start(db, world);
    const a = await run(db, world.first);
    await a.ask(kind, "npm test");
    await a.ask(kind, "npm run lint");
    await say(world, id, "Also the ledger.");
    assert.deepEqual(await a.inputs(), []);
    const decision = kind === "question" ? "answer" : "approve";
    const [one, two] = await openRequests(db, id);
    await answer(world, id, one!.id, decision, "Yes");
    const [heard] = await a.inputs();
    assert.deepEqual(await a.inputs(heard!.seq), []);
    assert.equal((await sessionOf(db, id)).status, "waiting");
    await answer(world, id, two!.id, decision, "Yes");
    const rest = await a.inputs(heard!.seq);
    assert.deepEqual(
      rest.map((i) => i.kind),
      ["answer", "message"],
    );
    assert.equal((await sessionOf(db, id)).status, "running");
  }
});

void test("a lost machine cannot wake the session on just one of two answers", async () => {
  const world = await addWorld(db);
  const { id } = await start(db, world);
  const a = await run(db, world.first);
  await a.ask("question", "Which?");
  await a.ask("permission", "npm test");
  await say(world, id, "Also the ledger.");
  const requests = await openRequests(db, id);
  await answer(
    world,
    id,
    requests.find((r) => r.title === "npm test")!.id,
    "approve",
  );
  await lose(db, a.given.attemptId);
  assert.equal(await claim(db, world.second), null);
  const pending = await first(id);
  await Promise.all([
    answer(world, id, pending.id, "answer", "Both"),
    say(world, id, "And refunds."),
  ]);
  const next = await run(db, world.second);
  for (const text of ["Also the ledger.", "And refunds."])
    assert.equal(times(next.given.job.continuation, text), 1);
  assert.deepEqual(await next.inputs(), []);
});

void test("a message does not wake a parked session that asked something, and is there with the answer", async () => {
  const world = await addWorld(db);
  const { id } = await start(db, world);
  const a = await run(db, world.first);
  await a.ask("question", "Which?");
  await say(world, id, "Before it was parked.");
  await a.release({ parked: true });
  await say(world, id, "And after.");
  assert.equal((await sessionOf(db, id)).status, "waiting");
  assert.equal(await claim(db, world.second), null);
  await answer(world, id, (await first(id)).id, "answer", "Both");
  const { continuation } = (await claim(db, world.first))!.job;
  for (const said of ["Both", "Before it was parked.", "And after."])
    assert.equal(times(continuation, said), 1, said);
});

void test("what was said reaches the agent too when it stops asking", async () => {
  const world = await addWorld(db);
  const { id } = await start(db, world);
  const a = await run(db, world.first);
  await a.ask("question", "Which?");
  await say(world, id, "Never mind.");
  await a.say("request_withdrawn", { requestId: "r1" });
  const inputs = await a.inputs();
  assert.equal(inputs.length, 1);
  assert.ok(inputs[0]?.kind === "message" && inputs[0].text === "Never mind.");
  assert.equal((await openRequests(db, id)).length, 0);
});

void test("an answer the agent's program refused opens its question again", async () => {
  const world = await addWorld(db);
  const { id } = await start(db, world);
  const a = await run(db, world.first);
  await a.ask("question", "Which?");
  await answer(world, id, (await first(id)).id, "answer", "The second.");
  const [input] = await a.inputs();
  await a.say("undelivered", { input: input!.seq, message: "Closed." });
  assert.equal((await openRequests(db, id)).length, 1);
  assert.equal((await sessionOf(db, id)).status, "waiting");
});

void test("an interrupt reaches the agent, which then waits for the next message", async () => {
  const world = await addWorld(db);
  const { id } = await start(db, world);
  const a = await run(db, world.first);
  await interruptSession(
    db,
    { userId: world.owner },
    { organizationId: world.organizationId, sessionId: id },
  );
  assert.equal((await a.inputs())[0]?.kind, "interrupt");
  await a.idle();
  assert.equal((await sessionOf(db, id)).status, "waiting");
});

// ------------------------------------- Lictory or a machine was away

void test("silence is no loss while Lictory could not be reached, and for one lease after", async () => {
  const world = await addWorld(db);
  await start(db, world);
  const a = await run(db, world.first);
  const presence = (id: "api" | "api-back", ago: number) =>
    db
      .update(s.machinePresence)
      .set({ at: sql`now() - make_interval(secs => ${ago})` })
      .where(eq(s.machinePresence.id, id));
  try {
    await keepPresence(db);
    await db
      .delete(s.machinePresence)
      .where(eq(s.machinePresence.id, "api-back"));
    await presence("api", 600);
    await silence(db, a.given.attemptId, 540);
    assert.equal(await recoverLostAttempts(db), 0);
    await keepPresence(db);
    assert.equal(await recoverLostAttempts(db), 0);
    assert.deepEqual(await holds(db, world.first, [a.lease]), [true]);
    await silence(db, a.given.attemptId);
    await presence("api", 0);
    await presence("api-back", 3600);
    assert.equal(await recoverLostAttempts(db), 1);
  } finally {
    await db.delete(s.machinePresence);
  }
});

void test("a machine declared lost has its session again while nobody else began", async () => {
  const world = await addWorld(db);
  const { id } = await start(db, world);
  const a = await run(db, world.first);
  const { accessTokenId } = await sessionOf(db, id);
  assert.ok(accessTokenId);
  await lose(db, a.given.attemptId);
  assert.deepEqual(await holds(db, world.first, [a.lease]), [true]);
  const now = await sessionOf(db, id);
  assert.equal(now.status, "running");
  assert.equal(now.generation, 1);
  assert.equal(now.recoveries, 0);
  // The agent's own token works again.
  const [token] = await db
    .select()
    .from(s.accessToken)
    .where(eq(s.accessToken.id, accessTokenId));
  assert.equal(token?.revokedAt, null);
  await a.end("completed");

  await start(db, world);
  const b = await run(db, world.first);
  await lose(db, b.given.attemptId);
  assert.ok(await claim(db, world.second));
  assert.deepEqual(await holds(db, world.first, [b.lease]), [false]);
});

void test("an answer given before a loss that did not last allows nothing twice", async () => {
  const world = await addWorld(db);
  const { id } = await start(db, world);
  const a = await run(db, world.first);
  await a.ask("permission", "make deploy");
  await answer(world, id, (await first(id)).id, "approve");
  await lose(db, a.given.attemptId);
  assert.deepEqual(await holds(db, world.first, [a.lease]), [true]);
  assert.equal((await a.inputs()).at(-1)?.kind, "answer");
  await a.ask("permission", "make deploy");
  assert.equal((await openRequests(db, id)).length, 1);
});

void test("a quarantined machine gets nothing back, and its sessions go on elsewhere at once", async () => {
  const world = await addWorld(db);
  const { id } = await start(db, world);
  const a = await run(db, world.first);
  await changeMachine(
    db,
    { userId: world.owner },
    {
      organizationId: world.organizationId,
      runnerId: world.first.id,
      step: "quarantine",
    },
  );
  assert.deepEqual(
    await holds(db, { ...world.first, state: "quarantined" }, [a.lease]),
    [false],
  );
  assert.equal(await recoverLostAttempts(db), 1);
  assert.equal((await claim(db, world.second))?.job.id, id);
});

void test("a claim whose answer got lost goes to another machine soon", async () => {
  const world = await addWorld(db);
  const { id } = await start(db, world);
  const given = (await claim(db, world.first))!;
  await beat(db, world.first);
  assert.equal((await sessionOf(db, id)).status, "assigned");
  await db
    .update(s.sessionAttempt)
    .set({
      createdAt: sql`now() - interval '40 seconds'`,
      leaseExpiresAt: sql`now() + interval '50 seconds'`,
    })
    .where(eq(s.sessionAttempt.id, given.attemptId));
  await beat(db, world.first);
  assert.equal((await claim(db, world.second))?.job.id, id);
});

void test("a claim that took long and whose answer got lost goes to another machine soon, too", async () => {
  const world = await addWorld(db);
  const { id } = await start(db, world);
  const locked = Promise.withResolvers<void>();
  // Somebody holds the agent, so the claim's transaction gets old.
  const holder = db.transaction(async (tx) => {
    await tx
      .select()
      .from(s.agent)
      .where(eq(s.agent.id, world.agent.id))
      .for("update");
    locked.resolve();
    await tx.execute(sql`select pg_sleep(1.5)`);
  });
  await locked.promise;
  const given = (await claim(db, world.first))!;
  await holder;
  await db
    .update(s.sessionAttempt)
    .set({
      createdAt: sql`${s.sessionAttempt.createdAt} - interval '40 seconds'`,
      leaseExpiresAt: sql`${s.sessionAttempt.leaseExpiresAt} - interval '40 seconds'`,
    })
    .where(eq(s.sessionAttempt.id, given.attemptId));
  await beat(db, world.first);
  assert.equal((await claim(db, world.second))?.job.id, id);
});

// -------------------------------------------------------------- stopping

void test("a canceled session's work is still saved, and nothing else its machine says counts", async () => {
  const world = await addWorld(db);
  const { id } = await start(db, world);
  const a = await run(db, world.first);
  const input = { organizationId: world.organizationId, sessionId: id };
  await cancelSession(db, { userId: world.owner }, input);
  assert.equal((await a.inputs()).at(-1)?.kind, "stop");
  await a.save(4);
  await a.ask("question", "Really?");
  await a.release({ reason: "Stopped." });
  assert.equal((await sessionOf(db, id)).status, "canceled");
  assert.equal((await openRequests(db, id)).length, 0);
  await retrySession(db, { userId: world.owner }, input);
  const again = await claim(db, world.first);
  assert.match(again!.repository.resumeRef!, /\/4$/);
});

void test("cancel stops the agent before a held message, and retry gets it once", async () => {
  const world = await addWorld(db);
  const { id } = await start(db, world);
  const a = await run(db, world.first);
  await a.ask("question", "Proceed?");
  await say(world, id, "Use cents");
  const input = { organizationId: world.organizationId, sessionId: id };
  await cancelSession(db, { userId: world.owner }, input);
  assert.equal((await a.inputs())[0]?.kind, "stop");
  await a.release();
  await retrySession(db, { userId: world.owner }, input);
  const next = await run(db, world.second);
  assert.equal(times(next.given.job.continuation, "Use cents"), 1);
  assert.deepEqual(await next.inputs(), []);
});

void test("two organizations recover each only their own sessions", async () => {
  const [one, two] = [await addWorld(db), await addWorld(db)];
  const { id } = await start(db, one);
  const a = await run(db, one.first);
  // Another organization's machine cannot name the attempt, whatever it knows.
  assert.deepEqual(await holds(db, two.first, [a.lease]), [false]);
  await lose(db, a.given.attemptId);
  assert.deepEqual(await holds(db, two.first, [a.lease]), [false]);
  assert.equal(await claim(db, two.first), null);
  assert.equal((await sessionOf(db, id)).status, "queued");
  const [none] = await db
    .select()
    .from(s.sessionAttempt)
    .where(
      and(
        eq(s.sessionAttempt.sessionId, id),
        eq(s.sessionAttempt.organizationId, two.organizationId),
      ),
    );
  assert.equal(none, undefined);
});

void test("a lead's permission answered during loss requires a new decision on a replacement attempt", async () => {
  const w = await addWorld(db);
  const { id } = await start(db, w);
  const a = await run(db, w.first);
  await a.ask("permission", "npm test");
  await lose(db, a.given.attemptId);
  await answer(w, id, (await first(id)).id, "approve");
  const b = await run(db, w.second);
  await b.ask("permission", "npm test");
  assert.equal((await openRequests(db, id)).length, 1);
  const log = await db
    .select()
    .from(s.agentSessionEvent)
    .where(eq(s.agentSessionEvent.sessionId, id));
  assert.match(JSON.stringify(log), /ask again/i);
});

void test("a lead that was answered while away gets the answer and its clock back", async () => {
  const w = await addWorld(db);
  const { id } = await start(db, w);
  const a = await run(db, w.first);
  await a.ask("question", "Which currency?");
  await lose(db, a.given.attemptId);
  await answer(w, id, (await first(id)).id, "answer", "Euros");
  assert.deepEqual(await holds(db, w.first, [a.lease]), [true]);
  assert.equal((await attemptOf(db, a.given.attemptId)).clockStoppedAt, null);
  assert.equal((await sessionOf(db, id)).status, "running");
  assert.ok(
    (await a.inputs()).some((i) => i.kind === "answer" && i.text === "Euros"),
  );
});

void test("a replacement receives both the question and the answer given during loss", async () => {
  const w = await addWorld(db);
  const { id } = await start(db, w);
  const a = await run(db, w.first);
  await a.ask("question", "Which currency?");
  await lose(db, a.given.attemptId);
  await answer(w, id, (await first(id)).id, "answer", "Euros");
  const b = await run(db, w.second);
  for (const prompt of [b.given.job.prompt, b.given.job.continuation!])
    assert.match(prompt, /Which currency[?][\s\S]*Euros/);
});

void test("a checkpoint while a command runs cannot hide the loss from a resumed question", async () => {
  const world = await addWorld(db);
  const { id } = await start(db, world);
  const a = await run(db, world.first);
  await a.say("command", {
    itemId: "running",
    command: "publish report",
    status: "running",
  });
  await a.save(2);
  await a.ask("question", "Continue?");
  await lose(db, a.given.attemptId);
  await answer(world, id, (await first(id)).id, "answer", "Yes");
  const { job } = (await run(db, world.second)).given;
  for (const prompt of [job.prompt, job.continuation!]) {
    assert.match(prompt, /machine.*lost/i);
    assert.match(prompt, /publish report/);
    assert.match(prompt, /outcome unknown/);
  }
});
