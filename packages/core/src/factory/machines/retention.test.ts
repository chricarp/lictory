import { git, repository, serve } from "@lictory/machine/test/host.test-helper";
import { finishing } from "@lictory/machine/test/check.test-helper";
import { memberRef, savedRef } from "@lictory/machine-protocol/protocol";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { eq, sql } from "drizzle-orm";
import * as s from "@lictory/core/db/schema";
import {
  addWorld,
  attemptOf,
  installCodeHost,
  removeCodeHost,
  run,
  sessionOf,
  sha,
  start,
} from "@lictory/core/factory/machines/machines.test-helper";
import { expireMachineData } from "@lictory/core/factory/machines/retention";
import {
  keepConversation,
  keepWork,
} from "@lictory/core/factory/machines/work";
import { continueSession } from "@lictory/core/factory/sessions";
import { openDatabase } from "@lictory/core/gateway/gateway.test-helper";

const database = await openDatabase(process.env.SCHEMA_TEST_DATABASE_URL);
const { db } = database;
finishing();
before(installCodeHost);
after(async () => {
  removeCodeHost();
  await database.close();
});

void test("old leases and archives expire without taking a continuation's files or unpublished work", async () => {
  const world = await addWorld(db);
  const { first, owner, organizationId } = world;
  const old = sql`now() - interval '181 days'`;
  const save = async () => {
    const { id } = await start(db, world);
    const a = await run(db, first);
    await keepConversation(
      db,
      first,
      a.lease,
      { inputSeq: 0 },
      Buffer.from("conversation"),
    );
    await keepWork(
      db,
      first,
      a.lease,
      { base: sha(1), head: sha(2) },
      Buffer.from("commits"),
    );
    return { id, a };
  };
  const ended = async (publish = false) => {
    const { id, a } = await save();
    await a.end(
      "completed",
      publish
        ? { publication: "kept", headSha: sha(2), held: "The host is away." }
        : {},
    );
    await db
      .update(s.agentSession)
      .set({ completedAt: old })
      .where(eq(s.agentSession.id, id));
    await db
      .update(s.sessionAttempt)
      .set({ endedAt: old })
      .where(eq(s.sessionAttempt.sessionId, id));
    return { id, a };
  };
  const expired = await ended();
  const kept = await ended(true);
  // A local bundle has no remote ref to collect.
  await db
    .update(s.agentSession)
    .set({ refsExpiredThrough: 1 })
    .where(eq(s.agentSession.id, expired.id));
  await db.insert(s.memberWork).values(
    [expired, kept].map(({ id }) => ({
      organizationId,
      sessionId: id,
      generation: 1,
      memberId: "helper",
      path: "work",
      branch: "candidate",
      base: sha(1),
      head: sha(2),
      bundle: Buffer.from("commits"),
      patch: "diff",
    })),
  );
  const parent = await ended();
  const live = await save();
  await continueSession(
    db,
    { userId: owner },
    { organizationId, sessionId: parent.id, text: "Once more." },
  );
  for (const table of [s.sessionConversation, s.sessionWork])
    await db
      .update(table)
      .set({ createdAt: old })
      .where(eq(table.organizationId, organizationId));
  assert.deepEqual(await expireMachineData(db), {
    leases: 3,
    conversations: 2,
    work: 2,
  });
  assert.deepEqual(
    (await db.select().from(s.memberWork)).map((r) => r.sessionId),
    [kept.id],
  );
  assert.equal((await attemptOf(db, expired.a.lease.attemptId)).leaseHash, "");
  assert.equal((await sessionOf(db, expired.id)).checkpointSha, null);
  assert.equal((await sessionOf(db, kept.id)).checkpointSha, sha(2));
  assert.equal((await sessionOf(db, parent.id)).checkpointSha, sha(2));
  assert.ok((await attemptOf(db, live.a.lease.attemptId)).leaseHash);
  assert.deepEqual(await expireMachineData(db), {
    leases: 0,
    conversations: 0,
    work: 0,
  });
});

void test("a lost machine keeps its key until the attempt can no longer return", async () => {
  const world = await addWorld(db);
  const { id } = await start(db, world);
  const { lease } = await run(db, world.first);
  await db
    .update(s.agentSession)
    .set({ status: "waiting", parkedAt: new Date() })
    .where(eq(s.agentSession.id, id));
  await db
    .update(s.sessionAttempt)
    .set({
      state: "lost",
      endedAt: sql`now() - interval '2 days'`,
      clockStoppedAt: new Date(),
    })
    .where(eq(s.sessionAttempt.id, lease.attemptId));
  const keys = () =>
    db
      .select()
      .from(s.gatewayKey)
      .where(eq(s.gatewayKey.attemptId, lease.attemptId));
  await expireMachineData(db);
  assert.equal((await keys()).length, 1);
  await db
    .update(s.agentSession)
    .set({ status: "canceled" })
    .where(eq(s.agentSession.id, id));
  await expireMachineData(db);
  assert.deepEqual(await keys(), []);
});

void test("the fake host loses only the expired session's main and member refs, including after an outage", async () => {
  const world = await addWorld(db);
  const repo = repository();
  let away = true;
  const host = await serve(
    repo.dir,
    { username: "x", password: "one-hour" },
    undefined,
    (_, response) => {
      if (away) response.writeHead(503).end();
      return away;
    },
  );
  const { id } = await start(db, world);
  const a = await run(db, world.first);
  await a.save(1);
  await a.end("completed");
  const expired = [savedRef(id, 1, 1), memberRef(id, 1, "builder.1/work")];
  const kept = [
    savedRef(id, 2, 1),
    memberRef(crypto.randomUUID(), 1, "builder"),
    "refs/heads/main",
  ];
  for (const ref of [...expired, ...kept])
    git(repo.bare, "update-ref", ref, "HEAD");
  await db
    .update(s.agentSession)
    .set({
      repositoryUrl: host.url,
      repositoryId: crypto.randomUUID(),
      completedAt: sql`now()-interval '181 days'`,
    })
    .where(eq(s.agentSession.id, id));
  await expireMachineData(db);
  for (const ref of expired) assert.ok(repo.has(ref));
  away = false;
  await expireMachineData(db);
  for (const ref of expired) assert.equal(repo.has(ref), "");
  for (const ref of kept) assert.ok(repo.has(ref));
});
