import { and, eq, inArray, isNull, sql, type SQLWrapper } from "drizzle-orm";
import * as s from "@lictory/core/db/schema";
import { PROTOCOL } from "@lictory/core/contracts/protocol";
import { sampleTasks } from "@lictory/core/contracts/sample";
import { writeCodeProjections } from "@lictory/core/code/projections";
import { codeAccess, requireCodeHostManager } from "@lictory/core/code/access";
import {
  applyMutation,
  lock,
  type Database,
  type Tx,
} from "@lictory/core/domain/service";
import { refreshDirectoryProjection } from "@lictory/core/domain/projections";
import { DomainError } from "@lictory/core/domain/errors";
import { recordAuditEvent } from "@lictory/core/domain/audit";
import { taskPlace } from "@lictory/core/factory/tasks";
import { derivedId, startSessionIn } from "@lictory/core/factory/sessions";
import { insertAgent } from "@lictory/core/factory/agents";
import {
  publishSessionEvent,
  type SessionThreadEvent,
} from "@lictory/core/factory/ports";
import { harnessOf, own, toolOf } from "@lictory/core/factory/machines/base";
import type { CodingTool } from "@lictory/machine-protocol/profiles";
import { tr } from "@lictory/core/i18n/text";

const sampleId = "sample/daylight";
const missing = () =>
  new DomainError(
    "not_found",
    tr("This sample project is no longer available."),
  );
const sampleAgent = (projectId: string, userId: string) =>
  derivedId(projectId, "sample-" + userId);
const helperOf = (projectId: string, userId: string) =>
  derivedId(projectId, "helper-" + userId);
async function sample(tx: Tx, organizationId: string) {
  const r = s.codeRepository,
    l = s.codeRepositoryProject;
  const [found] = await tx
    .select({ repositoryId: r.id, projectId: l.projectId })
    .from(r)
    .innerJoin(
      l,
      and(eq(l.organizationId, organizationId), eq(l.repositoryId, r.id)),
    )
    .where(
      and(
        eq(r.organizationId, organizationId),
        isNull(r.connectionId),
        eq(r.externalId, sampleId),
      ),
    );
  return found;
}
const itemsOf = (projectId: string) =>
  sampleTasks.map((t) => derivedId(projectId, t.way));
export function createSampleProject(
  db: Database,
  userId: string,
  organizationId: string,
) {
  return db.transaction(async (tx) => {
    await lock(tx, organizationId);
    const access = await codeAccess(tx, userId, organizationId);
    requireCodeHostManager(access);
    const found = await sample(tx, organizationId);
    if (found) return { ...found, items: itemsOf(found.projectId) };
    const projectId = crypto.randomUUID(),
      repositoryId = crypto.randomUUID();
    const items = itemsOf(projectId);
    let key = "TRY";
    for (let n = 2; access.roster.projects.some((p) => p.key === key); n++)
      key = "TRY" + n;
    await applyMutation(
      tx,
      { userId },
      {
        organizationId,
        protocol: PROTOCOL,
        id: projectId,
        command: {
          type: "createProject",
          projectId,
          key,
          name: "Daylight · Sample",
          // For everyone to try.
          visibility: "organization",
          description:
            "A walk planner with no dependencies. Lictory keeps its code here.",
        },
      },
    );
    await tx.insert(s.codeRepository).values({
      id: repositoryId,
      organizationId,
      externalId: sampleId,
      fullName: sampleId,
      defaultBranch: "main",
      webUrl: "",
      cloneUrl: "lictory://" + repositoryId,
      visibility: "private",
    });
    await tx.insert(s.codeRepositoryProject).values({
      organizationId,
      projectId,
      repositoryId,
      isDefault: true,
      linkedById: userId,
    });
    await writeCodeProjections(tx, organizationId, {
      repositoryIds: [repositoryId],
    });
    const { typeId } = await taskPlace(tx, organizationId, projectId, []);
    const [todo] = await tx
      .select()
      .from(s.workflowStatus)
      .where(
        and(
          eq(s.workflowStatus.organizationId, organizationId),
          eq(s.workflowStatus.projectId, projectId),
          eq(s.workflowStatus.category, "unstarted"),
        ),
      );
    for (const [i, t] of sampleTasks.entries()) {
      const workItemId = items[i]!;
      await applyMutation(
        tx,
        { userId },
        {
          organizationId,
          protocol: PROTOCOL,
          id: workItemId,
          command: {
            type: "createWorkItem",
            parentId: null,
            projectId,
            workItemId,
            typeId,
            title: t.title,
            description: t.prompt,
            statusId: todo!.id,
            assigneeId: userId,
          },
        },
      );
    }
    return { projectId, repositoryId, items };
  });
}

