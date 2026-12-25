import type * as s from "@lictory/core/db/schema";
import type {
  FleetReport,
  HarnessId,
  Isolation,
  WorkWait,
} from "@lictory/core/factory/protocol";
import {
  ONLINE_SECONDS,
  repositoryName,
  sumUsage,
} from "@lictory/core/factory/protocol";
import type { Wait } from "@lictory/machine-protocol/causes";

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

// Why a session waits on a runner, as Lictory stores it.
export type SessionWait = WorkWait & {
  runnerId: string;
  at: string;
  // The runner gave it back: it is not offered there again before this.
  notBefore?: string;
  // On a machine: what kind of thing it waits for, since when, and whose.
  on?: Wait["on"];
  since?: string;
  connectionId?: string;
};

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

// Agents that run sessions: on a runner, or in Lictory itself.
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
    // The model connection its owner chose; null: any that fits. Absent on
    // projections written before connections existed.
    modelConnectionId: row.modelConnectionId,
    toolOptions: row.toolOptions,
    runtimeMode: row.runtimeMode,
    // The one agent of a fleet it points at (`FleetReport`): the fleet
    // decides harness, model and limits, and runs this one or none.
    fleetAgentId: row.fleetAgentId,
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
    labels: row.labels,
    maxSessions: row.maxSessions,
    isolation: row.isolation as Isolation,
    lastSeenAt: iso(row.lastSeenAt),
    // The last problem the runner reported, with when it met it.
    lastError:
      row.lastError && row.lastErrorAt
        ? { message: row.lastError, at: row.lastErrorAt.toISOString() }
        : null,
    // What a fleet takes; null for a single machine.
    fleet: row.fleet ?? null,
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

// A runner with a fleet of machines behind it. Rows projected before fleets
// existed lack the key.
export const isFleet = <R extends { fleet?: FleetReport | null }>(
  runner: R,
): runner is R & { fleet: FleetReport } => runner.fleet != null;

// What a fleet says of the agent this one points at.
export const fleetAgentOf = (
  runner: { fleet?: FleetReport | null },
  agent: Pick<AgentEntity, "fleetAgentId">,
) =>
  isFleet(runner)
    ? runner.fleet.agents.find((a) => a.id === agent.fleetAgentId)
    : undefined;

// What keeps a runner from starting a session of `agent` in `repository`
// (its address; null for none) now: null when nothing does. The claim and
// the dispatcher ask this, and the claim stores the answer on the session,
// so what people read is what was decided.
export function runnerWait(
  runner: Pick<RunnerEntity, "name" | "fleet">,
  agent: Pick<AgentEntity, "fleetAgentId">,
  repository: string | null,
): WorkWait | null {
  if (!isFleet(runner)) return null;
  const offered = fleetAgentOf(runner, agent);
  if (!offered)
    return {
      text: "No machine offers this session's agent any more. Choose another on the agent's page.",
      until: null,
    };
  if (offered.wait) return offered.wait;
  const wanted = repository === null ? null : repositoryName(repository);
  const listed = runner.fleet.repositories.map((r) => ({
    name: r.url === null ? null : repositoryName(r.url),
    waits: r.waits,
  }));
  const place =
    listed.find((r) => r.name === wanted) ??
    listed.find(
      (r) => r.name?.endsWith("/*") && wanted?.startsWith(r.name.slice(0, -1)),
    );
  if (place) return place.waits[offered.id] ?? null;
  return {
    text: wanted
      ? `${runner.name} takes no work in ${wanted}. Add it there.`
      : `${runner.name} takes no work without a repository.`,
    until: null,
  };
}

// Whether a runner may take a session of this agent now, by the claim's own
// rule (`claimSession`): online, reporting the agent's harness (a fleet:
// the agent itself), the runner the session asked for if any, and only its
// owner's agents on a personal runner. Capacity is left out: a full runner takes it when a slot frees.
export function runnerCanRun(
  runner: Pick<
    RunnerEntity,
    "id" | "lastSeenAt" | "revokedAt" | "harnesses" | "ownerId" | "fleet"
  > &
    Partial<Pick<RunnerEntity, "machine">>,
  agent: Pick<
    AgentEntity,
    "kind" | "harness" | "fleetAgentId" | "ownerId" | "archivedAt"
  >,
  session: Pick<SessionEntity, "requestedRunnerId">,
  now = Date.now(),
) {
  return (
    agent.kind === "runner" &&
    !agent.archivedAt &&
    runnerOnline(runner, now) &&
    (!runner.machine ||
      (runner.machine.state === "active" && !runner.machine.refusing)) &&
    (agent.fleetAgentId
      ? !!fleetAgentOf(runner, agent)
      : !isFleet(runner) &&
        runner.harnesses.some((h) => h.id === agent.harness)) &&
    (!session.requestedRunnerId || session.requestedRunnerId === runner.id) &&
    (!runner.ownerId || runner.ownerId === agent.ownerId)
  );
}

