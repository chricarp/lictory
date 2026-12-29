import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { and, eq } from "drizzle-orm";
import * as s from "@lictory/core/db/schema";
import { invoke } from "@lictory/core/capabilities/registry";
import { PROTOCOL } from "@lictory/core/contracts/protocol";
import { executeMutation } from "@lictory/core/domain/service";
import { updateAgent } from "@lictory/core/factory/agents";
import {
  cancelSession,
  retrySession,
  sendSessionMessage,
} from "@lictory/core/factory/sessions";
import { stopAllAgents, resumeAgents } from "@lictory/core/factory/stop";
import { claim } from "@lictory/core/factory/machines/claim";
import { startTask } from "@lictory/core/factory/tasks";
import { wakeTaskLeads } from "@lictory/core/factory/task-tree";
import { defaults, configureTasks } from "@lictory/core/factory/task-limits";
import {
  addUser,
  addProject,
  openDatabase,
} from "@lictory/core/gateway/gateway.test-helper";
import {
  addWorld,
  addAgent,
  installCodeHost,
  removeCodeHost,
  run,
  attemptOf,
  lose,
  skipWait,
  sessionOf,
  start as startSession,
  web,
  sha,
  REPOSITORY,
} from "@lictory/core/factory/machines/machines.test-helper";

const database = await openDatabase(process.env.SCHEMA_TEST_DATABASE_URL);
const { db } = database;
before(installCodeHost);
after(async () => {
  removeCodeHost();
  await database.close();
});

async function setup(limits = defaults, maxWorkMinutes = 120) {
  const world = await addWorld(db);
  const { organizationId, owner, ada, agent, first } = world;
  const projectId = crypto.randomUUID();
  await executeMutation(
    db,
    { userId: ada },
    {
      protocol: PROTOCOL,
      id: crypto.randomUUID(),
      organizationId,
      command: {
        type: "createProject",
        visibility: "organization",
        projectId,
        name: "Rounding",
        key: "RND",
      },
    },
  );
  await configureTasks(db, { userId: owner }, organizationId, limits);
  await updateAgent(db, owner, organizationId, agent.id, {
    maxWorkMinutes,
    mayStartTasks: true,
  });
  const child = await addAgent(db, organizationId, ada, {
    mayStartTasks: true,
    shared: false,
  });
  const { session } = await startTask(
    db,
    { userId: ada },
    {
      organizationId,
      projectId,
      mutationId: crypto.randomUUID(),
      agentId: agent.id,
      prompt: "Fix it.",
    },
  );
  await db
    .update(s.agentSession)
    .set({ repositoryUrl: REPOSITORY })
    .where(eq(s.agentSession.id, session.id));
  const a = await run(db, first);
  const callAs =
    (id: string, by = agent, userId = owner) =>
    async (name: string, input: object = {}) =>
      invoke(
        {
          ...web(db, userId),
          principal: {
            userId,
            surface: "mcp",
            tokenId: (await sessionOf(db, id)).accessTokenId!,
            access: "write",
            agent: {
              id: by.id,
              organizationId,
              sessionId: id,
              handle: by.handle,
              name: by.name,
              projectIds: [projectId],
              access: "write",
            },
          },
        },
        name,
        { organizationId, ...input },
      );
  const call = callAs(session.id);
  const start = (mutationId = crypto.randomUUID(), agentId = child.id) =>
    call("startAgentTask", {
      agentId,
      mutationId,
      prompt: "Fix tax.",
    }) as Promise<{ session: { id: string }; workItemId: string }>;
  return { ...world, session, child, a, call, start, callAs };
}
void test(
  "a shared lead delegates only as the requester, keeps steering and cannot escape its tree",
  { timeout: 20000 },
  async () => {
    const {
      session,
      agent,
      owner,
      ada,
      organizationId,
      call,
      start,
      a,
      second,
      child,
      callAs,
    } = await setup({ ...defaults, total: 2, parallel: 1 });
    await sendSessionMessage(
      db,
      { userId: owner },
      { organizationId, sessionId: session.id, text: "Use integers." },
    );
    const privateAgent = await addAgent(db, organizationId, owner, {
      shared: false,
    });
    await assert.rejects(
      start(crypto.randomUUID(), privateAgent.id),
      /private/,
    );
    await assert.rejects(
      call("startAgentSession", { agentId: agent.id, prompt: "Anywhere." }),
      /cannot start|limited/,
    );
    await a.save(2);
    const key = crypto.randomUUID();
    const t = await start(key);
    assert.equal((await start(key)).session.id, t.session.id);
    await assert.rejects(start(), /already 1/);
    const task = await sessionOf(db, t.session.id);
    assert.equal(task.requestedById, ada);
    assert.deepEqual(task.steeredBy, [owner]);
    assert.equal(task.rootSessionId, session.id);
    assert.equal(task.startedBySessionId, session.id);
    const [item] = await db
      .select()
      .from(s.workItem)
      .where(eq(s.workItem.id, t.workItemId));
    assert.equal(item!.parentId, session.workItemId);
    assert.equal(item!.assigneeId, ada);
    const b = await run(db, second);
    assert.equal(b.given.repository.resumeSha, sha(2));
    await assert.rejects(
      callAs(task.id, child, ada)("stopAgentTask", { sessionId: session.id }),
      /does not exist/,
    );
    await call("stopAgentTask", { sessionId: task.id });
    assert.equal((await sessionOf(db, task.id)).status, "canceled");
    await start();
    await assert.rejects(
      retrySession(db, { userId: ada }, { organizationId, sessionId: task.id }),
      /already 1/,
    );
    await assert.rejects(start(), /limit of 2 tasks/);
    await updateAgent(db, owner, organizationId, agent.id, {
      mayStartTasks: false,
    });
    await assert.rejects(start(), /Only an active/);
  },
);

