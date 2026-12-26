import type * as s from "@lictory/core/db/schema";
import type { HarnessId, Isolation } from "@lictory/core/factory/protocol";
import { harnessOf, ONLINE_SECONDS } from "@lictory/core/factory/protocol";
import type { Wait } from "@lictory/machine-protocol/causes";
import {
  fileLink,
  splitFiles,
  withFiles,
} from "@lictory/machine-protocol/files";

// The Factory's synchronized projections (`factory_entity.data`), as the
// browser reads them. Built only from these functions, so credentials and
// lease tokens can never reach a projection.

type AgentRow = typeof s.agent.$inferSelect;
type RunnerRow = typeof s.runner.$inferSelect;
type SessionRow = typeof s.agentSession.$inferSelect;
type ApprovalRow = typeof s.agentApproval.$inferSelect;
type ResponsibilityRow = typeof s.agentResponsibility.$inferSelect;
type FiringRow = typeof s.agentResponsibilityFiring.$inferSelect;

const iso = (value: Date | null | undefined) => value?.toISOString() ?? null;

// A session title as people read it. Titles stored before the mention fix
// could start with "@@forge"; one "@" is what was typed.
export function sessionTitle(title: string) {
  return title.replace(/(^|\s)@@+(?=[\w-])/g, "$1@");
}

// What a session's briefing carried (`agent_session.briefing`), so "what
// was the agent told?" stays answerable after steering, Context or memory
// change.
export type SessionBriefingRecord = {
  role: string;
  home: {
    scope: "organization" | "project" | "team";
    projectId: string | null;
    teamId: string | null;
    name: string;
  };
  steeringVersion: number;
  // The Context compounded for the work: whose (the item's or the home's)
  // and the exact entry versions.
  contextFor: { projectId: string | null; teamId: string | null };
  context: {
    entryId: string;
    versionId: string;
    version: number;
    scope: "organization" | "project" | "team";
    scopeName: string;
    title: string;
    truncated: boolean;
  }[];
  contextOmitted: number;
  noteIds: string[];
  notesOmitted: number;
};

// Why a session waits on a machine, as Lictory stores it.
export type SessionWait = {
  text: string;
  until: string | null;
  runnerId: string;
  at: string;
  // On a machine: what kind of thing it waits for, since when, and whose.
  on?: Wait["on"];
  since?: string;
  connectionId?: string;
};

// Why it is queued although a runner could run it, or held there.
export const waitEntity = (wait: SessionWait | null) =>
  wait
    ? {
        ...(wait.on && { on: wait.on }),
        runnerId: wait.runnerId,
        text: wait.text,
        until: wait.until,
      }
    : null;

// One version of an agent's steering (listAgentSteering).
export type SteeringVersion = {
  version: number;
  text: string;
  authorId: string;
  // The earlier version whose text this one restored.
  restoredFrom: number | null;
  createdAt: string;
};

// One note of an agent's memory (listAgentMemory). Never projected.
export type MemoryNote = {
  id: string;
  agentId: string;
  content: string;
  // The session that wrote it, or null when a person added it.
  sessionId: string | null;
  createdById: string;
  createdByAgent: boolean;
  createdAt: string;
  retiredAt: string | null;
  retiredById: string | null;
  retiredBySessionId: string | null;
};

export type AgentKind = "runner" | "external" | "intelligence" | "hosted";

// Agents that run sessions: on a machine, or in Lictory itself.
export const runsSessions = (kind: AgentKind) =>
  kind === "runner" || kind === "hosted";
export type AgentAccess = "read" | "write";

