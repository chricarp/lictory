import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { and, eq, sql } from "drizzle-orm";
import * as s from "@lictory/core/db/schema";
import {
  CapabilityError,
  type Principal,
} from "@lictory/core/capabilities/core";
import { writeCodeProjections } from "@lictory/core/code/projections";
import { DomainError } from "@lictory/core/domain/errors";
import {
  hiddenProject,
  mark,
  traces,
  type HiddenProject,
} from "@lictory/core/domain/hidden-project.test-helper";
import { withoutHidden } from "@lictory/core/domain/named-ids";
import { completeProjectRows } from "@lictory/core/domain/project-access";
import type { Database } from "@lictory/core/domain/service";
import { lockSession, projectSession } from "@lictory/core/factory/store";
import { resolveCrew } from "@lictory/core/factory/machines/crew";
import { openDatabase } from "@lictory/core/gateway/gateway.test-helper";

// Where a members-only project shows through something else: code a hidden
// item shares, an agent's name on work everyone reads, the audit log, rows
// older than the setting, and people who left
// (docs/internals/project-access.md).

const database = await openDatabase(process.env.SCHEMA_TEST_DATABASE_URL);
const { db } = database;
let f: HiddenProject;
before(async () => {
  f = await hiddenProject(db);
});
after(() => database.close());

class Undo extends Error {}
async function undone(run: (tx: Database) => Promise<void>) {
  await db
    .transaction(async (tx) => {
      await run(tx);
      throw new Undo();
    })
    .catch((error: unknown) => {
      if (!(error instanceof Undo)) throw error;
    });
}
const refusal = async (call: Promise<unknown>) => {
  try {
    await call;
  } catch (error) {
    assert.ok(
      error instanceof CapabilityError || error instanceof DomainError,
      String(error),
    );
    return { category: error.category, message: error.message };
  }
  throw new Error("It was not refused.");
};
const visibility = (on: Database, userId: string, to: string) =>
  f.web(userId, on)("setProjectVisibility", {
    projectId: f.projectId,
    visibility: to,
  });
const agent = (
  id: string,
  name: string,
  projectIds: string[] | null,
): Principal => ({
  userId: f.ada,
  surface: "mcp",
  access: "write",
  agent: {
    id,
    organizationId: f.organizationId,
    name,
    handle: name.toLowerCase().replaceAll(" ", "_"),
    access: "write",
    projectIds,
    sessionId: null,
  },
});
// What the code rows of the open project's pull request and item say.
const openCode = async (on: Database) =>
  (
    await on
      .select({ data: s.codeEntity.data })
      .from(s.codeEntity)
      .where(
        and(
          eq(s.codeEntity.organizationId, f.organizationId),
          sql`${s.codeEntity.scopeKey} is null
            and ${s.codeEntity.projectId} is distinct from ${f.projectId}`,
        ),
      )
  ).map((row) => row.data);

void test("code of a hidden item is not linked by guessing it", async () => {
  const sha = "c0ffee1".padEnd(40, "0");
  await undone(async (tx) => {
    const repositoryId = f.open.repositoryId;
    // Olga works on the open project's items.
    const [discipline] = await tx
      .select()
      .from(s.discipline)
      .where(eq(s.discipline.projectId, f.open.projectId));
    await f.web(f.ada, tx)("setDisciplineMember", {
      projectId: f.open.projectId,
      disciplineId: discipline!.id,
      userId: f.olga,
      member: true,
    });
    const [commit] = await tx
      .insert(s.codeCommit)
      .values({
        organizationId: f.organizationId,
        repositoryId,
        sha,
        message: `${mark} commit`,
        webUrl: "https://github.test/commit/c0ffee1",
        committedAt: new Date(),
      })
      .returning();
    await tx.insert(s.codeWorkLink).values({
      organizationId: f.organizationId,
      workItemId: f.ids.workItemId!,
      projectId: f.projectId,
      repositoryId,
      target: "commit",
      targetId: commit!.id,
      source: "manual",
      createdById: f.ada,
    });
    await tx.insert(s.codeIssue).values({
      id: "hidden-issue",
      organizationId: f.organizationId,
      repositoryId,
      externalId: "issue-31",
      number: 31,
      title: `${mark} imported`,
      state: "open",
      webUrl: "https://github.test/issues/31",
      hostCreatedAt: new Date(),
      hostUpdatedAt: new Date(),
      importedWorkItemId: f.ids.workItemId!,
    });
    await tx.transaction((inner) =>
      writeCodeProjections(inner, f.organizationId, {
        issueIds: ["hidden-issue"],
      }),
    );
    const link = (userId: string, target: string, ref: string) =>
      f.web(userId, tx)("linkCodeToWorkItem", {
        workItemId: f.open.itemId,
        repositoryId,
        target,
        ref,
      });
    // Linked to nothing itself: a hidden item's pull request comes from it.
    await tx.insert(s.codeBranch).values({
      organizationId: f.organizationId,
      repositoryId,
      name: "heliotrope-shared-change",
    });
    const branches = async (userId: string) =>
      JSON.stringify(
        await f.web(userId, tx)("listCodeBranches", { repositoryId }),
      );
    assert.doesNotMatch(await branches(f.olga), /helio/);
    assert.match(await branches(f.ada), /heliotrope-shared-change/);
    for (const [target, hidden, unknown] of [
      ["branch", "heliotrope-shared-change", "no-such-branch"],
      ["pull_request", "12", "99"],
      ["issue", "31", "99"],
      ["branch", "helio-1-branch", "no-such-branch"],
      ["commit", sha, "d".repeat(40)],
    ] as const) {
      const said = await refusal(link(f.olga, target, hidden));
      const nobody = await refusal(link(f.olga, target, unknown));
      const shown = (ref: string) =>
        target === "commit" ? ref.slice(0, 12) : ref;
      assert.match(nobody.message, /has not seen/, target);
      assert.equal(said.category, nobody.category, target);
      assert.equal(
        said.message.replace(shown(hidden), "?"),
        nobody.message.replace(shown(unknown), "?"),
      );
      // Ada reads both projects.
      await link(f.ada, target, hidden);
    }
  });
});