void test(
  "a child fails between wait and park, waking its lead exactly once with the result",
  { timeout: 20000 },
  async () => {
    const { session, call, start, a, second, first } = await setup();
    await start();
    const b = await run(db, second);
    await call("waitForAgentTasks");
    await b.end("failed", { error: "No matching price." });
    assert.equal(await wakeTaskLeads(db), 0);
    await a.release({ parked: true });
    const row = await sessionOf(db, session.id);
    assert.equal(row.nextReason, "tasks");
    assert.equal(row.status, "queued");
    assert.equal(row.taskWakes, 1);
    assert.equal(row.openTaskCount, 0);
    assert.equal(await wakeTaskLeads(db), 0);
    const resume = await run(db, first);
    assert.match(resume.given.job.continuation!, /No matching price/);
  },
);

void test(
  "the next cancellation wakes a parked lead, a deadline wakes it again, and the lifetime limit holds",
  { timeout: 20000 },
  async () => {
    const { session, call, start, a, first, organizationId, ada } = await setup(
      {
        ...defaults,
        wakes: 2,
      },
    );
    const t = await start();
    const u = await start();
    await call("waitForAgentTasks", { mode: "next" });
    await a.release({ parked: true });
    const parked = await sessionOf(db, session.id);
    assert.ok(parked.parkedAt);
    assert.equal(parked.runnerId, null);
    assert.equal(parked.status, "waiting");
    await cancelSession(
      db,
      { userId: ada },
      { organizationId, sessionId: t.session.id },
    );
    assert.equal(
      (await Promise.all([wakeTaskLeads(db), wakeTaskLeads(db)])).reduce(
        (a, b) => a + b,
      ),
      1,
    );
    const resumed = await run(db, first);
    assert.match(resumed.given.job.prompt, /canceled/);
    await call("waitForAgentTasks");
    await resumed.release({ parked: true });
    const wait = (await sessionOf(db, session.id)).taskWait!;
    await db
      .update(s.agentSession)
      .set({ taskWait: { ...wait, until: new Date(0).toISOString() } })
      .where(eq(s.agentSession.id, session.id));
    for (const change of [
      { agentsStoppedAt: new Date() },
      { agentsStoppedAt: null, factory: false },
    ]) {
      await db
        .update(s.organizationParts)
        .set(change)
        .where(eq(s.organizationParts.organizationId, organizationId));
      assert.equal(await wakeTaskLeads(db), 0);
      assert.ok((await sessionOf(db, session.id)).parkedAt);
    }
    await db
      .update(s.organizationParts)
      .set({ factory: true })
      .where(eq(s.organizationParts.organizationId, organizationId));
    assert.equal(await wakeTaskLeads(db), 1);
    const last = await run(db, first);
    assert.match(last.given.job.continuation!, /deadline/);
    await assert.rejects(call("waitForAgentTasks"), /limit of 2 wakes/);
    await cancelSession(
      db,
      { userId: ada },
      { organizationId, sessionId: session.id, keepTasks: true },
    );
    assert.equal((await sessionOf(db, u.session.id)).status, "queued");
  },
);

