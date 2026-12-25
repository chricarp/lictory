import {
  and,
  asc,
  count,
  eq,
  isNotNull,
  isNull,
  lt,
  or,
  sql,
} from "drizzle-orm";
import { agentSession, machine } from "@lictory/core/contracts/state-machines";
import * as s from "@lictory/core/db/schema";
import { recordAuditEvent } from "@lictory/core/domain/audit";
import { DomainError, requireStep } from "@lictory/core/domain/errors";
import { agentsMayWork } from "@lictory/core/domain/parts";
import type { Database, Tx } from "@lictory/core/domain/service";
import { steeringText } from "@lictory/core/factory/agents";
import {
  SLOT_STATUSES,
  type SessionWait,
} from "@lictory/core/factory/entities";
import { environmentFor } from "@lictory/core/factory/environment";
import { sessionInstructions } from "@lictory/core/factory/instructions";
import {
  deliverHeld,
  messagesAfter,
  onMachine,
} from "@lictory/core/factory/machines/attempts";
import {
  hash,
  leaseEnd,
  live,
  newSecret,
  own,
  timing,
  toolOf,
  type Machine,
} from "@lictory/core/factory/machines/base";
import {
  answersOf,
  continuation,
  firstPrompt,
  MAX_MESSAGES,
  nextTask,
  sinceCheckpoint,
} from "@lictory/core/factory/machines/prompt";
import {
  attemptsOf,
  moveSession,
  type Publish,
} from "@lictory/core/factory/machines/recovery";
import {
  assignedVersions,
  settleNow,
} from "@lictory/core/factory/machines/versions";
import {
  inheritWork,
  keptConversation,
  lastBranch,
  savedWork,
  savedTrees,
  trailers,
} from "@lictory/core/factory/machines/work";
import { knownSessionRepository } from "@lictory/core/factory/ports";
import { repositoryName } from "@lictory/core/factory/protocol";
import { runs } from "@lictory/core/factory/runners";
import {
  assignedRepository,
  issueSessionToken,
  memberName,
  ownerRemains,
  threadEvent,
  writeAndPublish,
} from "@lictory/core/factory/sessions";
import {
  appendEvents,
  projectSession,
  updateSession,
  type SessionRow,
} from "@lictory/core/factory/store";
import { allowance } from "@lictory/core/factory/task-limits";
import { taskBranches } from "@lictory/core/factory/task-tree";
import {
  grantCrew,
  CrewWait,
  modelProfile,
} from "@lictory/core/factory/machines/crew";
import { takeProbe } from "@lictory/core/gateway/breaker";
import { revokeModelAccess } from "@lictory/core/gateway/grant";
import { platformUrl } from "@lictory/core/lib/auth-base-url";
import { paths } from "@lictory/core/lib/paths";
import type { Wait } from "@lictory/machine-protocol/causes";
import {
  SESSION_TRAILER,
  type Assignment,
} from "@lictory/machine-protocol/protocol";

// Which session a machine takes next, and everything it needs for it.

type AgentRow = typeof s.agent.$inferSelect;

// Sessions one claim looks at, the most urgent first.
const LOOKS = 50;
// Another machine's reason stands this long before this one replaces it.
const REASON_MS = 60_000;
// However little of its working time is left, an agent can come to an end.
const LEAST_SECONDS = 5 * 60;

const q = s.agentSession;
// Its last attempt is over. One that was stopped may still save its work.
const free = sql`not exists (select 1 from ${s.sessionAttempt} a where a.organization_id = ${q.organizationId}
  and a.session_id = ${q.id} and a.state in ('assigned', 'running', 'waiting'))`;
const isDue = or(isNull(q.notBefore), lt(q.notBefore, sql`now()`));
// Whom a person just answered goes first, and what has begun goes on before
// anything new begins.
const urgency = [
  sql`case when ${q.nextReason} in ('answer','tasks') then 0 else 1 end`,
  sql`${q.generation} = 0`,
  asc(q.createdAt),
  asc(q.id),
];
// Sessions of an agent count wherever they run, as for every runner.
const agentHasRoom = sql`(select count(*) from ${q} busy where busy.organization_id = ${q.organizationId}
  and busy.agent_id = ${q.agentId} and busy.status in ${SLOT_STATUSES}) < ${s.agent.maxConcurrentSessions}`;