void test("whoever left before a project closed has no place left in it", async () => {
  await undone(async (tx) => {
    await visibility(tx, f.ada, "organization");
    const run = f.web(f.ada, tx);
    await run("setProjectMember", {
      projectId: f.projectId,
      userId: f.ben,
      role: "admin",
    });
    await run("setDisciplineMember", {
      projectId: f.projectId,
      disciplineId: f.ids.disciplineId,
      userId: f.ben,
      member: true,
    });
    await run("setTeamMembership", {
      projectId: f.projectId,
      teamId: f.ids.teamId,
      userId: f.ben,
      member: true,
    });
    await run("setProjectMember", {
      projectId: f.projectId,
      userId: f.olga,
      role: "member",
    });
    // Ben and Ada, its administrators, leave; Olga closes it.
    const gone = await tx
      .delete(s.member)
      .where(
        and(
          eq(s.member.organizationId, f.organizationId),
          sql`${s.member.userId} in (${f.ben}, ${f.ada})`,
        ),
      )
      .returning();
    await visibility(tx, f.olga, "members");
    await tx.insert(s.member).values(gone);
    const people = await tx
      .select({ userId: s.projectMember.userId, role: s.projectMember.role })
      .from(s.projectMember)
      .where(eq(s.projectMember.projectId, f.projectId));
    assert.deepEqual(
      people.sort((a, b) => (a.role < b.role ? -1 : 1)),
      [
        { userId: f.olga, role: "admin" },
        { userId: f.cleo, role: "member" },
      ],
    );
    for (const table of [s.disciplineMember, s.teamMember])
      assert.deepEqual(
        await tx
          .select()
          .from(table)
          .where(
            and(
              eq(table.organizationId, f.organizationId),
              eq(table.userId, f.ben),
              table === s.teamMember
                ? eq(s.teamMember.teamId, f.ids.teamId!)
                : eq(s.disciplineMember.disciplineId, f.ids.disciplineId!),
            ),
          ),
        [],
      );
    assert.deepEqual(traces(f, await f.web(f.ben, tx)("getWorkspace")), []);
  });
});