export function agentEntity(row: AgentRow) {
  return {
    type: "agent" as const,
    id: row.id,
    handle: row.handle,
    name: row.name,
    description: row.description,
    role: row.role,
    // Null: the organization. A team home also names its project.
    homeProjectId: row.homeProjectId,
    homeTeamId: row.homeTeamId,
    avatar: row.avatar,
    ownerId: row.ownerId,
    kind: row.kind,
    harness: row.harness as HarnessId | null,
    model: row.model,
    way: row.way,
    mayStartTasks: row.mayStartTasks,
    crew: row.crew,
    // A null model connection allows any that fits.
    modelConnectionId: row.modelConnectionId,
    toolOptions: row.toolOptions,
    runtimeMode: row.runtimeMode,
    // The current steering and its version (0: never steered). Earlier
    // versions: listAgentSteering. Memory is never projected (private to
    // the owner and administrators).
    instructions: row.instructions,
    steeringVersion: row.steeringVersion,
    access: row.access as AgentAccess,
    projectIds: row.projectIds ?? null,
    shared: row.shared,
    defaultRunnerId: row.defaultRunnerId,
    // Limits of its runner sessions (docs/internals/factory.md#limits).
    maxWorkMinutes: row.maxWorkMinutes,
    maxConcurrentSessions: row.maxConcurrentSessions,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    archivedAt: iso(row.archivedAt),
  };
}
export type AgentEntity = ReturnType<typeof agentEntity>;

export function runnerEntity(row: RunnerRow) {
  return {
    type: "runner" as const,
    id: row.id,
    name: row.name,
    // Lictory itself: its worker runs hosted agents' sessions. It has no
    // machine, credential or owner, and is never revoked or edited.
    hosted: row.hosted,
    personal: row.ownerId !== null,
    ownerId: row.ownerId,
    prefix: row.credentialPrefix,
    os: row.os,
    arch: row.arch,
    version: row.version,
    hostname: row.hostname,
    harnesses: row.harnesses,
    // Read by the browser of the release before machines after a rollback.
    labels: row.labels,
    maxSessions: row.maxSessions,
    isolation: row.isolation as Isolation,
    lastSeenAt: iso(row.lastSeenAt),
    // The last problem the runner reported, with when it met it.
    lastError:
      row.lastError && row.lastErrorAt
        ? { message: row.lastError, at: row.lastErrorAt.toISOString() }
        : null,
    // Set for `lictory-machine`: what an administrator had it do, whether it
    // takes work, and the versions of its coding agents.
    machine: row.report
      ? {
          state: row.state,
          refusing: row.refusing,
          agents: row.agents,
          engineVersion: row.report.engineVersion,
          updates: row.report.updates,
          updating: row.report.updating,
          updateFailed: row.report.updateFailed,
          freeMemoryMb: row.report.freeMemoryMb,
          cpus: row.report.cpus,
          memoryMb: row.report.memoryMb,
          freeDiskMb: row.report.freeDiskMb,
        }
      : null,
    registeredAt: row.registeredAt.toISOString(),
    revokedAt: iso(row.revokedAt),
  };
}
export type RunnerEntity = ReturnType<typeof runnerEntity>;

// Online means a heartbeat within the last minute. The projection records
// heartbeats at most once a minute, so readers allow a little more.
export const RUNNER_ONLINE_MS = (ONLINE_SECONDS + 75) * 1000;
export function runnerOnline(
  runner: Pick<RunnerEntity, "lastSeenAt" | "revokedAt">,
  now = Date.now(),
) {
  if (runner.revokedAt || !runner.lastSeenAt) return false;
  return now - Date.parse(runner.lastSeenAt) < RUNNER_ONLINE_MS;
}

// The coding tool of this work: the chosen model's, or else the agent's own.
export const toolIn = (
  session: Partial<Pick<SessionEntity, "chosenModel">>,
  agent: Pick<AgentEntity, "harness">,
) =>
  session.chosenModel
    ? harnessOf(session.chosenModel.codingTool)
    : agent.harness;

export function runnerCanRun(
  runner: Pick<
    RunnerEntity,
    "id" | "lastSeenAt" | "revokedAt" | "harnesses" | "ownerId"
  > & {
    machine: Pick<
      NonNullable<RunnerEntity["machine"]>,
      "state" | "refusing"
    > | null;
  },
  agent: Pick<AgentEntity, "kind" | "harness" | "ownerId" | "archivedAt">,
  session: Pick<SessionEntity, "requestedRunnerId"> &
    Partial<Pick<SessionEntity, "chosenModel">>,
  now = Date.now(),
) {
  return (
    agent.kind === "runner" &&
    !agent.archivedAt &&
    runnerOnline(runner, now) &&
    runner.machine?.state === "active" &&
    !runner.machine.refusing &&
    runner.harnesses.some((h) => h.id === toolIn(session, agent)) &&
    (!session.requestedRunnerId || session.requestedRunnerId === runner.id) &&
    (!runner.ownerId || runner.ownerId === agent.ownerId)
  );
}

