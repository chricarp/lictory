import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { and, asc, eq } from "drizzle-orm";
import { invoke } from "@lictory/core/capabilities/registry";
import { PROTOCOL } from "@lictory/core/contracts/protocol";
import * as s from "@lictory/core/db/schema";
import { executeMutation } from "@lictory/core/domain/service";
import {
  addAgent,
  addWorld,
  installCodeHost,
  removeCodeHost,
  REPOSITORY,
  run,
  sessionOf,
  start,
  web,
  type World,
} from "@lictory/core/factory/machines/machines.test-helper";
import {
  readSessionFile,
  sessionResult,
} from "@lictory/core/factory/machines/results";
import { expireMachineData } from "@lictory/core/factory/machines/retention";
import { fileFor, keepFile } from "@lictory/core/factory/machines/work";
import type { SessionEntity } from "@lictory/core/factory/entities";
import { openDatabase } from "@lictory/core/gateway/gateway.test-helper";
import {
  fileLink,
  MAX_FILE,
  MAX_START_FILES,
  MOST_MESSAGE_FILES,
  splitFiles,
} from "@lictory/machine-protocol/files";

const database = await openDatabase(process.env.SCHEMA_TEST_DATABASE_URL);
const { db } = database;
before(installCodeHost);
after(async () => {
  removeCodeHost();
  await database.close();
});

const upload = async (
  { organizationId, owner }: World,
  name: string,
  content: Buffer | string = name,
  userId = owner,
) =>
  (await invoke(web(db, userId), "uploadAgentFile", {
    organizationId,
    name,
    contentBase64: Buffer.from(content).toString("base64"),
  })) as { id: string; name: string; size: number };
const call = (world: World, name: string, input: object) =>
  invoke(web(db, world.owner), name, {
    organizationId: world.organizationId,
    ...input,
  });
const firstEvents = (sessionId: string) =>
  db
    .select({ type: s.agentSessionEvent.type, data: s.agentSessionEvent.data })
    .from(s.agentSessionEvent)
    .where(eq(s.agentSessionEvent.sessionId, sessionId))
    .orderBy(asc(s.agentSessionEvent.sequence))
    .limit(2);
// An item somebody made before any agent.
async function addItem(world: World) {
  const projectId = crypto.randomUUID();
  await executeMutation(
    db,
    { userId: world.owner },
    {
      protocol: PROTOCOL,
      id: crypto.randomUUID(),
      organizationId: world.organizationId,
      command: {
        type: "createProject",
        visibility: "organization",
        projectId,
        name: "Shop",
        key: "SHP",
      },
    },
  );
  const task = (await call(world, "startTask", {
    agentId: world.agent.id,
    prompt: "Refunds lose a cent.",
    projectId,
  })) as { workItemId: string; key: string; session: SessionEntity };
  await call(world, "cancelAgentSession", { sessionId: task.session.id });
  return task;
}

void test("what a person adds to an item reaches the agent next to it, with the files", async () => {
  const world = await addWorld(db);
  const { workItemId, key } = await addItem(world);
  const file = await upload(world, "error log.txt", "boom");
  assert.equal(file.name, "error-log.txt");
  const { session } = (await call(world, "startAgentSession", {
    agentId: world.agent.id,
    workItemId,
    repositoryUrl: REPOSITORY,
    prompt: "Only the refund path.",
    files: [file.id],
  })) as { session: SessionEntity };
  const link = fileLink(session.id, file);
  const { given, lease } = await run(db, world.first);
  assert.ok(
    given.job.prompt.includes(`Only the refund path.\n\n${link}\n`),
    given.job.prompt,
  );
  assert.ok(
    given.job.prompt.includes(`the work item ${key}: Refunds lose a cent`),
  );
  assert.deepEqual(
    await fileFor(db, world.first, lease, file.id),
    Buffer.from("boom"),
  );
  const [said] = await firstEvents(session.id);
  assert.equal(said!.type, "user_message");
  assert.equal(said!.data.authorName, "Olivia Owner");
  assert.deepEqual(splitFiles(said!.data.text as string), {
    text: "Only the refund path.",
    files: [{ id: file.id, jobId: session.id, name: "error-log.txt" }],
  });
  // It is a person's, not a result.
  const result = await sessionResult(
    db,
    { userId: world.owner },
    { organizationId: world.organizationId, sessionId: session.id },
  );
  assert.deepEqual(result.files, []);
});

void test("an item given without a word is the whole task, and no words are put in the person's mouth", async () => {
  const world = await addWorld(db);
  const { workItemId, key } = await addItem(world);
  const { session } = (await call(world, "startAgentSession", {
    agentId: world.agent.id,
    workItemId,
    repositoryUrl: REPOSITORY,
  })) as { session: SessionEntity };
  const [given] = await firstEvents(session.id);
  assert.equal(given!.type, "context");
  assert.match(
    given!.data.summary as string,
    new RegExp(`Olivia Owner gave Forge ${key}: Refunds`),
  );
  assert.match(
    (await run(db, world.first)).given.job.prompt,
    new RegExp(`Work on ${key}: Refunds lose a cent\\.`),
  );
  await assert.rejects(
    call(world, "startAgentSession", { agentId: world.agent.id }),
    /Tell the agent what to do/,
  );
});