const takes = (by: Machine) =>
  and(
    eq(q.organizationId, by.organizationId),
    eq(q.status, "queued"),
    agentsMayWork(by.organizationId),
    eq(s.agent.kind, "runner"),
    runs(by, "agent"),
    isNull(s.agent.archivedAt),
    or(isNull(q.requestedRunnerId), eq(q.requestedRunnerId, by.id)),
    by.ownerId ? eq(s.agent.ownerId, by.ownerId) : undefined,
  );

const accepts = (row: Machine) =>
  !row.revokedAt && !row.refusing && machine.allows(row.state, "drain");
export async function liveOn(tx: Tx | Database, by: Machine) {
  const [row] = await tx
    .select({ n: count() })
    .from(s.sessionAttempt)
    .where(
      and(
        eq(s.sessionAttempt.organizationId, by.organizationId),
        eq(s.sessionAttempt.runnerId, by.id),
        live,
      ),
    );
  return row!.n;
}

// What an idle long poll asks between claims: whether `claim` could do
// something now, and if not, in how many milliseconds a session is due.
export async function machineProbe(db: Database, by: Machine) {
  const [row] = await db
    .select({
      queued: sql<boolean>`coalesce(bool_or(${isDue}), false)`,
      due: sql<
        number | null
      >`extract(epoch from min(${q.notBefore}) filter (where ${q.notBefore} > now()) - now()) * 1000`,
    })
    .from(q)
    .innerJoin(s.agent, own(s.agent, q.organizationId, q.agentId))
    .where(and(takes(by), free, agentHasRoom));
  return {
    queued: row!.queued,
    dueMs: row!.due === null ? null : Number(row!.due),
  };
}

// Why a session cannot run here now.
class OutOfTime extends Error {}
class Waits extends Error {
  constructor(readonly wait: Wait) {
    super(wait.text);
  }
}
const setup = (text: string): Wait => ({ on: "setup", text });

// Hands the machine the next session it can run, or null.
export const claim = (db: Database, by: Machine): Promise<Assignment | null> =>
  writeAndPublish(db, by.organizationId, async (tx, publish) => {
    const [self] = (await tx
      .select()
      .from(s.runner)
      .where(own(s.runner, by.organizationId, by.id))) as Machine[];
    if (!self || !accepts(self)) return null;
    if ((await liveOn(tx, self)) >= self.report.slots) return null;
    const queue = await tx
      .select({ id: q.id, agentId: q.agentId, requestedById: q.requestedById })
      .from(q)
      .innerJoin(s.agent, own(s.agent, q.organizationId, q.agentId))
      .where(and(takes(self), isDue, free, agentHasRoom))
      .orderBy(...urgency)
      .limit(LOOKS);
    // What one session of an agent waits for, its next ones wait for too.
    const blocked = new Map<string, Wait>();
    let current: Machine | null = null;
    for (const next of queue) {
      const [session] = await tx
        .select()
        .from(q)
        .where(
          and(
            own(q, by.organizationId, next.id),
            eq(q.status, "queued"),
            isDue,
            free,
          ),
        )
        .for("update", { skipLocked: true });
      if (!session) continue;
      requireStep(agentSession, session.status, "assign");
      // Claims of one agent's sessions take turns here, so machines never
      // exceed its limit together. Whoever has the machine already waits for
      // nobody.
      const [agent] = await tx
        .select()
        .from(s.agent)
        .where(own(s.agent, by.organizationId, session.agentId))
        .for("no key update", current ? { skipLocked: true } : {});
      if (!agent || agent.archivedAt) continue;
      const [working] = await tx
        .select({ n: count() })
        .from(q)
        .where(
          and(
            eq(q.organizationId, by.organizationId),
            eq(q.agentId, agent.id),
            sql`${q.status} in ${SLOT_STATUSES}`,
          ),
        );
      if (working!.n >= agent.maxConcurrentSessions) continue;
      if (!(await ownerRemains(tx, session, agent, publish))) continue;
      if (!current) {
        // The machine after the session. Its room and its versions are
        // checked again under its lock.
        const [row] = (await tx
          .select()
          .from(s.runner)
          .where(own(s.runner, by.organizationId, by.id))
          .for("no key update")) as Machine[];
        if (!row || !accepts(row)) return null;
        current = await settleNow(tx, row);
        if ((await liveOn(tx, current)) >= current.report.slots) return null;
      }
      const tool = toolOf(agent.harness);
      if (!tool || !current.report.harnesses.some((h) => h.id === tool))
        continue;
      const key = `${agent.id} ${session.requestedById}`;
      const known = blocked.get(key);
      const on = current;
      try {
        if (known) throw new Waits(known);
        // One that has to wait leaves nothing behind.
        return await tx.transaction((inner) =>
          assign(inner, on, session, agent, tool, publish),
        );
      } catch (error) {
        if (error instanceof OutOfTime) {
          await moveSession(
            tx,
            session,
            {
              status: "failed",
              error: error.message,
              completedAt: new Date(),
              waitingFor: null,
              taskWait: null,
            },
            { phase: "failed", message: error.message },
            publish,
          );
          continue;
        }
        if (error instanceof CrewWait) {
          await waits(tx, on, session, setup(error.message));
          continue;
        }
        if (!(error instanceof Waits)) throw error;
        if (!["host", "setup"].includes(error.wait.on))
          blocked.set(key, error.wait);
        await waits(tx, on, session, error.wait);
      }
    }
    return null;
  });