export async function startSampleTask(
  db: Database,
  userId: string,
  input: {
    organizationId: string;
    workItemId: string;
    agentId?: string;
    model?: { codingTool: CodingTool; connectionId: string; id: string | null };
  },
) {
  const { organizationId, workItemId } = input;
  const events: SessionThreadEvent[] = [];
  const result = await db.transaction(async (tx) => {
    await lock(tx, organizationId);
    const { roster } = await codeAccess(tx, userId, organizationId);
    const found = await sample(tx, organizationId);
    if (!found) throw missing();
    const { projectId, repositoryId } = found;
    const task = sampleTasks[itemsOf(projectId).indexOf(workItemId)];
    if (!task) throw missing();
    const { statusId } = await taskPlace(tx, organizationId, projectId, []);
    const agentId = input.agentId ?? sampleAgent(projectId, userId);
    if (!input.agentId && input.model) {
      const { codingTool, connectionId, id } = input.model;
      await insertAgent(
        tx,
        userId,
        organizationId,
        {
          kind: "runner",
          name: "Daylight",
          handle: "daylight_" + agentId.slice(0, 8),
          harness: harnessOf(codingTool),
          model: id,
          modelConnectionId: connectionId,
          access: "write",
          projectIds: [projectId],
          maxWorkMinutes: 15,
        },
        agentId,
      );
    }
    const [agent] = await tx
      .select()
      .from(s.agent)
      .where(own(s.agent, organizationId, agentId));
    const codingTool = toolOf(agent?.harness ?? null);
    if (!agent || !codingTool || agent.access === "read")
      throw new DomainError(
        "validation",
        tr("Choose a coding agent with a model and write access."),
      );
    // A coding plan may choose its own model. Guest profiles require a named
    // model, so give the second seat the same plan when there is no name.
    const helper = helperOf(projectId, userId);
    if (task.way !== "solo" && !agent.model)
      await insertAgent(
        tx,
        userId,
        organizationId,
        {
          kind: "runner",
          name: "Daylight partner",
          handle: "partner_" + helper.slice(0, 8),
          harness: harnessOf(codingTool),
          modelConnectionId: agent.modelConnectionId,
          access: "write",
          projectIds: [projectId],
          maxWorkMinutes: 15,
        },
        helper,
      );
    const mutationId = derivedId(workItemId, "start");
    await applyMutation(
      tx,
      { userId },
      {
        id: mutationId,
        protocol: PROTOCOL,
        organizationId,
        command: {
          type: "updateWorkItem",
          workItemId,
          statusId,
          assigneeId: userId,
        },
      },
    );
    const session = await startSessionIn(
      tx,
      { userId, agent: null },
      {
        organizationId,
        agentId,
        workItemId,
        repositoryId,
        title: task.title,
        prompt: task.prompt,
        way: task.way,
        crew:
          task.way === "solo"
            ? []
            : !agent.model
              ? [helper]
              : [
                  {
                    codingTool,
                    model: agent.model,
                    options: agent.toolOptions,
                    ...(agent.modelConnectionId && {
                      connectionId: agent.modelConnectionId,
                    }),
                  },
                ],
        mutationId,
      },
      (e) => events.push(e),
    );
    return {
      session,
      workItemId,
      projectKey: roster.projects.find((p) => p.id === projectId)!.key,
    };
  });
  for (const event of events) await publishSessionEvent(event);
  return result;
}