export function waitsForRunner(
  session: Pick<SessionEntity, "status" | "requestedRunnerId"> &
    Partial<Pick<SessionEntity, "waitingFor" | "chosenModel">>,
  agent:
    | Pick<AgentEntity, "kind" | "harness" | "ownerId" | "archivedAt">
    | undefined,
  runners: readonly Parameters<typeof runnerCanRun>[0][],
  now = Date.now(),
) {
  return (
    session.status === "queued" &&
    !!agent &&
    // Lictory runs hosted agents itself: they never wait for a machine.
    agent.kind !== "hosted" &&
    !runners.some(
      (runner) =>
        runner.id === session.waitingFor?.runnerId && runnerOnline(runner, now),
    ) &&
    !runners.some((runner) => runnerCanRun(runner, agent, session, now))
  );
}

export type SessionStatus = SessionRow["status"];

// The sessions that take one of a runner's slots: assigned or running. A
// session waiting on a person keeps its lease without taking a slot, so the
// runner's capacity and the dispatcher count the same thing.
export const SLOT_STATUSES = [
  "assigned",
  "running",
] as const satisfies readonly SessionStatus[];
export const takesSlot = (status: SessionStatus) =>
  (SLOT_STATUSES as readonly SessionStatus[]).includes(status);

// Bounds of an agent's session limits (the database checks them too).
export const SESSION_LIMITS = {
  workMinutes: { min: 5, max: 24 * 60 },
  concurrent: { min: 1, max: 20 },
} as const;

// Whether a request asks a permission a person can approve: it names the
// action (the tool, with its input, as a harness's permission prompt states
// it). A request naming none is a question: a person answers it in words or
// denies it, and nothing is approved on a title, since text is never
// permission (docs/internals/factory.md#approval-requests).
export function asksPermission(
  detail: Readonly<Record<string, unknown>> | null | undefined,
) {
  return typeof detail?.tool === "string" && detail.tool.trim() !== "";
}

export function approvalEntity(row: ApprovalRow) {
  return {
    id: row.id,
    requestKey: row.requestKey,
    title: row.title,
    detail: row.detail,
    status: row.status,
    decidedById: row.decidedById,
    note: row.note,
    createdAt: row.createdAt.toISOString(),
    decidedAt: iso(row.decidedAt),
  };
}
export type ApprovalEntity = ReturnType<typeof approvalEntity>;

const PROMPT_PREVIEW = 4000;
// Long words are cut; the files sent with them stay named.
function preview(prompt: string) {
  if (prompt.length <= PROMPT_PREVIEW) return prompt;
  const { text, files } = splitFiles(prompt);
  return withFiles(
    text.length > PROMPT_PREVIEW ? `${text.slice(0, PROMPT_PREVIEW)}…` : text,
    files.map((f) => fileLink(f.jobId, f)).join("\n"),
  );
}
// Whether the entity holds only the beginning of what the session was asked.
export const promptIsCut = (prompt: string) =>
  splitFiles(prompt).text.length > PROMPT_PREVIEW;