// A queued session never waits silently.
async function waits(tx: Tx, by: Machine, session: SessionRow, wait: Wait) {
  const before = session.waitingFor;
  const until = wait.until ?? null;
  if (
    before &&
    ((before.text === wait.text && before.until === until) ||
      (before.runnerId !== by.id &&
        Date.now() - Date.parse(before.at) < REASON_MS))
  )
    return;
  const waitingFor: SessionWait = {
    text: wait.text.slice(0, 400),
    until,
    runnerId: by.id,
    at: new Date().toISOString(),
    on: wait.on,
    since: wait.since ?? new Date().toISOString(),
    ...(wait.connectionId && { connectionId: wait.connectionId }),
  };
  await projectSession(
    tx,
    await updateSession(tx, session, {
      waitingFor,
      // Nobody has to ask before then. A plan that is not signed in, or in
      // use, on this machine may be free on another.
      ...(until &&
        wait.on !== "sign_in" &&
        wait.on !== "slot" && { notBefore: new Date(until) }),
    }),
  );
}

// People's input up to here has reached an agent of this session.
async function heard(tx: Tx, session: SessionRow) {
  if (!onMachine(session)) return 0;
  const [last] = await tx
    .select({ acked: s.sessionAttempt.inputAcked })
    .from(s.sessionAttempt)
    .where(
      and(
        attemptsOf(session),
        eq(s.sessionAttempt.generation, session.generation),
      ),
    );
  return last?.acked ?? 0;
}

// Where it works, or why it cannot.
async function placeOf(tx: Tx, session: SessionRow) {
  const { url, refused } = await assignedRepository(tx, session);
  if (refused) throw new Waits(setup(refused));
  if (!url || !session.branch)
    throw new Waits(
      setup(
        "This session has no repository, and machines work in one. Link a repository to its project.",
      ),
    );
  const known = await knownSessionRepository(tx, session);
  return { url, known, branch: session.branch };
}

// What its project puts around the repository, or why it cannot work here.
async function surroundings(
  tx: Tx,
  by: Machine,
  session: SessionRow,
  repositoryId: string | undefined,
) {
  const given = await environmentFor(tx, session, repositoryId).catch(
    (error) => {
      throw error instanceof DomainError
        ? new Waits(setup(error.message))
        : error;
    },
  );
  if (given.allowedHosts && by.report.isolation !== "container")
    throw new Waits(
      setup(
        `This project limits which hosts its sessions reach, and ${by.name} runs them without a container, so it cannot hold them to it. Use a machine with containers.`,
      ),
    );
  return given;
}

