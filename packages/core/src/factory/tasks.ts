import { lockFactory } from "@lictory/core/factory/store";
import {
  assertAgentOrganization,
  assertAgentProject,
} from "@lictory/core/factory/authority";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { PROTOCOL } from "@lictory/core/contracts/protocol";
import * as s from "@lictory/core/db/schema";
import { DomainError } from "@lictory/core/domain/errors";
import { projectReadable } from "@lictory/core/domain/project-access";
import {
  applyMutation,
  type Actor,
  type Database,
  type MutationOutcome,
  type Tx,
} from "@lictory/core/domain/service";
import {
  publishSessionEvent,
  type SessionThreadEvent,
} from "@lictory/core/factory/ports";
import type { CrewInput } from "@lictory/core/factory/machines/crew";
import { checkRoom, leadOf } from "@lictory/core/factory/task-tree";
import { own, toolOf } from "@lictory/core/factory/machines/base";
import { derivedId, startSessionIn } from "@lictory/core/factory/sessions";
import { firstLine } from "@lictory/core/factory/title";
import type { ModelChoice } from "@lictory/machine-protocol/events";
import { typeLevels } from "@lictory/core/lib/work-items";
import { tr } from "@lictory/core/i18n/text";

// A Factory task (docs/internals/parts.md#a-task-is-a-work-item): one plain
// work item and the agent session that works on it, created together. The
// item starts in progress and belongs to the person who asked, so the work
// is on the board, its Definition of Done is evaluated and an autonomy
// policy does not also dispatch it.
export type StartTaskInput = CrewInput & {
  mutationId: string;
  organizationId: string;
  agentId: string;
  prompt: string;
  // For this work alone. Omitted: the agent's own.
  model?: ModelChoice | null;
  files?: string[];
  title?: string;
  // Omitted: the only project the repository serves, or the only project.
  projectId?: string | null;
  // Omitted: the project's default repository.
  repositoryId?: string | null;
  baseBranch?: string | null;
};

const TITLE_MAX = 120;