void test("a file goes only where its uploader sends it", async () => {
  const world = await addWorld(db);
  const other = await addWorld(db);
  const mine = await upload(world, "a.txt");
  const adas = await upload(world, "b.txt", "b", world.ada);
  const theirs = await upload(other, "c.txt");
  const { id } = await start(db, world);
  for (const file of [adas, theirs, { id: crypto.randomUUID() }]) {
    await assert.rejects(
      start(db, world, { files: [mine.id, file.id] }),
      /no longer here/,
    );
    await assert.rejects(
      call(world, "sendAgentSessionMessage", {
        sessionId: id,
        text: "See this.",
        files: [file.id],
      }),
      /no longer here/,
    );
  }
  await assert.rejects(upload(world, "d.txt", "d", other.owner));
  // Nobody else takes it back either.
  await invoke(web(db, world.ada), "removeAgentFile", {
    organizationId: world.organizationId,
    fileId: mine.id,
  });
  await call(world, "sendAgentSessionMessage", {
    sessionId: id,
    text: "",
    files: [mine.id],
  });
  // What was sent stays, and is sent once.
  await call(world, "removeAgentFile", { fileId: mine.id });
  await assert.rejects(start(db, world, { files: [mine.id] }), /no longer/);
  assert.equal(
    (
      await readSessionFile(
        db,
        { userId: world.ada },
        { sessionId: id, fileId: mine.id },
      )
    ).content.toString(),
    "a.txt",
  );
  await assert.rejects(
    readSessionFile(
      db,
      { userId: other.owner },
      { sessionId: id, fileId: mine.id },
    ),
  );

  const elsewhere = await start(db, world);
  const a = await run(db, world.first);
  const b = await run(db, world.first);
  assert.deepEqual([a.given.job.id, b.given.job.id], [id, elsewhere.id]);
  assert.ok(a.given.job.prompt.includes(fileLink(id, mine)));
  await fileFor(db, world.first, a.lease, mine.id);
  await assert.rejects(fileFor(db, world.first, b.lease, mine.id), /no such/);
});

void test("a session that continues another reads the files quoted to it", async () => {
  const world = await addWorld(db);
  const file = await upload(world, "plan.md", "1. Refunds");
  const { id } = await start(db, world, {
    prompt: "x".repeat(10_000),
    files: [file.id],
  });
  await (await run(db, world.first)).end("completed");
  await call(world, "continueAgentSession", { sessionId: id, text: "Go on." });
  const next = await run(db, world.first);
  assert.ok(next.given.job.prompt.includes(fileLink(id, file)));
  assert.deepEqual(
    await fileFor(db, world.first, next.lease, file.id),
    Buffer.from("1. Refunds"),
  );
});

void test("files have limits, and unsent ones do not stay", async () => {
  const world = await addWorld(db);
  await assert.rejects(upload(world, "empty.txt", ""), /empty/);
  const ids: string[] = [];
  for (let i = 0; i <= MOST_MESSAGE_FILES; i++)
    ids.push((await upload(world, `${i}.txt`)).id);
  await assert.rejects(start(db, world, { files: ids }));
  const big = Buffer.alloc(MAX_FILE, 7);
  const two = [
    await upload(world, "1.bin", big),
    await upload(world, "2.bin", big),
  ];
  await assert.rejects(upload(world, "3.bin", big), /wait to be sent/);
  assert.equal(
    two.reduce((n, f) => n + f.size, 0),
    MAX_START_FILES,
  );
  await assert.rejects(
    start(db, world, { files: [...two.map((f) => f.id), ids[0]] }),
    /up to 20 MB at once/,
  );
  // Each session takes only so much from people.
  const { id } = await start(db, world, { files: two.map((f) => f.id) });
  const third = await upload(world, "3.bin", big);
  await assert.rejects(
    call(world, "sendAgentSessionMessage", {
      sessionId: id,
      text: "And this.",
      files: [third.id],
    }),
    /25 MB from people/,
  );
  // The agent's own files have their own room.
  const a = await run(db, world.first);
  await keepFile(db, world.first, a.lease, "out.bin", big);

  await db
    .update(s.sessionFile)
    .set({ createdAt: new Date(Date.now() - 25 * 3_600_000) })
    .where(eq(s.sessionFile.organizationId, world.organizationId));
  await expireMachineData(db);
  const left = await db
    .select({ name: s.sessionFile.name })
    .from(s.sessionFile)
    .where(eq(s.sessionFile.organizationId, world.organizationId))
    .orderBy(asc(s.sessionFile.name));
  assert.deepEqual(
    left.map((f) => f.name),
    ["1.bin", "2.bin", "out.bin"],
  );
  await db.delete(s.agentSession).where(eq(s.agentSession.id, id));
  assert.equal(
    (
      await db
        .select()
        .from(s.sessionFile)
        .where(
          and(
            eq(s.sessionFile.organizationId, world.organizationId),
            eq(s.sessionFile.sessionId, id),
          ),
        )
    ).length,
    0,
  );
});

void test("an agent that works in Lictory takes neither files nor another model", async () => {
  const world = await addWorld(db);
  await db
    .update(s.modelConnection)
    .set({ workModel: "big" })
    .where(eq(s.modelConnection.id, world.connectionId));
  const hosted = await addAgent(db, world.organizationId, world.owner, {
    kind: "hosted",
    name: "Triage",
    harness: null,
    model: null,
  });
  const file = await upload(world, "a.txt");
  const give = (fields: object) =>
    start(db, world, {
      agentId: hosted.id,
      repositoryUrl: null,
      baseBranch: null,
      ...fields,
    });
  await assert.rejects(give({ files: [file.id] }), /cannot open files/);
  await assert.rejects(
    give({
      model: {
        codingTool: "claude",
        model: "small",
        connectionId: world.connectionId,
      },
    }),
    /works in Lictory/,
  );
  assert.equal((await sessionOf(db, (await give({})).id)).status, "queued");
});
