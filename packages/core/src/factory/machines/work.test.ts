import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { eq } from "drizzle-orm";
import { authenticateAccessToken } from "@lictory/core/capabilities/access-tokens";
import { invoke } from "@lictory/core/capabilities/registry";
import * as s from "@lictory/core/db/schema";
import { claim } from "@lictory/core/factory/machines/claim";
import {
  addWorld,
  attemptOf,
  installCodeHost,
  openRequests,
  published,
  removeCodeHost,
  run,
  sessionOf,
  sha,
  skipWait,
  start,
  web,
  type World,
} from "@lictory/core/factory/machines/machines.test-helper";
import {
  readSessionFile,
  sessionResult,
} from "@lictory/core/factory/machines/results";
import {
  endedSessions,
  fileFor,
  gitCredential,
  keepConversation,
  keepFile,
  keepWork,
  readConversation,
  readWork,
  saveChange,
} from "@lictory/core/factory/machines/work";
import {
  answerApproval,
  askPerson,
  continueSession,
  sendSessionMessage,
} from "@lictory/core/factory/sessions";
import { openDatabase } from "@lictory/core/gateway/gateway.test-helper";
import { MAX_FILE } from "@lictory/machine-protocol/files";

// What an agent made: it reaches the code host once, and what the host does
// not take is kept, for the session and the people who may read it only.

const database = await openDatabase(process.env.SCHEMA_TEST_DATABASE_URL);
const { db } = database;
before(installCodeHost);
after(async () => {
  removeCodeHost();
  await database.close();
});

type Run = Awaited<ReturnType<typeof run>>;
const pushed = (a: Run, n: number) => ({
  pushed: {
    branch: a.given.repository.branch,
    headSha: sha(n),
    files: ["src/totals.ts"],
  },
  publication: "updated" as const,
  headSha: sha(n),
});
const publishedOf = (id: string) => published.filter((p) => p.sessionId === id);
const again = (world: World, sessionId: string) =>
  invoke(web(db, world.owner), "publishAgentSession", {
    organizationId: world.organizationId,
    sessionId,
  });
const diff = {
  base: sha(1),
  head: sha(2),
  files: [
    {
      path: "src/totals.ts",
      status: "modified" as const,
      additions: 2,
      deletions: 1,
      patch: null,
    },
  ],
  truncated: false,
  patch: "From 2222 Mon Sep 17 00:00:00 2001\n",
};

void test("a session runs, pushes once and queues one publication", async () => {
  const world = await addWorld(db);
  const { id } = await start(db, world);
  const a = await run(db, world.first);
  await a.save(2);
  await a.end("completed", {
    ...pushed(a, 2),
    summary: "Rounded at the end.",
  });
  await a.end("completed", { ...pushed(a, 2), summary: "Rounded at the end." });
  const now = await sessionOf(db, id);
  assert.equal(now.status, "completed");
  assert.equal(now.headSha, sha(2));
  assert.equal(now.resultSummary, "Rounded at the end.");
  assert.equal(now.pendingPublication, null);
  const [only, ...more] = publishedOf(id);
  assert.deepEqual(more, []);
  assert.equal(only?.branch, a.given.repository.branch);
  // Its keys and its token ended with it.
  const [token] = await db
    .select()
    .from(s.accessToken)
    .where(eq(s.accessToken.id, now.accessTokenId!));
  assert.ok(token?.revokedAt);
  assert.deepEqual(
    await db
      .select()
      .from(s.gatewayKey)
      .where(eq(s.gatewayKey.attemptId, a.given.attemptId)),
    [],
  );
});

void test("another branch than the session's own is refused", async () => {
  const world = await addWorld(db);
  await start(db, world);
  const a = await run(db, world.first);
  const change = pushed(a, 2);
  await assert.rejects(
    a.end("completed", {
      ...change,
      pushed: { ...change.pushed, branch: "main" },
    }),
    /not this session's branch/,
  );
});