export function removeSampleProject(
  db: Database,
  userId: string,
  organizationId: string,
  projectId: string,
) {
  return db.transaction(async (tx) => {
    await lock(tx, organizationId);
    const access = await codeAccess(tx, userId, organizationId);
    requireCodeHostManager(access);
    const found = await sample(tx, organizationId);
    if (found?.projectId !== projectId) throw missing();
    const { repositoryId } = found;
    const items = itemsOf(projectId);
    const tasks = await tx
      .select({ id: s.workItem.id })
      .from(s.workItem)
      .where(
        and(
          eq(s.workItem.organizationId, organizationId),
          eq(s.workItem.projectId, projectId),
        ),
      );
    if (tasks.some((t) => !items.includes(t.id)))
      throw new DomainError(
        "conflict",
        tr(
          "This project has other work. Archive the project to keep that work.",
        ),
      );
    const q = s.agentSession;
    const sessions = await tx
      .select()
      .from(q)
      .where(
        and(eq(q.organizationId, organizationId), eq(q.projectId, projectId)),
      );
    if (sessions.some((a) => !a.completedAt || a.pendingPublication))
      throw new DomainError(
        "conflict",
        tr("Finish or stop the running tasks before removing the sample."),
      );
    const prs = tx
      .select({ id: s.codePullRequest.id })
      .from(s.codePullRequest)
      .where(
        and(
          eq(s.codePullRequest.organizationId, organizationId),
          eq(s.codePullRequest.repositoryId, repositoryId),
        ),
      );
    await tx
      .delete(s.codeReview)
      .where(
        and(
          eq(s.codeReview.organizationId, organizationId),
          inArray(s.codeReview.pullRequestId, prs),
        ),
      );
    for (const t of [
      s.codeEntity,
      s.codeWorkLink,
      s.codeWrite,
      s.codeCommitChecks,
      s.codePullRequest,
      s.codeBranch,
      s.codeRepositoryProject,
    ]) {
      await tx
        .delete(t)
        .where(
          and(
            eq(t.organizationId, organizationId),
            eq(t.repositoryId, repositoryId),
          ),
        );
    }
    await tx
      .delete(s.codeRepository)
      .where(own(s.codeRepository, organizationId, repositoryId));
    const agents = sessions.flatMap((a) => [
      sampleAgent(projectId, a.requestedById),
      helperOf(projectId, a.requestedById),
    ]);
    const ids = sessions.map((a) => a.id);
    if (ids.length) {
      await tx
        .delete(s.factoryEntity)
        .where(
          and(
            eq(s.factoryEntity.organizationId, organizationId),
            inArray(s.factoryEntity.sessionId, ids),
          ),
        );
    }
    // What agents and the code host report names a session or a repository,
    // not a project.
    const reported = (detail: SQLWrapper) =>
      sql`(coalesce(${detail}->>'sessionId', '') = any(${sql.param(ids)}::text[]) or coalesce(${detail}->>'repository', '') = ${sampleId})`;
    await tx
      .delete(s.notification)
      .where(
        and(
          eq(s.notification.organizationId, organizationId),
          reported(s.notification.detail),
        ),
      );
    for (const t of [
      s.factoryEntity,
      s.workItemWatcher,
      s.specificationReference,
      s.specificationCommit,
      s.specificationRevision,
      s.workItemLabel,
      s.iterationEvent,
      s.dispatchBackoff,
    ]) {
      await tx
        .delete(t)
        .where(
          and(
            eq(t.organizationId, organizationId),
            inArray(t.workItemId, items),
          ),
        );
    }
    await tx
      .delete(s.notificationEvent)
      .where(
        and(
          eq(s.notificationEvent.organizationId, organizationId),
          sql`jsonb_array_length(notices) > 0 and not exists(select 1 from jsonb_array_elements(notices) n where (n->>'projectId') is distinct from ${projectId} and not ${reported(sql`(n->'detail')`)})`,
        ),
      );
    for (const t of [
      s.agentSession,
      s.agentEvent,
      s.notification,
      s.activity,
      s.syncEntity,
      s.autonomyPolicy,
      s.definitionOfDone,
      s.workItem,
      s.team,
      s.iteration,
      s.label,
      s.milestone,
      s.workflowStatus,
      s.projectWorkItemType,
      s.discipline,
      s.readinessRevision,
      s.projectMember,
    ]) {
      await tx
        .delete(t)
        .where(
          and(eq(t.organizationId, organizationId), eq(t.projectId, projectId)),
        );
    }
    for (const agent of new Set(agents)) {
      const [remaining] = await tx
        .select({ id: q.id })
        .from(q)
        .where(and(eq(q.organizationId, organizationId), eq(q.agentId, agent)))
        .limit(1);
      if (remaining) continue;
      await tx
        .delete(s.factoryEntity)
        .where(
          and(
            eq(s.factoryEntity.organizationId, organizationId),
            eq(s.factoryEntity.key, "agent:" + agent),
          ),
        );
      await tx.delete(s.agent).where(own(s.agent, organizationId, agent));
    }
    await tx.delete(s.project).where(own(s.project, organizationId, projectId));
    await refreshDirectoryProjection(tx, organizationId);
    await recordAuditEvent(tx, {
      organizationId,
      actor: { id: userId },
      action: "sample.removed",
      target: { type: "project", id: projectId, label: "Daylight" },
    });
    return { removed: true };
  });
}