void test("the audit log names its spaces and connectors to its readers alone", async () => {
  await undone(async (tx) => {
    const run = f.web(f.ada, tx);
    await run("updateSpace", {
      spaceId: f.ids.spaceId,
      name: `${mark} library`,
      publishing: "reviewed",
    });
    await run("setSpaceAccessMode", {
      spaceId: f.ids.spaceId,
      accessMode: "restricted",
    });
    await run("updateConnector", {
      connectorId: f.ids.connectorId,
      name: `${mark} desk`,
    });
    await run("deleteConnector", { connectorId: f.ids.connectorId });
    // One limited to its agent instead.
    const vault = await run<{ connector: { id: string } }>("createConnector", {
      name: `${mark} vault`,
      url: "https://vault.example.test/mcp",
      auth: { kind: "none" },
      agentIds: [f.ids.agentId],
    });
    await run("deleteConnector", { connectorId: vault.connector.id });
    const read = (userId: string) =>
      f.web(userId, tx)("listAuditLog", { limit: 200 });
    assert.deepEqual(traces(f, await read(f.olga)), []);
    const inside = JSON.stringify(await read(f.ada));
    assert.match(inside, /Heliotrope library/);
    assert.match(inside, /Heliotrope desk/);

    const [token] = await tx
      .insert(s.accessToken)
      .values({
        userId: f.ada,
        name: `${mark} bot`,
        scope: "write",
        prefix: "lct",
        tokenHash: crypto.randomUUID(),
        agentId: f.ids.agentId,
      })
      .returning();
    const chat = crypto.randomUUID();
    await tx.insert(s.agentSession).values({
      id: chat,
      organizationId: f.organizationId,
      agentId: f.ids.agentId!,
      requestedById: f.ada,
      title: "Chat",
      prompt: "Chat",
      status: "completed",
    });
    await tx.transaction(async (inner) => {
      const session = await lockSession(inner, f.organizationId, chat);
      await projectSession(inner, session!);
    });
    // Entries written before they named their project.
    await tx.insert(s.auditEvent).values(
      [
        ["channel", f.ids.channelId!],
        ["agentSession", f.ids.sessionId!],
        ["agentSession", chat],
        ["project", f.projectId],
        ["code_pull_request", f.ids.pullRequestId!],
        ["access_token", token!.id],
        ["work_item", f.ids.workItemId!],
        ["responsibility", f.ids.responsibilityId!],
        ["organization", f.organizationId],
      ].map(([targetType, targetId]) => ({
        organizationId: f.organizationId,
        actorId: f.ada,
        action:
          targetType === "organization" ? "autopilot.merged" : "member.added",
        targetType: targetType!,
        targetId: targetId!,
        targetLabel: `${mark} ${targetType}`,
        detail: targetType === "organization" ? { workItem: "HELIO-1" } : {},
      })),
    );
    await tx.insert(s.configurationAudit).values({
      organizationId: f.organizationId,
      actorId: f.ada,
      action: "updateSpace",
      detail: { command: { type: "updateSpace", spaceId: f.ids.spaceId } },
    });
    assert.deepEqual(traces(f, await read(f.olga)), []);
    assert.match(JSON.stringify(await read(f.ada)), /Heliotrope agentSession/);
  });
});

void test("an agent of its own is not named on work everyone reads", async () => {
  await undone(async (tx) => {
    const bot = f.as(
      agent(f.ids.agentId!, `${mark} bot`, [f.projectId, f.open.projectId]),
      tx,
    );
    await tx
      .update(s.codePullRequest)
      .set({ agentId: null, agentSessionId: null, openedVia: null })
      .where(eq(s.codePullRequest.id, f.open.pullRequestId));
    await bot("reviewCodePullRequest", {
      pullRequestId: f.open.pullRequestId,
      decision: "request_changes",
      body: "Fix it",
    });
    const history = async (projectId: string) =>
      (
        await tx
          .select()
          .from(s.syncEntity)
          .where(
            and(
              eq(s.syncEntity.projectId, projectId),
              eq(s.syncEntity.type, "activity"),
            ),
          )
      ).filter((row) => JSON.stringify(row.data).includes("code_review"));
    const [open] = await history(f.open.projectId);
    assert.ok(open);
    assert.deepEqual(traces(f, open.data), []);
    assert.match(JSON.stringify(open.data), /"performedVia":"An agent"/);
    // Its own project is told who it was.
    assert.match(JSON.stringify(await history(f.projectId)), /Heliotrope bot/);

    // The comment waiting to be sent, and a link its session made.
    const [write] = await tx
      .select()
      .from(s.codeWrite)
      .where(eq(s.codeWrite.pullRequestId, f.open.pullRequestId))
      .orderBy(sql`${s.codeWrite.createdAt} desc`)
      .limit(1);
    assert.equal(write!.agentId, f.ids.agentId);
    // On the code host too.
    assert.match(JSON.stringify(write!.payload), /— An agent via Ada/);
    await tx
      .update(s.codeWorkLink)
      .set({
        performedVia: `${mark} bot`,
        agentSessionId: f.ids.sessionId!,
      })
      .where(
        and(
          eq(s.codeWorkLink.targetId, f.open.pullRequestId),
          eq(s.codeWorkLink.projectId, f.open.projectId),
        ),
      );
    await tx.transaction((inner) =>
      writeCodeProjections(inner, f.organizationId, {
        pullRequestIds: [f.open.pullRequestId],
        writeIds: [write!.id],
      }),
    );
    const said = await openCode(tx);
    assert.match(JSON.stringify(said), /"An agent"/);
    assert.deepEqual(traces(f, said), []);
  });
});

