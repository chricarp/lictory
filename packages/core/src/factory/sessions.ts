import { createHash, randomBytes } from "node:crypto";
import {
  and,
  asc,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNull,
  lt,
  lte,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import * as s from "@lictory/core/db/schema";
import {
  agentApproval,
  agentSession,
} from "@lictory/core/contracts/state-machines";
import { requireModel } from "@lictory/core/domain/ai";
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
  lock as lockOrganization,
  type Database,
  type Tx,
} from "@lictory/core/domain/service";
import {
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
  isFleet,
  runnerEntity,
  runnerWait,
  sessionEntity,
  memberEntity,
  SLOT_STATUSES,
  takesSlot,
  type SessionStatus,
} from "@lictory/core/factory/entities";
import {
  publishSessionEvent,
  resolveSessionWorkspace,
  sessionPushed,
  sessionRepositoryAddress,
  type SessionCompletion,
  type SessionThreadEvent,
} from "@lictory/core/factory/ports";
import { suggestBranchName } from "@lictory/core/code/keys";
import {
  LEASE_SECONDS,
  boundEvent,
  limits,
  runnerEventSchema,
  repositoryProblem,
  pushedSha,
  runnerPhases,
  runnerJobUrl,
  sumUsage,
  USAGE_DAYS,
  type Assignment,
  type HarnessId,
  type RunnerEvent,
  type SessionInput,
  type SessionUsage,
  type WorkWait,
} from "@lictory/core/factory/protocol";
import { EARLIER_BEGINS, EARLIER_ENDS } from "@lictory/core/factory/quotes";
import { sessionInstructions } from "@lictory/core/factory/instructions";
import { steeringText } from "@lictory/core/factory/agents";
import { composeBriefing } from "@lictory/core/factory/briefing";
import { targetMember } from "@lictory/core/factory/machines/members";
import {
  resolveCrew,
  type CrewInput,
} from "@lictory/core/factory/machines/crew";
import { requireOwnCredential } from "@lictory/core/gateway/connections";
import {
  requireMachine,
  runs,
  type RunnerRow,
} from "@lictory/core/factory/runners";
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
  latestEvents,
  lockSession,
  present,
  projectSession,
  revokeSessionTokens,
  dispatchRetries,
  steeredBy,
  updateSession,
  type SessionRow,
} from "@lictory/core/factory/store";
import { sessionCardId, stableId } from "@lictory/core/factory/thread-ids";
import { readChannelAccess } from "@lictory/core/channels/access";
import { platformUrl } from "@lictory/core/lib/auth-base-url";
import { paths as appPaths } from "@lictory/core/lib/paths";
import { limitsOf } from "@lictory/core/factory/task-limits";
import {
  checkReopen,
  descendants,
  leadOf,
} from "@lictory/core/factory/task-tree";
import { queueNotifications } from "@lictory/core/notifications/events";

// Agent sessions (docs/internals/factory.md#sessions): one run of an agent on
// one task. People start and steer them through capabilities; runners claim
// them on a lease and report through the runner protocol. Every status
// change goes through the declared machine (`agentSession`).

export type SessionActor = {
  tokenId?: string | null;
  userId: string;
  // Set when a Factory agent calls (its owner's id is `userId`).
  agent?: AgentScope | null;
};

const ACTIVE: SessionStatus[] = ["assigned", "running", "waiting"];
// Another session of the same agent, in the claim's limit check.
const busySession = alias(s.agentSession, "busy_session");
const SESSION_TOKEN_MS = 24 * 60 * 60_000;
const MAX_PROMPT = 20_000;
const MAX_MESSAGE = 8_000;

const notFound = () =>
  new DomainError("not_found", "This agent session does not exist.");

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

// Everyone of that name: a name proves nobody's identity, so it can only
// take an approval's weight away, never give one.
async function membersNamed(tx: Tx, organizationId: string, names: string[]) {
  const rows = await tx
    .select({ id: s.user.id })
    .from(s.member)
    .innerJoin(s.user, eq(s.user.id, s.member.userId))
    .where(
      and(
        eq(s.member.organizationId, organizationId),
        inArray(sql`lower(${s.user.name})`, names),
      ),
    );
  return rows.map((r) => r.id);
}

export async function agentOf(tx: Tx | Database, session: SessionRow) {
  const [row] = await tx
    .select()
    .from(s.agent)
    .where(eq(s.agent.id, session.agentId));
  return row!;
}

// Who may steer a session: the person who started it and the agent's owner.
export function canSteer(
  session: SessionRow,
  agent: typeof s.agent.$inferSelect,
  userId: string,
) {
  return session.requestedById === userId || agent.ownerId === userId;
}

export async function steerable(
  tx: Tx,
  actor: SessionActor,
  organizationId: string,
  sessionId: string,
  options: { adminMay?: boolean } = {},
) {
  const membership = await authorize(tx, actor.userId, organizationId);
  const session = await lockSession(tx, organizationId, sessionId);
  if (!session) throw notFound();
  const agent = await agentOf(tx, session);
  assertAgentProject(actor.agent, session.projectId);
  if (
    !canSteer(session, agent, actor.userId) &&
    !(options.adminMay && isAdmin(membership))
  )
    throw new DomainError(
      "forbidden",
      `Only the person who started this session or ${agent.name}'s owner can steer it.`,
    );
  return { session, agent, membership };
}

