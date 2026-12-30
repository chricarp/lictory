import { isDeepStrictEqual } from "node:util";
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
import { asChosen, sessionHarness } from "@lictory/core/factory/chosen-model";
import {
  SLOT_STATUSES,
  waitEntity,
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
import { lockAssignments, runs } from "@lictory/core/factory/runners";
import {
  assignedRepository,
  issueSessionToken,
  memberName,
  notifyFinished,
  ownerRemains,
  threadEvent,
  retryAndPublish,
} from "@lictory/core/factory/sessions";
import {
  appendEvents,
  expireApprovals,
  projectSession,
  retryableWrite,
  updateSession,
  type SessionRow,
} from "@lictory/core/factory/store";
import { allowance, LEAST_SECONDS } from "@lictory/core/factory/task-limits";
import { taskBranches } from "@lictory/core/factory/task-tree";
import {
  grantCrew,
  CrewWait,
  modelProfile,
} from "@lictory/core/factory/machines/crew";
import { chooseConnection, connectionsOf } from "@lictory/core/gateway/choice";
import { takeProbe } from "@lictory/core/gateway/breaker";
import { revokeModelAccess } from "@lictory/core/gateway/grant";
import { platformUrl } from "@lictory/core/lib/auth-base-url";
import { paths } from "@lictory/core/lib/paths";
import type { Wait } from "@lictory/machine-protocol/causes";
import {
  SESSION_TRAILER,
  type Assignment,
} from "@lictory/machine-protocol/protocol";
import { tr } from "@lictory/core/i18n/text";

// Which session a machine takes next, and everything it needs for it.

type AgentRow = typeof s.agent.$inferSelect;

// Another machine's reason stands this long before this one replaces it.
const REASON_MS = 60_000;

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
const agentHasRoom = (organizationId: string) => sql`${q.agentId} not in (
  select busy.agent_id from ${q} busy
  join ${s.agent} a on a.organization_id = busy.organization_id and a.id = busy.agent_id
  where busy.organization_id = ${organizationId} and busy.status in ${SLOT_STATUSES}
  group by busy.agent_id, a.max_concurrent_sessions having count(*) >= a.max_concurrent_sessions)`;

const takes = (by: Machine) =>
  and(
    eq(q.organizationId, by.organizationId),
    eq(q.status, "queued"),
    agentsMayWork(by.organizationId),
    eq(s.agent.kind, "runner"),
    runs(by),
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
    .where(and(takes(by), free, agentHasRoom(by.organizationId)));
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

// What one claim asks about, at most: places it reads and sessions it tries.
const LOOKS = 20;
// Where a claim that reached LOOKS stopped: the sessions its machine looked at
// already. The next claim goes on behind them, so a session that can run is
// found behind any number that cannot. Another process starts at the top.
const walks = new Map<string, Set<string>>();
export const stoppedEarly = (by: Pick<Machine, "id">) => walks.has(by.id);

// Hands the machine the next session it can run, or null. It locks nothing
// while it looks. Each session it tries has a transaction of its own, so no
// heartbeat and no other machine waits for the whole queue.
export async function claim(
  db: Database,
  by: Machine,
): Promise<Assignment | null> {
  const seen = walks.get(by.id) ?? new Set<string>();
  walks.delete(by.id);
  const [self] = (await db
    .select()
    .from(s.runner)
    .where(own(s.runner, by.organizationId, by.id))) as Machine[];
  if (!self || !accepts(self)) return null;
  if ((await liveOn(db, self)) >= self.report.slots) return null;
  const queued: Queued[] = await db
    .select({
      id: q.id,
      organizationId: q.organizationId,
      agentId: q.agentId,
      requestedById: q.requestedById,
      nextReason: q.nextReason,
      projectId: q.projectId,
      repositoryId: q.repositoryId,
      repositoryUrl: q.repositoryUrl,
      branch: q.branch,
      readOnly: q.readOnly,
      way: q.way,
      crew: q.crew,
      chosenModel: q.chosenModel,
      steeredBy: q.steeredBy,
      waitingFor: q.waitingFor,
      byPerson: sql<boolean>`${q.startedByPolicy} is null and ${q.startedByResponsibility} is null`,
      // What it did, inherits or shares with other tasks can block it alone.
      alone: sql<boolean>`${q.generation} > 0 or ${q.parentSessionId} is not null
        or ${q.startedBySessionId} is not null or ${q.taskLimits} is not null`,
      name: s.agent.name,
      harness: s.agent.harness,
      model: s.agent.model,
      modelConnectionId: s.agent.modelConnectionId,
      projectIds: s.agent.projectIds,
      owned: sql<boolean>`exists (
        select 1 from ${s.member} m where m.organization_id = ${q.organizationId}
          and m.user_id = ${s.agent.ownerId})`,
    })
    .from(q)
    .innerJoin(s.agent, own(s.agent, q.organizationId, q.agentId))
    .where(and(takes(self), isDue, free, agentHasRoom(by.organizationId)))
    .orderBy(...urgency);
  const queue = queued.map((n) => asChosen(n, n));
  // Sessions that differ in nothing the reason depends on wait together.
  const hold = async (wait: Wait, same: (other: Queued) => boolean) => {
    const all = queue.filter((n) => n.nextReason !== "publish" && same(n));
    const ids = all.filter((n) => !stands(n.waitingFor, self, wait));
    if (ids.length)
      await retryableWrite(db, by.organizationId, (tx) =>
        writeWait(
          tx,
          by.organizationId,
          sql`id in ${ids.map((n) => n.id)}`,
          waitOf(self, wait),
          askAgain(wait),
        ),
      );
    for (const { id } of all) seen.add(id);
  };
  let connections: Awaited<ReturnType<typeof connectionsOf>> | undefined;
  const open = new Set<string>();
  let looks = 0;
  for (const next of queue) {
    if (seen.has(next.id)) continue;
    if (looks >= LOOKS) {
      walks.set(by.id, seen);
      return null;
    }
    seen.add(next.id);
    const publishes = next.nextReason === "publish";
    // An owner who left ends the session, whatever else it waits for.
    if (!publishes && next.owned) {
      // Recheck the model before skipping a setup wait. A connection change
      // can make the oldest session runnable immediately.
      if (next.waitingFor?.on === "setup") {
        connections ??= await connectionsOf(db, by.organizationId);
        const choice = chooseConnection(next, connections, next.requestedById);
        if (
          "problem" in choice &&
          choice.problem.slice(0, 400) === next.waitingFor.text
        )
          continue;
      }
      const place = placeKey(next);
      if (!open.has(place)) {
        looks++;
        const wait = await db.transaction((tx) => closed(tx, self, next));
        if (wait) {
          await hold(wait, (n) => n.owned && placeKey(n) === place);
          continue;
        }
        open.add(place);
      }
    }
    looks++;
    const { given, full, wait } = await retryAndPublish(
      db,
      by.organizationId,
      (tx, publish) => take(tx, self, next.id, publish),
    );
    if (given || full) return given ?? null;
    if (!wait || publishes) continue;
    // The lead's model and plan are common to every session of a requester.
    // A project, crew, repository or tree can block just one.
    if (wait.model)
      for (const n of queue) {
        if (
          n.nextReason !== "publish" &&
          n.agentId === next.agentId &&
          n.requestedById === next.requestedById &&
          isDeepStrictEqual(n.chosenModel, next.chosenModel)
        )
          seen.add(n.id);
      }
    else {
      const like = likeOf(next);
      await hold(wait.why, (n) => n.id !== next.id && likeOf(n) === like);
    }
  }
  return null;
}

// Hands the machine this session, or says why it waits.
type Taken = {
  given?: Assignment;
  // The machine takes nothing now.
  full?: true;
  wait?: { why: Wait; model: boolean };
};
async function take(
  tx: Tx,
  by: Machine,
  id: string,
  publish: Publish,
): Promise<Taken> {
  const [found] = await tx
    .select({ session: q })
    .from(q)
    .innerJoin(s.agent, own(s.agent, q.organizationId, q.agentId))
    .where(and(own(q, by.organizationId, id), takes(by), isDue, free))
    .for("update", { of: q, skipLocked: true });
  if (!found) return {};
  const { session } = found;
  requireStep(agentSession, session.status, "assign");
  // Claims of one agent's sessions take turns here, so machines never exceed
  // its limit together.
  const [its] = await tx
    .select()
    .from(s.agent)
    .where(own(s.agent, by.organizationId, session.agentId))
    .for("no key update");
  if (!its || its.archivedAt) return {};
  const agent = asChosen(its, session);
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
  if (working!.n >= agent.maxConcurrentSessions) return {};
  if (!(await ownerRemains(tx, session, agent, publish))) return {};
  // The machine after the session. Its room and its versions are checked
  // again under its lock.
  await lockAssignments(tx, by.id);
  const [row] = (await tx
    .select()
    .from(s.runner)
    .where(own(s.runner, by.organizationId, by.id))
    .for("no key update")) as Machine[];
  if (!row || !accepts(row)) return { full: true };
  const on = await settleNow(tx, row);
  if ((await liveOn(tx, on)) >= on.report.slots) return { full: true };
  const tool = toolOf(agent.harness);
  if (!tool || !on.report.harnesses.some((h) => h.id === tool)) return {};
  if (session.nextReason !== "publish") {
    const choice = chooseConnection(
      agent,
      await connectionsOf(tx, by.organizationId),
      session.requestedById,
    );
    if ("problem" in choice) {
      const why = setup(choice.problem);
      await waits(tx, on, session, why, true);
      return { wait: { why, model: true } };
    }
  }
  try {
    // One that has to wait leaves nothing behind.
    return {
      given: await tx.transaction((inner) =>
        assign(inner, on, session, agent, tool, publish),
      ),
    };
  } catch (error) {
    if (error instanceof OutOfTime) {
      await expireApprovals(tx, session.id);
      const failed = await moveSession(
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
      await notifyFinished(tx, failed);
      return {};
    }
    const why =
      error instanceof Waits
        ? error.wait
        : error instanceof CrewWait
          ? setup(error.message)
          : null;
    if (!why) throw error;
    const model = why.on === "sign_in" || why.on === "slot";
    await waits(tx, on, session, why, model);
    return { wait: { why, model } };
  }
}

type Queued = Pick<
  SessionRow,
  | "id"
  | "organizationId"
  | "agentId"
  | "requestedById"
  | "nextReason"
  | "projectId"
  | "repositoryId"
  | "repositoryUrl"
  | "branch"
  | "readOnly"
  | "way"
  | "crew"
  | "chosenModel"
  | "steeredBy"
  | "waitingFor"
> &
  Pick<
    AgentRow,
    "name" | "harness" | "model" | "modelConnectionId" | "projectIds"
  > & { alone: boolean; byPerson: boolean; owned: boolean };
// Everything `closed` reads of a session.
const placeKey = (n: Queued) =>
  JSON.stringify([
    n.agentId,
    n.projectId,
    n.repositoryId,
    n.repositoryUrl,
    !n.branch,
    n.readOnly,
  ]);
// Everything `assign` reads of a session before it can have to wait. One
// that ran, continues another or shares a task's time is like no other.
const likeOf = (n: Queued) =>
  n.alone
    ? n.id
    : JSON.stringify([
        placeKey(n),
        n.requestedById,
        n.way,
        n.crew,
        n.chosenModel,
        n.steeredBy,
        n.byPerson,
      ]);

// Why no session like this one can work in its place on this machine.
async function closed(tx: Tx, by: Machine, next: Queued) {
  try {
    requireScope(next, next);
    const { known } = await placeOf(tx, next);
    await surroundings(tx, by, next, known?.id);
    return null;
  } catch (error) {
    if (error instanceof Waits) return error.wait;
    throw error;
  }
}

// The reason a session already has says it, or another machine's stands.
const stands = (
  before: SessionWait | null,
  by: Machine,
  { text, until }: Wait,
) =>
  before !== null &&
  ((before.text === text.slice(0, 400) && before.until === (until ?? null)) ||
    (!!before.runnerId &&
      before.runnerId !== by.id &&
      Date.now() - Date.parse(before.at) < REASON_MS));

const waitOf = (by: Machine, wait: Wait): SessionWait => ({
  text: wait.text.slice(0, 400),
  until: wait.until ?? null,
  runnerId: by.id,
  at: new Date().toISOString(),
  on: wait.on,
  since: wait.since ?? new Date().toISOString(),
  ...(wait.connectionId && { connectionId: wait.connectionId }),
});
// Nobody has to ask before then. A plan that is not signed in, or in use, on
// this machine may be free on another.
const askAgain = ({ until, on }: Wait) =>
  until && on !== "sign_in" && on !== "slot" ? new Date(until) : null;

// A queued session never waits silently.
async function waits(
  tx: Tx,
  by: Machine,
  session: SessionRow,
  wait: Wait,
  sameModel = false,
) {
  const group = sameModel && !wait.until && session.nextReason !== "publish";
  if (!group && stands(session.waitingFor, by, wait)) return;
  const waitingFor = waitOf(by, wait);
  if (group) {
    // A machine may already be assigning another session of this agent.
    await writeWait(
      tx,
      session.organizationId,
      sql`agent_id = ${session.agentId} and requested_by_id = ${session.requestedById}
        and chosen_model is not distinct from ${session.chosenModel && JSON.stringify(session.chosenModel)}::jsonb
        and (requested_runner_id is null or requested_runner_id = ${by.id}) and next_reason <> 'publish'
        and waiting_for->>'text' is distinct from ${waitingFor.text}
        and (coalesce(waiting_for->>'runnerId','') in ('',${by.id}) or (waiting_for->>'at')::timestamptz < now() - make_interval(secs => ${REASON_MS / 1000}))`,
      waitingFor,
    );
    return;
  }
  const notBefore = askAgain(wait);
  await projectSession(
    tx,
    await updateSession(tx, session, {
      waitingFor,
      ...(notBefore && { notBefore }),
    }),
  );
}
// Only the wait, in both rows of each session, in one round trip.
async function writeWait(
  tx: Tx,
  organizationId: string,
  which: ReturnType<typeof sql>,
  waitingFor: SessionWait,
  notBefore: Date | null = null,
) {
  const projected = {
    waitingFor: waitEntity(waitingFor),
    updatedAt: waitingFor.at,
  };
  await tx.execute(sql`with queued as (
      select id from agent_session where organization_id = ${organizationId} and ${which} and ${free}
        and status = 'queued' and (not_before is null or not_before < now())
      for update skip locked
    ), changed as (
      update agent_session set waiting_for = ${JSON.stringify(waitingFor)}::jsonb, updated_at = ${waitingFor.at}::timestamptz,
        not_before = coalesce(${notBefore?.toISOString() ?? null}::timestamptz, not_before)
      where organization_id = ${organizationId} and id in (select id from queued) returning id
    ) update factory_entity set data = data || ${JSON.stringify(projected)}::jsonb, updated_at = ${waitingFor.at}::timestamptz
      where organization_id = ${organizationId} and key in (select 'session:' || id from changed)`);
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

function requireScope(
  { projectId }: Pick<SessionRow, "projectId">,
  { projectIds }: Pick<AgentRow, "projectIds">,
) {
  if (projectId && projectIds && !projectIds.includes(projectId))
    throw new Waits(
      setup(
        tr(
          "This agent can no longer work in this project. Ask its owner to change its scope.",
        ),
      ),
    );
}

// Where it works, or why it cannot.
async function placeOf(
  tx: Tx,
  session: Pick<
    SessionRow,
    "organizationId" | "projectId" | "repositoryId" | "repositoryUrl" | "branch"
  >,
) {
  const { url, refused } = await assignedRepository(tx, session);
  if (refused) throw new Waits(setup(refused));
  if (!url || !session.branch)
    throw new Waits(
      setup(
        tr(
          "This session has no repository, and machines work in one. Link a repository to its project.",
        ),
      ),
    );
  const known = await knownSessionRepository(tx, session);
  return { url, known, branch: session.branch };
}

// What its project puts around the repository, or why it cannot work here.
async function surroundings(
  tx: Tx,
  by: Machine,
  session: Pick<
    SessionRow,
    "organizationId" | "projectId" | "agentId" | "readOnly"
  >,
  repositoryId: string | undefined,
) {
  const given = await environmentFor(tx, session, repositoryId, by).catch(
    (error) => {
      throw error instanceof DomainError
        ? new Waits(setup(error.message))
        : error;
    },
  );
  if (given.allowedHosts && by.report.isolation !== "container")
    throw new Waits(
      setup(
        tr(
          "This project limits which hosts its sessions reach, and {machine} runs them without a container, so it cannot hold them to it. Use a machine with containers.",
          { machine: by.name },
        ),
      ),
    );
  return given;
}

// Its branch is its own and nobody made it yet: one that is there already is
// somebody else's.
async function isFresh(tx: Tx, session: SessionRow) {
  const short = session.id.replaceAll("-", "").slice(0, 8);
  if (
    session.attempts > 0 ||
    session.headSha ||
    session.parentSessionId ||
    session.readOnly ||
    !session.branch?.endsWith(`-${short}`)
  )
    return false;
  if (!onMachine(session)) return true;
  const [began] = await tx
    .select({ id: s.sessionAttempt.id })
    .from(s.sessionAttempt)
    .where(and(attemptsOf(session), isNotNull(s.sessionAttempt.startedAt)))
    .limit(1);
  return !began;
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
  requireScope(queued, agent);
  const { url, known, branch } = await placeOf(tx, queued);
  const down =
    !known?.held &&
    (await takeProbe(
      tx,
      [{ organizationId, kind: "host", key: repositoryName(url) }],
      queued.id,
    ));
  if (down) throw new Waits(down);
  const fresh = await isFresh(tx, queued);
  // In the assignment savepoint: a blocked claim leaves questions open
  // for the original machine, a replacement releases held messages.
  if (onMachine(queued)) await expireApprovals(tx, queued.id);
  const inherited = await inheritWork(tx, queued);
  // A run that ended with its question open left what was said behind it.
  const session = inherited.inputSequence
    ? { ...inherited, inputSequence: await deliverHeld(tx, inherited) }
    : inherited;
  const told = await heard(tx, session);
  const messages = session.inputSequence
    ? await messagesAfter(tx, session, 0)
    : [];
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

  const conversation =
    onMachine(session) || session.parentSessionId
      ? await keptConversation(tx, session)
      : null;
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

  const [before] = onMachine(session)
    ? await tx
        .select({ id: s.sessionAttempt.id, state: s.sessionAttempt.state })
        .from(s.sessionAttempt)
        .where(
          and(
            attemptsOf(session),
            eq(s.sessionAttempt.generation, session.generation),
          ),
        )
    : [];
  const task = { ...session, nextReason: reason };
  const news = {
    activity: await sinceCheckpoint(tx, task, before?.state === "lost"),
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
    throw new OutOfTime(
      tr("The working time limit leaves less than five minutes for this turn."),
    );
  if (maxSeconds < 1)
    throw new Waits(
      setup(
        tr(
          "Waiting for another task to release enough working time for a five-minute turn.",
        ),
      ),
    );
  const deadline = new Date(Date.now() + maxSeconds * 1000);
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
    // By the lease's clock: `reconcile` tells by the two that nobody renewed
    // it, also after a claim that took long.
    createdAt: sql`clock_timestamp()`,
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
          ? tr("{name} publishes the saved work.", { name: by.name })
          : generation > 1
            ? tr("{name} took the session (attempt {attempt}).", {
                name: by.name,
                attempt: generation,
              })
            : tr("{name} took the session.", { name: by.name }),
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
  const branchSha = onMachine(session) ? await lastBranch(tx, session) : null;
  const row = await updateSession(tx, session, {
    status: "assigned",
    ...(known?.held && { repositoryId: known.id }),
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
      ...(known?.held && { patchOnly: true, held: known.held }),
      ...saved,
      tasks: await taskBranches(tx, session),
      worktrees:
        publishOnly || (!onMachine(session) && !session.parentSessionId)
          ? []
          : await savedTrees(tx, session),
      branchSha: known?.held ? null : branchSha,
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
      ...(access?.pictures && { pictures: true }),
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
      harness: sessionHarness,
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
        agentHasRoom(organizationId),
      ),
    )
    .orderBy(...urgency);