void test("work the code host refuses is kept, and published later without a model", async () => {
  const world = await addWorld(db);
  const { id } = await start(db, world);
  const a = await run(db, world.first);
  const bundle = Buffer.from("the commits");
  await keepWork(
    db,
    world.first,
    a.lease,
    { base: sha(1), head: sha(3) },
    bundle,
  );
  await a.end("completed", {
    publication: "kept",
    headSha: sha(3),
    held: "The code host refused the push.",
  });
  assert.equal((await sessionOf(db, id)).status, "completed");
  assert.deepEqual(publishedOf(id), []);

  // Nobody has a model any more, and none is needed.
  await db
    .update(s.modelConnection)
    .set({ enabled: false })
    .where(eq(s.modelConnection.id, world.connectionId));
  await again(world, id);
  const b = await run(db, world.second);
  assert.equal(b.given.job.publishOnly, true);
  assert.equal(b.given.profile.gateway, null);
  assert.equal(b.given.lictory, null);
  assert.equal(b.given.repository.resumeRef, null);
  assert.equal(b.given.repository.resumeSha, sha(3));
  assert.deepEqual(await readWork(db, world.second, b.lease), bundle);
  await b.end("completed", pushed(b, 3));
  assert.equal(publishedOf(id).length, 1);
  const [kept] = await db
    .select()
    .from(s.sessionWork)
    .where(eq(s.sessionWork.sessionId, id));
  assert.equal(kept, undefined);
  await assert.rejects(again(world, id), /already/);
});

void test("a message sent before saved work is published goes to the agent after all", async () => {
  const world = await addWorld(db);
  const { id } = await start(db, world);
  const a = await run(db, world.first);
  await a.end("completed", { publication: "kept", headSha: sha(3) });
  await again(world, id);
  await sendSessionMessage(
    db,
    { userId: world.owner },
    {
      organizationId: world.organizationId,
      sessionId: id,
      text: "Round half to even.",
    },
  );
  const given = (await claim(db, world.first))!;
  assert.equal(given.job.publishOnly, undefined);
  assert.match(given.job.continuation!, /Round half to even\./);
});

void test("a code host that is away has the session wait, then publish what the agent finished", async () => {
  const world = await addWorld(db);
  const { id } = await start(db, world);
  const a = await run(db, world.first);
  await a.save(2);
  await a.release({
    cause: "host",
    reason: "The code host does not answer.",
    done: { summary: "Done." },
  });
  const waits = await sessionOf(db, id);
  assert.equal(waits.status, "queued");
  assert.equal(waits.nextReason, "publish");
  assert.equal(waits.waitingFor?.on, "host");
  await db
    .delete(s.breaker)
    .where(eq(s.breaker.organizationId, world.organizationId));
  await skipWait(db, id);
  const b = await run(db, world.first);
  assert.equal(b.given.job.publishOnly, true);
  await b.end("completed", pushed(b, 2));
  assert.equal((await sessionOf(db, id)).resultSummary, "Done.");
  assert.equal(publishedOf(id).length, 1);
});

void test("without a right to push a session ends with a patch", async () => {
  const world = await addWorld(db);
  const { id } = await start(db, world, {
    repositoryUrl: "https://outside.example.test/acme/payments.git",
  });
  const a = await run(db, world.first);
  assert.equal(a.given.repository.patchOnly, true);
  await saveChange(db, world.first, a.lease, diff);
  await a.end("completed", { publication: "kept", headSha: sha(2) });
  const result = await sessionResult(
    db,
    { userId: world.owner },
    { organizationId: world.organizationId, sessionId: id, patch: true },
  );
  assert.equal(result.change?.patch, diff.patch);
  assert.deepEqual(publishedOf(id), []);
});