void test("an agent that now works there alone leaves the names it had", async () => {
  await undone(async (tx) => {
    await tx
      .update(s.codePullRequest)
      .set({
        agentId: f.open.agentId,
        agentSessionId: f.openSession.agent!.sessionId,
        openedVia: "Forge",
        mergedVia: null,
      })
      .where(eq(s.codePullRequest.id, f.open.pullRequestId));
    await tx
      .update(s.codeWorkLink)
      .set({ agentId: f.open.agentId, performedVia: "Forge" })
      .where(eq(s.codeWorkLink.workItemId, f.open.itemId));
    await tx.transaction((inner) =>
      writeCodeProjections(inner, f.organizationId, {
        pullRequestIds: [f.open.pullRequestId],
      }),
    );
    assert.match(JSON.stringify(await openCode(tx)), /Forge/);
    await f.web(f.ada, tx)("updateAgent", {
      agentId: f.open.agentId,
      projectIds: [f.projectId],
    });
    assert.doesNotMatch(JSON.stringify(await openCode(tx)), /Forge/);
    // And when it is the project that closes.
    await visibility(tx, f.ada, "organization");
    assert.match(JSON.stringify(await openCode(tx)), /Forge/);
    await visibility(tx, f.ada, "members");
    assert.doesNotMatch(JSON.stringify(await openCode(tx)), /Forge/);
  });
});

void test("what waits to reach a pull request follows whom it is for", async () => {
  await undone(async (tx) => {
    // Linked to no item, so whoever its repository is for reads both.
    const pullRequestId = crypto.randomUUID();
    const writeId = crypto.randomUUID();
    const [like] = await tx
      .select()
      .from(s.codePullRequest)
      .where(eq(s.codePullRequest.id, f.open.pullRequestId));
    await tx.insert(s.codePullRequest).values({
      ...like!,
      id: pullRequestId,
      externalId: "pr-40",
      number: 40,
      agentId: null,
      agentSessionId: null,
    });
    const [write] = await tx
      .select()
      .from(s.codeWrite)
      .where(eq(s.codeWrite.id, f.ids.codeWriteId!));
    await tx.insert(s.codeWrite).values({
      ...write!,
      id: writeId,
      idempotencyKey: writeId,
      workItemId: null,
      pullRequestId,
    });
    await tx.transaction((inner) =>
      writeCodeProjections(inner, f.organizationId, {
        pullRequestIds: [pullRequestId],
        writeIds: [writeId],
      }),
    );
    const scope = async () =>
      (
        await tx
          .select({ scopeKey: s.codeEntity.scopeKey })
          .from(s.codeEntity)
          .where(eq(s.codeEntity.key, `codeWrite:${writeId}`))
      )[0]?.scopeKey;
    assert.equal(await scope(), null);
    const { linkId } = await f.web(f.ada, tx)<{ linkId: string }>(
      "linkCodeToWorkItem",
      {
        workItemId: f.ids.workItemId,
        repositoryId: f.open.repositoryId,
        target: "pull_request",
        ref: "40",
      },
    );
    assert.equal(await scope(), `codePullRequest:${pullRequestId}`);
    await f.web(f.ada, tx)("unlinkCodeFromWorkItem", { linkId });
    assert.equal(await scope(), null);
  });
});

void test("rows older than the setting are completed when a project closes", async () => {
  await undone(async (tx) => {
    // A relation's history as it was: naming the other item alone.
    await tx.execute(sql`
      update activity set detail = detail - 'otherProjectId'
      where organization_id = ${f.organizationId}
        and action = 'relation_added'`);
    await tx.execute(sql`
      update sync_entity set other_project_id = null,
        data = data #- '{detail,otherProjectId}'
      where organization_id = ${f.organizationId} and type = 'activity'`);
    const pageActivity = `pageActivity:${crypto.randomUUID()}`;
    await tx.execute(sql`
      insert into space_entity
        (key, organization_id, space_id, page_id, type, data)
      values (${pageActivity}, ${f.organizationId}, ${f.open.spaceId},
        ${f.open.pageId}, 'pageActivity', ${JSON.stringify({
          detail: { origin: { workItemId: f.ids.workItemId } },
        })}::jsonb)`);
    await completeProjectRows(
      tx as Parameters<typeof completeProjectRows>[0],
      f.organizationId,
      f.projectId,
    );
    const relations = await tx.execute<{ other: string; said: string }>(sql`
      select other_project_id as other, data->'detail'->>'otherProjectId' as said
      from sync_entity where organization_id = ${f.organizationId}
        and type = 'activity' and data->>'action' = 'relation_added'`);
    assert.ok(relations.length);
    for (const row of relations)
      assert.deepEqual(
        [row.other, row.said],
        [f.open.projectId, f.open.projectId],
      );
    const [page] = await tx
      .select()
      .from(s.spaceEntity)
      .where(eq(s.spaceEntity.key, pageActivity));
    assert.equal(page!.projectId, f.projectId);
  });
});