export function sessionEntity(
  row: SessionRow,
  approvals: ApprovalRow[],
  // The session that continues this one (its child), when known.
  continuedById: string | null = null,
  mayPublish = false,
) {
  return {
    type: "session" as const,
    way: row.way,
    crew: row.crew,
    // The model a person chose for this work, instead of the agent's own.
    chosenModel: row.chosenModel,
    generation: row.generation,
    startedBySessionId: row.startedBySessionId,
    rootSessionId: row.rootSessionId ?? row.id,
    taskCount: row.taskCount,
    openTaskCount: row.openTaskCount,
    ...(row.taskCount > 0 && { integratedItems: row.integratedItems }),
    waitingForTasks: row.taskWait
      ? { mode: row.taskWait.mode, until: row.taskWait.until }
      : null,
    agentCount: row.agentCount,
    workingCount: row.workingCount,
    id: row.id,
    agentId: row.agentId,
    runnerId: row.runnerId,
    requestedRunnerId: row.requestedRunnerId,
    requestedById: row.requestedById,
    // Everyone else who directed the agent.
    steeredBy: row.steeredBy ?? [],
    // An autonomy policy started it: shown as "Build policy (set by Ada)".
    startedByPolicy: row.startedByPolicy ?? null,
    // A responsibility started it: "Triage new issues · set by Ada".
    startedByResponsibility: row.startedByResponsibility ?? null,
    // The steering version it received (null before briefings existed).
    steeringVersion: row.steeringVersion ?? null,
    status: row.status,
    waitingFor: waitEntity(row.waitingFor),
    readOnly: row.readOnly,
    title: row.title,
    prompt: preview(row.prompt),
    workItemId: row.workItemId,
    projectId: row.projectId,
    repositoryUrl: row.repositoryUrl,
    repositoryId: row.repositoryId,
    baseBranch: row.baseBranch,
    branch: row.branch,
    ...(row.headSha && { headSha: row.headSha }),
    channelId: row.channelId,
    threadRootMessageId: row.threadRootMessageId,
    // Continues → this session ← continued by: both ways on its page.
    parentSessionId: row.parentSessionId ?? null,
    continuedById,
    resultSummary: row.resultSummary,
    pullRequestId: row.pullRequestId,
    pullRequestUrl: row.pullRequestUrl,
    error: row.error,
    ...(row.generation > 0 && {
      reason: row.nextReason,
      parked: Boolean(row.parkedAt),
      saved: Boolean(row.checkpointSha),
    }),
    ...(mayPublish && { mayPublish }),
    attempts: row.attempts,
    maxAttempts: row.maxAttempts,
    eventCount: row.eventSequence,
    // Pending questions only; answered ones are in the event log.
    approvals: approvals
      .filter((a) => a.status === "pending")
      .map(approvalEntity),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    assignedAt: iso(row.assignedAt),
    startedAt: iso(row.startedAt),
    completedAt: iso(row.completedAt),
  };
}
export type SessionEntity = ReturnType<typeof sessionEntity>;

// One firing as the agent page shows it: when, what fired it, how it went
// and the session it started.
export function firingEntity(row: FiringRow) {
  return {
    id: row.id,
    key: row.key,
    status: row.status,
    reason: row.reason,
    trigger: row.trigger,
    sessionId: row.sessionId,
    version: row.version,
    at: row.createdAt.toISOString(),
  };
}
export type FiringEntity = ReturnType<typeof firingEntity>;

// A responsibility: the agent's job description, readable by every member
// like the agent itself, with its last firing and its next scheduled run so
// the agent page and the Factory overview stay live.
export function responsibilityEntity(
  row: ResponsibilityRow,
  lastFiring: FiringRow | null,
) {
  return {
    type: "responsibility" as const,
    id: row.id,
    agentId: row.agentId,
    title: row.title,
    task: row.task,
    trigger: row.trigger,
    projectId: row.projectId,
    reportChannelId: row.reportChannelId,
    allowOverlap: row.allowOverlap,
    maxPerHour: row.maxPerHour,
    state: row.state,
    version: row.version,
    nextRunAt:
      row.state === "active" && !row.archivedAt ? iso(row.nextRunAt) : null,
    lastFiring: lastFiring ? firingEntity(lastFiring) : null,
    createdById: row.createdById,
    updatedById: row.updatedById,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    archivedAt: iso(row.archivedAt),
  };
}
export type ResponsibilityEntity = ReturnType<typeof responsibilityEntity>;

export function memberEntity(row: typeof s.sessionMember.$inferSelect) {
  const agent = { ...row.data };
  delete agent.usage;
  if ("beforeLoss" in agent) delete agent.beforeLoss;
  return {
    type: "sessionMember" as const,
    sessionId: row.sessionId,
    generation: row.generation,
    ...agent,
  };
}
export type SessionMemberEntity = ReturnType<typeof memberEntity>;
export type FactoryEntity =
  | SessionMemberEntity
  | AgentEntity
  | RunnerEntity
  | SessionEntity
  | ResponsibilityEntity;

// One row of the event log as the browser reads it.
export type SessionEventRow = {
  readonly memberId?: string | null;
  readonly sessionId: string;
  readonly sequence: number;
  readonly type: string;
  readonly data: unknown;
  readonly createdAt: number;
};