// Its branch is its own and nobody made it yet: one that is there already is
// somebody else's.
async function isFresh(tx: Tx, session: SessionRow) {
  const short = session.id.replaceAll("-", "").slice(0, 8);
  if (
    session.parentSessionId ||
    session.readOnly ||
    !session.branch?.endsWith(`-${short}`)
  )
    return false;
  const [began] = await tx
    .select({ id: s.sessionAttempt.id })
    .from(s.sessionAttempt)
    .where(and(attemptsOf(session), isNotNull(s.sessionAttempt.startedAt)))
    .limit(1);
  if (began) return false;
  // A runner of the first protocol may have pushed it.
  const [ran] = await tx
    .select({ sequence: s.agentSessionEvent.sequence })
    .from(s.agentSessionEvent)
    .where(
      and(
        eq(s.agentSessionEvent.organizationId, session.organizationId),
        eq(s.agentSessionEvent.sessionId, session.id),
        eq(s.agentSessionEvent.type, "status"),
        sql`${s.agentSessionEvent.data}->>'phase' = 'assigned' and not (${s.agentSessionEvent.data} ? 'reason')`,
      ),
    )
    .limit(1);
  return !ran;
}

// What people call it: its work item, or itself.
async function nameOf(tx: Tx, session: SessionRow) {
  const [item] = session.workItemId
    ? await tx
        .select({ key: s.project.key, number: s.workItem.number })
        .from(s.workItem)
        .innerJoin(
          s.project,
          own(s.project, s.workItem.organizationId, s.workItem.projectId),
        )
        .where(own(s.workItem, session.organizationId, session.workItemId))
    : [];
  return item
    ? `${item.key}-${item.number}`
    : `session-${session.id.slice(0, 8)}`;
}