void test("a hidden id is answered as given, and nothing records that it exists", async () => {
  const asked = { workItemId: f.ids.workItemId!, note: "x" };
  const { input, projectId, restore } = await withoutHidden(
    db,
    f.ben,
    f.organizationId,
    asked,
  );
  assert.notEqual(input.workItemId, asked.workItemId);
  assert.equal(projectId, null);
  assert.deepEqual(
    restore({ items: [{ id: input.workItemId, at: new Date(0) }] }),
    { items: [{ id: asked.workItemId, at: new Date(0) }] },
  );
  // A connector limited to it is one of its rows.
  const connector = await withoutHidden(db, f.olga, f.organizationId, {
    connectorId: f.ids.connectorId!,
  });
  assert.notEqual(connector.input.connectorId, f.ids.connectorId);
  // An agent's own limit is checked against what its owner reads.
  const scout = f.as({
    ...agent(f.bensAgentId, "Scout", [f.open.projectId]),
    userId: f.ben,
  });
  const by = async (key: string) =>
    (await refusal(scout("getWorkItem", { key }))).message;
  assert.equal(await by("HELIO-1"), await by("NOPE-1"));
});

void test("an address or crew member hidden from someone is not confirmed", async () => {
  await undone(async (tx) => {
    const said = await refusal(
      f.web(f.olga, tx)("createSpace", {
        spaceId: crypto.randomUUID(),
        name: "Garden",
        slug: "heliotrope-space",
      }),
    );
    assert.match(said.message, /can't be used/);
  });
  await undone(async (tx) => {
    const [lead] = await tx
      .select()
      .from(s.agent)
      .where(eq(s.agent.id, f.bensAgentId));
    const crew = (id: string) =>
      refusal(
        resolveCrew(
          tx as Parameters<typeof resolveCrew>[0],
          lead!,
          f.ben,
          { crew: [id] },
          f.open.projectId,
        ),
      );
    assert.deepEqual(
      await crew(f.ids.agentId!),
      await crew(crypto.randomUUID()),
    );
  });
});

void test("an agent at its limit does not say that it works elsewhere", async () => {
  const waits = async (hidden: boolean) => {
    let text = "";
    await undone(async (tx) => {
      await tx
        .update(s.agent)
        .set({ maxConcurrentSessions: 1 })
        .where(eq(s.agent.id, f.open.agentId));
      await tx
        .update(s.agentSession)
        .set({ status: "completed" })
        .where(
          eq(s.agentSession.projectId, hidden ? f.open.projectId : f.projectId),
        );
      const session = await f.web(f.ada, tx)<{ session: { id: string } }>(
        "startAgentSession",
        { agentId: f.open.agentId, workItemId: f.open.itemId },
      );
      text = JSON.stringify(
        await tx
          .select()
          .from(s.agentSessionEvent)
          .where(eq(s.agentSessionEvent.sessionId, session.session.id)),
      );
    });
    return text.includes("at that limit");
  };
  assert.equal(await waits(true), false);
  assert.equal(await waits(false), true);
});

void test("the log of an emergency stop counts what everyone reads", async () => {
  await undone(async (tx) => {
    // A session of the hidden agent, in no project.
    await tx.insert(s.agentSession).values({
      id: crypto.randomUUID(),
      generation: 1,
      organizationId: f.organizationId,
      agentId: f.ids.agentId!,
      requestedById: f.ada,
      title: "Chat",
      prompt: "Chat",
      status: "running",
    });
    await tx
      .update(s.agentSession)
      .set({ generation: 1 })
      .where(eq(s.agentSession.organizationId, f.organizationId));
    await f.web(f.olga, tx)("stopAllAgents");
    const [event] = await tx
      .select()
      .from(s.auditEvent)
      .where(eq(s.auditEvent.organizationId, f.organizationId))
      .orderBy(sql`${s.auditEvent.createdAt} desc`)
      .limit(1);
    assert.match(JSON.stringify(event!.detail), /"sessions":1\b/);
  });
});