// The first sentence of what the person asked, as the item's title.
export function taskTitle(prompt: string) {
  const line = firstLine(prompt);
  const sentence = /^.{8,}?[.!?](?=\s|$)/.exec(line)?.[0] ?? line;
  const title = sentence.replace(/[.]$/, "");
  if (title.length <= TITLE_MAX) return title;
  const cut = title.slice(0, TITLE_MAX - 1);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), 40))}…`;
}

export async function startTask(
  db: Database,
  actor: Actor,
  input: StartTaskInput,
  effects: { applied?(outcome: MutationOutcome): void } = {},
  delegate?: {
    from: "saved" | "base";
    pullRequest: boolean;
    tokenId?: string | null;
  },
) {
  const { organizationId, mutationId } = input;
  const prompt = input.prompt.trim();
  if (!prompt)
    throw new DomainError("validation", tr("Tell the agent what to do."));
  const events: SessionThreadEvent[] = [];
  const result = await db.transaction(async (tx) => {
    assertAgentOrganization(actor.agentScope, organizationId);
    if (input.projectId) assertAgentProject(actor.agentScope, input.projectId);
    // The exclusive lock first: the item's command needs it, and a shared
    // lock taken before it would deadlock two tasks started at once.
    await lockFactory(tx, actor.userId, organizationId);
    const tree = delegate
      ? await leadOf(
          tx,
          {
            userId: actor.userId,
            agent: actor.agentScope,
            tokenId: delegate.tokenId,
          },
          organizationId,
        )
      : null;
    const projectId =
      tree?.projectId ??
      (await taskProject(
        tx,
        actor.userId,
        input,
        actor.agentScope?.projectIds,
      ));
    const requester = tree?.root.requestedById ?? actor.userId;
    if (tree) {
      const [again] = await tx
        .select()
        .from(s.agentSession)
        .where(own(s.agentSession, organizationId, derivedId(mutationId)));
      if (
        again &&
        (again.startedBySessionId !== tree.lead.id ||
          again.agentId !== input.agentId ||
          again.prompt !== prompt ||
          again.workItemId !== mutationId)
      )
        throw new DomainError("conflict", tr("This task id is already used."));
      if (!again) await checkRoom(tx, tree);
      const [agent] = await tx
        .select()
        .from(s.agent)
        .where(own(s.agent, organizationId, input.agentId));
      if (agent?.kind !== "runner" || !toolOf(agent.harness))
        throw new DomainError(
          "validation",
          tr("Choose an agent that runs on a machine."),
        );
    }
    const { typeId, statusId, parentId } = await taskPlace(
      tx,
      organizationId,
      projectId,
      tree ? [tree.workItemId, tree.root.workItemId!] : [],
    );
    const { workItemId } = await applyMutation(
      tx,
      { ...actor, userId: requester },
      {
        protocol: PROTOCOL,
        id: mutationId,
        organizationId,
        command: {
          type: "createWorkItem",
          projectId,
          // The mutation's own id, so a retry names the same item.
          workItemId: mutationId,
          typeId,
          parentId,
          title: input.title?.trim() ? input.title.trim() : taskTitle(prompt),
          description: prompt,
          statusId,
          assigneeId: requester,
        },
      },
      effects,
    ).then(() => ({ workItemId: mutationId }));
    const session = await startSessionIn(
      tx,
      { userId: requester, agent: actor.agentScope ?? null },
      {
        organizationId,
        agentId: input.agentId,
        crew: input.crew,
        way: input.way,
        prompt,
        model: input.model,
        files: input.files,
        workItemId,
        repositoryId: tree
          ? tree.lead.repositoryId
          : (input.repositoryId ?? null),
        repositoryUrl: tree?.lead.repositoryUrl,
        baseBranch: tree ? tree.lead.baseBranch : (input.baseBranch ?? null),
        mutationId,
      },
      (event) => events.push(event),
      tree && delegate
        ? {
            task: {
              lead: tree.lead,
              root: tree.root,
              from: delegate.from,
              pullRequest: delegate.pullRequest,
            },
            steeredBy: [
              ...(tree.root.steeredBy ?? []),
              ...(tree.lead.steeredBy ?? []),
            ],
          }
        : {},
    );
    const [item] = await tx
      .select({ number: s.workItem.number, key: s.project.key })
      .from(s.workItem)
      .innerJoin(s.project, eq(s.project.id, s.workItem.projectId))
      .where(
        and(
          eq(s.workItem.organizationId, organizationId),
          eq(s.workItem.id, workItemId),
        ),
      );
    return { workItemId, key: `${item!.key}-${item!.number}`, session };
  });
  for (const event of events) await publishSessionEvent(event);
  return result;
}

async function taskProject(
  tx: Tx,
  userId: string,
  input: StartTaskInput,
  projectIds?: readonly string[] | null,
) {
  if (input.projectId) return input.projectId;
  const active = await tx
    .select({ id: s.project.id, name: s.project.name })
    .from(s.project)
    // An unknown agent is refused as such, when its session starts.
    .leftJoin(s.agent, own(s.agent, input.organizationId, input.agentId))
    .where(
      and(
        eq(s.project.organizationId, input.organizationId),
        isNull(s.project.archivedAt),
        projectReadable(userId, input.organizationId, s.project.id),
        sql`(${s.agent.projectIds} is null or ${s.project.id} = any(${s.agent.projectIds}))`,
        projectIds ? inArray(s.project.id, [...projectIds]) : undefined,
      ),
    );
  const served = input.repositoryId
    ? await tx
        .select({ projectId: s.codeRepositoryProject.projectId })
        .from(s.codeRepositoryProject)
        .where(
          and(
            eq(s.codeRepositoryProject.organizationId, input.organizationId),
            eq(s.codeRepositoryProject.repositoryId, input.repositoryId),
          ),
        )
    : null;
  const candidates = served
    ? active.filter((p) => served.some((r) => r.projectId === p.id))
    : active;
  if (candidates.length === 1) return candidates[0]!.id;
  throw new DomainError(
    "validation",
    candidates.length
      ? tr("Choose the project this task belongs to: {projects}.", {
          projects: candidates.map((p) => p.name).join(", "),
        })
      : served
        ? tr(
            "Connect this repository to a project first, in the project's settings.",
          )
        : tr("Create a project first."),
    undefined,
    "choose_project",
  );
}

// The plain type and the in-progress status a task gets in its project.
export async function taskPlace(
  tx: Tx,
  organizationId: string,
  projectId: string,
  parents: string[],
) {
  const types = await tx
    .select({
      id: s.workItemType.id,
      level: s.workItemType.level,
      hasSpecification: s.workItemType.hasSpecification,
      archivedAt: s.workItemType.archivedAt,
    })
    .from(s.projectWorkItemType)
    .innerJoin(
      s.workItemType,
      eq(s.workItemType.id, s.projectWorkItemType.typeId),
    )
    .where(
      and(
        eq(s.projectWorkItemType.organizationId, organizationId),
        eq(s.projectWorkItemType.projectId, projectId),
      ),
    )
    .orderBy(s.workItemType.position);
  // A Task can contain Subtasks, but a Subtask cannot contain another.
  // Keep nested work under the root item when its immediate parent is a leaf.
  let parentId: string | null = null;
  let ceiling = Infinity;
  for (const id of new Set(parents)) {
    const [item] = await tx
      .select({ level: s.workItemType.level })
      .from(s.workItem)
      .innerJoin(
        s.workItemType,
        own(s.workItemType, organizationId, s.workItem.typeId),
      )
      .where(
        and(
          own(s.workItem, organizationId, id),
          eq(s.workItem.projectId, projectId),
          isNull(s.workItem.archivedAt),
        ),
      );
    if (
      item &&
      types.some(
        (t) => !t.hasSpecification && !t.archivedAt && t.level < item.level,
      )
    ) {
      ceiling = item.level;
      parentId = id;
      break;
    }
  }
  if (parents.length && !parentId)
    throw new DomainError(
      "validation",
      tr("Enable a plain type below the lead's work item, such as Subtask."),
    );
  const plain = types
    .filter((t) => t.level < ceiling && !t.hasSpecification && !t.archivedAt)
    .sort(
      (a, b) =>
        Math.abs(a.level - typeLevels.task) -
        Math.abs(b.level - typeLevels.task),
    )[0];
  if (!plain)
    throw new DomainError(
      "validation",
      tr(
        "This project has no plain work item type for agent tasks. Turn on Task in the project's settings → Types.",
      ),
    );
  const [status] = await tx
    .select({ id: s.workflowStatus.id })
    .from(s.workflowStatus)
    .where(
      and(
        eq(s.workflowStatus.organizationId, organizationId),
        eq(s.workflowStatus.projectId, projectId),
        eq(s.workflowStatus.category, "started"),
        isNull(s.workflowStatus.archivedAt),
      ),
    )
    .orderBy(s.workflowStatus.position)
    .limit(1);
  if (!status)
    throw new DomainError(
      "validation",
      tr(
        "This project has no in-progress status. Add one in the project's settings → Workflow.",
      ),
    );
  return { typeId: plain.id, statusId: status.id, parentId };
}
