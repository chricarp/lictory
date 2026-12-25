import assert from "node:assert/strict";
import { after, test } from "node:test";
import { and, eq } from "drizzle-orm";
import * as s from "@lictory/core/db/schema";
import { installCodeLoop } from "@lictory/core/code/loop";
import { createCodeOutbox } from "@lictory/core/code/outbox";
import { createCodeService } from "@lictory/core/code/service";
import { assignment } from "@lictory/machine-protocol/protocol";
import { defaultAutonomyPolicy } from "@lictory/core/claims/contracts";
import { invoke } from "@lictory/core/capabilities/registry";
import {
  addWorld,
  run,
  sha,
  web,
  sessionOf,
  type World,
} from "@lictory/core/factory/machines/machines.test-helper";
import {
  keepWork,
  saveChange,
  readWork,
} from "@lictory/core/factory/machines/work";
import { openDatabase } from "@lictory/core/gateway/gateway.test-helper";

const database = await openDatabase(process.env.SCHEMA_TEST_DATABASE_URL);
const { db } = database;
const options = { appUrl: "http://localhost:3000" };
installCodeLoop(db, options);
const code = createCodeService(db, options);
const outbox = createCodeOutbox(db);
after(() => database.close());
async function setup() {
  const w = await addWorld(db);
  const call = (name: string, extra: Record<string, unknown> = {}) =>
    invoke(web(db, w.owner), name, {
      organizationId: w.organizationId,
      ...extra,
    });
  const project = (await call("createSampleProject")) as {
    projectId: string;
    repositoryId: string;
    items: string[];
  };
  assert.deepEqual(await call("createSampleProject"), project);
  assert.equal(project.items.length, 3);
  const start = async (index: number) => {
    await call("startSampleTask", {
      agentId: w.agent.id,
      workItemId: project.items[index],
    });
    return run(db, w.first);
  };
  return {
    ...w,
    ...project,
    call,
    start,
    actor: { userId: w.owner, surface: "web" as const },
  };
}
async function finish(
  w: World,
  a: Awaited<ReturnType<typeof run>>,
  n: number,
  passed = true,
) {
  const head = sha(n),
    base = sha(1);
  const bundle = Buffer.from(
    "# v2 git bundle\n" + head + " refs/heads/" + w.organizationId + "\n\nPACK",
  );
  await keepWork(db, w.first, a.lease, { base, head }, bundle);
  await saveChange(db, w.first, a.lease, {
    base,
    head,
    truncated: false,
    files: [
      {
        path: "index.html",
        status: "modified",
        patch: "+new",
        additions: 1,
        deletions: 0,
      },
    ],
    patch: null,
  });
  await a.end("completed", {
    headSha: head,
    pushed: {
      branch: a.given.repository.branch,
      headSha: head,
      files: ["index.html"],
    },
    publication: "updated",
    machineCheck: { head, passed },
  });
  await outbox.processDue();
  const id = (await sessionOf(db, a.given.job.id)).pullRequestId;
  assert.ok(id);
  return {
    organizationId: w.organizationId,
    pullRequestId: id,
    expectedHeadSha: head,
  };
}
void test("only the leased repository supplies main, even to another machine", async () => {
  const w = await setup();
  const a = await w.start(0);
  assert.ok(
    assignment.parse(a.given).repository.held?.seed?.["daylight.test.js"],
  );
  const other = await setup();
  await assert.rejects(readWork(db, other.first, a.lease, undefined, true));
  await assert.rejects(
    invoke(web(db, other.owner), "removeSampleProject", {
      organizationId: other.organizationId,
      projectId: w.projectId,
    }),
  );
  // Identical commits in two organizations can have different private ref names.
  for (const [tenant, task] of [
    [w, a],
    [other, await other.start(0)],
  ] as const) {
    const change = await finish(tenant, task, 2);
    await tenant.call("reviewCodePullRequest", {
      ...change,
      decision: "approve",
    });
    await tenant.call("mergeCodePullRequest", change);
    await outbox.processDue();
  }
  for (const [tenant, stranger] of [
    [w, other],
    [other, w],
  ] as const) {
    await tenant.call("startSampleTask", {
      agentId: tenant.agent.id,
      workItemId: tenant.items[1],
    });
    const next = await run(db, tenant.second);
    assert.equal(next.given.repository.held?.head, sha(2));
    const bundle = await readWork(
      db,
      tenant.second,
      next.lease,
      undefined,
      true,
    );
    assert.ok(
      bundle.toString().includes("refs/heads/" + tenant.organizationId),
    );
    await assert.rejects(
      readWork(db, stranger.first, next.lease, undefined, true),
    );
    await assert.rejects(
      tenant.call("removeSampleProject", { projectId: tenant.projectId }),
      /stop/,
    );
    await next.end("failed");
  }
});
void test("a person approves exactly the displayed commit, and a failed machine check blocks it", async () => {
  const w = await setup();
  const change = await finish(w, await w.start(0), 2, false);
  const files = await code.getPullRequestFiles(
    w.actor,
    w.organizationId,
    change.pullRequestId,
  );
  assert.equal(files.headSha, sha(2));
  assert.equal(files.files[0]?.patch, "+new");
  await assert.rejects(
    w.call("reviewCodePullRequest", {
      ...change,
      expectedHeadSha: sha(3),
      decision: "approve",
    }),
    /new commits/,
  );
  await assert.rejects(
    w.call("mergeCodePullRequest", { ...change, withoutChecks: true }),
    /failing/,
  );
});
void test("sending back a change resumes its saved commit and replaces the same diff", async () => {
  const w = await setup();
  const change = await finish(w, await w.start(0), 2);
  await w.call("reviewCodePullRequest", { ...change, decision: "approve" });
  await w.call("sendBackTask", {
    pullRequestId: change.pullRequestId,
    text: "Check the partial hour too.",
    mutationId: crypto.randomUUID(),
  });
  const next = await run(db, w.first);
  assert.equal(next.given.repository.resumeSha, sha(2));
  const updated = await finish(w, next, 3);
  assert.equal(updated.pullRequestId, change.pullRequestId);
  const files = await code.getPullRequestFiles(
    w.actor,
    w.organizationId,
    change.pullRequestId,
  );
  assert.equal(files.headSha, sha(3));
  await assert.rejects(w.call("mergeCodePullRequest", updated), /Approve/);
});
void test("a queued approval cannot move a newer head to main", async () => {
  const w = await setup();
  const change = await finish(w, await w.start(0), 2);
  await assert.rejects(w.call("mergeCodePullRequest", change), /Approve/);
  await w.call("reviewCodePullRequest", { ...change, decision: "approve" });
  await w.call("mergeCodePullRequest", change);
  await db
    .update(s.codePullRequest)
    .set({ headSha: sha(3) })
    .where(eq(s.codePullRequest.id, change.pullRequestId));
  await outbox.processDue();
  const [failed] = await db
    .select()
    .from(s.codeWrite)
    .where(
      and(
        eq(s.codeWrite.organizationId, w.organizationId),
        eq(s.codeWrite.status, "failed"),
      ),
    );
  assert.match(failed?.lastError ?? "", /new commits/i);
  const [repo] = await db
    .select()
    .from(s.codeRepository)
    .where(eq(s.codeRepository.id, w.repositoryId));
  assert.equal(repo?.defaultBranchHeadSha, null);
});
void test("two merges from the same base cannot replace each other, and removal erases code and work", async () => {
  const w = await setup();
  const a = await w.start(0);
  const b = await w.start(1);
  const changes = [await finish(w, a, 2), await finish(w, b, 3)];
  for (const change of changes) {
    await w.call("reviewCodePullRequest", { ...change, decision: "approve" });
    await w.call("mergeCodePullRequest", change);
  }
  await Promise.all([outbox.processDue(), outbox.processDue()]);
  const org = w.organizationId;
  const rows = await db
    .select()
    .from(s.codePullRequest)
    .where(eq(s.codePullRequest.organizationId, org));
  const merged = rows.filter((p) => p.state === "merged");
  assert.equal(merged.length, 1);
  const [failed] = await db
    .select()
    .from(s.codeWrite)
    .where(
      and(
        eq(s.codeWrite.organizationId, org),
        eq(s.codeWrite.status, "failed"),
      ),
    );
  assert.match(failed?.lastError ?? "", /main.*again/i);
  await w.call("removeSampleProject", { projectId: w.projectId });
  for (const table of [
    s.codeBundle,
    s.codeRepository,
    s.codeEntity,
    s.codePullRequest,
    s.codeWrite,
    s.agentSession,
    s.sessionChange,
    s.sessionWork,
    s.workItem,
    s.notificationEvent,
  ]) {
    assert.equal(
      (await db.select().from(table).where(eq(table.organizationId, org)))
        .length,
      0,
    );
  }
  assert.equal(
    (
      await db
        .select()
        .from(s.syncEntity)
        .where(eq(s.syncEntity.projectId, w.projectId))
    ).length,
    0,
  );
});