export async function addInput(
  tx: Tx,
  session: SessionRow,
  kind: SessionInput["kind"] | "workspace" | "keep_open",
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

// A runner can withdraw its own outstanding prompt. It cannot decide
// for a person or close a question raised through askPerson. As with a
// person's answer, the caller holds the lock on the owning session.
async function withdrawRequest(
  tx: Tx,
  session: SessionRow,
  requestId: string,
  note: string,
  now: Date,
) {
  const a = s.agentApproval;
  const scope = and(
    eq(a.organizationId, session.organizationId),
    eq(a.sessionId, session.id),
    eq(a.requestKey, requestId),
    sql`${a.detail}->>'runnerAttempt' = ${String(session.attempts)}`,
  );
  const [request] = await tx
    .select({ id: a.id, status: a.status })
    .from(a)
    .where(scope);
  if (!request || !agentApproval.allows(request.status, "expire")) return;
  requireStep(agentApproval, request.status, "expire");
  await tx
    .update(a)
    .set({ status: "expired", decidedAt: now, note })
    .where(scope);
  return request.id;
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
        discardedFiles: session.discardedFiles,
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
export async function writeAndPublish<T>(
  db: Database,
  organizationId: string,
  write: (tx: Tx, publish: (event: SessionThreadEvent) => void) => Promise<T>,
) {
  const events: SessionThreadEvent[] = [];
  const result = await factoryWrite(db, organizationId, (tx) =>
    write(tx, (event) => events.push(event)),
  );
  for (const event of events) await publishSessionEvent(event);
  return result;
}

// ------------------------------------------------------- person commands

export type StartSessionInput = CrewInput & {
  organizationId: string;
  agentId: string;
  prompt: string;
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
) {
  const [row] = await tx
    .select({ count: sql<number>`count(*)::int` })
    .from(s.agentSession)
    .where(
      and(
        eq(s.agentSession.organizationId, organizationId),
        eq(s.agentSession.agentId, agentId),
        inArray(s.agentSession.status, [...SLOT_STATUSES]),
      ),
    );
  return row?.count ?? 0;
}

// Checks that `userId` may start a session with this agent now.
async function assertCanStart(
  tx: Tx,
  userId: string,
  agent: typeof s.agent.$inferSelect,
) {
  if (agent.archivedAt)
    throw new DomainError(
      "conflict",
      `${agent.name} is archived. Restore it to start sessions.`,
      undefined,
      "invalid_state",
    );
  // Agents that run sessions: on a runner, or hosted in Lictory. External
  // agents and Lictory Intelligence run none here.
  if (agent.kind !== "runner" && agent.kind !== "hosted")
    throw new DomainError(
      "validation",
      agent.kind === "external"
        ? `${agent.name} is an external agent: it connects through its own MCP client and runs no sessions here.`
        : "Lictory Intelligence runs its reviews itself; it has no sessions.",
    );
  if (agent.ownerId !== userId && !agent.shared)
    throw new DomainError(
      "forbidden",
      `${agent.name} is private to its owner. Ask them to share it with the organization or start the session for you.`,
    );
  // The agent acts as its owner, who must still belong to the organization.
  const owner = await authorize(tx, agent.ownerId, agent.organizationId).catch(
    () => null,
  );
  if (!owner)
    throw new DomainError(
      "conflict",
      `${agent.name}'s owner is no longer a member of this organization, so it cannot act. Archive it or create a new agent.`,
    );
  await requireAgentsMayWork(tx, agent.organizationId);
  // A hosted agent's model is Lictory Intelligence's: without it the
  // session could only fail, so it does not start.
  if (agent.kind === "hosted") requireModel();
  await requireOwnCredential(
    tx,
    { organizationId: agent.organizationId, agentId: agent.id },
    userId,
  );
}

export async function startSession(
  db: Database,
  actor: SessionActor,
  input: StartSessionInput,
  options: { trustedChannel?: boolean } = {},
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
        throw new DomainError("conflict", "This session id is already used.");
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
      throw new DomainError("not_found", "This agent does not exist.");
    await assertCanStart(tx, actor.userId, agent);
    const prompt = input.prompt.trim();
    if (!prompt)
      throw new DomainError("validation", "Tell the agent what to do.");
    if (prompt.length > MAX_PROMPT)
      throw new DomainError(
        "validation",
        `Keep the instructions under ${MAX_PROMPT.toLocaleString("en")} characters; link to the work item or a page for the rest.`,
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
        throw new DomainError("not_found", "This work item is unavailable.");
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
    } else if (actor.agent?.projectIds) assertAgentProject(actor.agent, null);
    const repositoryUrl = present(input.repositoryUrl);
    const hosted = agent.kind === "hosted";
    if (
      hosted &&
      (repositoryUrl ||
        present(input.repositoryId) ||
        present(input.branch) ||
        present(input.baseBranch))
    )
      throw new DomainError(
        "validation",
        `${agent.name} works in Lictory and has no repository; use an agent that works on a machine to change code.`,
      );
    if (hosted && input.runnerId)
      throw new DomainError(
        "validation",
        `${agent.name} works in Lictory, not on a machine.`,
      );
    if (agent.fleetAgentId && input.runnerId)
      throw new DomainError(
        "validation",
        `${agent.name} works on the machines that offer it. Start it without choosing one.`,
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
      throw new DomainError("validation", "That branch name is not valid.");
    const baseBranch = present(input.baseBranch);
    if (baseBranch && !branchShape.test(baseBranch))
      throw new DomainError(
        "validation",
        "That base branch name is not valid.",
      );
    // No channel to report to while Work & Spaces is off.
    const channelId = parts.work ? present(input.channelId) : null;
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
            "Join the channel (and make sure it is not archived) to start a session in its thread.",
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
          throw new DomainError("not_found", "This message is unavailable.");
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
          ),
        );
      if (!runner)
        throw new DomainError("validation", "That machine is unavailable.");
      requireMachine(runner);
      if (runner.ownerId && runner.ownerId !== agent.ownerId)
        throw new DomainError(
          "forbidden",
          `${runner.name} is a personal machine; it only runs its owner's agents.`,
        );
    }
    // Refuses a repository its project may not use before anything is queued.
    if (!hosted)
      await sessionRepositoryAddress(tx, {
        organizationId,
        projectId: item?.projectId ?? null,
        repositoryId: present(input.repositoryId),
        repositoryUrl,
      });
    const title = (
      present(input.title) ??
      item?.title ??
      prompt.split("\n")[0]!
    ).slice(0, 200);
    // What Lictory tells the agent besides the task: its briefing, then
    // the caller's context. Recorded with exactly what it carried.
    const context = present(input.context);
    const briefing = await composeBriefing(tx, {
      agent,
      item: item ? { projectId: item.projectId, teamId: item.teamId } : null,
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
    const crew = await resolveCrew(
      tx,
      agent,
      actor.userId,
      {
        way:
          input.way ??
          (input.crew?.length && agent.way === "solo" ? "crew" : agent.way),
        crew: input.way === "solo" ? [] : (input.crew ?? agent.crew),
      },
      item?.projectId ?? null,
      input.readOnly,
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
        title,
        prompt,
        context: briefing.text,
        steeringVersion: briefing.record.steeringVersion,
        briefing: briefing.record,
        startedByPolicy: input.startedByPolicy ?? null,
        startedByResponsibility: input.startedByResponsibility ?? null,
        workItemId: item?.id ?? null,
        projectId: item?.projectId ?? null,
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
    const starter = policy
      ? `The ${policyStarter(policy, await memberName(tx, policy.setById))}`
      : duty
        ? responsibilityStarter(duty, await memberName(tx, duty.setById))
        : requester;
    // The task is a person's message only when a person wrote it now; what
    // Lictory adds (where it was asked, a policy's instructions, the task a
    // responsibility holds and what fired it, the briefing) is its own event,
    // never attributed to someone who did not send it. The event names what
    // the briefing carried (versions and note ids, never the notes' text: the
    // log is every member's to read, memory is not).
    const told = briefing.substantive ? { briefing: briefing.record } : {};
    const started = task
      ? `Started by the lead of “${task.lead.title}”.`
      : input.parentSessionId
        ? `${starter} continued an earlier session.`
        : `${starter} started the session.`;
    // Held by its agent's limit of sessions at once
    // (docs/internals/factory.md#limits): it says why it waits.
    const atLimit =
      agent.kind === "runner" &&
      !agent.fleetAgentId &&
      (await workingSessions(tx, organizationId, agent.id)) >=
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
                  ? `${starter} dispatched this task.`
                  : `Responsibility: ${starter}.`,
              text: [prompt, ...(context ? ["", context] : [])].join("\n"),
              ...told,
            },
          }
        : {
            type: "user_message",
            data: {
              text: prompt,
              authorId: actor.userId,
              authorName: requester,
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
            ? `${started} ${agent.name} works at most ${agent.maxConcurrentSessions} ${agent.maxConcurrentSessions === 1 ? "session" : "sessions"} at once and is at that limit, so this one starts when one of them ends.`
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
    // Where the message came from, recorded with it ("in #payments").
    source?: { channelId: string; messageId: string } | null;
    // Kept with the input, so its caller recognizes a repeated call.
    mutationId?: string;
  },
) {
  const text = input.text.trim();
  if (!text) throw new DomainError("validation", "Write a message.");
  if (text.length > MAX_MESSAGE)
    throw new DomainError(
      "validation",
      `Keep messages under ${MAX_MESSAGE.toLocaleString("en")} characters.`,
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
            ? `${name} asked ${target.name} to stop.`
            : `${name} interrupted the agent: it stops its current turn and waits for the next message.`,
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
    // Exclude new descendants and finishers while walking the tree.
    await lockOrganization(tx, organizationId);
    let session: SessionRow;
    if (byLead) {
      const { lead } = await leadOf(tx, actor, organizationId);
      const child = await lockSession(tx, organizationId, sessionId);
      if (child?.startedBySessionId !== lead.id) throw notFound();
      session = child;
    } else {
      session = (
        await steerable(tx, actor, organizationId, sessionId, {
          adminMay: true,
        })
      ).session;
    }
    requireStep(agentSession, session.status, "cancel");
    if (session.status === "canceled") return sessionEntity(session, []);
    if (!input.keepTasks) {
      for (const child of await descendants(tx, session)) {
        const row = await lockSession(tx, organizationId, child.id);
        if (row) await cancelOne(tx, row, actor, events, byLead);
      }
    }
    return sessionEntity(
      await cancelOne(
        tx,
        (await lockSession(tx, organizationId, sessionId)) ?? session,
        actor,
        events,
        byLead,
      ),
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
        message: `${name} canceled the session.`,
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
        `The ${session.startedByPolicy?.level === "autopilot" ? "Autopilot" : "Build"} policy dispatched this session. Retry it in the project's Factory queue to dispatch the item again.`,
      );
    await assertCanStart(tx, actor.userId, agent);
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
          "The earlier session was continued again since. Continue the newer session instead.",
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
    const more = messages.length > 3 ? ` and ${messages.length - 3} more` : "";
    const carried =
      messages.length === 0
        ? ""
        : messages.length === 1
          ? " with the message sent to it before"
          : ` with the ${messages.length} messages sent to it before`;
    const resent = messages.length ? ` Sent again: ${quoted}${more}` : "";
    const eventSequence = await appendEvents(tx, session, [
      {
        type: "status",
        data: {
          phase: "queued",
          status: "queued",
          message: resumes
            ? `${name} retried the session: ${agent.name} goes on from what it saved.`
            : `${name} retried the session: ${agent.name} starts over from the task${carried}.${resent}`,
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
      returns: 0,
      jobUrl: null,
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

// What a continuation is told about the session it continues: the earlier
// task, the agent's summary and the last messages, quoted as information.
async function continuedContext(
  tx: Tx,
  parent: SessionRow,
  agent: typeof s.agent.$inferSelect,
) {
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
      return [`${author}: ${clip(text, CONTINUED_MESSAGE)}`];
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
    clip(parent.prompt, CONTINUED_TASK),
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
  if (!parent) throw notFound();
  assertAgentProject(actor.agent, parent.projectId);
  const agent = await agentOf(tx, parent);
  await assertCanStart(tx, actor.userId, agent);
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
      `This continuation was ${parent.status}. Retry it, or continue the earlier session with a new instruction.`,
      undefined,
      "invalid_state",
    );
  requireStep(agentSession, parent.status, "continue");
  if (await continuationOf(tx, parent))
    throw new DomainError(
      "conflict",
      "This session was already continued. Continue the newer session instead.",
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
      crew: input.crew ?? parent.crew,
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
      // The continuation quotes the earlier task and conversation, even
      // when that session never pushed or ran on a different machine.
      steeredBy: steeredBy(parent, parent.requestedById),
    },
  );
  // The earlier session's page links to it ("Continued by").
  await projectSession(tx, parent);
  return session;
}

// A person's answer to what the agent asked. Only the person who started
// the session or the agent's owner decides; an agent never answers.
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
        ),
      )
      .for("update");
    if (!approval)
      throw new DomainError(
        "not_found",
        "This approval request does not exist.",
      );
    requireStep(agentApproval, approval.status, "answer");
    requireStep(agentSession, session.status, "answerApproval");
    await requireOwnCredential(tx, session, actor.userId);
    // A permission is approved or denied; a question (a request that names
    // no action) is answered in words or denied, never approved.
    const permission = asksPermission(approval.detail);
    if (input.decision === "approve" && !permission)
      throw new DomainError(
        "validation",
        "This request names no command or file, so there is nothing to approve. Answer it in words or deny it.",
      );
    if (input.decision === "answer" && permission)
      throw new DomainError(
        "validation",
        "This request asks to run a command or use a tool: approve or deny it (a denial can carry a message).",
      );
    if (input.decision === "answer" && !note)
      throw new DomainError("validation", "Write the answer for the agent.");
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
        carried: session.parkedAt !== null,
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
    const eventSequence = await appendEvents(tx, session, [
      {
        type: "approval_answer",
        data,
        memberId:
          typeof approval.detail.memberId === "string"
            ? approval.detail.memberId
            : undefined,
      },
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
  await authorize(db, actor.userId, organizationId);
  const [session] = await db
    .select()
    .from(s.agentSession)
    .where(
      and(
        eq(s.agentSession.organizationId, organizationId),
        eq(s.agentSession.id, sessionId),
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
    session: sessionEntity(
      session,
      approvals,
      await continuationOf(db, session),
    ),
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

// What an agent's sessions of the last `USAGE_DAYS` days (by when they
// were started) consumed, as their harnesses reported it. Sessions whose
// harness reports nothing count only in `sessions`.
export async function agentUsage(
  db: Database,
  actor: SessionActor,
  input: { organizationId: string; agentId: string },
  now = new Date(),
) {
  await authorize(db, actor.userId, input.organizationId);
  const since = new Date(now.getTime() - USAGE_DAYS * 24 * 60 * 60_000);
  const rows = await db
    .select({ usage: s.agentSession.usage })
    .from(s.agentSession)
    .where(
      and(
        eq(s.agentSession.organizationId, input.organizationId),
        eq(s.agentSession.agentId, input.agentId),
        gte(s.agentSession.createdAt, since),
        // A project-limited agent sees sessions of its projects only.
        actor.agent?.projectIds
          ? inArray(s.agentSession.projectId, [...actor.agent.projectIds])
          : undefined,
      ),
    );
  return {
    since: since.toISOString(),
    sessions: rows.length,
    reported: rows.filter((r) => r.usage && Object.keys(r.usage).length).length,
    usage: sumUsage(rows.flatMap((r) => Object.values(r.usage ?? {}))),
  };
}

// ----------------------------------------------------------- runner side

const leaseLost = () =>
  new DomainError(
    "conflict",
    "This machine no longer holds the session's lease. Stop working on it.",
    undefined,
    "lease_lost",
  );

// Locks the session and checks the runner's lease: a write with an older
// lease (or after the session ended) fails, and renews the lease otherwise.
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

// A session a fleet gave back waits this long, twice as long each time in a
// row, before it is offered there again: starting it costs a machine.
const RETURNED_MS = 60_000;
const RETURNED_MAX_MS = 60 * 60_000;
// A run this long did its work: what comes back later counts from one.
const WORKED_MS = 10 * 60_000;
// Another runner's reason stands this long before a fleet replaces it.
const REASON_MS = 60_000;
// Reasons one claim writes at most; the next claims write the others.
const REASONS = 50;

// The oldest session a fleet can start now, or null. Older ones it cannot
// start say why, so a queued session never waits silently, and none of them
// keeps a later one from starting.
async function fleetCandidate(
  tx: Tx,
  runner: RunnerRow,
  claimable: SQL | undefined,
  full: boolean,
  now: Date,
) {
  const queue = await tx
    .select({
      id: s.agentSession.id,
      organizationId: s.agentSession.organizationId,
      projectId: s.agentSession.projectId,
      repositoryId: s.agentSession.repositoryId,
      repositoryUrl: s.agentSession.repositoryUrl,
      waitingFor: s.agentSession.waitingFor,
      fleetAgentId: s.agent.fleetAgentId,
    })
    .from(s.agentSession)
    .innerJoin(s.agent, eq(s.agent.id, s.agentSession.agentId))
    .where(claimable)
    .orderBy(asc(s.agentSession.createdAt));
  const fleet = runnerEntity(runner);
  const repositories = new Map<
    string,
    Awaited<ReturnType<typeof assignedRepository>>
  >();
  let written = 0;
  for (const session of queue) {
    const stored = session.waitingFor;
    const own = stored?.runnerId === runner.id;
    if (own && stored.notBefore && Date.parse(stored.notBefore) > now.getTime())
      continue;
    const place = JSON.stringify([
      session.projectId,
      session.repositoryId,
      session.repositoryUrl,
    ]);
    const repository =
      repositories.get(place) ?? (await assignedRepository(tx, session));
    repositories.set(place, repository);
    const wait =
      (repository.refused
        ? { text: repository.refused, until: null }
        : runnerWait(fleet, session, repository.url)) ??
      (full
        ? { text: `${fleet.name} has no machine free.`, until: null }
        : null);
    if (!wait) return session.id;
    if (
      written >= REASONS ||
      (stored &&
        ((stored.text === wait.text && stored.until === wait.until) ||
          (!own && now.getTime() - Date.parse(stored.at) < REASON_MS)))
    )
      continue;
    const [locked] = await tx
      .select()
      .from(s.agentSession)
      .where(
        and(
          eq(s.agentSession.organizationId, runner.organizationId),
          eq(s.agentSession.id, session.id),
          eq(s.agentSession.status, "queued"),
        ),
      )
      .for("update", { skipLocked: true });
    if (!locked) continue;
    written++;
    await projectSession(
      tx,
      await updateSession(tx, locked, {
        waitingFor: { ...wait, runnerId: runner.id, at: now.toISOString() },
      }),
    );
  }
  return null;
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
  if (owner) return true;
  const error = `${agent.name}'s owner is no longer a member of the organization.`;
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
export async function claimSession(
  db: Database,
  authenticated: RunnerRow,
  now = new Date(),
): Promise<Assignment | null> {
  await recoverExpiredSessions(db, {
    now,
    organizationId: authenticated.organizationId,
  });
  // Lictory's hosted runner takes hosted agents' sessions and nothing
  // else; a machine takes only runner agents it runs (`runs`).
  for (let attempt = 0; attempt < 5; attempt++) {
    const outcome = await writeAndPublish(
      db,
      authenticated.organizationId,
      async (tx, publish) => {
        // A poll can outlive a heartbeat or revocation. Serialize claims of
        // this runner before counting its slots and using its current offer.
        const [runner] = await tx
          .select()
          .from(s.runner)
          .where(
            and(
              eq(s.runner.organizationId, authenticated.organizationId),
              eq(s.runner.id, authenticated.id),
              isNull(s.runner.revokedAt),
            ),
          )
          .for("no key update");
        if (!runner)
          throw new DomainError(
            "forbidden",
            "This machine was removed. Connect the machine again.",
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
        // A full fleet still says why the queue waits.
        if (full && !isFleet(runner)) return { done: true as const };
        const claimable = and(
          eq(s.agentSession.organizationId, runner.organizationId),
          eq(s.agentSession.status, "queued"),
          agentsMayWork(runner.organizationId),
          // Work a machine began is saved where only machines find it.
          eq(s.agentSession.generation, 0),
          eq(s.agentSession.way, "solo"),
          eq(s.agentSession.way, "solo"),
          runner.hosted
            ? eq(s.agent.kind, "hosted")
            : and(eq(s.agent.kind, "runner"), runs(runner, "agent")),
          isNull(s.agent.archivedAt),
          or(
            isNull(s.agentSession.requestedRunnerId),
            eq(s.agentSession.requestedRunnerId, runner.id),
          ),
          // A personal runner only runs its owner's agents.
          runner.ownerId ? eq(s.agent.ownerId, runner.ownerId) : undefined,
          // A runner agent works at most its limit of sessions at once,
          // on every runner together; the others wait in the queue. A
          // fleet's agents have the fleet's limit.
          runner.hosted || isFleet(runner)
            ? undefined
            : sql`(${tx
                .select({ count: sql`count(*)` })
                .from(busySession)
                .where(
                  and(
                    eq(busySession.organizationId, runner.organizationId),
                    eq(busySession.agentId, s.agent.id),
                    inArray(busySession.status, [...SLOT_STATUSES]),
                  ),
                )}) < ${s.agent.maxConcurrentSessions}`,
        );
        const chosen = isFleet(runner)
          ? await fleetCandidate(tx, runner, claimable, full, now)
          : undefined;
        if (chosen === null) return { done: true as const };
        const [candidate] = await tx
          .select({ session: s.agentSession, agent: s.agent })
          .from(s.agentSession)
          .innerJoin(s.agent, eq(s.agent.id, s.agentSession.agentId))
          .where(
            and(claimable, chosen ? eq(s.agentSession.id, chosen) : undefined),
          )
          .orderBy(asc(s.agentSession.createdAt))
          .limit(1)
          .for("update", { of: s.agentSession, skipLocked: true });
        if (!candidate) return { done: true as const };
        const { session, agent } = candidate;
        requireStep(agentSession, session.status, "assign");
        if (!runner.hosted && !isFleet(runner)) {
          // Claims of one agent's sessions take turns here, so runners
          // claiming at once never exceed its limit together.
          // Its limit as it is now: an edit may have committed meanwhile.
          const [current] = await tx
            .select({
              maxConcurrentSessions: s.agent.maxConcurrentSessions,
              archivedAt: s.agent.archivedAt,
            })
            .from(s.agent)
            .where(
              and(
                eq(s.agent.organizationId, runner.organizationId),
                eq(s.agent.id, agent.id),
              ),
            )
            .for("no key update");
          const [working] = await tx
            .select({ count: sql<number>`count(*)::int` })
            .from(s.agentSession)
            .where(
              and(
                eq(s.agentSession.organizationId, runner.organizationId),
                eq(s.agentSession.agentId, agent.id),
                inArray(s.agentSession.status, [...SLOT_STATUSES]),
              ),
            );
          if (
            !current ||
            current.archivedAt ||
            (working?.count ?? 0) >= current.maxConcurrentSessions
          )
            return { done: false as const };
        }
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
              message: `${runner.name} claimed the session${attemptNumber > 1 ? ` (attempt ${attemptNumber} of ${session.maxAttempts})` : ""}.`,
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
            jobUrl: null,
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
        const [requester, item, organization] = await Promise.all([
          memberName(tx, session.requestedById),
          session.workItemId
            ? tx
                .select({
                  id: s.workItem.id,
                  number: s.workItem.number,
                  title: s.workItem.title,
                  key: s.project.key,
                })
                .from(s.workItem)
                .innerJoin(s.project, eq(s.project.id, s.workItem.projectId))
                .where(eq(s.workItem.id, session.workItemId))
                .then((r) => r[0])
            : undefined,
          tx
            .select({ slug: s.organization.slug })
            .from(s.organization)
            .where(eq(s.organization.id, session.organizationId))
            .then((r) => r[0]),
        ]);
        const base = platformUrl().replace(/\/$/, "");
        // The steering version the session received when it started.
        const instructions = await steeringText(
          tx,
          agent,
          session.steeringVersion,
        );
        const assignment: Assignment = {
          sessionId: row.id,
          leaseToken,
          leaseExpiresAt: leaseExpiresAt.toISOString(),
          attempt: attemptNumber,
          organizationId: row.organizationId,
          title: row.title,
          // The task, then what Lictory adds to it.
          prompt: row.context
            ? `${row.prompt}\n\n---\n${row.context}`
            : row.prompt,
          guidance: sessionInstructions({
            instructions,
            readOnly: row.readOnly,
          }),
          ...(row.readOnly ? { readOnly: true } : {}),
          agent: {
            id: agent.id,
            name: agent.name,
            handle: agent.handle,
            harness: agent.harness as HarnessId | null,
            model: agent.model,
            fleetAgentId: agent.fleetAgentId,
            instructions,
            access: agent.access === "read" ? "read" : "write",
          },
          requestedBy: { id: session.requestedById, name: requester },
          workItem: item
            ? {
                id: item.id,
                key: `${item.key}-${item.number}`,
                title: item.title,
              }
            : null,
          repository: row.branch
            ? {
                url: (await assignedRepository(tx, row)).url,
                baseBranch: row.baseBranch,
                branch: row.branch,
              }
            : null,
          lictory: {
            url: base,
            mcpUrl: `${base}/api/mcp`,
            token: token.secret,
          },
          ...(organization
            ? {
                sessionUrl: `${base}${appPaths.factorySession(organization.slug, row.id)}`,
              }
            : {}),
          inputCursor: row.inputCursor,
          modelProxy: agent.harness === "lictory",
        };
        return { done: true as const, assignment };
      },
    );
    if (outcome.done)
      return "assignment" in outcome ? (outcome.assignment ?? null) : null;
  }
  return null;
}

export async function startRun(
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

export class SequenceGap extends DomainError {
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

// Stores a batch of runner events. Idempotent by the runner's sequence:
// events at or below the stored one are already in the log and skipped.
export async function appendRunnerEvents(
  db: Database,
  runner: RunnerRow,
  sessionId: string,
  leaseToken: string,
  rawEvents: unknown[],
  now = new Date(),
  usage?: SessionUsage,
  jobUrl?: string,
) {
  if (jobUrl) runnerJobUrl.parse(jobUrl);
  if (rawEvents.length > limits.batchEvents)
    throw new DomainError(
      "validation",
      `Send at most ${limits.batchEvents} events per batch.`,
    );
  const events = rawEvents
    .map((raw) => runnerEventSchema.parse(raw) as RunnerEvent)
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
    let waitingFor = session.waitingFor;
    // A wait for the next message began in this batch (and is still on).
    let startedWait = false;
    let summary = session.resultSummary;
    const approvals: string[] = [];
    let withdrawn: string | undefined;
    // Who answered on the runner, by name: all a runner knows of them.
    const answeredBy = new Set<string>();
    // Each request's place in the log, so the thread hears it in order.
    const asks: { id: string; index: number }[] = [];
    const stored: { type: RunnerEvent["type"]; data: unknown; at?: Date }[] =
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
      if (event.type === "summary")
        summary = String((event.data as { text: string }).text).slice(
          0,
          limits.text,
        );
      // The harness waits on a person's next message, or works again.
      if (event.type === "status") {
        const { phase, requestId, message, until, outcome, by } =
          event.data as {
            phase: string;
            requestId?: string;
            message?: string;
            until?: string;
            outcome?: "answered" | "withdrawn";
            by?: string;
          };
        if (phase === runnerPhases.held && message)
          waitingFor = {
            text: message.slice(0, 400),
            until: until ?? null,
            runnerId: runner.id,
            at: now.toISOString(),
          };
        else if (phase === runnerPhases.working) waitingFor = null;
        if (phase === runnerPhases.requestClosed && requestId) {
          if (outcome === "answered" && by) answeredBy.add(by.toLowerCase());
          const id = await withdrawRequest(
            tx,
            session,
            requestId,
            outcome === "answered"
              ? `Answered${by ? ` by ${by}` : ""} on ${runner.name}.`
              : "The agent withdrew it.",
            now,
          );
          if (id) {
            withdrawn = id;
            const index = approvals.indexOf(id);
            if (index >= 0) {
              approvals.splice(index, 1);
              asks.splice(index, 1);
            }
            if (
              agentSession.allows(status, "resume") &&
              !startedWait &&
              !(await pendingApprovals(tx, session))
            ) {
              requireStep(agentSession, status, "resume");
              status = "running";
            }
          }
        }
        if (
          phase === runnerPhases.awaitingMessage &&
          (status === "assigned" || status === "running")
        ) {
          status = "waiting";
          startedWait = true;
        } else if (
          phase === runnerPhases.working &&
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
        ...(!session.jobUrl && jobUrl && { jobUrl }),
        eventSequence,
        status,
        waitingFor: takesSlot(status) ? waitingFor : null,
        resultSummary: summary,
        ...(answeredBy.size && {
          steeredBy: steeredBy(
            session,
            ...(await membersNamed(tx, session.organizationId, [
              ...answeredBy,
            ])),
          ),
        }),
        ...(status !== session.status && session.status === "assigned"
          ? { startedAt: now }
          : {}),
        ...withRunUsage(session, usage),
      },
      now,
    );
    await projectSession(tx, row);
    if (approvals.length) await notifyAsked(tx, row, approvals);
    // Waiting on a message (or working again) changes the card and the claim.
    // Refresh all the thread's approval cards even when another prompt
    // still keeps the session waiting.
    if (withdrawn) publish(threadEvent(row, "approval_answered", withdrawn));
    else if (!approvals.length && row.status !== session.status)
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

// Steering inputs after `after` for the runner holding the lease.
export async function readInputs(
  db: Database,
  runner: RunnerRow,
  sessionId: string,
  leaseToken: string,
  after: number,
  now = new Date(),
) {
  return factoryWrite(db, runner.organizationId, async (tx) => {
    const session = await leased(tx, runner, sessionId, leaseToken, now);
    const rows = await tx
      .select()
      .from(s.agentSessionInput)
      .where(
        and(
          eq(s.agentSessionInput.sessionId, session.id),
          gt(
            s.agentSessionInput.sequence,
            Math.max(after, session.inputCursor),
          ),
        ),
      )
      .orderBy(asc(s.agentSessionInput.sequence))
      .limit(100);
    return {
      status: session.status,
      waitingOnAnswer:
        session.status === "waiting" && (await pendingApprovals(tx, session)),
      inputs: rows.map((r): SessionInput => ({
        seq: r.sequence,
        kind: r.kind as SessionInput["kind"],
        at: r.createdAt.toISOString(),
        data: r.data,
      })),
    };
  });
}

// The runner's lease is valid, without writing anything (used before the
// long-poll waits).
export async function sessionStatusForRunner(
  db: Database,
  runner: RunnerRow,
  sessionId: string,
) {
  const [row] = await db
    .select({
      status: s.agentSession.status,
      inputSequence: s.agentSession.inputSequence,
      runnerId: s.agentSession.runnerId,
    })
    .from(s.agentSession)
    .where(
      and(
        eq(s.agentSession.organizationId, runner.organizationId),
        eq(s.agentSession.id, sessionId),
      ),
    );
  return row?.runnerId === runner.id ? row : undefined;
}

// The session's usage with the current run's report in place of the one
// before it: a run reports its totals so far, so a report resent or
// repeated by a later batch replaces, never adds. A run is one claim,
// named by the session token it was issued.
export function runUsage(session: SessionRow) {
  return session.usage?.[runKey(session)];
}
const runKey = (session: SessionRow) =>
  session.accessTokenId ?? `attempt-${session.attempts}`;
function withRunUsage(session: SessionRow, usage: SessionUsage | undefined) {
  if (!usage) return {};
  return { usage: { ...session.usage, [runKey(session)]: usage } };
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

export async function completeRun(
  db: Database,
  runner: RunnerRow,
  sessionId: string,
  body: {
    leaseToken: string;
    outcome: "completed" | "failed";
    summary?: string;
    error?: string;
    branch?: string;
    headSha?: string;
    lastSeq: number;
    usage?: SessionUsage;
  },
  now = new Date(),
) {
  // Bind a replay to the exact attempt and payload. Never keep a live
  // lease or expose the receipt in the synchronized session.
  const usage = body.usage;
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
        body.branch,
        body.headSha,
        usage && [
          usage.inputTokens,
          usage.outputTokens,
          usage.turns,
          usage.model,
          usage.costUsd,
        ],
      ]),
    )
    .digest("hex");
  let queued = false;
  const result = await writeAndPublish(
    db,
    runner.organizationId,
    async (tx, publish) => {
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
      // Older runners may report a push even for a review. Its branch
      // remains the one it reviewed, including for any continuation.
      const branch = session.readOnly ? undefined : body.branch;
      const headSha = session.readOnly ? undefined : body.headSha;
      if (
        headSha !== undefined &&
        (!branch || !pushedSha.safeParse(headSha).success)
      )
        throw new DomainError(
          "validation",
          "Report the full commit SHA with its pushed branch.",
        );
      if (body.lastSeq !== session.runnerSequence)
        throw new SequenceGap(session.runnerSequence);
      requireStep(agentSession, session.status, "finish");
      if (branch && !branchShape.test(branch))
        throw new DomainError("validation", "That branch name is not valid.");
      const summary =
        body.summary?.slice(0, limits.text) ?? session.resultSummary;
      const error =
        body.outcome === "failed"
          ? (body.error?.slice(0, 4000) ?? "The agent stopped with an error.")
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
      // With no repository the agent worked in a scratch workspace the
      // runner discards now: what it changed was not kept, and every
      // surface says so instead of reading the outcome as success.
      const discardedFiles =
        session.repositoryId || session.repositoryUrl || branch
          ? null
          : await changedFileCount(tx, session.id);
      let pendingPublication: SessionCompletion | null = null;
      if (body.outcome === "completed" && branch) {
        const agent = await agentOf(tx, session);
        pendingPublication = {
          organizationId: session.organizationId,
          sessionId: session.id,
          agentId: session.agentId,
          ownerId: agent?.ownerId ?? session.requestedById,
          agentName: agent?.name ?? "An agent",
          agentHandle: agent?.handle ?? "agent",
          requestedById: session.requestedById,
          projectId: session.projectId,
          workItemId: session.workItemId,
          repositoryId: session.repositoryId,
          repositoryUrl: session.repositoryUrl,
          baseBranch: session.baseBranch,
          branch,
          title: session.title,
          summary,
          attempt: session.attempts,
        };
      }
      queued = !!pendingPublication;
      const row = await updateSession(
        tx,
        session,
        {
          status: body.outcome,
          resultSummary: summary,
          discardedFiles,
          error,
          branch: branch ?? session.branch,
          headSha: headSha ?? null,
          completionReceipt: receipt,
          pendingPublication,
          publicationDueAt: pendingPublication ? now : null,
          eventSequence,
          leaseToken: null,
          leaseExpiresAt: null,
          completedAt: now,
          ...withRunUsage(session, body.usage),
        },
        now,
      );
      await projectSession(tx, row);
      await notifyFinished(tx, row);
      publish(threadEvent(row, "status"));
      return sessionEntity(row, []);
    },
  );
  // Fast path after commit. A crash here leaves the same work for the
  // worker. Code deduplicates by session and attempt.
  if (queued) await publishBranch(db, runner.organizationId, sessionId, now);
  return result;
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
          message: `The branch ${completion.branch} is pushed, but Lictory could not open its pull request ${failures} times. It keeps trying; check the code connection in the organization's settings.`,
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

// A runner hands a session back at once instead of letting its lease expire:
// it is shutting down, or cannot run it now and says why. The attempt is
// given back: nothing failed.
export async function releaseRun(
  db: Database,
  runner: RunnerRow,
  sessionId: string,
  leaseToken: string,
  now = new Date(),
  usage?: SessionUsage,
  reason?: WorkWait,
) {
  return writeAndPublish(db, runner.organizationId, async (tx, publish) => {
    const session = await leased(tx, runner, sessionId, leaseToken, now);
    requireStep(agentSession, session.status, "requeue");
    const eventSequence = await appendEvents(tx, session, [
      {
        type: "status",
        data: {
          phase: "requeued",
          status: "queued",
          message: reason
            ? `${runner.name} gave the session back: ${reason.text}`
            : `${runner.name} shut down; the session is queued again.`,
        },
      },
    ]);
    await endRun(tx, session);
    const worked =
      session.startedAt &&
      now.getTime() - session.startedAt.getTime() > WORKED_MS;
    const returns = reason ? (worked ? 1 : session.returns + 1) : 0;
    const delay = Math.min(RETURNED_MS * 2 ** (returns - 1), RETURNED_MAX_MS);
    const row = await updateSession(
      tx,
      session,
      {
        status: "queued",
        runnerId: null,
        returns,
        waitingFor: reason
          ? {
              ...reason,
              runnerId: runner.id,
              at: now.toISOString(),
              notBefore: new Date(now.getTime() + delay).toISOString(),
            }
          : null,
        attempts: Math.max(0, session.attempts - 1),
        leaseToken: null,
        leaseExpiresAt: null,
        runnerSequence: 0,
        eventSequence,
        assignedAt: null,
        startedAt: null,
        // What the handed-back run used stays with the session.
        ...withRunUsage(session, usage),
      },
      now,
    );
    await projectSession(tx, row);
    await signalFactory(tx, { organizationId: row.organizationId });
    publish(threadEvent(row, "status"));
    return { status: row.status };
  });
}

// The session's repository, with credentials when the code host integration
// brokers them (ports.ts).
export async function sessionWorkspace(
  db: Database,
  runner: RunnerRow,
  sessionId: string,
  leaseToken: string,
  now = new Date(),
) {
  const { session, ownerId } = await factoryWrite(
    db,
    runner.organizationId,
    async (tx) => {
      const session = await leased(tx, runner, sessionId, leaseToken, now);
      return { session, ownerId: (await agentOf(tx, session)).ownerId };
    },
  );
  const repository = await resolveSessionWorkspace({ ...session, ownerId });
  return { repository };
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
    const message = `Lictory could not open a pull request for ${session.branch ?? "the session's branch"}: ${reason} The branch is pushed; open the pull request on the code host, or fix access and retry the session.`;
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
          message: `Pushed to pull request #${pullRequest.number}: ${pullRequest.title}`,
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
  const eventSequence = await appendEvents(tx, session, [
    {
      type: "status",
      data: {
        phase: "pull_request",
        status: session.status,
        message: `Opened pull request #${input.number}: ${input.title}`,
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

// The model proxy may serve this lease: the session is running, its agent
// uses the built-in harness and Lictory Intelligence is enabled.
export async function modelAccess(
  db: Database,
  runner: RunnerRow,
  sessionId: string,
  leaseToken: string,
  now = new Date(),
) {
  return factoryWrite(db, runner.organizationId, async (tx) => {
    const session = await leased(tx, runner, sessionId, leaseToken, now);
    if (session.status !== "running")
      throw new DomainError(
        "conflict",
        `The model is available only while the session is running; it is ${session.status}.`,
        undefined,
        "invalid_state",
      );
    const agent = await agentOf(tx, session);
    if (agent.harness !== "lictory")
      throw new DomainError(
        "forbidden",
        "Only the built-in harness uses Lictory's model proxy.",
      );
    requireModel();
    return { organizationId: session.organizationId, sessionId: session.id };
  });
}

// --------------------------------------------------------------- recovery

// Sessions whose runner stopped renewing the lease return to the queue, or
// fail once their attempts are used up; sessions that worked past their
// agent's limit fail. Safe to run concurrently (rows are claimed with SKIP
// LOCKED) and bounded per call.
export async function recoverExpiredSessions(
  db: Database,
  options: { now?: Date; organizationId?: string; limit?: number } = {},
) {
  const now = options.now ?? new Date();
  // A session past its work limit fails rather than return to the queue.
  const outcome = {
    requeued: 0,
    failed: await stopOvertimeSessions(db, { ...options, now }),
  };
  const candidates = await db
    .select({
      id: s.agentSession.id,
      organizationId: s.agentSession.organizationId,
    })
    .from(s.agentSession)
    .where(
      and(
        inArray(s.agentSession.status, ACTIVE),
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
            eq(s.agentSession.id, candidate.id),
            inArray(s.agentSession.status, ACTIVE),
            lt(s.agentSession.leaseExpiresAt, now),
          ),
        )
        .for("update", { skipLocked: true });
      if (!session) return;
      requireStep(agentSession, session.status, "requeue");
      const exhausted = session.attempts >= session.maxAttempts;
      const [holder] = session.runnerId
        ? await tx
            .select({ hosted: s.runner.hosted })
            .from(s.runner)
            .where(eq(s.runner.id, session.runnerId))
        : [];
      const message = holder?.hosted
        ? exhausted
          ? `Lictory's worker stopped ${session.attempts} times while running this session; it failed. Retry it.`
          : `Lictory's worker stopped while running this session; it continues from its log (attempt ${session.attempts} of ${session.maxAttempts} used).`
        : exhausted
          ? `The machine stopped responding ${session.attempts} times; the session failed. Retry it when a machine is available.`
          : `The machine stopped responding; the session is queued again (attempt ${session.attempts} of ${session.maxAttempts} used).`;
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

// "2 h", "1 h 30 min", "45 min".
function workTime(minutes: number) {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (!hours) return `${rest} min`;
  return rest ? `${hours} h ${rest} min` : `${hours} h`;
}

// A runner agent's session that worked longer than its agent allows fails
// (docs/internals/factory.md#limits); time spent waiting on a person does
// not count. Its runner loses the lease and stops the harness, and its
// claim ends like any failed session's. Safe to run concurrently.
async function stopOvertimeSessions(
  db: Database,
  options: { now: Date; organizationId?: string; limit?: number },
) {
  const { now } = options;
  const at = sql`${now.toISOString()}::timestamptz`;
  const overtime = () =>
    and(
      inArray(s.agentSession.status, [...SLOT_STATUSES]),
      isNull(s.agentSession.waitingFor),
      eq(s.agent.kind, "runner"),
      // A machine keeps the time of its attempts itself.
      eq(s.agentSession.generation, 0),
      // A fleet stops its own.
      isNull(s.agent.fleetAgentId),
      // A session an older release started has no clock: its last write
      // stands in for the start of its stretch.
      sql`coalesce(${s.agentSession.workingSince}, ${s.agentSession.updatedAt}) + make_interval(secs => ${s.agent.maxWorkMinutes} * 60 - ${s.agentSession.workedSeconds}) <= ${at}`,
    );
  const candidates = await db
    .select({
      id: s.agentSession.id,
      organizationId: s.agentSession.organizationId,
    })
    .from(s.agentSession)
    .innerJoin(s.agent, eq(s.agent.id, s.agentSession.agentId))
    .where(
      and(
        overtime(),
        options.organizationId
          ? eq(s.agentSession.organizationId, options.organizationId)
          : undefined,
      ),
    )
    .limit(options.limit ?? 20);
  let stopped = 0;
  for (const candidate of candidates) {
    await writeAndPublish(db, candidate.organizationId, async (tx, publish) => {
      const [found] = await tx
        .select({ session: s.agentSession, agent: s.agent })
        .from(s.agentSession)
        .innerJoin(s.agent, eq(s.agent.id, s.agentSession.agentId))
        .where(
          and(
            eq(s.agentSession.organizationId, candidate.organizationId),
            eq(s.agentSession.id, candidate.id),
            overtime(),
          ),
        )
        .for("update", { of: s.agentSession, skipLocked: true });
      if (!found) return;
      const { session, agent } = found;
      requireStep(agentSession, session.status, "overrun");
      const message = `Stopped after ${workTime(agent.maxWorkMinutes)} of work. Retry starts it over; raise the limit on ${agent.name}'s page.`;
      const eventSequence = await appendEvents(tx, session, [
        {
          type: "status",
          data: { phase: "failed", status: "failed", message },
        },
      ]);
      await endRun(tx, session);
      const row = await updateSession(
        tx,
        session,
        {
          status: "failed",
          leaseToken: null,
          leaseExpiresAt: null,
          eventSequence,
          error: message,
          completedAt: now,
          // The whole stretch, also for a session without a clock (its
          // last write stood in): the claim it held reads it to tell a
          // stop at the limit from other failures.
          workedSeconds:
            session.workedSeconds +
            Math.max(
              0,
              Math.floor(
                (now.getTime() -
                  (session.workingSince ?? session.updatedAt).getTime()) /
                  1000,
              ),
            ),
          workingSince: null,
        },
        now,
      );
      await projectSession(tx, row);
      await notifyFinished(tx, row);
      publish(threadEvent(row, "status"));
      stopped++;
    });
  }
  return stopped;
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
  usage?: SessionUsage,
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
    // A step's usage not yet written with an event is kept with it.
    if (usage)
      await projectSession(
        tx,
        await updateSession(tx, session, withRunUsage(session, usage)),
      );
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