// A queued session no online runner can take: it waits silently unless
// someone starts or adds a runner, so every surface says so. A fleet that
// said why it does not start the session answers better (`waitingFor`).
export function waitsForRunner(
  session: Pick<SessionEntity, "status" | "requestedRunnerId"> &
    Partial<Pick<SessionEntity, "waitingFor">>,
  agent:
    | Pick<
        AgentEntity,
        "kind" | "harness" | "fleetAgentId" | "ownerId" | "archivedAt"
      >
    | undefined,
  runners: readonly Pick<
    RunnerEntity,
    "id" | "lastSeenAt" | "revokedAt" | "harnesses" | "ownerId" | "fleet"
  >[],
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

// What a harness does without asking a person, in plain words, from the
// permission mode its runner reports (docs/internals/factory.md#harnesses).
// Null when the runner did not say (an older runner) or the mode is not
// one Lictory knows: surfaces then say it is unknown rather than guess.
export function withoutAsking(
  harness: string,
  permissions: string | undefined,
): string | null {
  if (harness === "claude-code")
    switch (permissions) {
      case "default":
        return "Asks before editing files and before running commands, unless the machine's or repository's Claude Code settings allow them.";
      case "acceptEdits":
        return "Edits files in its worktree without asking. Asks before running commands, unless the machine's or repository's Claude Code settings allow them.";
      case "plan":
        return "Changes nothing: it reads and proposes a plan.";
      case "bypassPermissions":
        return "Never asks: it edits files and runs any command without a person's approval.";
      default:
        return null;
    }
  if (harness === "codex")
    switch (permissions) {
      case "read-only":
        return "Never asks; its commands run in a read-only sandbox.";
      case "workspace-write":
        return "Never asks; its commands run in a sandbox that can write only to its worktree.";
      case "danger-full-access":
        return "Never asks; its commands run with no sandbox.";
      default:
        return null;
    }
  if (harness === "opencode" && permissions === "rules")
    return "Never asks: it edits files in its worktree and runs any command, unless the machine's or repository's OpenCode permission rules deny it. A rule that would ask a person refuses instead.";
  if (harness === "gemini" && permissions === "yolo")
    return "Never asks: it edits files in its worktree and runs any command without a person's approval.";
  if (harness === "lictory")
    return "Never asks: it edits files in its worktree and runs commands there without a person's approval.";
  return null;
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
    generation: row.generation,
    startedBySessionId: row.startedBySessionId,
    rootSessionId: row.rootSessionId ?? row.id,
    taskCount: row.taskCount,
    openTaskCount: row.openTaskCount,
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
    // Why it is queued although a runner could run it, or held there.
    waitingFor: row.waitingFor
      ? {
          ...(row.waitingFor.on && { on: row.waitingFor.on }),
          runnerId: row.waitingFor.runnerId,
          text: row.waitingFor.text,
          until: row.waitingFor.until ?? row.waitingFor.notBefore ?? null,
        }
      : null,
    readOnly: row.readOnly,
    title: row.title,
    prompt:
      row.prompt.length > PROMPT_PREVIEW
        ? `${row.prompt.slice(0, PROMPT_PREVIEW)}…`
        : row.prompt,
    workItemId: row.workItemId,
    projectId: row.projectId,
    repositoryUrl: row.repositoryUrl,
    repositoryId: row.repositoryId,
    baseBranch: row.baseBranch,
    branch: row.branch,
    ...(row.jobUrl && { jobUrl: row.jobUrl }),
    ...(row.headSha && { headSha: row.headSha }),
    channelId: row.channelId,
    threadRootMessageId: row.threadRootMessageId,
    // Continues → this session ← continued by: both ways on its page.
    parentSessionId: row.parentSessionId ?? null,
    continuedById,
    resultSummary: row.resultSummary,
    // Ended with no repository after changing files: none of it was kept.
    discardedFiles: row.discardedFiles ?? null,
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
    // What its runs consumed together, as their harnesses reported it;
    // null when none reported usage.
    usage: sumUsage(Object.values(row.usage ?? {})),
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