void test(
  "depth and stopping apply through a second lead even when work item types end at Subtask",
  { timeout: 20000 },
  async () => {
    const { session, child, ada, organizationId, callAs, start, second } =
      await setup();
    const t = await start();
    await run(db, second);
    const begin = (id: string) =>
      callAs(
        id,
        child,
        ada,
      )("startAgentTask", { agentId: child.id, prompt: "Review." }) as Promise<{
        session: { id: string };
      }>;
    const u = await begin(t.session.id);
    await run(db, second);
    await assert.rejects(begin(u.session.id), /2 levels/);
    await cancelSession(
      db,
      { userId: ada },
      { organizationId, sessionId: session.id },
    );
    for (const id of [session.id, t.session.id, u.session.id])
      assert.equal((await sessionOf(db, id)).status, "canceled");
  },
);

void test(
  "working time belongs to the whole tree even after a retry and a change of settings",
  { timeout: 20000 },
  async () => {
    const {
      session,
      start,
      a,
      first,
      second,
      call,
      organizationId,
      owner,
      ada,
    } = await setup({ ...defaults, parallel: 1, workMinutes: 15 }, 5);
    const task = await start();
    await configureTasks(db, { userId: owner }, organizationId, defaults);
    await db
      .update(s.member)
      .set({ role: "member" })
      .where(
        and(
          eq(s.member.organizationId, organizationId),
          eq(s.member.userId, ada),
        ),
      );
    await assert.rejects(
      configureTasks(db, { userId: ada }, organizationId, defaults),
      /administrator/,
    );
    const b = await run(db, second);
    const lead = await attemptOf(db, a.given.attemptId);
    const child = await attemptOf(db, b.given.attemptId);
    assert.equal(lead.allocatedSeconds! + child.allocatedSeconds!, 600);
    await call("waitForAgentTasks");
    await a.release({ parked: true });
    await b.end("failed", { error: "Stopped." });
    for (const attempt of [lead, child]) {
      await db
        .update(s.sessionAttempt)
        .set({ deadline: new Date(0) })
        .where(eq(s.sessionAttempt.id, attempt.id));
    }
    assert.equal(await wakeTaskLeads(db), 1);
    const merge = await run(db, first);
    assert.equal(merge.given.maxSeconds, 300);
    await merge.release({ cause: "node" });
    await db
      .update(s.sessionAttempt)
      .set({ deadline: new Date(0) })
      .where(eq(s.sessionAttempt.id, merge.given.attemptId));
    await assert.rejects(
      retrySession(
        db,
        { userId: ada },
        { organizationId, sessionId: task.session.id },
      ),
      /15 minutes/,
    );
    await skipWait(db, session.id);
    assert.equal(await claim(db, first), null);
    const row = await sessionOf(db, session.id);
    assert.equal(row.status, "failed");
    assert.match(row.error!, /working time limit/);
  },
);

