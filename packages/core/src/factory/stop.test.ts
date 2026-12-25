import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { eq } from "drizzle-orm";
import { invoke } from "@lictory/core/capabilities/registry";
import * as s from "@lictory/core/db/schema";
import { organizationDirectory } from "@lictory/core/domain/service";
import { claim } from "@lictory/core/factory/machines/claim";
import {
  addWorld,
  attemptOf,
  installCodeHost,
  openRequests,
  removeCodeHost,
  run,
  sessionOf,
  sha,
  start,
  web,
} from "@lictory/core/factory/machines/machines.test-helper";
import { answerApproval } from "@lictory/core/factory/sessions";
import { openDatabase } from "@lictory/core/gateway/gateway.test-helper";

const database = await openDatabase(process.env.SCHEMA_TEST_DATABASE_URL);
const { db } = database;
before(installCodeHost);
after(async () => {
  removeCodeHost();
  await database.close();
});

void test("an administrator stops one organization, its attempts save, and another administrator can resume", async () => {
  const world = await addWorld(db);
  const { organizationId, owner, ada, first, second } = world;
  const other = await addWorld(db);
  const stop = (userId: string) =>
    invoke(web(db, userId), "stopAllAgents", { organizationId });
  const resume = (userId: string) =>
    invoke(web(db, userId), "resumeAgents", { organizationId });
  const { id } = await start(db, world);
  const a = await run(db, first);
  await assert.rejects(stop(other.owner));
  assert.deepEqual(await stop(owner), { stopped: true, sessions: 1 });
  assert.deepEqual(await stop(ada), { stopped: true, sessions: 0 });
  assert.equal(
    (await organizationDirectory(db, organizationId)).agentsStopped?.byId,
    owner,
  );
  assert.equal((await attemptOf(db, a.lease.attemptId)).stopping, true);
  assert.deepEqual(
    await db
      .select()
      .from(s.gatewayKey)
      .where(eq(s.gatewayKey.organizationId, organizationId)),
    [],
  );
  assert.ok((await a.inputs()).some((i) => i.kind === "stop"));
  await a.save(2);
  await a.release();
  assert.equal((await sessionOf(db, id)).status, "queued");
  await assert.rejects(start(db, world), /stopped/);
  assert.equal(await claim(db, second), null);
  await start(db, other);
  assert.ok(await claim(db, other.first));
  await assert.rejects(resume(other.owner));
  await resume(ada);
  assert.equal(
    (await organizationDirectory(db, organizationId)).agentsStopped,
    undefined,
  );
  const b = await run(db, second);
  assert.equal(b.given.job.id, id);
  assert.equal(b.given.repository.resumeSha, sha(2));
});

void test("an ordinary member cannot stop agents and resume never turns Factory on", async () => {
  const world = await addWorld(db);
  const { organizationId, owner, ada } = world;
  await db
    .update(s.member)
    .set({ role: "member" })
    .where(eq(s.member.userId, ada));
  const call = (userId: string, name: string) =>
    invoke(web(db, userId), name, { organizationId });
  await assert.rejects(call(ada, "stopAllAgents"), { category: "forbidden" });
  await call(owner, "stopAllAgents");
  await assert.rejects(call(ada, "resumeAgents"), { category: "forbidden" });
  await db
    .update(s.organizationParts)
    .set({ factory: false })
    .where(eq(s.organizationParts.organizationId, organizationId));
  await assert.rejects(call(owner, "resumeAgents"), { category: "forbidden" });
  await db
    .update(s.organizationParts)
    .set({ factory: true })
    .where(eq(s.organizationParts.organizationId, organizationId));
  await call(owner, "resumeAgents");
  await start(db, world);
  await db
    .update(s.organizationParts)
    .set({ factory: false })
    .where(eq(s.organizationParts.organizationId, organizationId));
  assert.equal(await claim(db, world.first), null);
});

void test("an answer during a stop waits for resume and the agent's usual slot limit", async () => {
  const world = await addWorld(db);
  const { organizationId, owner, first, second } = world;
  await db
    .update(s.agent)
    .set({ maxConcurrentSessions: 1 })
    .where(eq(s.agent.id, world.agent.id));
  const { id } = await start(db, world);
  const a = await run(db, first);
  await a.ask("question", "Which files?");
  await start(db, world);
  await invoke(web(db, owner), "stopAllAgents", { organizationId });
  await a.release();
  assert.ok((await sessionOf(db, id)).parkedAt);
  await answerApproval(
    db,
    { userId: owner },
    {
      organizationId,
      sessionId: id,
      approvalId: (await openRequests(db, id))[0]!.id,
      decision: "answer",
      note: "Both files.",
    },
  );
  assert.equal(await claim(db, second), null);
  await invoke(web(db, owner), "resumeAgents", { organizationId });
  const b = await run(db, second);
  assert.equal(b.given.job.id, id);
  assert.match(b.given.job.prompt, /Both files/);
  assert.equal(await claim(db, first), null);
});