void test("a checkpoint on the code host replaces what Lictory kept, and the other way round", async () => {
  const world = await addWorld(db);
  const { id } = await start(db, world);
  const a = await run(db, world.first);
  const keep = (n: number) =>
    keepWork(
      db,
      world.first,
      a.lease,
      { base: sha(1), head: sha(n) },
      Buffer.from(`${n}`),
    );
  await keep(2);
  await a.save(3);
  const onHost = await sessionOf(db, id);
  assert.match(onHost.checkpointRef!, /\/3$/);
  await assert.rejects(readWork(db, world.first, a.lease), /no longer/);
  await keep(4);
  const here = await sessionOf(db, id);
  assert.equal(here.checkpointRef, null);
  assert.equal(here.checkpointSha, sha(4));
  // A ref of another session, or an earlier attempt, points nowhere.
  await a.say("checkpoint", {
    ref: `refs/lictory/${crypto.randomUUID()}/1/9`,
    sha: sha(9),
  });
  assert.equal((await sessionOf(db, id)).checkpointSha, sha(4));
});

void test("an agent that asked with Lictory's own tool and finished waits for the answer", async () => {
  const world = await addWorld(db);
  const { id } = await start(db, world);
  const a = await run(db, world.first);
  const token = await authenticateAccessToken(db, a.given.lictory!.token);
  await askPerson(
    db,
    { userId: token!.userId, agent: token!.agent },
    { organizationId: world.organizationId, question: "Which currency?" },
  );
  await a.end("completed", { publication: "kept", headSha: sha(2) });
  const parked = await sessionOf(db, id);
  assert.equal(parked.status, "waiting");
  assert.ok(parked.parkedAt);
  await answerApproval(
    db,
    { userId: world.owner },
    {
      organizationId: world.organizationId,
      sessionId: id,
      approvalId: (await openRequests(db, id))[0]!.id,
      decision: "answer",
      note: "Euros",
    },
  );
  const given = (await claim(db, world.first))!;
  assert.match(given.job.continuation!, /Which currency\?[\s\S]*Euros/);
});

void test("a message sent while the agent finishes sends it back", async () => {
  const world = await addWorld(db);
  const { id } = await start(db, world);
  const a = await run(db, world.first);
  await sendSessionMessage(
    db,
    { userId: world.owner },
    {
      organizationId: world.organizationId,
      sessionId: id,
      text: "Also the ledger.",
    },
  );
  await a.end("completed", pushed(a, 2));
  assert.equal((await sessionOf(db, id)).status, "queued");
  const b = await run(db, world.first);
  assert.match(b.given.job.continuation!, /Also the ledger\./);
  await b.end("completed", pushed(b, 3));
  assert.equal((await sessionOf(db, id)).status, "completed");
  assert.equal(publishedOf(id).length, 1);
});

void test("a continuation starts from what the session before it saved", async () => {
  const world = await addWorld(db);
  const { id } = await start(db, world);
  const a = await run(db, world.first);
  await keepWork(
    db,
    world.first,
    a.lease,
    { base: sha(1), head: sha(3) },
    Buffer.from("the commits"),
  );
  await a.end("completed", { publication: "kept", headSha: sha(3) });
  await continueSession(
    db,
    { userId: world.owner },
    {
      organizationId: world.organizationId,
      sessionId: id,
      text: "Add a test.",
    },
  );
  const b = await run(db, world.second);
  assert.notEqual(b.given.job.id, id);
  assert.equal(b.given.repository.branch, a.given.repository.branch);
  assert.equal(b.given.repository.fresh, undefined);
  assert.equal(b.given.repository.resumeSha, sha(3));
  assert.equal(
    (await readWork(db, world.second, b.lease))?.toString(),
    "the commits",
  );
});

void test("a machine gets a credential for its session's repository only while it has the session", async () => {
  const world = await addWorld(db);
  await start(db, world);
  const a = await run(db, world.first);
  const credential = await gitCredential(db, world.first, a.lease, "publish");
  assert.equal(credential?.password, "one-hour");
  await assert.rejects(gitCredential(db, world.second, a.lease, "read"));
  await a.end("completed");
  await assert.rejects(gitCredential(db, world.first, a.lease, "read"));
});