void test("one model starts a private sample agent once and removal keeps other agents", async () => {
  const w = await setup();
  await assert.rejects(
    w.call("setAutonomyPolicy", {
      projectId: w.projectId,
      policy: {
        ...defaultAutonomyPolicy,
        level: "build",
        implementerAgentIds: [w.agent.id],
      },
    }),
    /Only a person/,
  );
  const model = {
    codingTool: "claude",
    connectionId: w.connectionId,
    id: "big",
  };
  const start = () =>
    w.call("startSampleTask", { model, workItemId: w.items[0] });
  await start();
  await start();
  const a = await run(db, w.first);
  await finish(w, a, 4);
  const [session] = await db
    .select()
    .from(s.agentSession)
    .where(eq(s.agentSession.id, a.given.job.id));
  assert.notEqual(session?.agentId, w.agent.id);
  await w.call("removeSampleProject", { projectId: w.projectId });
  const agents = await db
    .select({ id: s.agent.id })
    .from(s.agent)
    .where(eq(s.agent.organizationId, w.organizationId));
  assert.deepEqual(agents, [{ id: w.agent.id }]);
  const entities = await db
    .select()
    .from(s.factoryEntity)
    .where(eq(s.factoryEntity.organizationId, w.organizationId));
  assert.ok(
    !entities.some(
      (e) =>
        e.workItemId !== null ||
        e.sessionId !== null ||
        e.key === "agent:" + session?.agentId,
    ),
  );
});