void test(
  "a task published before the wait is imported on the next machine just once",
  { timeout: 20000 },
  async () => {
    const { session, start, a, first, second, call } = await setup();
    const task = await start();
    const b = await run(db, second);
    const branch = (await sessionOf(db, task.session.id)).branch!;
    await b.end("completed", {
      summary: "Fixed.",
      pushed: { branch, headSha: sha(3), files: ["totals.ts"] },
      headSha: sha(3),
      publication: "updated",
    });
    await call("waitForAgentTasks");
    await a.release({ parked: true });
    assert.equal((await sessionOf(db, session.id)).nextReason, "tasks");
    const next = await run(db, first);
    assert.deepEqual(next.given.repository.tasks, [{ branch, head: sha(3) }]);
    assert.match(next.given.job.continuation!, /Fixed/);
    const answer = await call("waitForAgentTasks");
    assert.ok(
      answer &&
        typeof answer === "object" &&
        "waiting" in answer &&
        answer.waiting === null,
    );
  },
);

void test("project choices are only for members and only within the calling agent's scope", async () => {
  const w = await addWorld(db);
  const { organizationId, agent, owner } = w;
  await addProject(db, organizationId, "Secret merger", owner);
  const input = {
    organizationId,
    agentId: agent.id,
    mutationId: crypto.randomUUID(),
    prompt: "Fix rounding.",
  };
  await assert.rejects(
    startTask(db, { userId: await addUser(db, "Visitor") }, input),
    /not a member/,
  );
  const other = await addProject(db, organizationId, "Accounts", owner);
  const agentScope = {
    id: agent.id,
    organizationId,
    name: agent.name,
    handle: agent.handle,
    sessionId: null,
    access: "write" as const,
    projectIds: [w.projectId, other],
  };
  const scopedChoices = (error: Error) => {
    assert.match(error.message, /Payments/);
    assert.match(error.message, /Accounts/);
    assert.doesNotMatch(error.message, /Secret merger/);
    return true;
  };
  await assert.rejects(
    startTask(db, { userId: owner, agentScope }, input),
    scopedChoices,
  );
  await updateAgent(db, owner, organizationId, agent.id, {
    projectIds: agentScope.projectIds,
  });
  await assert.rejects(startTask(db, { userId: owner }, input), scopedChoices);
});

void test(
  "a full tree leaves other work for the same agent, then its parked lead frees the child",
  { timeout: 20000 },
  async () => {
    const w = await setup({ ...defaults, parallel: 1, workMinutes: 11 });
    const task = await w.start();
    assert.equal(w.a.given.maxSeconds, 660);
    const other = await startSession(db, w, { agentId: w.child.id }, w.ada);
    assert.equal((await claim(db, w.second))?.job.id, other.id);
    assert.match(
      (await sessionOf(db, task.session.id)).waitingFor!.text,
      /working time/,
    );
    await w.call("waitForAgentTasks");
    await w.a.release({ parked: true });
    assert.ok((await sessionOf(db, w.session.id)).parkedAt);
    assert.equal((await claim(db, w.first))?.job.id, task.session.id);
  },
);

void test("finishing with an open task parks the lead and reports work left unmerged", async () => {
  const w = await setup();
  const t = await w.start();
  const b = await run(db, w.second);
  await w.a.end("completed", {
    summary: "Handed off.",
    pushed: {
      branch: w.a.given.repository.branch,
      headSha: sha(2),
      files: ["lead.ts"],
    },
    headSha: sha(2),
    publication: "updated",
  });
  const parked = await sessionOf(db, w.session.id);
  assert.ok(parked.parkedAt);
  assert.equal(parked.pullRequestId, null);
  assert.equal(parked.pendingPublication, null);
  const branch = (await sessionOf(db, t.session.id)).branch!;
  await b.end("completed", {
    pushed: { branch, headSha: sha(3), files: ["totals.ts"] },
    headSha: sha(3),
    publication: "updated",
  });
  assert.equal(await wakeTaskLeads(db), 1);
  const c = await run(db, w.first);
  assert.equal(c.given.repository.branchSha, sha(2));
  assert.match(c.given.job.prompt, /Fix tax/);
  await c.end("completed", { summary: "Finished." });
  const lead = await sessionOf(db, w.session.id);
  assert.equal(lead.status, "completed");
  assert.match(lead.resultSummary!, /not merged.*Fix tax/i);
});