async function assign(
  tx: Tx,
  by: Machine,
  queued: SessionRow,
  agent: AgentRow,
  tool: NonNullable<ReturnType<typeof toolOf>>,
  publish: Publish,
): Promise<Assignment> {
  const { organizationId } = queued;
  if (
    queued.projectId &&
    agent.projectIds &&
    !agent.projectIds.includes(queued.projectId)
  )
    throw new Waits(
      setup(
        "This agent can no longer work in this project. Ask its owner to change its scope.",
      ),
    );
  const { url, known, branch } = await placeOf(tx, queued);
  const down = await takeProbe(
    tx,
    [{ organizationId, kind: "host", key: repositoryName(url) }],
    queued.id,
  );
  if (down) throw new Waits(down);
  const fresh = await isFresh(tx, queued);
  const inherited = await inheritWork(tx, queued);
  // A run that ended with its question open left what was said behind it.
  const session = {
    ...inherited,
    inputSequence: await deliverHeld(tx, inherited),
  };
  const told = await heard(tx, session);
  const messages = await messagesAfter(tx, session, 0);
  // A message that came meanwhile is work for the agent after all.
  const publishOnly =
    session.nextReason === "publish" && !messages.some((m) => m.seq > told);
  const around = await surroundings(
    tx,
    by,
    session,
    publishOnly ? undefined : known?.id,
  );
  const reason =
    session.nextReason === "publish" && !publishOnly
      ? "answer"
      : session.nextReason;

  const conversation = await keptConversation(tx, session);
  const knows =
    conversation && conversation.of.id !== session.id
      ? 0
      : Math.min(told, conversation?.inputSequence ?? told);
  // Only the original child may hear a targeted message. Keep the unacknowledged
  // tail in the input queue, including after a conversation restore.
  const pending = messages.filter((m) => !m.memberId || m.seq > knows);
  // The prompt holds only so much. The rest is delivered whole.
  let room = MAX_MESSAGES;
  const overflow = pending.findIndex(({ from, text, memberId }, i) => {
    if (memberId) return true;
    room -= from.length + 2 + text.length + (i ? 2 : 0);
    return room < 0;
  });
  const prompted =
    overflow < 0 ? session.inputSequence : pending[overflow]!.seq - 1;
  if (overflow >= 0) pending.length = overflow;
  // What an agent heard after its conversation was kept it has to hear again.
  const inheritsFrom =
    conversation && conversation.of.id !== session.id ? conversation.of : null;

  const task = { ...session, nextReason: reason };
  const news = {
    activity: await sinceCheckpoint(tx, task),
    messages: pending,
    answers: onMachine(session) ? await answersOf(tx, session) : [],
  };

  const attemptId = crypto.randomUUID();
  const generation = session.generation + 1;
  const leaseToken = newSecret("lease_");
  const maxSeconds = await allowance(
    tx,
    session,
    Math.max(LEAST_SECONDS, agent.maxWorkMinutes * 60 - session.workedSeconds),
  );
  if (maxSeconds === null)
    throw new OutOfTime("This task tree has reached its working time limit.");
  if (maxSeconds < 1)
    throw new Waits(
      setup("Waiting for another task to release its unused working time."),
    );
  const deadline = new Date(Date.now() + maxSeconds * 1000);
  const [before] = await tx
    .select({ id: s.sessionAttempt.id })
    .from(s.sessionAttempt)
    .where(
      and(
        attemptsOf(session),
        eq(s.sessionAttempt.generation, session.generation),
      ),
    );
  // A lost machine may have come back until now.
  if (before) await revokeModelAccess(tx, before.id);
  const agents = publishOnly ? [] : assignedVersions(by, tool);
  await tx.insert(s.sessionAttempt).values({
    id: attemptId,
    organizationId,
    sessionId: session.id,
    generation,
    runnerId: by.id,
    reason,
    agents: Object.fromEntries(agents.map((a) => [a.id, a.version])),
    secretIds: around.secretIds,
    leaseHash: hash(leaseToken),
    leaseExpiresAt: leaseEnd(),
    allocatedSeconds: maxSeconds,
    deadline,
    inputCursor: session.inputSequence,
    prompted,
    // Until the agent runs, nothing of the prompt has reached it.
    inputAcked: told,
  });
  const crew = publishOnly
    ? { access: null, helpers: [], disabled: [], missing: [] }
    : await grantCrew(tx, by, session, {
        organizationId,
        sessionId: session.id,
        attemptId,
        agent,
        requestedById: session.requestedById,
        hostsLimited:
          around.allowedHosts !== null || by.report.hostsLimited === true,
      });
  if ("wait" in crew && crew.wait) throw new Waits(crew.wait);
  const { access, helpers, disabled, missing } = crew;
  if (helpers.length) {
    for (const harness of new Set(helpers.map((h) => h.harness)))
      if (harness !== tool) agents.push(...assignedVersions(by, harness));
    await tx
      .update(s.sessionAttempt)
      .set({ agents: Object.fromEntries(agents.map((a) => [a.id, a.version])) })
      .where(own(s.sessionAttempt, organizationId, attemptId));
  }
  const token = publishOnly
    ? null
    : await issueSessionToken(tx, session, agent);

  if (around.secretIds.length)
    await recordAuditEvent(tx, {
      organizationId,
      actor: null,
      action: "agent_session.secrets_assigned",
      target: { type: "agentSession", id: session.id, label: session.title },
      detail: {
        machine: by.name,
        names: around.environment.secrets.map(({ name }) => name),
      },
    });
  const eventSequence = await appendEvents(tx, session, [
    {
      type: "status",
      data: {
        phase: "assigned",
        status: "assigned",
        message: publishOnly
          ? `${by.name} publishes the saved work.`
          : `${by.name} took the session${generation > 1 ? ` (attempt ${generation})` : ""}.`,
        runnerId: by.id,
        runnerName: by.name,
        attempt: generation,
        reason,
        ...(agents[0] && { version: agents[0].version }),
      },
    },
    ...missing.map((message) => ({
      type: "status" as const,
      data: { phase: "crew", message },
    })),
  ]);
  const saved = await savedWork(tx, session);
  const branchSha = await lastBranch(tx, session);
  const row = await updateSession(tx, session, {
    status: "assigned",
    generation,
    attempts: generation,
    agentCount: 0,
    workingCount: 0,
    inputSequence: session.inputSequence,
    nextReason: reason,
    runnerId: by.id,
    headSha: null,
    completionReceipt: null,
    leaseToken: null,
    leaseExpiresAt: null,
    notBefore: null,
    parkedAt: null,
    cause: null,
    error: null,
    eventSequence,
    accessTokenId: token?.id ?? null,
    assignedAt: new Date(),
  });
  await projectSession(tx, row);
  publish(threadEvent(row, "status"));

  const [organization] = await tx
    .select({ slug: s.organization.slug })
    .from(s.organization)
    .where(eq(s.organization.id, organizationId));
  const base = platformUrl().replace(/\/+$/, "");
  const sessionUrl = `${base}${paths.factorySession(organization!.slug, row.id)}`;
  const guidance = [
    sessionInstructions({
      instructions: await steeringText(tx, agent, session.steeringVersion),
      readOnly: session.readOnly,
    }),
    session.startedBySessionId && !session.taskPullRequest
      ? "Your lead will review and merge your branch. Leave opening the pull request to the lead."
      : "",
    agent.mayStartTasks && session.workItemId && !session.readOnly
      ? `In organization ${organizationId} you may start a separate task with Lictory's startAgentTask, choosing a machine agent from listAgents. It starts from your last saved work or the base. Use listAgentTasks and stopAgentTask for your own tasks. To release this machine call waitForAgentTasks and end your turn. On return review the results and merge the branches you choose from origin, then check the combined change.`
      : "",
  ]
    .filter(Boolean)
    .join("\n\n");
  const model = access?.model ?? agent.model;
  return {
    attemptId,
    leaseToken,
    generation,
    job: {
      id: row.id,
      name: await nameOf(tx, row),
      title: row.title,
      named: true,
      ...(row.readOnly && { readOnly: true }),
      prompt: firstPrompt(task, guidance, news),
      ...(inheritsFrom && { conversationOf: inheritsFrom.id }),
      continuation: inheritsFrom
        ? nextTask(
            task,
            inheritsFrom.steeringVersion === session.steeringVersion
              ? null
              : guidance,
            news,
          )
        : onMachine(session)
          ? continuation(task, {
              activity: news.activity,
              messages: pending.filter((m) => m.seq > knows),
              answers: news.answers.filter((a) => a.seq > knows),
            })
          : null,
      ...(publishOnly && { publishOnly }),
      interactive: false,
      url: sessionUrl,
      trailers: [
        `${SESSION_TRAILER}${sessionUrl}`,
        ...trailers({
          "Lictory-Requested-By": await memberName(tx, row.requestedById),
          "Lictory-Agent": agent.name,
          "Lictory-Model": model,
        }),
      ],
    },
    repository: {
      key: known?.id ?? repositoryName(url),
      cloneUrl: url,
      baseBranch: row.baseBranch ?? known?.defaultBranch ?? "main",
      branch,
      ...(fresh && { fresh }),
      // Without a credential of its own nothing can be pushed there.
      ...(!known && { patchOnly: true }),
      ...saved,
      tasks: await taskBranches(tx, session),
      worktrees: publishOnly ? [] : await savedTrees(tx, session),
      branchSha,
      setupCommand: around.setupCommand,
      ...(known && { setupBranch: known.defaultBranch }),
    },
    profile: {
      harness: tool,
      model,
      options: agent.toolOptions,
      runtimeMode: agent.runtimeMode,
      ...modelProfile(access),
      name: agent.name,
      way: session.way,
      helpers,
      disabled,
      missing,
    },
    agents,
    lictory: token && { mcpUrl: `${base}/api/mcp`, token: token.secret },
    environment: around.environment,
    secretIds: around.secretIds,
    allowedHosts: around.allowedHosts,
    inputCursor: prompted,
    deadline: deadline.toISOString(),
    maxSeconds,
    parkSeconds: timing.park,
    keepOpenSeconds: timing.keepOpen,
  };
}

// Sessions that could start if some machine had room, the most urgent first.
export const waitingWork = (tx: Tx, organizationId: string) =>
  tx
    .select({
      harness: s.agent.harness,
      ownerId: s.agent.ownerId,
      requestedRunnerId: q.requestedRunnerId,
      waitingFor: q.waitingFor,
    })
    .from(q)
    .innerJoin(s.agent, own(s.agent, q.organizationId, q.agentId))
    .where(
      and(
        eq(q.organizationId, organizationId),
        eq(q.status, "queued"),
        eq(s.agent.kind, "runner"),
        isNull(s.agent.archivedAt),
        // What waits for something else does not start for more room.
        sql`coalesce(${q.waitingFor}->>'on', 'slot') in ('slot', 'node', 'person')`,
        isDue,
        free,
        agentHasRoom,
      ),
    )
    .orderBy(...urgency)
    .limit(LOOKS);
