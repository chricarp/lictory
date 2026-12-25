import { and, eq, isNull } from "drizzle-orm";
import { PROTOCOL } from "@lictory/core/contracts/protocol";
import * as s from "@lictory/core/db/schema";
import { DomainError } from "@lictory/core/domain/errors";
import {
  applyMutation,
  lock,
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
import { startSessionIn } from "@lictory/core/factory/sessions";
import { typeLevels } from "@lictory/core/lib/work-items";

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
  const line = prompt.trim().split("\n")[0]!.replace(/\s+/g, " ");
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
) {
  const { organizationId, mutationId } = input;
  const prompt = input.prompt.trim();
  if (!prompt)
    throw new DomainError("validation", "Tell the agent what to do.");
  const events: SessionThreadEvent[] = [];
  const result = await db.transaction(async (tx) => {
    // The exclusive lock first: the item's command needs it, and a shared
    // lock taken before it would deadlock two tasks started at once.
    await lock(tx, organizationId);
    const projectId = await taskProject(tx, input);
    const { typeId, statusId } = await taskPlace(tx, organizationId, projectId);
    const { workItemId } = await applyMutation(
      tx,
      actor,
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
          parentId: null,
          title: input.title?.trim() ? input.title.trim() : taskTitle(prompt),
          description: prompt,
          statusId,
          assigneeId: actor.userId,
        },
      },
      effects,
    ).then(() => ({ workItemId: mutationId }));
    const session = await startSessionIn(
      tx,
      { userId: actor.userId, agent: actor.agentScope ?? null },
      {
        organizationId,
        agentId: input.agentId,
        crew: input.crew,
        way: input.way,
        prompt,
        workItemId,
        repositoryId: input.repositoryId ?? null,
        baseBranch: input.baseBranch ?? null,
        mutationId,
      },
      (event) => events.push(event),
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

async function taskProject(tx: Tx, input: StartTaskInput) {
  if (input.projectId) return input.projectId;
  const active = await tx
    .select({ id: s.project.id, name: s.project.name })
    .from(s.project)
    .where(
      and(
        eq(s.project.organizationId, input.organizationId),
        isNull(s.project.archivedAt),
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
      ? `Choose the project this task belongs to: ${candidates.map((p) => p.name).join(", ")}.`
      : served
        ? "Connect this repository to a project first, in the project's settings."
        : "Create a project first.",
    undefined,
    "choose_project",
  );
}

// The plain type and the in-progress status a task gets in its project.
async function taskPlace(tx: Tx, organizationId: string, projectId: string) {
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
  const plain = types
    .filter((t) => !t.hasSpecification && !t.archivedAt)
    .sort(
      (a, b) =>
        Math.abs(a.level - typeLevels.task) -
        Math.abs(b.level - typeLevels.task),
    )[0];
  if (!plain)
    throw new DomainError(
      "validation",
      "This project has no plain work item type for agent tasks. Turn on Task in the project's settings → Types.",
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
      "This project has no in-progress status. Add one in the project's settings → Workflow.",
    );
  return { typeId: plain.id, statusId: status.id };
}