void test("an ended lead names its open tasks and can still stop them", async () => {
  for (const failed of [false, true]) {
    const w = await setup({ ...defaults, wakes: failed ? 5 : 0 });
    const t = await w.start();
    await run(db, w.second);
    if (failed)
      await w.a.end("failed", { error: "Stopped.", cause: "time_limit" });
    else await w.a.end("completed", { summary: "Done." });
    const lead = await sessionOf(db, w.session.id);
    assert.equal(lead.status, failed ? "failed" : "completed");
    assert.match(lead.error ?? lead.resultSummary!, /Fix tax.*stop/is);
    await cancelSession(
      db,
      { userId: w.ada },
      { organizationId: w.organizationId, sessionId: w.session.id },
    );
    assert.equal((await sessionOf(db, t.session.id)).status, "canceled");
    assert.equal((await sessionOf(db, w.session.id)).status, lead.status);
  }
});

void test("unused parallel slots take no time and a parked lead keeps time to merge", async () => {
  const solo = await setup({ ...defaults, workMinutes: 5, parallel: 50 });
  assert.equal(solo.a.given.maxSeconds, 300);
  const w = await setup({ ...defaults, workMinutes: 11, parallel: 50 });
  await w.start();
  await w.call("waitForAgentTasks");
  await w.a.release({ parked: true });
  const b = await run(db, w.second);
  assert.ok(b.given.maxSeconds >= 300 && b.given.maxSeconds <= 360);
  await db
    .update(s.sessionAttempt)
    .set({ deadline: new Date(0) })
    .where(eq(s.sessionAttempt.id, b.given.attemptId));
  await b.end("completed", { summary: "Finished." });
  assert.equal(await wakeTaskLeads(db), 1);
  assert.equal((await run(db, w.first)).given.maxSeconds, 300);
});

void test("a task wake after loss reports the last command without promising a save", async () => {
  const w = await setup();
  await w.start();
  const b = await run(db, w.second);
  await w.a.say("command", {
    itemId: "c",
    command: "deploy --prod",
    output: "ok",
    exitCode: 0,
    status: "completed",
  });
  await w.call("waitForAgentTasks");
  await lose(db, w.a.given.attemptId);
  const events = await db
    .select()
    .from(s.agentSessionEvent)
    .where(eq(s.agentSessionEvent.sessionId, w.session.id));
  assert.doesNotMatch(JSON.stringify(events), /the work is saved/i);
  await b.end("completed", { summary: "Done." });
  assert.equal(await wakeTaskLeads(db), 1);
  const { job } = (await run(db, w.first)).given;
  for (const prompt of [job.prompt, job.continuation!]) {
    assert.match(prompt, /machine.*lost/i);
    assert.match(prompt, /deploy --prod/);
  }
});

void test("the emergency stop clears a task wait before or after parking", async () => {
  for (const parked of [false, true]) {
    const w = await setup();
    await w.start();
    await w.call("waitForAgentTasks");
    if (parked) await w.a.release({ parked: true });
    await stopAllAgents(db, { userId: w.owner }, w.organizationId);
    if (!parked) await w.a.release({});
    await resumeAgents(db, { userId: w.owner }, w.organizationId);
    const lead = await sessionOf(db, w.session.id);
    assert.equal(lead.taskWait, null);
    assert.equal(lead.parkedAt, null);
    assert.equal(lead.status, "queued");
  }
});

void test("two machines cannot spend the same minutes or the lead's reserve", async () => {
  const w = await setup({ ...defaults, workMinutes: 14 });
  const first = await w.start();
  const second = await w.start(crypto.randomUUID(), w.agent.id);
  await w.call("waitForAgentTasks");
  await w.a.release({ parked: true });
  const attempts = await Promise.all([claim(db, w.first), claim(db, w.second)]);
  const claimed = attempts.filter((a) => a !== null);
  assert.equal(claimed.length, 1);
  assert.equal(claimed[0]!.maxSeconds, 300);
  const waiting = [first, second].find(
    (t) => t.session.id !== claimed[0]!.job.id,
  )!;
  assert.match(
    (await sessionOf(db, waiting.session.id)).waitingFor!.text,
    /working time/,
  );
});
