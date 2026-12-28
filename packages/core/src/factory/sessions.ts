import { createHash, randomBytes } from "node:crypto";
import {
  and,
  asc,
  desc,
  eq,
  inArray,
  isNull,
  lt,
  lte,
  or,
  sql,
} from "drizzle-orm";
import * as s from "@lictory/core/db/schema";
import {
  agentApproval,
  agentSession,
} from "@lictory/core/contracts/state-machines";
import {
  projectReaders,
  sessionOpenTo,
  sessionReadable,
} from "@lictory/core/domain/project-access";
import { requireWorkModel } from "@lictory/core/gateway/models";
import {
  DomainError,
  partOffError,
  requireStep,
} from "@lictory/core/domain/errors";
import {
  agentsMayWork,
  requireAgentsMayWork,
} from "@lictory/core/domain/parts";
import {
  authorize,
  isAdmin,
  type Database,
  type Tx,
} from "@lictory/core/domain/service";
import {
  assertAgentOrganization,
  assertAgentProject,
  assertPerson,
  type AgentScope,
} from "@lictory/core/factory/authority";
import { policyStarter } from "@lictory/core/claims/contracts";
import {
  responsibilityStarter,
  type StartedByResponsibility,
} from "@lictory/core/contracts/responsibilities";
import {
  asksPermission,
  sessionEntity,
  memberEntity,
  SLOT_STATUSES,
  type SessionStatus,
} from "@lictory/core/factory/entities";
import {
  publishSessionEvent,
  sessionPushed,
  sessionRepositoryAddress,
  type SessionCompletion,
  type SessionThreadEvent,
} from "@lictory/core/factory/ports";
import { inService } from "@lictory/core/factory/retired";
import { suggestBranchName } from "@lictory/core/code/keys";
import {
  LEASE_SECONDS,
  boundEvent,
  limits,
  hostedEventSchema,
  repositoryProblem,
  hostedPhases,
  type HostedEvent,
  type InputKind,
} from "@lictory/core/factory/protocol";
import { EARLIER_BEGINS, EARLIER_ENDS } from "@lictory/core/factory/quotes";
import { composeBriefing } from "@lictory/core/factory/briefing";
import { targetMember } from "@lictory/core/factory/machines/members";
import {
  resolveCrew,
  type CrewInput,
} from "@lictory/core/factory/machines/crew";
import { chooseConnection, connectionsOf } from "@lictory/core/gateway/choice";
import { requireOwnCredential } from "@lictory/core/gateway/connections";
import { asChosen, resolveModel } from "@lictory/core/factory/chosen-model";
import { filesToSend } from "@lictory/core/factory/session-files";
import type { ModelChoice } from "@lictory/machine-protocol/events";
import {
  fileLink,
  splitFiles,
  withFiles,
} from "@lictory/machine-protocol/files";
import { type RunnerRow } from "@lictory/core/factory/runners";
import {
  answered,
  deliverHeld,
  onMachine,
  pendingApprovals,
  spoken,
  stopAttempt,
} from "@lictory/core/factory/machines/attempts";
import { signalFactory } from "@lictory/core/factory/signals";
import {
  appendEvents,
  continuationOf,
  continuationsOf,
  expireApprovals,
  factoryWrite,
  retryableWrite,
  latestEvents,
  lockFactory,
  lockSession,
  present,
  projectSession,
  revokeSessionTokens,
  dispatchRetries,
  steeredBy,
  updateSession,
  type SessionRow,
} from "@lictory/core/factory/store";
import {
  requireSessionReaders,
  sessionProjectOf,
} from "@lictory/core/factory/session-project";
import { firstLine } from "@lictory/core/factory/title";
import { sessionCardId, stableId } from "@lictory/core/factory/thread-ids";
import {
  channelHearsProject,
  readChannelAccess,
} from "@lictory/core/channels/access";
import { limitsOf } from "@lictory/core/factory/task-limits";
import {
  checkReopen,
  descendants,
  unfinishedTasks,
  leadOf,
} from "@lictory/core/factory/task-tree";
import { queueNotifications } from "@lictory/core/notifications/events";
import { tr } from "@lictory/core/i18n/text";

// Agent sessions (docs/internals/factory.md#sessions): one run of an agent on
// one task. People start and steer them through capabilities; runners claim
// them on a lease and report through the machine protocol. Every status
// change goes through the declared machine (`agentSession`).

export type SessionActor = {
  tokenId?: string | null;
  userId: string;
  // Set when a Factory agent calls (its owner's id is `userId`).
  agent?: AgentScope | null;
};

const ACTIVE: SessionStatus[] = ["assigned", "running", "waiting"];
// Another session of the same agent, in the claim's limit check.
const SESSION_TOKEN_MS = 24 * 60 * 60_000;
const MAX_PROMPT = 20_000;
const MAX_MESSAGE = 8_000;

const notFound = () =>
  new DomainError("not_found", tr("This agent session does not exist."));

// --------------------------------------------------------------- helpers