void test("the next attempt gets the conversation back, and hears again what came after it was saved", async () => {
  const world = await addWorld(db);
  const { id } = await start(db, world);
  const say = (text: string) =>
    sendSessionMessage(
      db,
      { userId: world.owner },
      { organizationId: world.organizationId, sessionId: id, text },
    );
  const a = await run(db, world.first);
  await say("Use cents.");
  const [one] = await a.inputs();
  const archive = Buffer.from("what the agent remembers");
  await keepConversation(
    db,
    world.first,
    a.lease,
    { inputSeq: one!.seq },
    archive,
  );
  await say("And the ledger.");
  const [two] = await a.inputs(one!.seq);
  await a.inputs(two!.seq);
  await a.release({ cause: "node", reason: "Restart." });
  await skipWait(db, id);
  // Lictory cannot read what it keeps without its key.
  const [stored] = await db
    .select()
    .from(s.sessionConversation)
    .where(eq(s.sessionConversation.sessionId, id));
  assert.equal(stored!.archive.includes(archive), false);

  const b = await run(db, world.second);
  assert.deepEqual(await readConversation(db, world.second, b.lease), archive);
  assert.match(b.given.job.continuation!, /And the ledger\./);
  assert.doesNotMatch(b.given.job.continuation!, /Use cents\./);
  // Without the conversation it needs all of it.
  assert.match(b.given.job.prompt, /Use cents\.[\s\S]*And the ledger\./);
  await assert.rejects(readConversation(db, world.first, a.lease));
  await keepConversation(
    db,
    world.second,
    b.lease,
    { inputSeq: 0 },
    Buffer.alloc(0),
  );
  assert.equal((await readConversation(db, world.second, b.lease))?.length, 0);
});

void test("a file reaches people who may read the session and its machine, and nobody else", async () => {
  const world = await addWorld(db);
  const other = await addWorld(db);
  const { id } = await start(db, world);
  const a = await run(db, world.first);
  const content = Buffer.from("a,b\n1,2\n");
  const keep = (name: string, bytes: Buffer) =>
    keepFile(db, world.first, a.lease, name, bytes);
  const file = (await keep("totals.csv", content))!;
  assert.deepEqual(await keep("totals.csv", content), file);
  assert.deepEqual(await fileFor(db, world.first, a.lease, file.id), content);
  const read = (userId: string) =>
    readSessionFile(db, { userId }, { sessionId: id, fileId: file.id });
  assert.deepEqual((await read(world.owner)).content, content);
  await assert.rejects(read(other.owner));
  await assert.rejects(
    keep("huge.bin", Buffer.alloc(MAX_FILE + 1)),
    /up to 10 MB/,
  );
  const [stored] = await db
    .select()
    .from(s.sessionFile)
    .where(eq(s.sessionFile.id, file.id));
  assert.equal(stored!.content.includes(content), false);
});

void test("a machine learns which of its sessions are over, and nothing of another organization's", async () => {
  const world = await addWorld(db);
  const other = await addWorld(db);
  const theirs = await start(db, other);
  await (await run(db, other.first)).end("completed");
  const over = await start(db, world);
  await (await run(db, world.first)).end("completed");
  const { id } = await start(db, world);
  const a = await run(db, world.first);
  assert.deepEqual(
    await endedSessions(db, world.first, a.lease, [over.id, id, theirs.id]),
    [over.id],
  );
});

void test("a failed session keeps its error and its attempt's own", async () => {
  const world = await addWorld(db);
  const { id } = await start(db, world, { baseBranch: "gone" });
  const a = await run(db, world.first);
  assert.equal(a.given.repository.baseBranch, "gone");
  await a.end("failed", {
    cause: "setup",
    error: "The branch gone does not exist.",
  });
  const now = await sessionOf(db, id);
  assert.equal(now.status, "failed");
  assert.equal(now.cause, "setup");
  assert.equal(now.error, "The branch gone does not exist.");
  assert.equal((await attemptOf(db, a.given.attemptId)).state, "failed");
});