export function derivedId(mutationId: string, purpose = "agentSession") {
  const h = createHash("sha256")
    .update(`${mutationId}:${purpose}`)
    .digest("hex");
  const variant = ((parseInt(h[16]!, 16) & 3) | 8).toString(16);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-${variant}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

const branchShape =
  /^(?!\/)(?!.*\/\/)(?!.*\.\.)(?!.*@\{)[\w./-]{1,200}(?<![./])$/;

// A branch named for the item (its key and title, as Code suggests, so key
// detection links it) and the session, so two sessions never share one.
function defaultBranch(
  agent: { handle: string },
  sessionId: string,
  item: { key: string; title: string } | null,
) {
  const short = sessionId.replaceAll("-", "").slice(0, 8);
  return item
    ? `${suggestBranchName(item.key, item.title, "lictory").slice(0, 160)}-${short}`
    : `lictory/${agent.handle.replaceAll("_", "-")}-${short}`;
}

export async function memberName(tx: Tx | Database, userId: string) {
  const [row] = await tx
    .select({ name: s.user.name })
    .from(s.user)
    .where(eq(s.user.id, userId));
  return row?.name ?? "Someone";
}

export async function agentOf(tx: Tx | Database, session: SessionRow) {
  const [row] = await tx
    .select()
    .from(s.agent)
    .where(eq(s.agent.id, session.agentId));
  return row!;
}

// Who answers for a session: the person who started it and the agent's owner.
// Only they start it again and publish its work.
export function answersFor(
  session: Pick<SessionRow, "requestedById">,
  agent: Pick<typeof s.agent.$inferSelect, "ownerId">,
  userId: string,
) {
  return session.requestedById === userId || agent.ownerId === userId;
}

// Who may talk to a session, answer it and open its workspace: whoever
// answers for it, the members of its project and organization administrators,
// as long as the session exists for them (`readsSession`).
export async function canSteer(
  tx: Tx,
  session: Pick<
    SessionRow,
    "id" | "requestedById" | "organizationId" | "projectId"
  >,
  agent: Pick<typeof s.agent.$inferSelect, "ownerId">,
  membership: { userId: string; role: string },
) {
  const { userId } = membership;
  if (!(await readsSession(tx, session, userId))) return false;
  if (answersFor(session, agent, userId) || isAdmin(membership)) return true;
  return !!(await projectMembership(tx, session, userId));
}

export async function readsSession(
  tx: Tx | Database,
  session: Pick<SessionRow, "id" | "organizationId">,
  userId: string,
) {
  const [row] = await tx
    .select({ id: s.agentSession.id })
    .from(s.agentSession)
    .where(
      and(
        eq(s.agentSession.organizationId, session.organizationId),
        eq(s.agentSession.id, session.id),
        sessionReadable(userId),
      ),
    );
  return !!row;
}

export async function projectMembership(
  tx: Tx,
  session: Pick<SessionRow, "organizationId" | "projectId">,
  userId: string,
) {
  if (!session.projectId) return null;
  const m = s.projectMember;
  const [found] = await tx
    .select({ role: m.role, terminalAccess: m.terminalAccess })
    .from(m)
    .where(
      and(
        eq(m.organizationId, session.organizationId),
        eq(m.projectId, session.projectId),
        eq(m.userId, userId),
      ),
    );
  return found ?? null;
}

export async function steerable(
  tx: Tx,
  actor: SessionActor,
  organizationId: string,
  sessionId: string,
  // Colleagues of the project talk to it; ending, retrying and publishing it
  // stays with who answers for it, as does an agent that speaks to another.
  options: { only?: "responsible" | "responsible or admin" } = {},
) {
  const membership = await authorize(tx, actor.userId, organizationId);
  const session = await lockSession(tx, organizationId, sessionId);
  if (!session || !(await readsSession(tx, session, actor.userId)))
    throw notFound();
  const agent = await agentOf(tx, session);
  assertAgentProject(actor.agent, session.projectId);
  const only = options.only ?? (actor.agent ? "responsible" : null);
  const may = only
    ? answersFor(session, agent, actor.userId) ||
      (only === "responsible or admin" && isAdmin(membership))
    : await canSteer(tx, session, agent, membership);
  if (!may)
    throw new DomainError(
      "forbidden",
      only || !session.projectId
        ? tr(
            "Only the person who started this session or {agent}'s owner can do this.",
            { agent: agent.name },
          )
        : tr("Only the members of this session's project can steer it."),
    );
  return { session, agent, membership };
}

export async function addInput(
  tx: Tx,
  session: SessionRow,
  kind: InputKind,
  data: Record<string, unknown>,
  userId: string | null,
) {
  const sequence = session.inputSequence + 1;
  await tx.insert(s.agentSessionInput).values({
    organizationId: session.organizationId,
    sessionId: session.id,
    sequence,
    kind,
    data,
    createdById: userId,
  });
  await signalFactory(tx, {
    organizationId: session.organizationId,
    sessionId: session.id,
  });
  return sequence;
}

// Ends the current run's credentials and questions; used whenever a
// session leaves the active states.
async function endRun(tx: Tx, session: SessionRow) {
  await expireApprovals(tx, session.id);
  await revokeSessionTokens(tx, session.id);
}

export function threadEvent(
  session: SessionRow,
  kind: SessionThreadEvent["kind"],
  approvalId?: string,
): SessionThreadEvent {
  return {
    organizationId: session.organizationId,
    sessionId: session.id,
    channelId: session.channelId,
    threadRootMessageId: session.threadRootMessageId,
    kind,
    status: session.status,
    ...(approvalId ? { approvalId } : {}),
  };
}

// Tells the person who started the session how it ended.
export async function notifyFinished(tx: Tx, session: SessionRow) {
  if (session.status !== "completed" && session.status !== "failed") return;
  const agent = await agentOf(tx, session);
  await queueNotifications(tx, session.organizationId, [
    {
      userIds: [session.requestedById],
      kind: "agent_session_finished",
      actorId: null,
      detail: {
        sessionId: session.id,
        sessionTitle: session.title,
        // The Inbox digests one agent's failures into one row.
        agentId: agent.id,
        agentName: agent.name,
        status: session.status,
        summary: session.resultSummary?.slice(0, 300) ?? null,
        error: session.error?.slice(0, 300) ?? null,
      },
      dedupeKey: `agent-session:${session.id}:${session.attempts}:${session.status}`,
    },
  ]);
}

// Asks the person who started the session and the agent's owner to answer
// its new requests.
export async function notifyAsked(
  tx: Tx,
  session: SessionRow,
  approvalIds: string[],
) {
  const agent = await agentOf(tx, session);
  const asked = await tx
    .select()
    .from(s.agentApproval)
    .where(inArray(s.agentApproval.id, approvalIds));
  await queueNotifications(
    tx,
    session.organizationId,
    asked.map((approval) => ({
      userIds: [session.requestedById, agent.ownerId],
      kind: "agent_approval_requested" as const,
      actorId: null,
      detail: {
        sessionId: session.id,
        approvalId: approval.id,
        question: approval.title,
        sessionTitle: session.title,
        agentName: agent.name,
      },
      dedupeKey: `agent-approval:${approval.id}`,
    })),
  );
}

// Runs a Factory write and publishes the thread events it produced after
// the transaction committed.
const publishing =
  (run: typeof factoryWrite) =>
  async <T>(
    db: Database,
    organizationId: string,
    write: (tx: Tx, publish: (event: SessionThreadEvent) => void) => Promise<T>,
  ) => {
    const { result, events } = await run(db, organizationId, async (tx) => {
      const events: SessionThreadEvent[] = [];
      const result = await write(tx, (event) => events.push(event));
      return { result, events };
    });
    for (const event of events) await publishSessionEvent(event);
    return result;
  };
export const writeAndPublish = publishing(factoryWrite);
export const retryAndPublish = publishing(retryableWrite);

// ------------------------------------------------------- person commands

export type StartSessionInput = CrewInput & {
  organizationId: string;
  agentId: string;
  prompt: string;
  // A model for this work alone. Omitted: the agent's own.
  model?: ModelChoice | null;
  // What the person attached (`uploadSessionFile`).
  files?: string[];
  title?: string;
  workItemId?: string | null;
  repositoryUrl?: string | null;
  // A repository of the Code module (its id); the workspace resolver
  // checks that it serves the item's project and the owner may use it.
  repositoryId?: string | null;
  baseBranch?: string | null;
  branch?: string | null;
  runnerId?: string | null;
  channelId?: string | null;
  threadRootMessageId?: string | null;
  sessionId?: string;
  mutationId?: string;
  maxAttempts?: number;
  // Server callers only (never a capability's input): what Lictory tells
  // the agent besides the task, and the autonomy policy that started it.
  context?: string | null;
  startedByPolicy?: {
    level: "build" | "autopilot";
    setById: string;
    claimId?: string;
  } | null;
  // One of the agent's responsibilities started it (its owner is the
  // requester): shown as "Triage new issues · set by Ada".
  startedByResponsibility?: StartedByResponsibility | null;
  // Server callers only: the completed session this one continues
  // (`continueSession`).
  parentSessionId?: string | null;
  // Server callers only: nothing the session changes is published.
  readOnly?: boolean;
};

// How many sessions of an agent take a runner slot now, on every runner
// together: what its limit of sessions at once counts.
async function workingSessions(
  tx: Tx,
  organizationId: string,
  agentId: string,
  // Those every reader of this project reads.
  openTo: string | null,
) {
  const [row] = await tx
    .select({ count: sql<number>`count(*)::int` })
    .from(s.agentSession)
    .where(
      and(
        eq(s.agentSession.organizationId, organizationId),
        eq(s.agentSession.agentId, agentId),
        inArray(s.agentSession.status, [...SLOT_STATUSES]),
        sessionOpenTo(openTo),
      ),
    );
  return row?.count ?? 0;
}

// Who started a session, or continued an earlier one, as its log says it.
function startedText(
  by:
    { starter: "person"; name: string } | { starter: "policy"; policy: string },
  continues: boolean,
) {
  if (by.starter === "policy")
    return continues
      ? tr("The {policy} continued an earlier session.", { policy: by.policy })
      : tr("The {policy} started the session.", { policy: by.policy });
  return continues
    ? tr("{name} continued an earlier session.", { name: by.name })
    : tr("{name} started the session.", { name: by.name });
}

// Checks that `userId` may start a session with this agent now.
async function assertCanStart(
  tx: Tx,
  userId: string,
  agent: typeof s.agent.$inferSelect,
  chosenModel: ModelChoice | null,
) {
  if (agent.archivedAt)
    throw new DomainError(
      "conflict",
      tr("{agent} is archived. Restore it to start sessions.", {
        agent: agent.name,
      }),
      undefined,
      "invalid_state",
    );
  // Agents that run sessions: on a machine, or hosted in Lictory. External
  // agents and Lictory Intelligence run none here.
  if (agent.kind !== "runner" && agent.kind !== "hosted")
    throw new DomainError(
      "validation",
      agent.kind === "external"
        ? tr(
            "{agent} is an external agent: it connects through its own MCP client and runs no sessions here.",
            { agent: agent.name },
          )
        : tr(
            "Lictory Intelligence runs its reviews itself; it has no sessions.",
          ),
    );
  if (agent.ownerId !== userId && !agent.shared)
    throw new DomainError(
      "forbidden",
      tr(
        "{agent} is private to its owner. Ask them to share it with the organization or start the session for you.",
        { agent: agent.name },
      ),
    );
  // The agent acts as its owner, who must still belong to the organization.
  const owner = await authorize(tx, agent.ownerId, agent.organizationId).catch(
    () => null,
  );
  if (!owner)
    throw new DomainError(
      "conflict",
      tr(
        "{agent}'s owner is no longer a member of this organization, so it cannot act. Archive it or create a new agent.",
        { agent: agent.name },
      ),
    );
  await requireAgentsMayWork(tx, agent.organizationId);
  // A hosted agent's model is Lictory Intelligence's: without it the
  // session could only fail, so it does not start.
  if (agent.kind === "hosted") await requireWorkModel(tx, agent.organizationId);
  await requireOwnCredential(
    tx,
    { organizationId: agent.organizationId, agentId: agent.id, chosenModel },
    userId,
  );
}

function takesFiles(agent: typeof s.agent.$inferSelect) {
  if (agent.kind === "hosted")
    throw new DomainError(
      "validation",
      tr(
        "{agent} works in Lictory and cannot open files. Remove them, or choose an agent that works on a machine.",
        { agent: agent.name },
      ),
    );
}

// Told to an agent that is given an item, next to the person's own words.
const aboutItem = (item: { key: string; title: string }, words: string) =>
  [
    `This work is about the work item ${item.key}: ${item.title}`,
    `Before you start, read it with Lictory's tools: its description, specification, acceptance criteria and discussions.`,
    words &&
      "What the person wrote above comes in addition. Where it does not say what to do, the item is the task.",
  ]
    .filter(Boolean)
    .join("\n");

export async function startSession(
  db: Database,
  actor: SessionActor,
  input: StartSessionInput,
  options: { trustedChannel?: boolean; projectId?: string | null } = {},
) {
  return writeAndPublish(db, input.organizationId, (tx, publish) =>
    startSessionIn(tx, actor, input, publish, options),
  );
}

// Starts a session in the caller's transaction, which holds the
// organization lock (shared at least): the conversation writer starts the
// session an agent mention asks for in the message's own transaction. Thread
// events are handed to `publish`; the caller publishes them after commit.
export async function startSessionIn(
  tx: Tx,
  actor: SessionActor,
  input: StartSessionInput,
  publish: (event: SessionThreadEvent) => void,
  options: {
    // The caller chose the channel (the dispatcher's reporting channel, set
    // by a project administrator): the requester need not be a member.
    trustedChannel?: boolean;
    // The item is the task, and the prompt only what the person adds.
    onItem?: boolean;
    // The project it comes from without a work item (a responsibility's, an
    // earlier session's), which holds it when that is members-only.
    projectId?: string | null;
    inheritedCrew?: SessionRow["crew"];
    inheritedModel?: ModelChoice | null;
    steeredBy?: string[];
    task?: {
      lead: SessionRow;
      root: SessionRow;
      from: "saved" | "base";
      pullRequest: boolean;
    };
  } = {},
) {
  const { organizationId } = input;
  const sessionId =
    input.sessionId ??
    (input.mutationId ? derivedId(input.mutationId) : crypto.randomUUID());
  {
    const { parts } = await authorize(
      tx,
      actor.userId,
      organizationId,
      "factory",
    );
    const task = options.task;
    if (
      actor.agent?.sessionId &&
      (task?.lead.id !== actor.agent.sessionId ||
        task.lead.agentId !== actor.agent.id ||
        task.root.requestedById !== actor.userId ||
        task.lead.organizationId !== organizationId)
    )
      throw new DomainError(
        "forbidden",
        "An agent session cannot start other sessions. Ask the person who started it.",
        undefined,
        "agent_scope",
      );
    const [existing] = await tx
      .select()
      .from(s.agentSession)
      .where(
        and(
          eq(s.agentSession.organizationId, organizationId),
          eq(s.agentSession.id, sessionId),
        ),
      );
    if (existing) {
      // A retried start returns the session it created.
      if (
        existing.requestedById !== actor.userId ||
        existing.startedBySessionId !== (task?.lead.id ?? null)
      )
        throw new DomainError(
          "conflict",
          tr("This session id is already used."),
        );
      return sessionEntity(existing, []);
    }
    const [agent] = await tx
      .select()
      .from(s.agent)
      .where(
        and(
          eq(s.agent.organizationId, organizationId),
          eq(s.agent.id, input.agentId),
        ),
      );
    if (!agent)
      throw new DomainError("not_found", tr("This agent does not exist."));
    const chosenModel = input.model
      ? await resolveModel(tx, agent, actor.userId, input.model)
      : input.model === undefined
        ? (options.inheritedModel ?? null)
        : null;
    await assertCanStart(tx, actor.userId, agent, chosenModel);
    const words = input.prompt.trim();
    if (!words && !(options.onItem && input.workItemId))
      throw new DomainError("validation", tr("Tell the agent what to do."));
    if (words.length > MAX_PROMPT)
      throw new DomainError(
        "validation",
        tr(
          "Keep the instructions under {limit} characters; link to the work item or a page for the rest.",
          { limit: MAX_PROMPT.toLocaleString("en") },
        ),
      );
    let item:
      | {
          id: string;
          key: string;
          title: string;
          projectId: string;
          teamId: string | null;
        }
      | undefined;
    if (input.workItemId) {
      const [found] = await tx
        .select({
          id: s.workItem.id,
          number: s.workItem.number,
          title: s.workItem.title,
          projectId: s.workItem.projectId,
          teamId: s.workItem.teamId,
          key: s.project.key,
        })
        .from(s.workItem)
        .innerJoin(s.project, eq(s.project.id, s.workItem.projectId))
        .where(
          and(
            eq(s.workItem.organizationId, organizationId),
            eq(s.workItem.id, input.workItemId),
            isNull(s.workItem.archivedAt),
          ),
        );
      if (!found)
        throw new DomainError(
          "not_found",
          tr("This work item is unavailable."),
        );
      item = { ...found, key: `${found.key}-${found.number}` };
      // Within the agent's scope, and the calling agent's.
      assertAgentProject(
        {
          id: agent.id,
          organizationId,
          name: agent.name,
          handle: agent.handle,
          access: agent.access === "read" ? "read" : "write",
          projectIds: agent.projectIds,
          sessionId: null,
        },
        item.projectId,
      );
      assertAgentProject(actor.agent, item.projectId);
      await requireSessionReaders(tx, organizationId, item.projectId, {
        requesterId: actor.userId,
        ownerId: agent.ownerId,
      });
    } else if (actor.agent?.projectIds) assertAgentProject(actor.agent, null);
    const repositoryUrl = present(input.repositoryUrl);
    const hosted = agent.kind === "hosted";
    if (input.files?.length) takesFiles(agent);
    const files = await filesToSend(
      tx,
      actor.userId,
      { organizationId, id: sessionId },
      input.files,
    );
    const said = withFiles(words, files.links);
    const prompt = words
      ? said
      : withFiles(
          `Work on ${item!.key}: ${item!.title.replace(/[.]$/, "")}.`,
          files.links,
        );
    if (hosted && !parts.work) throw partOffError("work");
    if (
      hosted &&
      (repositoryUrl ||
        present(input.repositoryId) ||
        present(input.branch) ||
        present(input.baseBranch))
    )
      throw new DomainError(
        "validation",
        tr(
          "{agent} works in Lictory and has no repository; use an agent that works on a machine to change code.",
          { agent: agent.name },
        ),
      );
    if (hosted && input.runnerId)
      throw new DomainError(
        "validation",
        tr("{agent} works in Lictory, not on a machine.", {
          agent: agent.name,
        }),
      );
    if (repositoryUrl) {
      const problem = repositoryProblem(repositoryUrl);
      if (problem) throw new DomainError("validation", problem);
    }
    // A hosted session has no workspace, so no branch.
    const branch = hosted
      ? null
      : (present(input.branch) ??
        defaultBranch(agent, sessionId, item ?? null));
    if (branch !== null && !branchShape.test(branch))
      throw new DomainError("validation", tr("That branch name is not valid."));
    const baseBranch = present(input.baseBranch);
    if (baseBranch && !branchShape.test(baseBranch))
      throw new DomainError(
        "validation",
        tr("That base branch name is not valid."),
      );
    // No channel to report to while Work & Spaces is off.
    let channelId = parts.work ? present(input.channelId) : null;
    const projectId =
      item?.projectId ??
      (await sessionProjectOf(
        tx,
        organizationId,
        {
          projectId: options.projectId ?? task?.lead.projectId,
          channelId,
          repositoryId: present(input.repositoryId),
          repositoryUrl,
        },
        { requesterId: actor.userId, ownerId: agent.ownerId },
      ));
    if (
      channelId &&
      !(await channelHearsProject(tx, organizationId, channelId, projectId))
    ) {
      if (!options.trustedChannel)
        throw new DomainError(
          "validation",
          tr(
            "Work in a members-only project is reported in the project's own channels. Choose one of them.",
          ),
        );
      channelId = null;
    }
    let threadRootMessageId = present(input.threadRootMessageId);
    if (channelId) {
      // A session posts its card and its agent's replies in this thread,
      // so the person starting it must be able to post there.
      if (!options.trustedChannel) {
        const access = await readChannelAccess(
          tx,
          organizationId,
          actor.userId,
          channelId,
          false,
        );
        if (!access.canPost)
          throw new DomainError(
            "forbidden",
            tr(
              "Join the channel (and make sure it is not archived) to start a session in its thread.",
            ),
          );
      }
      if (threadRootMessageId) {
        const [root] = await tx
          .select({ threadRootId: s.channelMessage.threadRootId })
          .from(s.channelMessage)
          .where(
            and(
              eq(s.channelMessage.organizationId, organizationId),
              eq(s.channelMessage.channelId, channelId),
              eq(s.channelMessage.id, threadRootMessageId),
            ),
          );
        if (!root)
          throw new DomainError(
            "not_found",
            tr("This message is unavailable."),
          );
        threadRootMessageId = root.threadRootId ?? threadRootMessageId;
      } else threadRootMessageId = sessionCardId(sessionId);
    } else threadRootMessageId = null;
    const requestedRunnerId = hosted
      ? null
      : (input.runnerId ?? agent.defaultRunnerId ?? null);
    if (requestedRunnerId) {
      const [runner] = await tx
        .select()
        .from(s.runner)
        .where(
          and(
            eq(s.runner.organizationId, organizationId),
            eq(s.runner.id, requestedRunnerId),
            isNull(s.runner.revokedAt),
            inService,
          ),
        );
      if (!runner || runner.hosted)
        throw new DomainError("validation", tr("That machine is unavailable."));
      if (runner.ownerId && runner.ownerId !== agent.ownerId)
        throw new DomainError(
          "forbidden",
          tr(
            "{machine} is a personal machine; it only runs its owner's agents.",
            { machine: runner.name },
          ),
        );
    }
    // Refuses a repository its project may not use before anything is queued.
    if (!hosted)
      await sessionRepositoryAddress(tx, {
        organizationId,
        projectId,
        repositoryId: present(input.repositoryId),
        repositoryUrl,
      });
    const title = (
      present(input.title) ??
      item?.title ??
      firstLine(words)
    ).slice(0, 200);
    // What Lictory tells the agent besides the task: its briefing, then
    // the caller's context. Recorded with exactly what it carried.
    const context = present(
      [options.onItem && item && aboutItem(item, words), input.context]
        .filter(Boolean)
        .join("\n\n"),
    );
    const briefing = await composeBriefing(tx, {
      agent,
      item: projectId ? { projectId, teamId: item?.teamId ?? null } : null,
      context,
    });
    const retries =
      item && input.startedByPolicy?.claimId
        ? await tx.execute<{ person: string }>(
            dispatchRetries(
              organizationId,
              item.id,
              input.startedByPolicy.claimId,
            ),
          )
        : [];
    const missing: string[] = [];
    const crew = await resolveCrew(
      tx,
      agent,
      actor.userId,
      {
        way:
          input.way ??
          (input.crew?.length && agent.way === "solo" ? "crew" : agent.way),
        crew:
          input.way === "solo"
            ? []
            : (input.crew ?? options.inheritedCrew ?? agent.crew),
      },
      projectId,
      input.readOnly,
      input.crew === undefined ? missing : undefined,
    );
    const model = hosted
      ? null
      : chooseConnection(
          asChosen(agent, { chosenModel }),
          await connectionsOf(tx, organizationId),
          actor.userId,
        );
    const [row] = await tx
      .insert(s.agentSession)
      .values({
        id: sessionId,
        rootSessionId: task?.root.id ?? sessionId,
        startedBySessionId: task?.lead.id,
        taskDepth: task ? task.lead.taskDepth + 1 : 0,
        taskPullRequest: task?.pullRequest,
        taskLimits:
          !task && agent.mayStartTasks
            ? await limitsOf(tx, organizationId)
            : null,
        ...(task?.from === "saved" && {
          baseSha: task.lead.baseSha,
          checkpointRef: task.lead.checkpointRef,
          checkpointSha: task.lead.checkpointSha,
        }),
        ...crew,
        organizationId,
        agentId: agent.id,
        requestedById: actor.userId,
        steeredBy: [
          ...new Set([
            ...(options.steeredBy ?? []),
            ...retries.map((r) => r.person),
          ]),
        ],
        requestedRunnerId,
        status: "queued",
        waitingFor:
          !hosted && model && "problem" in model
            ? {
                on: "setup",
                text: model.problem.slice(0, 400),
                runnerId: "",
                until: null,
                at: new Date().toISOString(),
              }
            : null,
        title,
        prompt,
        chosenModel,
        context: briefing.text,
        steeringVersion: briefing.record.steeringVersion,
        briefing: briefing.record,
        startedByPolicy: input.startedByPolicy ?? null,
        startedByResponsibility: input.startedByResponsibility ?? null,
        workItemId: item?.id ?? null,
        projectId,
        repositoryUrl,
        repositoryId: present(input.repositoryId),
        baseBranch,
        branch,
        channelId,
        threadRootMessageId,
        parentSessionId: input.parentSessionId ?? null,
        readOnly: input.readOnly ?? false,
        maxAttempts: input.maxAttempts ?? 3,
      })
      .returning();
    await files.take();
    if (
      task?.from === "saved" &&
      task.lead.checkpointSha &&
      !task.lead.checkpointRef
    ) {
      await tx.execute(sql`insert into session_work (organization_id,session_id,attempt_id,base,head,bundle)
        select organization_id,${sessionId},attempt_id,base,head,bundle from session_work
        where organization_id=${organizationId} and session_id=${task.lead.id} and head=${task.lead.checkpointSha}`);
    }
    const requester = await memberName(tx, actor.userId);
    const policy = input.startedByPolicy ?? null;
    const duty = input.startedByResponsibility ?? null;
    // The task is a person's message only when a person wrote it now; what
    // Lictory adds (where it was asked, a policy's instructions, the task a
    // responsibility holds and what fired it, the briefing) is its own event,
    // never attributed to someone who did not send it. The event names what
    // the briefing carried (versions and note ids, never the notes' text: the
    // log is every member's to read, memory is not).
    const told = briefing.substantive ? { briefing: briefing.record } : {};
    const started = task
      ? tr("Started by the lead of “{title}”.", { title: task.lead.title })
      : startedText(
          policy
            ? {
                starter: "policy",
                policy: policyStarter(
                  policy,
                  await memberName(tx, policy.setById),
                ),
              }
            : {
                starter: "person",
                name: duty
                  ? responsibilityStarter(
                      duty,
                      await memberName(tx, duty.setById),
                    )
                  : requester,
              },
          Boolean(input.parentSessionId),
        );
    // Held by its agent's limit of sessions at once
    // (docs/internals/factory.md#limits): it says why it waits, unless that
    // tells of a session in a members-only project.
    const atLimit =
      agent.kind === "runner" &&
      (await workingSessions(tx, organizationId, agent.id, row!.projectId)) >=
        agent.maxConcurrentSessions;
    const sequence = await appendEvents(tx, row!, [
      policy || duty || task
        ? {
            type: "context",
            data: {
              source: task ? "task" : policy ? "policy" : "responsibility",
              summary: task
                ? started
                : policy
                  ? tr("The {policy} dispatched this task.", {
                      policy: policyStarter(
                        policy,
                        await memberName(tx, policy.setById),
                      ),
                    })
                  : tr("Responsibility: {title} · set by {name}.", {
                      title: duty!.title,
                      name: await memberName(tx, duty!.setById),
                    }),
              text: [prompt, ...(context ? ["", context] : [])].join("\n"),
              ...told,
            },
          }
        : said
          ? {
              type: "user_message",
              data: {
                text: said,
                authorId: actor.userId,
                authorName: requester,
              },
            }
          : {
              type: "context",
              data: {
                source: "item",
                summary: `${requester} gave ${agent.name} ${item!.key}: ${item!.title}`,
                text: prompt,
              },
            },
      ...((context || briefing.substantive) && !policy && !duty && !task
        ? [
            {
              type: "context" as const,
              data: { source: "lictory", text: context ?? "", ...told },
            },
          ]
        : []),
      {
        type: "status",
        data: {
          phase: "queued",
          status: "queued",
          message: atLimit
            ? [
                started,
                agent.maxConcurrentSessions === 1
                  ? tr(
                      "{agent} works at most 1 session at once and is at that limit, so this one starts when one of them ends.",
                      { agent: agent.name },
                    )
                  : tr(
                      "{agent} works at most {count} sessions at once and is at that limit, so this one starts when one of them ends.",
                      { agent: agent.name, count: agent.maxConcurrentSessions },
                    ),
              ].join(" ")
            : started,
          ...(task
            ? { startedBySessionId: task.lead.id }
            : {
                byId: policy
                  ? policy.setById
                  : duty
                    ? duty.setById
                    : actor.userId,
              }),
          ...(input.parentSessionId
            ? { continues: input.parentSessionId }
            : {}),
          ...(policy ? { policy } : {}),
          ...(duty ? { responsibility: duty } : {}),
        },
      },
      ...missing.map((message) => ({
        type: "status" as const,
        data: { phase: "crew", message },
      })),
    ]);
    const session = await updateSession(tx, row!, {
      eventSequence: sequence,
    });
    await projectSession(tx, session);
    await signalFactory(tx, { organizationId });
    publish(threadEvent(session, "started"));
    return sessionEntity(session, []);
  }
}

export async function sendSessionMessage(
  db: Database,
  actor: SessionActor,
  input: {
    organizationId: string;
    sessionId: string;
    text: string;
    files?: string[];
    memberId?: string;
  },
) {
  return factoryWrite(db, input.organizationId, (tx) =>
    sendSessionMessageIn(tx, actor, input),
  );
}

// A steering message in the caller's transaction (organization lock held):
// replies in a session's thread by the person who started it or the agent's
// owner reach the agent this way, in the reply's own transaction.
export async function sendSessionMessageIn(
  tx: Tx,
  actor: SessionActor,
  input: {
    organizationId: string;
    sessionId: string;
    text: string;
    memberId?: string;
    files?: string[];
    // Where the message came from, recorded with it ("in #payments").
    source?: { channelId: string; messageId: string } | null;
    // Kept with the input, so its caller recognizes a repeated call.
    mutationId?: string;
  },
) {
  const words = input.text.trim();
  if (!words && !input.files?.length)
    throw new DomainError("validation", tr("Write a message."));
  if (words.length > MAX_MESSAGE)
    throw new DomainError(
      "validation",
      tr("Keep messages under {limit} characters.", {
        limit: MAX_MESSAGE.toLocaleString("en"),
      }),
    );
  {
    const { session } = await steerable(
      tx,
      actor,
      input.organizationId,
      input.sessionId,
    );
    requireStep(agentSession, session.status, "sendMessage");
    await requireOwnCredential(tx, session, actor.userId);
    const target = await targetMember(tx, session, input.memberId, "message");
    if (input.files?.length) takesFiles(await agentOf(tx, session));
    const files = await filesToSend(tx, actor.userId, session, input.files);
    await files.take();
    const text = withFiles(words, files.links);
    const authorName = await memberName(tx, actor.userId);
    const asked =
      onMachine(session) &&
      (await pendingApprovals(tx, session, target?.id ?? null));
    const data = {
      text,
      authorId: actor.userId,
      authorName,
      ...(target && { memberId: target.id }),
      ...(actor.agent ? { viaAgent: actor.agent.name } : {}),
      ...(input.source
        ? {
            channelId: input.source.channelId,
            messageId: input.source.messageId,
          }
        : {}),
    };
    const inputSequence = await addInput(
      tx,
      session,
      "message",
      {
        ...data,
        ...(asked && { held: true }),
        ...(input.mutationId && { mutationId: input.mutationId }),
      },
      actor.userId,
    );
    const eventSequence = await appendEvents(tx, session, [
      { type: "user_message", data, memberId: target?.id },
    ]);
    const row = await updateSession(tx, session, {
      ...spoken(session, asked),
      inputSequence,
      steeredBy: steeredBy(session, actor.userId),
      eventSequence,
    });
    await projectSession(tx, row);
    return { sessionId: row.id, sequence: eventSequence };
  }
}

export async function interruptSession(
  db: Database,
  actor: SessionActor,
  input: { organizationId: string; sessionId: string; memberId?: string },
) {
  return factoryWrite(db, input.organizationId, async (tx) => {
    const { session } = await steerable(
      tx,
      actor,
      input.organizationId,
      input.sessionId,
    );
    requireStep(
      agentSession,
      session.status,
      input.memberId ? "interruptMember" : "interrupt",
    );
    await requireOwnCredential(tx, session, actor.userId);
    const target = await targetMember(tx, session, input.memberId, "interrupt");
    const name = await memberName(tx, actor.userId);
    const inputSequence = await addInput(
      tx,
      session,
      "interrupt",
      target ? { memberId: target.id } : {},
      actor.userId,
    );
    const eventSequence = await appendEvents(tx, session, [
      {
        type: "status",
        memberId: target?.id,
        data: {
          phase: "interrupt_requested",
          status: session.status,
          message: target
            ? tr("{name} asked {target} to stop.", {
                name,
                target: target.name,
              })
            : tr(
                "{name} interrupted the agent: it stops its current turn and waits for the next message.",
                { name },
              ),
          byId: actor.userId,
        },
      },
    ]);
    const row = await updateSession(tx, session, {
      inputSequence,
      eventSequence,
      steeredBy: steeredBy(session, actor.userId),
    });
    await projectSession(tx, row);
    return sessionEntity(row, []);
  });
}

export async function cancelSession(
  db: Database,
  actor: SessionActor,
  input: { organizationId: string; sessionId: string; keepTasks?: boolean },
  byLead = false,
) {
  const events: SessionThreadEvent[] = [];
  const { organizationId, sessionId } = input;
  const result = await db.transaction(async (tx) => {
    assertAgentOrganization(actor.agent, organizationId);
    // Exclude new descendants and finishers while walking the tree.
    await lockFactory(tx, actor.userId, organizationId);
    let session: SessionRow;
    if (byLead) {
      const { lead } = await leadOf(tx, actor, organizationId);
      const child = await lockSession(tx, organizationId, sessionId);
      if (child?.startedBySessionId !== lead.id) throw notFound();
      session = child;
    } else {
      session = (
        await steerable(tx, actor, organizationId, sessionId, {
          only: "responsible or admin",
        })
      ).session;
    }
    const open = input.keepTasks ? [] : await descendants(tx, session);
    if (!open.length) requireStep(agentSession, session.status, "cancel");
    for (const child of open) {
      const row = await lockSession(tx, organizationId, child.id);
      if (row) await cancelOne(tx, row, actor, events, byLead);
    }
    const current =
      (await lockSession(tx, organizationId, sessionId)) ?? session;
    return sessionEntity(
      agentSession.allows(current.status, "cancel") &&
        current.status !== "canceled"
        ? await cancelOne(tx, current, actor, events, byLead)
        : current,
      [],
    );
  });
  for (const event of events) await publishSessionEvent(event);
  return result;
}

async function cancelOne(
  tx: Tx,
  session: SessionRow,
  actor: SessionActor,
  events: SessionThreadEvent[],
  byLead: boolean,
) {
  requireStep(agentSession, session.status, "cancel");
  const name = byLead ? actor.agent!.name : await memberName(tx, actor.userId);
  const inputSequence = await addInput(tx, session, "cancel", {}, actor.userId);
  const eventSequence = await appendEvents(tx, session, [
    {
      type: "status",
      data: {
        phase: "canceled",
        status: "canceled",
        message: tr("{name} canceled the session.", { name }),
        byId: actor.userId,
      },
    },
  ]);
  await endRun(tx, session);
  await stopAttempt(tx, session);
  const row = await updateSession(tx, session, {
    status: "canceled",
    inputSequence,
    taskWait: null,
    parkedAt: null,
    notBefore: null,
    eventSequence,
    // The runner's later writes fail: its lease is gone.
    leaseToken: null,
    leaseExpiresAt: null,
    completedAt: new Date(),
  });
  await projectSession(tx, row);
  events.push(threadEvent(row, "status"));
  return row;
}

// Whether the dispatcher started this session under one of its claims: the
// claim it recorded, or, for sessions started before that was recorded,
// the session id the launcher derives from the claim.
async function workedUnderClaim(tx: Tx, session: SessionRow) {
  if (!session.startedByPolicy) return false;
  if (session.startedByPolicy.claimId) return true;
  if (!session.workItemId) return false;
  const claims = await tx
    .select({ id: s.workItemClaim.id })
    .from(s.workItemClaim)
    .where(
      and(
        eq(s.workItemClaim.organizationId, session.organizationId),
        eq(s.workItemClaim.workItemId, session.workItemId),
        eq(s.workItemClaim.source, "dispatcher"),
      ),
    );
  return claims.some((c) => stableId("claim-session", c.id) === session.id);
}

export async function retrySession(
  db: Database,
  actor: SessionActor,
  input: { organizationId: string; sessionId: string },
) {
  return writeAndPublish(db, input.organizationId, async (tx, publish) => {
    const { session, agent, membership } = await steerable(
      tx,
      actor,
      input.organizationId,
      input.sessionId,
      { only: "responsible" },
    );
    if (!membership.parts.factory) throw partOffError("factory");
    requireStep(agentSession, session.status, "retry");
    await checkReopen(tx, session);
    // A dispatched session's claim ended with it (failed or canceled):
    // running it again would work on an unclaimed item the dispatcher may
    // hand to another session. The item is dispatched again instead, under
    // a new claim. Review sessions a policy started hold no claim and retry
    // as any session.
    if (await workedUnderClaim(tx, session))
      throw new DomainError(
        "conflict",
        session.startedByPolicy?.level === "autopilot"
          ? tr(
              "The Autopilot policy dispatched this session. Retry it in the project's Factory queue to dispatch the item again.",
            )
          : tr(
              "The Build policy dispatched this session. Retry it in the project's Factory queue to dispatch the item again.",
            ),
      );
    await assertCanStart(tx, actor.userId, agent, session.chosenModel);
    // A continuation that failed or was canceled while the session it
    // continues was continued again: two runs would push to one branch.
    if (session.parentSessionId) {
      const sibling = (
        await continuationsOf(tx, session.organizationId, [
          session.parentSessionId,
        ])
      ).get(session.parentSessionId);
      if (sibling && sibling !== session.id)
        throw new DomainError(
          "conflict",
          tr(
            "The earlier session was continued again since. Continue the newer session instead.",
          ),
          undefined,
          "already_continued",
        );
    }
    const name = await memberName(tx, actor.userId);
    // The new run starts over from the task. The earlier run's inputs stay
    // behind (its cancel and its approval answers belong to that run), but
    // the messages people sent it are its steering: they are sent again, in
    // order, so nobody has to repeat them. Copies are marked so a later
    // retry sends each message once.
    // On a machine it goes on from what it saved, and is told all of it anyway.
    const resumes = onMachine(session);
    const messages = (
      await tx
        .select({
          data: s.agentSessionInput.data,
          createdById: s.agentSessionInput.createdById,
        })
        .from(s.agentSessionInput)
        .where(
          and(
            eq(s.agentSessionInput.sessionId, session.id),
            eq(s.agentSessionInput.kind, "message"),
          ),
        )
        .orderBy(asc(s.agentSessionInput.sequence))
    ).filter((m) => !resumes && !m.data.carried);
    let inputSequence = session.inputSequence;
    for (const message of messages)
      inputSequence = await addInput(
        tx,
        { ...session, inputSequence },
        "message",
        { ...message.data, carried: true },
        message.createdById,
      );
    // What is sent again is quoted, so nobody has to guess which earlier
    // steering the new run takes (it may be why the run was canceled).
    const quoted = messages
      .slice(0, 3)
      .map((m) => {
        const text = (typeof m.data.text === "string" ? m.data.text : "")
          .replace(/\s+/g, " ")
          .trim();
        return `“${text.length > 80 ? `${text.slice(0, 79)}…` : text}”`;
      })
      .join(", ");
    const who = { name, agent: agent.name };
    const more = messages.length - 3;
    const startsOver = [
      messages.length === 0
        ? tr(
            "{name} retried the session: {agent} starts over from the task.",
            who,
          )
        : messages.length === 1
          ? tr(
              "{name} retried the session: {agent} starts over from the task with the message sent to it before.",
              who,
            )
          : tr(
              "{name} retried the session: {agent} starts over from the task with the {count} messages sent to it before.",
              { ...who, count: messages.length },
            ),
      ...(messages.length
        ? [
            more > 0
              ? tr("Sent again: {messages} and {count} more", {
                  messages: quoted,
                  count: more,
                })
              : tr("Sent again: {messages}", { messages: quoted }),
          ]
        : []),
    ].join(" ");
    const eventSequence = await appendEvents(tx, session, [
      {
        type: "status",
        data: {
          phase: "queued",
          status: "queued",
          message: resumes
            ? tr(
                "{name} retried the session: {agent} goes on from what it saved.",
                who,
              )
            : startsOver,
          byId: actor.userId,
        },
      },
    ]);
    const row = await updateSession(tx, session, {
      status: "queued",
      inputSequence,
      eventSequence,
      steeredBy: steeredBy(session, actor.userId),
      attempts: resumes ? session.attempts : 0,
      ...(resumes && {
        nextReason: "retry",
        handoff: session.error,
        recoveries: 0,
        notBefore: null,
        cause: null,
      }),
      headSha: null,
      completionReceipt: null,
      runnerId: null,
      leaseToken: null,
      leaseExpiresAt: null,
      runnerSequence: 0,
      // Inputs of the earlier run (its cancel among them) stay behind.
      inputCursor: session.inputSequence,
      error: null,
      resultSummary: null,
      assignedAt: null,
      startedAt: null,
      completedAt: null,
      // Its working time starts over too.
      workedSeconds: 0,
      workingSince: null,
    });
    await projectSession(tx, row);
    await signalFactory(tx, { organizationId: row.organizationId });
    publish(threadEvent(row, "status"));
    return sessionEntity(row, []);
  });
}

// What the earlier session's context quotes, at most.
const CONTINUED_TASK = 6_000;
const CONTINUED_SUMMARY = 4_000;
const CONTINUED_MESSAGES = 6;
const CONTINUED_MESSAGE = 1_000;

// Bounded, and unable to close the quote early.
const clip = (text: string, max: number) =>
  (text.length > max ? `${text.slice(0, max - 1)}…` : text).replaceAll(
    "earlier-session>>>",
    "earlier-session>",
  );

// Cutting a long text must not lose the files that were sent with it.
function quoted(text: string) {
  const { text: words, files } = splitFiles(text);
  return {
    text: words,
    links: files.map((f) => fileLink(f.jobId, f)).join("\n"),
  };
}

async function itemName(tx: Tx, organizationId: string, workItemId: string) {
  const [row] = await tx
    .select({
      key: s.project.key,
      number: s.workItem.number,
      title: s.workItem.title,
    })
    .from(s.workItem)
    .innerJoin(s.project, eq(s.project.id, s.workItem.projectId))
    .where(
      and(
        eq(s.workItem.organizationId, organizationId),
        eq(s.workItem.id, workItemId),
      ),
    );
  return row ? `${row.key}-${row.number}: ${row.title}` : null;
}

// What a continuation is told about the session it continues: the earlier
// task, the agent's summary and the last messages, quoted as information.
async function continuedContext(
  tx: Tx,
  parent: SessionRow,
  agent: typeof s.agent.$inferSelect,
) {
  const task = quoted(parent.prompt);
  const item = parent.workItemId
    ? await itemName(tx, parent.organizationId, parent.workItemId)
    : null;
  const messages = (
    await tx
      .select({
        type: s.agentSessionEvent.type,
        data: s.agentSessionEvent.data,
      })
      .from(s.agentSessionEvent)
      .where(
        and(
          eq(s.agentSessionEvent.organizationId, parent.organizationId),
          eq(s.agentSessionEvent.sessionId, parent.id),
          inArray(s.agentSessionEvent.type, ["user_message", "message"]),
        ),
      )
      .orderBy(desc(s.agentSessionEvent.sequence))
      .limit(CONTINUED_MESSAGES)
  )
    .reverse()
    .flatMap(({ type, data }) => {
      const text = typeof data.text === "string" ? data.text.trim() : "";
      // The task is quoted once, above.
      if (!text || (type === "user_message" && text === parent.prompt))
        return [];
      const author =
        type === "message"
          ? `${agent.name} (you)`
          : typeof data.authorName === "string"
            ? data.authorName
            : "A person";
      const said = quoted(text);
      return [
        `${author}: ${withFiles(clip(said.text, CONTINUED_MESSAGE), said.links)}`,
      ];
    });
  // What it asked last, if the session ended before anyone answered (a
  // runner that completed anyway): kept, so the question is not lost.
  const [asked] = await tx
    .select({ title: s.agentApproval.title, status: s.agentApproval.status })
    .from(s.agentApproval)
    .where(
      and(
        eq(s.agentApproval.organizationId, parent.organizationId),
        eq(s.agentApproval.sessionId, parent.id),
      ),
    )
    .orderBy(desc(s.agentApproval.createdAt))
    .limit(1);
  const unanswered = asked?.status === "expired" ? asked.title.trim() : null;
  return [
    parent.branch && (parent.repositoryId ?? parent.repositoryUrl)
      ? `You continue an earlier session of yours on its branch, ${parent.branch}: your worktree starts from what it pushed.`
      : "You continue an earlier session of yours.",
    "",
    ...EARLIER_BEGINS,
    "Task:",
    ...(item ? [clip(item, CONTINUED_TASK)] : []),
    withFiles(clip(task.text, CONTINUED_TASK), task.links),
    "",
    "Your summary when it completed:",
    parent.resultSummary?.trim()
      ? clip(parent.resultSummary.trim(), CONTINUED_SUMMARY)
      : "(none)",
    ...(messages.length ? ["", "Its last messages:", ...messages] : []),
    ...(unanswered
      ? [
          "",
          "It ended before anyone answered what you asked:",
          clip(unanswered, CONTINUED_MESSAGE),
        ]
      : []),
    EARLIER_ENDS,
    ...(unanswered
      ? [
          "",
          `If the new task does not answer that question and you still need the answer, ask it again with ${agent.kind === "hosted" ? "ask_person" : "askPerson"}.`,
        ]
      : []),
  ].join("\n");
}

// What a server caller (the dispatcher's follow-up launcher) sets on a
// continuation besides the task; never a capability's input.
export type ContinuationOptions = {
  // A stable id: a second launch returns the session the first started.
  sessionId?: string;
  title?: string;
  // Told after the earlier session's quote.
  context?: string;
  startedByPolicy?: StartSessionInput["startedByPolicy"];
  // The channel the caller chose (the policy's reporting channel), instead
  // of the earlier session's thread.
  channel?: { channelId: string | null };
};

// Continues a completed session: a new session for the same agent, item,
// repository and branch, so its pushes land on the earlier session's pull
// request. A person's continuation's task is their new instruction; the
// dispatcher's follow-ups (claims/follow-up.ts) start the same way. This is
// the one way to start a session on an earlier session's branch. The
// earlier session is never reopened or changed, and at most one session
// continues it (a later one continues the newer session), so two runs never
// push to one branch. Authorized as starting a session with that agent on
// that item.
export async function continueSession(
  db: Database,
  actor: SessionActor,
  input: ContinueSessionInput,
  server: ContinuationOptions = {},
) {
  return writeAndPublish(db, input.organizationId, (tx, publish) =>
    continueSessionIn(tx, actor, input, publish, server),
  );
}

type ContinueSessionInput = {
  organizationId: string;
  sessionId: string;
  text: string;
  // Omitted: the model of the earlier session. Null: the agent's own.
  model?: ModelChoice | null;
  files?: string[];
  mutationId?: string;
} & CrewInput;

// In the caller's transaction, as `startSessionIn`.
export async function continueSessionIn(
  tx: Tx,
  actor: SessionActor,
  input: ContinueSessionInput,
  publish: (event: SessionThreadEvent) => void,
  server: ContinuationOptions = {},
) {
  const { organizationId } = input;
  await authorize(tx, actor.userId, organizationId, "factory");
  if (actor.agent?.sessionId)
    throw new DomainError(
      "forbidden",
      "An agent session cannot start other sessions. Ask the person who started it.",
      undefined,
      "agent_scope",
    );
  const parent = await lockSession(tx, organizationId, input.sessionId);
  if (!parent || !(await readsSession(tx, parent, actor.userId)))
    throw notFound();
  assertAgentProject(actor.agent, parent.projectId);
  const agent = await agentOf(tx, parent);
  await assertCanStart(
    tx,
    actor.userId,
    agent,
    input.model
      ? await resolveModel(tx, agent, actor.userId, input.model)
      : input.model === null
        ? null
        : parent.chosenModel,
  );
  const sessionId =
    server.sessionId ??
    (input.mutationId ? derivedId(input.mutationId) : crypto.randomUUID());
  // A retried continue returns the session it created.
  const [again] = await tx
    .select()
    .from(s.agentSession)
    .where(
      and(
        eq(s.agentSession.organizationId, organizationId),
        eq(s.agentSession.id, sessionId),
      ),
    );
  if (
    again?.parentSessionId === parent.id &&
    again.requestedById === actor.userId
  )
    return sessionEntity(again, []);
  if (
    parent.parentSessionId &&
    (parent.status === "failed" || parent.status === "canceled")
  )
    throw new DomainError(
      "conflict",
      parent.status === "failed"
        ? tr(
            "This continuation was failed. Retry it, or continue the earlier session with a new instruction.",
          )
        : tr(
            "This continuation was canceled. Retry it, or continue the earlier session with a new instruction.",
          ),
      undefined,
      "invalid_state",
    );
  requireStep(agentSession, parent.status, "continue");
  if (await continuationOf(tx, parent))
    throw new DomainError(
      "conflict",
      tr(
        "This session was already continued. Continue the newer session instead.",
      ),
      undefined,
      "already_continued",
    );
  // Its thread, when the person may post there: replies steer the live
  // session of a thread, so the conversation carries on in one place.
  let thread: { channelId: string; threadRootMessageId: string } | null = null;
  if (!server.channel && parent.channelId && parent.threadRootMessageId) {
    const access = await readChannelAccess(
      tx,
      organizationId,
      actor.userId,
      parent.channelId,
      false,
    ).catch(() => null);
    const [root] = access?.canPost
      ? await tx
          .select({ id: s.channelMessage.id })
          .from(s.channelMessage)
          .where(
            and(
              eq(s.channelMessage.organizationId, organizationId),
              eq(s.channelMessage.channelId, parent.channelId),
              eq(s.channelMessage.id, parent.threadRootMessageId),
            ),
          )
      : [];
    if (root)
      thread = {
        channelId: parent.channelId,
        threadRootMessageId: parent.threadRootMessageId,
      };
  }
  const session = await startSessionIn(
    tx,
    actor,
    {
      organizationId,
      agentId: parent.agentId,
      way: input.way ?? parent.way,
      crew: input.crew,
      model: input.model,
      files: input.files,
      prompt: input.text,
      title: server.title ?? parent.title,
      workItemId: parent.workItemId,
      repositoryUrl: parent.repositoryUrl,
      repositoryId: parent.repositoryId,
      baseBranch: parent.baseBranch,
      branch: parent.branch,
      channelId: server.channel
        ? server.channel.channelId
        : (thread?.channelId ?? null),
      threadRootMessageId: thread?.threadRootMessageId ?? null,
      maxAttempts: parent.maxAttempts,
      readOnly: parent.readOnly,
      context: [
        await continuedContext(tx, parent, agent),
        ...(server.context ? [server.context] : []),
      ].join("\n\n"),
      startedByPolicy: server.startedByPolicy ?? null,
      parentSessionId: parent.id,
      sessionId,
    },
    publish,
    {
      trustedChannel: Boolean(server.channel),
      projectId: parent.projectId,
      inheritedCrew: parent.crew,
      inheritedModel: parent.chosenModel,
      // The continuation quotes the earlier task and conversation, even
      // when that session never pushed or ran on a different machine.
      steeredBy: steeredBy(parent, parent.requestedById),
    },
  );
  // The earlier session's page links to it ("Continued by").
  await projectSession(tx, parent);
  return session;
}

// A person's answer to what the agent asked. Whoever may steer the session
// decides; an agent never answers.
export async function answerApproval(
  db: Database,
  actor: SessionActor,
  input: {
    organizationId: string;
    sessionId: string;
    approvalId: string;
    decision: "approve" | "deny" | "answer";
    note?: string | null;
  },
) {
  assertPerson(actor.agent, "answering an approval request");
  const note = present(input.note?.slice(0, 2000));
  return writeAndPublish(db, input.organizationId, async (tx, publish) => {
    const { session } = await steerable(
      tx,
      actor,
      input.organizationId,
      input.sessionId,
    );
    const [approval] = await tx
      .select()
      .from(s.agentApproval)
      .where(
        and(
          eq(s.agentApproval.sessionId, session.id),
          eq(s.agentApproval.id, input.approvalId),
          eq(s.agentApproval.organizationId, session.organizationId),
        ),
      )
      .for("update");
    if (!approval)
      throw new DomainError(
        "not_found",
        tr("This approval request does not exist."),
      );
    requireStep(agentApproval, approval.status, "answer");
    requireStep(agentSession, session.status, "answerApproval");
    const a = s.sessionAttempt;
    const [lost] =
      onMachine(session) && !session.runnerId
        ? await tx
            .select({ runnerId: a.runnerId })
            .from(a)
            .where(
              and(
                eq(a.organizationId, session.organizationId),
                eq(a.sessionId, session.id),
                eq(a.generation, session.generation),
                eq(a.state, "lost"),
              ),
            )
        : [];
    if (
      session.status === "queued" &&
      (!lost || approval.generation !== session.generation)
    )
      throw new DomainError(
        "conflict",
        tr("This request belongs to an earlier attempt."),
      );
    await requireOwnCredential(tx, session, actor.userId);
    // A permission is approved or denied; a question (a request that names
    // no action) is answered in words or denied, never approved.
    const permission = asksPermission(approval.detail);
    if (input.decision === "approve" && !permission)
      throw new DomainError(
        "validation",
        tr(
          "This request names no command or file, so there is nothing to approve. Answer it in words or deny it.",
        ),
      );
    if (input.decision === "answer" && permission)
      throw new DomainError(
        "validation",
        tr(
          "This request asks to run a command or use a tool: approve or deny it (a denial can carry a message).",
        ),
      );
    if (input.decision === "answer" && !note)
      throw new DomainError(
        "validation",
        tr("Write the answer for the agent."),
      );
    const status =
      input.decision === "approve"
        ? "approved"
        : input.decision === "answer"
          ? "answered"
          : "denied";
    await tx
      .update(s.agentApproval)
      .set({
        status,
        decidedById: actor.userId,
        decidedAt: new Date(),
        note,
        carried: session.parkedAt !== null && !lost,
      })
      .where(eq(s.agentApproval.id, approval.id));
    const name = await memberName(tx, actor.userId);
    const data = {
      requestId: approval.requestKey,
      ...(typeof approval.detail.memberId === "string" && {
        memberId: approval.detail.memberId,
      }),
      approvalId: approval.id,
      title: approval.title,
      decision: input.decision,
      note,
      byId: actor.userId,
      byName: name,
    };
    const added = await addInput(
      tx,
      session,
      "approval_answer",
      data,
      actor.userId,
    );
    const inputSequence = await deliverHeld(tx, session, added);
    const resume =
      session.status === "waiting" && !(await pendingApprovals(tx, session));
    if (resume) requireStep(agentSession, session.status, "resume");
    const next = resume ? await answered(tx, session) : {};
    if (lost && next.status === "queued")
      next.waitingFor = {
        on: "node",
        text: tr("Waiting for a machine to resume the session."),
        runnerId: lost.runnerId,
        at: new Date().toISOString(),
        until: null,
      };
    const eventSequence = await appendEvents(tx, session, [
      {
        type: "approval_answer",
        data: permission ? data : { ...data, question: true },
        memberId:
          typeof approval.detail.memberId === "string"
            ? approval.detail.memberId
            : undefined,
      },
      ...(lost && permission && input.decision === "approve"
        ? [
            {
              type: "status" as const,
              data: {
                phase: "approval",
                message: tr(
                  "The machine is away. If another attempt starts, the agent must ask again for permission.",
                ),
              },
            },
          ]
        : []),
      ...(next.status
        ? [
            {
              type: "status" as const,
              data: { phase: next.status, status: next.status },
            },
          ]
        : []),
    ]);
    const row = await updateSession(tx, session, {
      inputSequence,
      eventSequence,
      steeredBy: steeredBy(session, actor.userId),
      ...next,
    });
    await projectSession(tx, row);
    publish(threadEvent(row, "approval_answered", approval.id));
    return sessionEntity(row, []);
  });
}

// ---------------------------------------------------------- agent asks

// A runner agent asks a person through its session token (askPerson): the
// same request a harness raises, so it has the same notification, Waiting on
// you row, card and answer. It names no action, so it is a question: a
// person answers it in words or denies it, never approves it. The session
// waits until then; the runner hands the answer to the agent as its next
// message (docs/internals/factory.md#approval-requests). A hosted agent asks
// with its own ask_person instead.
export async function askPerson(
  db: Database,
  actor: SessionActor,
  input: { organizationId: string; question: string; why?: string },
) {
  const caller = actor.agent;
  if (!caller?.sessionId)
    throw new DomainError(
      "forbidden",
      "askPerson works only inside an agent session, with its session token. Outside one, ask the person you work for directly.",
      undefined,
      "agent_scope",
    );
  const sessionId = caller.sessionId;
  return writeAndPublish(db, input.organizationId, async (tx, publish) => {
    await authorize(tx, actor.userId, input.organizationId);
    const session = await lockSession(tx, input.organizationId, sessionId);
    if (session?.agentId !== caller.id) throw notFound();
    const agent = await agentOf(tx, session);
    if (agent.kind !== "runner")
      throw new DomainError(
        "validation",
        `${agent.name} works in Lictory: ask with ask_person.`,
      );
    requireStep(agentSession, session.status, "wait");
    if (session.taskWait)
      throw new DomainError(
        "conflict",
        "End your turn to wait for your tasks.",
      );
    const [open] = await tx
      .select({ title: s.agentApproval.title })
      .from(s.agentApproval)
      .where(
        and(
          eq(s.agentApproval.sessionId, session.id),
          eq(s.agentApproval.status, "pending"),
        ),
      )
      .limit(1);
    if (open)
      throw new DomainError(
        "conflict",
        `This session already waits on “${open.title}”. End your turn: the answer arrives as your next message.`,
      );
    const id = crypto.randomUUID();
    const requestKey = `question:${id}`;
    const why = present(input.why);
    await tx.insert(s.agentApproval).values({
      id,
      organizationId: session.organizationId,
      sessionId: session.id,
      requestKey,
      title: input.question,
      detail: boundEvent({ tool: null, input: null, reason: why }),
    });
    const eventSequence = await appendEvents(tx, session, [
      {
        type: "approval_request",
        data: {
          requestId: requestKey,
          title: input.question,
          ...(why ? { reason: why } : {}),
          approvalId: id,
        },
      },
      ...(session.status === "waiting"
        ? []
        : [
            {
              type: "status" as const,
              data: { phase: "waiting", status: "waiting" },
            },
          ]),
    ]);
    const row = await updateSession(tx, session, {
      eventSequence,
      status: "waiting",
    });
    await projectSession(tx, row);
    await notifyAsked(tx, row, [id]);
    publish(threadEvent(row, "approval_requested", id));
    return { approvalId: id, status: row.status };
  });
}

// --------------------------------------------------------------- queries

export async function readable(
  db: Database,
  actor: SessionActor,
  organizationId: string,
  sessionId: string,
) {
  await authorize(db, actor.userId, organizationId, "factory");
  const [session] = await db
    .select()
    .from(s.agentSession)
    .where(
      and(
        eq(s.agentSession.organizationId, organizationId),
        eq(s.agentSession.id, sessionId),
        sessionReadable(actor.userId),
      ),
    );
  if (!session) throw notFound();
  assertAgentProject(actor.agent, session.projectId);
  return session;
}

export async function getSession(
  db: Database,
  actor: SessionActor,
  input: {
    organizationId: string;
    sessionId: string;
    events?: number;
    memberId?: string;
  },
) {
  const session = await readable(
    db,
    actor,
    input.organizationId,
    input.sessionId,
  );
  const approvals = await db
    .select()
    .from(s.agentApproval)
    .where(eq(s.agentApproval.sessionId, session.id));
  const events = await latestEvents(db, session, {
    memberId: input.memberId,
    limit: Math.min(input.events ?? 50, 200),
  });
  return {
    members: (
      await db
        .select()
        .from(s.sessionMember)
        .where(
          and(
            eq(s.sessionMember.organizationId, session.organizationId),
            eq(s.sessionMember.sessionId, session.id),
            eq(s.sessionMember.generation, session.generation),
          ),
        )
    ).map(memberEntity),
    session: {
      ...sessionEntity(session, approvals, await continuationOf(db, session)),
      // All of it: whoever starts it again must not lose the end.
      prompt: session.prompt,
    },
    events: events.map((e) => ({
      sequence: e.sequence,
      memberId: e.memberId,
      type: e.type,
      data: e.data,
      at: e.createdAt.toISOString(),
    })),
  };
}

export async function sessionEvents(
  db: Database,
  actor: SessionActor,
  input: {
    organizationId: string;
    sessionId: string;
    before?: number;
    memberId?: string;
    limit?: number;
  },
) {
  const session = await readable(
    db,
    actor,
    input.organizationId,
    input.sessionId,
  );
  const events = await latestEvents(db, session, {
    memberId: input.memberId,
    limit: Math.min(input.limit ?? 100, 500),
    before: input.before,
  });
  return events.map((e) => ({
    sequence: e.sequence,
    memberId: e.memberId,
    type: e.type,
    data: e.data,
    at: e.createdAt.toISOString(),
  }));
}

export async function listSessions(
  db: Database,
  actor: SessionActor,
  input: {
    organizationId: string;
    status?: SessionStatus[];
    agentId?: string;
    workItemId?: string;
    limit?: number;
  },
) {
  await authorize(db, actor.userId, input.organizationId);
  const rows = await db
    .select()
    .from(s.agentSession)
    .where(
      and(
        eq(s.agentSession.organizationId, input.organizationId),
        sessionReadable(actor.userId),
        input.status?.length
          ? inArray(s.agentSession.status, input.status)
          : undefined,
        input.agentId ? eq(s.agentSession.agentId, input.agentId) : undefined,
        input.workItemId
          ? eq(s.agentSession.workItemId, input.workItemId)
          : undefined,
        // A project-limited agent sees sessions of its projects only.
        actor.agent?.projectIds
          ? inArray(s.agentSession.projectId, [...actor.agent.projectIds])
          : undefined,
      ),
    )
    .orderBy(desc(s.agentSession.updatedAt))
    .limit(Math.min(input.limit ?? 50, 200));
  const continued = await continuationsOf(
    db,
    input.organizationId,
    rows.filter((row) => row.status === "completed").map((row) => row.id),
  );
  return rows.map((row) =>
    sessionEntity(row, [], continued.get(row.id) ?? null),
  );
}

// ----------------------------------------------------------- runner side

const leaseLost = () =>
  new DomainError(
    "conflict",
    "This worker no longer holds the session’s lease.",
    undefined,
    "lease_lost",
  );

// A hosted worker can retry a committed completion, but cannot reclaim an
// expired lease between expiry and the recovery job.
async function leased(
  tx: Tx,
  runner: RunnerRow,
  sessionId: string,
  leaseToken: string,
  now: Date,
  receipt?: string,
) {
  const session = await lockSession(tx, runner.organizationId, sessionId);
  if (
    receipt &&
    session?.runnerId === runner.id &&
    session.completionReceipt === receipt
  )
    return session;
  if (
    session?.runnerId !== runner.id ||
    session.leaseToken !== leaseToken ||
    !session.leaseExpiresAt ||
    session.leaseExpiresAt <= now ||
    !ACTIVE.includes(session.status)
  )
    throw leaseLost();
  const leaseExpiresAt = new Date(now.getTime() + LEASE_SECONDS * 1000);
  await tx
    .update(s.agentSession)
    .set({ leaseExpiresAt })
    .where(eq(s.agentSession.id, session.id));
  return { ...session, leaseExpiresAt };
}

// The repository a queued session goes to, or why its project may not use it
// (its link was removed since).
export async function assignedRepository(
  tx: Tx,
  session: Parameters<typeof sessionRepositoryAddress>[1],
) {
  try {
    return { url: await sessionRepositoryAddress(tx, session), refused: null };
  } catch (error) {
    if (!(error instanceof DomainError)) throw error;
    return { url: null, refused: error.message };
  }
}

// Whether the agent of a queued session can still act. Without its owner it
// never can: the session fails rather than being tried forever.
export async function ownerRemains(
  tx: Tx,
  session: SessionRow,
  agent: typeof s.agent.$inferSelect,
  publish: (event: SessionThreadEvent) => void,
  now = new Date(),
) {
  const owner = await authorize(tx, agent.ownerId, agent.organizationId).catch(
    () => null,
  );
  const [reads] = owner
    ? await projectReaders(tx, agent.organizationId, session.projectId, [
        agent.ownerId,
      ])
    : [];
  if (reads) return true;
  if (onMachine(session)) await expireApprovals(tx, session.id);
  const error = [
    await unfinishedTasks(tx, session),
    owner
      ? tr("{agent}'s owner is no longer a member of the project.", {
          agent: agent.name,
        })
      : tr("{agent}'s owner is no longer a member of the organization.", {
          agent: agent.name,
        }),
  ]
    .filter(Boolean)
    .join("\n\n");
  const eventSequence = await appendEvents(tx, session, [
    { type: "error", data: { message: error } },
  ]);
  const row = await updateSession(
    tx,
    session,
    { status: "failed", error, eventSequence, completedAt: now },
    now,
  );
  await projectSession(tx, row);
  publish(threadEvent(row, "status"));
  return false;
}

// The one credential of Lictory's the agent has: it acts for the agent
// within its scopes, for this run of the session only.
export async function issueSessionToken(
  tx: Tx,
  session: SessionRow,
  agent: typeof s.agent.$inferSelect,
  now = new Date(),
) {
  await revokeSessionTokens(tx, session.id);
  const secret = `lct_${randomBytes(32).toString("base64url")}`;
  const [token] = await tx
    .insert(s.accessToken)
    .values({
      userId: agent.ownerId,
      name: agent.name,
      scope: agent.access,
      prefix: secret.slice(0, 10),
      tokenHash: createHash("sha256").update(secret).digest("hex"),
      agentId: agent.id,
      agentSessionId: session.id,
      expiresAt: new Date(now.getTime() + SESSION_TOKEN_MS),
    })
    .returning({ id: s.accessToken.id });
  return { id: token!.id, secret };
}

// Claims the oldest queued session this runner may run, or null.
export async function claimHostedSession(
  db: Database,
  authenticated: RunnerRow,
  now = new Date(),
) {
  await recoverExpiredSessions(db, {
    now,
    organizationId: authenticated.organizationId,
  });
  for (let attempt = 0; attempt < 5; attempt++) {
    const outcome = await writeAndPublish(
      db,
      authenticated.organizationId,
      async (tx, publish) => {
        // Workers in separate processes share the organization’s slot limit.
        const [runner] = await tx
          .select()
          .from(s.runner)
          .where(
            and(
              eq(s.runner.organizationId, authenticated.organizationId),
              eq(s.runner.id, authenticated.id),
              eq(s.runner.hosted, true),
              isNull(s.runner.revokedAt),
            ),
          )
          .for("no key update");
        if (!runner)
          throw new DomainError(
            "forbidden",
            "The hosted worker is unavailable.",
            undefined,
            "revoked",
          );
        const [busy] = await tx
          .select({ count: sql<number>`count(*)::int` })
          .from(s.agentSession)
          .where(
            and(
              eq(s.agentSession.organizationId, runner.organizationId),
              eq(s.agentSession.runnerId, runner.id),
              inArray(s.agentSession.status, [...SLOT_STATUSES]),
            ),
          );
        // Waiting sessions keep their lease without taking a slot.
        const full = (busy?.count ?? 0) >= runner.maxSessions;
        if (full) return { done: true as const };
        const claimable = and(
          eq(s.agentSession.organizationId, runner.organizationId),
          eq(s.agentSession.status, "queued"),
          agentsMayWork(runner.organizationId),
          eq(s.agentSession.generation, 0),
          eq(s.agentSession.way, "solo"),
          eq(s.agent.kind, "hosted"),
          isNull(s.agent.archivedAt),
        );
        const [candidate] = await tx
          .select({ session: s.agentSession, agent: s.agent })
          .from(s.agentSession)
          .innerJoin(s.agent, eq(s.agent.id, s.agentSession.agentId))
          .where(claimable)
          .orderBy(asc(s.agentSession.createdAt))
          .limit(1)
          .for("update", { of: s.agentSession, skipLocked: true });
        if (!candidate) return { done: true as const };
        const { session, agent } = candidate;
        requireStep(agentSession, session.status, "assign");
        if (!(await ownerRemains(tx, session, agent, publish, now)))
          return { done: false as const };
        const leaseToken = randomBytes(24).toString("base64url");
        const leaseExpiresAt = new Date(now.getTime() + LEASE_SECONDS * 1000);
        const token = await issueSessionToken(tx, session, agent, now);
        const attemptNumber = session.attempts + 1;
        const eventSequence = await appendEvents(tx, session, [
          {
            type: "status",
            data: {
              phase: "assigned",
              status: "assigned",
              message:
                attemptNumber > 1
                  ? tr(
                      "{machine} claimed the session (attempt {attempt} of {total}).",
                      {
                        machine: runner.name,
                        attempt: attemptNumber,
                        total: session.maxAttempts,
                      },
                    )
                  : tr("{machine} claimed the session.", {
                      machine: runner.name,
                    }),
              runnerId: runner.id,
              runnerName: runner.name,
              attempt: attemptNumber,
            },
          },
        ]);
        const row = await updateSession(
          tx,
          session,
          {
            status: "assigned",
            runnerId: runner.id,
            attempts: attemptNumber,
            headSha: null,
            completionReceipt: null,
            leaseToken,
            leaseExpiresAt,
            runnerSequence: 0,
            eventSequence,
            accessTokenId: token.id,
            assignedAt: now,
            error: null,
          },
          now,
        );
        await projectSession(tx, row);
        publish(threadEvent(row, "status"));
        return {
          done: true as const,
          assignment: { runner, session: row, leaseToken },
        };
      },
    );
    if (outcome.done)
      return "assignment" in outcome ? (outcome.assignment ?? null) : null;
  }
  return null;
}

export async function startHostedRun(
  db: Database,
  runner: RunnerRow,
  sessionId: string,
  leaseToken: string,
  now = new Date(),
) {
  return writeAndPublish(db, runner.organizationId, async (tx, publish) => {
    const session = await leased(tx, runner, sessionId, leaseToken, now);
    requireStep(agentSession, session.status, "start");
    if (session.status !== "assigned") return { status: session.status };
    const eventSequence = await appendEvents(tx, session, [
      { type: "status", data: { phase: "running", status: "running" } },
    ]);
    const row = await updateSession(
      tx,
      session,
      {
        status: "running",
        startedAt: now,
        eventSequence,
      },
      now,
    );
    await projectSession(tx, row);
    publish(threadEvent(row, "status"));
    return { status: row.status };
  });
}

class SequenceGap extends DomainError {
  constructor(readonly acked: number) {
    super(
      "conflict",
      `Events must continue after sequence ${acked}. Resend from there.`,
      undefined,
      "sequence_gap",
    );
  }
}

// The agent's answers to people reach the session's thread: the first
// message after a person's steering message (the full log stays in the
// Factory). Everything else (progress, tool calls) stays in the log. Returns
// the sequences these events will have there.
export async function threadReplies(
  tx: Tx,
  session: SessionRow,
  stored: readonly { type: string }[],
) {
  if (!session.channelId || !stored.some((e) => e.type === "message"))
    return [];
  const [last] = await tx
    .select({
      type: s.agentSessionEvent.type,
      sequence: s.agentSessionEvent.sequence,
    })
    .from(s.agentSessionEvent)
    .where(
      and(
        eq(s.agentSessionEvent.sessionId, session.id),
        inArray(s.agentSessionEvent.type, ["message", "user_message"]),
      ),
    )
    .orderBy(desc(s.agentSessionEvent.sequence))
    .limit(1);
  // The task is the session's first event (a person's message or the
  // policy's context); the session card already answers it, so only a
  // later steering message awaits an answer.
  const first =
    last?.type === "user_message" && last.sequence > 1
      ? stored.findIndex((e) => e.type === "message")
      : -1;
  return first < 0 ? [] : [session.eventSequence + 1 + first];
}

// Stores a batch from the hosted worker. Idempotent by sequence.
// events at or below the stored one are already in the log and skipped.
export async function appendHostedEvents(
  db: Database,
  runner: RunnerRow,
  sessionId: string,
  leaseToken: string,
  rawEvents: unknown[],
  now = new Date(),
) {
  if (rawEvents.length > limits.batchEvents)
    throw new DomainError(
      "validation",
      `Send at most ${limits.batchEvents} events per batch.`,
    );
  const events = rawEvents
    .map((raw) => hostedEventSchema.parse(raw) as HostedEvent)
    .sort((a, b) => a.seq - b.seq);
  return writeAndPublish(db, runner.organizationId, async (tx, publish) => {
    const session = await leased(tx, runner, sessionId, leaseToken, now);
    const fresh = events.filter((e) => e.seq > session.runnerSequence);
    if (!fresh.length)
      return { acked: session.runnerSequence, status: session.status };
    let expected = session.runnerSequence + 1;
    for (const event of fresh) {
      if (event.seq !== expected) throw new SequenceGap(session.runnerSequence);
      expected++;
    }
    let status = session.status;
    // A wait for the next message began in this batch (and is still on).
    let startedWait = false;
    const approvals: string[] = [];
    // Each request's place in the log, so the thread hears it in order.
    const asks: { id: string; index: number }[] = [];
    const stored: { type: HostedEvent["type"]; data: unknown; at?: Date }[] =
      [];
    for (const event of fresh) {
      const at = event.at ? new Date(event.at) : now;
      // A runner clock far off is not trusted for ordering in the log.
      const when =
        Math.abs(at.getTime() - now.getTime()) < 10 * 60_000 ? at : now;
      if (event.type === "approval_request") {
        const data = event.data as {
          requestId: string;
          title: string;
          tool?: string;
          input?: unknown;
          reason?: string;
        };
        const id = crypto.randomUUID();
        const [inserted] = await tx
          .insert(s.agentApproval)
          .values({
            id,
            organizationId: session.organizationId,
            sessionId: session.id,
            requestKey: data.requestId,
            title: data.title,
            detail: boundEvent({
              runnerAttempt: session.attempts,
              tool: data.tool ?? null,
              input: data.input ?? null,
              reason: data.reason ?? null,
            }),
          })
          .onConflictDoNothing()
          .returning({ id: s.agentApproval.id });
        if (inserted) {
          approvals.push(inserted.id);
          asks.push({ id: inserted.id, index: stored.length });
          stored.push({
            type: event.type,
            data: { ...data, approvalId: inserted.id },
            at: when,
          });
          if (status === "assigned" || status === "running") status = "waiting";
          continue;
        }
      }
      // The harness waits on a person's next message, or works again.
      if (event.type === "status") {
        const { phase } = event.data;
        if (
          phase === hostedPhases.awaitingMessage &&
          (status === "assigned" || status === "running")
        ) {
          status = "waiting";
          startedWait = true;
        } else if (
          phase === hostedPhases.working &&
          status === "waiting" &&
          !(await pendingApprovals(tx, session))
        ) {
          status = "running";
          startedWait = false;
        }
      }
      stored.push({ type: event.type, data: event.data, at: when });
    }
    // An approval request before the runner said it started still counts as
    // working: assigned → running → waiting.
    if (status === "waiting" && session.status !== "waiting") {
      if (session.status === "assigned")
        requireStep(agentSession, session.status, "start");
      else requireStep(agentSession, session.status, "wait");
    }
    if (status === "running" && session.status === "waiting")
      requireStep(agentSession, session.status, "resume");
    const replies = await threadReplies(tx, session, stored);
    const eventSequence = await appendEvents(tx, session, [
      ...stored,
      ...(status !== session.status
        ? [{ type: "status" as const, data: { phase: status, status } }]
        : []),
    ]);
    const row = await updateSession(
      tx,
      session,
      {
        runnerSequence: fresh.at(-1)!.seq,
        eventSequence,
        status,
        ...(status !== session.status && session.status === "assigned"
          ? { startedAt: now }
          : {}),
      },
      now,
    );
    await projectSession(tx, row);
    if (approvals.length) await notifyAsked(tx, row, approvals);
    // Waiting on a message (or working again) changes the card and the claim.
    if (!approvals.length && row.status !== session.status)
      publish(threadEvent(row, "status"));
    // Waiting for its requester's next message asks them once per wait (an
    // approval request asks for itself, above). A batch can answer one wait
    // and start the next (working, a reply, waiting again).
    if (!approvals.length && row.status === "waiting" && startedWait) {
      const agent = await agentOf(tx, row);
      await queueNotifications(tx, row.organizationId, [
        {
          userIds: [row.requestedById],
          kind: "agent_session_waiting",
          actorId: null,
          detail: {
            sessionId: row.id,
            sessionTitle: row.title,
            agentId: agent.id,
            agentName: agent.name,
          },
          dedupeKey: `agent-session-waiting:${row.id}:${row.eventSequence}`,
        },
      ]);
    }
    // The thread hears the agent's answers and its requests in the order it
    // said them (an answer to a steer, then the request that followed), so
    // the conversation reads in order; events publish one after the other.
    const said = [
      ...asks.map(({ id, index }) => ({
        sequence: session.eventSequence + 1 + index,
        event: threadEvent(row, "approval_requested", id),
      })),
      ...replies.map((sequence) => ({
        sequence,
        event: {
          ...threadEvent(row, "agent_message"),
          eventSequence: sequence,
        },
      })),
    ].sort((a, b) => a.sequence - b.sequence);
    for (const { event } of said) publish(event);
    return { acked: row.runnerSequence, status: row.status };
  });
}

// The distinct files a session's log says it changed; null for none.
export async function changedFileCount(tx: Tx, sessionId: string) {
  const rows = await tx
    .select({ data: s.agentSessionEvent.data })
    .from(s.agentSessionEvent)
    .where(
      and(
        eq(s.agentSessionEvent.sessionId, sessionId),
        eq(s.agentSessionEvent.type, "file_change"),
      ),
    );
  const paths = new Set<string>();
  for (const { data } of rows) {
    const changes = (data as { changes?: unknown } | null)?.changes;
    if (!Array.isArray(changes)) continue;
    for (const change of changes as { path?: unknown }[])
      if (typeof change?.path === "string") paths.add(change.path);
  }
  return paths.size || null;
}

export async function completeHostedRun(
  db: Database,
  runner: RunnerRow,
  sessionId: string,
  body: {
    leaseToken: string;
    outcome: "completed" | "failed";
    summary?: string;
    error?: string;
    lastSeq: number;
  },
  now = new Date(),
) {
  // Bind a replay to the exact attempt and payload. Never keep a live
  // lease or expose the receipt in the synchronized session.
  const receipt = createHash("sha256")
    .update(
      JSON.stringify([
        runner.id,
        sessionId,
        body.leaseToken,
        body.outcome,
        body.lastSeq,
        body.summary,
        body.error,

        null,
      ]),
    )
    .digest("hex");

  return writeAndPublish(db, runner.organizationId, async (tx, publish) => {
    const session = await leased(
      tx,
      runner,
      sessionId,
      body.leaseToken,
      now,
      receipt,
    );
    if (session.completionReceipt === receipt)
      return sessionEntity(session, []);
    if (body.lastSeq !== session.runnerSequence)
      throw new SequenceGap(session.runnerSequence);
    requireStep(agentSession, session.status, "finish");
    const summary =
      body.summary?.slice(0, limits.text) ?? session.resultSummary;
    const error =
      body.outcome === "failed"
        ? (body.error?.slice(0, 4000) ?? tr("The agent stopped with an error."))
        : null;
    const eventSequence = await appendEvents(tx, session, [
      ...(body.summary && body.summary !== session.resultSummary
        ? [{ type: "summary" as const, data: { text: body.summary } }]
        : []),
      {
        type: "status",
        data: {
          phase: body.outcome,
          status: body.outcome,
          ...(error ? { message: error } : {}),
        },
      },
    ]);
    await endRun(tx, session);
    const row = await updateSession(
      tx,
      session,
      {
        status: body.outcome,
        resultSummary: summary,
        error,
        completionReceipt: receipt,
        eventSequence,
        leaseToken: null,
        leaseExpiresAt: null,
        completedAt: now,
      },
      now,
    );
    await projectSession(tx, row);
    await notifyFinished(tx, row);
    publish(threadEvent(row, "status"));
    return sessionEntity(row, []);
  });
}

export async function publishBranch(
  db: Database,
  organizationId: string,
  sessionId: string,
  now: Date,
) {
  const t = s.agentSession;
  const scope = and(eq(t.organizationId, organizationId), eq(t.id, sessionId));
  const until = new Date(now.getTime() + 60_000);
  const [claim] = await factoryWrite(db, organizationId, (tx) =>
    tx
      .update(t)
      .set({ publicationDueAt: until })
      .where(and(scope, lte(t.publicationDueAt, now)))
      .returning({ completion: t.pendingPublication }),
  );
  if (!claim?.completion) return;
  const completion = claim.completion;
  if (!(await sessionPushed(completion))) {
    await publicationFailed(db, completion, until, now);
    return;
  }
  await factoryWrite(db, organizationId, (tx) =>
    tx
      .update(t)
      .set({ publicationDueAt: null, pendingPublication: null })
      .where(and(scope, eq(t.publicationDueAt, until))),
  );
}

// The pull request could not be opened: tried again after 1, 2, 4… minutes,
// at most every hour. The session says so once it has failed a few times.
const PUBLICATION_FAILURES_SAID = 4;
async function publicationFailed(
  db: Database,
  completion: SessionCompletion & { failures?: number },
  lease: Date,
  now: Date,
) {
  const failures = (completion.failures ?? 0) + 1;
  await factoryWrite(db, completion.organizationId, async (tx) => {
    const session = await lockSession(
      tx,
      completion.organizationId,
      completion.sessionId,
    );
    if (session?.publicationDueAt?.getTime() !== lease.getTime()) return;
    await tx
      .update(s.agentSession)
      .set({
        pendingPublication: { ...completion, failures },
        publicationDueAt: new Date(
          now.getTime() + Math.min(2 ** (failures - 1), 60) * 60_000,
        ),
      })
      .where(eq(s.agentSession.id, session.id));
    if (failures !== PUBLICATION_FAILURES_SAID) return;
    const eventSequence = await appendEvents(tx, session, [
      {
        type: "error",
        data: {
          message: tr(
            "The branch {branch} is pushed, but Lictory could not open its pull request {failures} times. It keeps trying; check the code connection in the organization's settings.",
            { branch: completion.branch, failures },
          ),
          retryable: true,
        },
      },
    ]);
    await projectSession(
      tx,
      await updateSession(tx, session, { eventSequence }),
    );
  });
}

// Only routing keys cross the worker's global due scan. Payloads are
// claimed and cleared under the organization's lock, outside Code's work.
export async function publishPendingBranches(
  db: Database,
  limit: number,
  signal?: AbortSignal,
  now = new Date(),
) {
  const t = s.agentSession;
  const due = await db
    .select({ id: t.id, organizationId: t.organizationId })
    .from(t)
    .where(lte(t.publicationDueAt, now))
    .orderBy(asc(t.publicationDueAt))
    .limit(limit);
  for (const row of due) {
    if (signal?.aborted) break;
    await publishBranch(db, row.organizationId, row.id, now);
  }
  return due.length;
}

// The Code module chose the repository a session works in (its workspace
// resolver): recorded on the session so its pull request opens there, and
// kept once set.
export async function recordSessionRepository(
  db: Database,
  organizationId: string,
  sessionId: string,
  repositoryId: string,
) {
  await factoryWrite(db, organizationId, async (tx) => {
    const session = await lockSession(tx, organizationId, sessionId);
    if (!session || session.repositoryId === repositoryId) return;
    if (session.repositoryId) return;
    const row = await updateSession(tx, session, { repositoryId });
    await projectSession(tx, row);
  });
}

// Lictory could not open the pull request a completed session's branch
// should become (the owner lost access to the project's code, the
// repository stopped serving it): the session's log and thread say why, once
// per attempt. The branch stays pushed.
export async function recordSessionPullRequestRefused(
  db: Database,
  organizationId: string,
  sessionId: string,
  reason: string,
) {
  const event = await factoryWrite(db, organizationId, async (tx) => {
    const session = await lockSession(tx, organizationId, sessionId);
    if (!session) return null;
    const key = `pull-request-refused:${session.attempts}`;
    const [seen] = await tx
      .select({ sequence: s.agentSessionEvent.sequence })
      .from(s.agentSessionEvent)
      .where(
        and(
          eq(s.agentSessionEvent.sessionId, session.id),
          eq(s.agentSessionEvent.type, "error"),
          sql`${s.agentSessionEvent.data}->>'key' = ${key}`,
        ),
      );
    if (seen) return null;
    const message = tr(
      "Lictory could not open a pull request for {branch}: {reason} The branch is pushed; open the pull request on the code host, or fix access and retry the session.",
      { branch: session.branch ?? tr("the session's branch"), reason },
    );
    const sequence = await appendEvents(tx, session, [
      { type: "error", data: { message, key } },
    ]);
    const row = await updateSession(tx, session, {
      eventSequence: sequence,
    });
    await projectSession(tx, row);
    return { ...threadEvent(row, "pull_request_refused"), reason: message };
  });
  if (event) await publishSessionEvent(event);
}

// A continuation pushed to the branch whose open pull request an earlier
// session of its chain opened (Code opened none): its page shows that pull
// request too. Kept once set, like an opened one.
export async function recordContinuedPullRequest(
  db: Database,
  organizationId: string,
  sessionId: string,
  pullRequest: {
    id: string;
    number: number;
    title: string;
    url: string;
    agentSessionId: string | null;
  },
) {
  await factoryWrite(db, organizationId, async (tx) => {
    const session = await lockSession(tx, organizationId, sessionId);
    if (!session || session.pullRequestId || !pullRequest.agentSessionId)
      return;
    let earlier = session.parentSessionId;
    for (
      let depth = 0;
      depth < 50 && earlier && earlier !== pullRequest.agentSessionId;
      depth++
    ) {
      const [row] = await tx
        .select({ parent: s.agentSession.parentSessionId })
        .from(s.agentSession)
        .where(
          and(
            eq(s.agentSession.organizationId, organizationId),
            eq(s.agentSession.id, earlier),
          ),
        );
      earlier = row?.parent ?? null;
    }
    if (!earlier) return;
    const eventSequence = await appendEvents(tx, session, [
      {
        type: "status",
        data: {
          phase: "pull_request",
          status: session.status,
          message: tr("Pushed to pull request #{number}: {title}", {
            number: pullRequest.number,
            title: pullRequest.title,
          }),
          url: pullRequest.url,
          pullRequestId: pullRequest.id,
        },
      },
    ]);
    const row = await updateSession(tx, session, {
      pullRequestId: pullRequest.id,
      pullRequestUrl: pullRequest.url,
      eventSequence,
    });
    await projectSession(tx, row);
  });
}

// After the pull request was recorded: the session's thread shows it (its
// card and the agent's message).
export async function publishSessionPullRequest(
  db: Database,
  organizationId: string,
  sessionId: string,
  pullRequest: { number: number; title: string; url: string },
) {
  const [row] = await db
    .select()
    .from(s.agentSession)
    .where(
      and(
        eq(s.agentSession.organizationId, organizationId),
        eq(s.agentSession.id, sessionId),
      ),
    );
  if (!row?.pullRequestId) return;
  await publishSessionEvent({
    ...threadEvent(row, "pull_request"),
    pullRequest,
  });
}

// The code pull request the session's branch became (Code's outbox, in its
// transaction: it holds the organization lock exclusively, so no Factory
// writer runs). The session's projection shows it; the first one stays.
export async function recordSessionPullRequest(
  tx: Tx,
  input: {
    organizationId: string;
    sessionId: string;
    pullRequestId: string;
    url: string;
    title: string;
    number: number;
  },
) {
  const session = await lockSession(tx, input.organizationId, input.sessionId);
  if (!session || session.pullRequestId) return null;
  const [continued] = session.parentSessionId
    ? await tx
        .select({ pullRequestId: s.agentSession.pullRequestId })
        .from(s.agentSession)
        .where(
          and(
            eq(s.agentSession.organizationId, input.organizationId),
            eq(s.agentSession.id, session.parentSessionId),
          ),
        )
    : [];
  const { number, title } = input;
  const eventSequence = await appendEvents(tx, session, [
    {
      type: "status",
      data: {
        phase: "pull_request",
        status: session.status,
        message:
          continued?.pullRequestId === input.pullRequestId
            ? tr("Updated pull request #{number}: {title}", { number, title })
            : tr("Opened pull request #{number}: {title}", { number, title }),
        url: input.url,
        pullRequestId: input.pullRequestId,
      },
    },
  ]);
  const row = await updateSession(tx, session, {
    pullRequestId: input.pullRequestId,
    pullRequestUrl: input.url,
    eventSequence,
  });
  await projectSession(tx, row);
  return threadEvent(row, "pull_request");
}

// --------------------------------------------------------------- recovery

// Hosted sessions whose worker stopped renewing the lease return to the queue, or
// fail once their attempts are used up. Safe to run concurrently (rows are claimed with SKIP
// LOCKED) and bounded per call.
export async function recoverExpiredSessions(
  db: Database,
  options: { now?: Date; organizationId?: string; limit?: number } = {},
) {
  const now = options.now ?? new Date();
  const outcome = { requeued: 0, failed: 0 };
  const candidates = await db
    .select({
      id: s.agentSession.id,
      organizationId: s.agentSession.organizationId,
    })
    .from(s.agentSession)
    .where(
      and(
        inArray(s.agentSession.status, ACTIVE),
        eq(s.agentSession.generation, 0),
        lt(s.agentSession.leaseExpiresAt, now),
        options.organizationId
          ? eq(s.agentSession.organizationId, options.organizationId)
          : undefined,
      ),
    )
    .limit(options.limit ?? 20);
  for (const candidate of candidates) {
    await writeAndPublish(db, candidate.organizationId, async (tx, publish) => {
      const [session] = await tx
        .select()
        .from(s.agentSession)
        .where(
          and(
            eq(s.agentSession.organizationId, candidate.organizationId),
            eq(s.agentSession.id, candidate.id),
            inArray(s.agentSession.status, ACTIVE),
            eq(s.agentSession.generation, 0),
            lt(s.agentSession.leaseExpiresAt, now),
          ),
        )
        .for("update", { skipLocked: true });
      if (!session) return;
      requireStep(agentSession, session.status, "requeue");
      const exhausted = session.attempts >= session.maxAttempts;
      const message = exhausted
        ? tr(
            "Lictory's worker stopped {count} times while running this session; it failed. Retry it.",
            { count: session.attempts },
          )
        : tr(
            "Lictory's worker stopped while running this session; it continues from its log (attempt {attempt} of {total} used).",
            { attempt: session.attempts, total: session.maxAttempts },
          );
      const eventSequence = await appendEvents(tx, session, [
        {
          type: "status",
          data: {
            phase: exhausted ? "failed" : "requeued",
            status: exhausted ? "failed" : "queued",
            message,
          },
        },
      ]);
      await endRun(tx, session);
      const row = await updateSession(
        tx,
        session,
        {
          status: exhausted ? "failed" : "queued",
          runnerId: exhausted ? session.runnerId : null,
          leaseToken: null,
          leaseExpiresAt: null,
          runnerSequence: 0,
          eventSequence,
          error: exhausted ? message : null,
          ...(exhausted
            ? { completedAt: now }
            : { assignedAt: null, startedAt: null }),
        },
        now,
      );
      await projectSession(tx, row);
      if (exhausted) await notifyFinished(tx, row);
      else await signalFactory(tx, { organizationId: row.organizationId });
      publish(threadEvent(row, "status"));
      outcome[exhausted ? "failed" : "requeued"]++;
    });
  }
  return outcome;
}

// ------------------------------------------------------ hosted sessions

// A hosted session holds no process while it waits on a person: Lictory's
// worker parks it (no lease expiry, and a lease token nobody holds), so
// recovery never requeues it and any worker takes it again once there is
// work: an answer, a message, or a worker that stopped mid-run
// (docs/internals/factory.md#hosted-sessions).
export async function parkHostedSession(
  db: Database,
  runner: RunnerRow,
  sessionId: string,
  leaseToken: string,
  now = new Date(),
) {
  if (!runner.hosted)
    throw new DomainError("validation", "Only Lictory parks its sessions.");
  return factoryWrite(db, runner.organizationId, async (tx) => {
    const session = await leased(tx, runner, sessionId, leaseToken, now);
    await tx
      .update(s.agentSession)
      .set({
        leaseToken: randomBytes(24).toString("base64url"),
        leaseExpiresAt: null,
      })
      .where(eq(s.agentSession.id, session.id));
    return { status: session.status };
  });
}

// Takes a parked hosted session with a fresh lease, or null when another
// worker took it first or it is no longer active.
export async function takeHostedSession(
  db: Database,
  runner: RunnerRow,
  sessionId: string,
  now = new Date(),
) {
  if (!runner.hosted)
    throw new DomainError("validation", "Only Lictory takes parked sessions.");
  return factoryWrite(db, runner.organizationId, async (tx) => {
    const [session] = await tx
      .select()
      .from(s.agentSession)
      .where(
        and(
          eq(s.agentSession.organizationId, runner.organizationId),
          eq(s.agentSession.id, sessionId),
          eq(s.agentSession.runnerId, runner.id),
          inArray(s.agentSession.status, ACTIVE),
          isNull(s.agentSession.leaseExpiresAt),
          agentsMayWork(runner.organizationId),
        ),
      )
      .for("update", { skipLocked: true });
    if (!session) return null;
    const leaseToken = randomBytes(24).toString("base64url");
    const leaseExpiresAt = new Date(now.getTime() + LEASE_SECONDS * 1000);
    await tx
      .update(s.agentSession)
      .set({ leaseToken, leaseExpiresAt })
      .where(eq(s.agentSession.id, session.id));
    return { session: { ...session, leaseToken, leaseExpiresAt }, leaseToken };
  });
}

// Sessions waiting on this person (they started it or own its agent), by
// the rule Home's and the Inbox's Waiting on you use: one entry per
// approval request they may answer, and one for a session that waits for
// the next message with nothing to approve (`approvalId` null).
export async function waitingOn(
  db: Database,
  userId: string,
  organizationId: string,
) {
  await authorize(db, userId, organizationId);
  const rows = await db
    .select({ session: s.agentSession, approval: s.agentApproval })
    .from(s.agentSession)
    .innerJoin(s.agent, eq(s.agent.id, s.agentSession.agentId))
    .leftJoin(
      s.agentApproval,
      and(
        eq(s.agentApproval.organizationId, organizationId),
        eq(s.agentApproval.sessionId, s.agentSession.id),
        eq(s.agentApproval.status, "pending"),
      ),
    )
    .where(
      and(
        eq(s.agentSession.organizationId, organizationId),
        eq(s.agentSession.status, "waiting"),
        isNull(s.agentSession.taskWait),
        sessionReadable(userId),
        or(
          eq(s.agentSession.requestedById, userId),
          eq(s.agent.ownerId, userId),
        ),
      ),
    )
    .orderBy(
      asc(
        sql`coalesce(${s.agentApproval.createdAt}, ${s.agentSession.updatedAt})`,
      ),
    )
    .limit(100);
  return rows.map(({ session, approval }) => ({
    sessionId: session.id,
    title: session.title,
    approvalId: approval?.id ?? null,
    question: approval?.title ?? null,
    askedAt: (approval?.createdAt ?? session.updatedAt).toISOString(),
  }));
}
