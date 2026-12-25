import type { TaskLimits } from "@lictory/core/factory/task-limits";
import type {
  Way,
  SessionAgent,
  CrewChoice,
} from "@lictory/machine-protocol/events";
import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { organization, user } from "@lictory/core/db/auth-schema";
import { project, team, workItem } from "@lictory/core/db/domain-schema";
import { modelConnection } from "@lictory/core/db/model-schema";
import type {
  ResponsibilityTrigger,
  StartedByResponsibility,
} from "@lictory/core/contracts/responsibilities";
import type {
  SessionBriefingRecord,
  SessionWait,
} from "@lictory/core/factory/entities";
import type { SessionCompletion } from "@lictory/core/factory/ports";
import type { FleetReport, SessionUsage } from "@lictory/core/factory/protocol";
import type { Cause } from "@lictory/machine-protocol/causes";
import type {
  CodingTool,
  RuntimeMode,
} from "@lictory/machine-protocol/profiles";
import type { MachineReport } from "@lictory/machine-protocol/protocol";

// The Factory: agents, the runners that execute their sessions and the
// sessions themselves (docs/internals/factory.md). Domain rows here are never
// replicated; browsers read `factory_entity` (projections written in the
// same transaction) and `agent_session_event`, an append-only log shaped for
// synchronization whose payloads are bounded and carry no credentials.

export const agentKind = pgEnum("agent_kind", [
  // A coding harness executed on a runner.
  "runner",
  // An MCP client using an access token bound to the agent.
  "external",
  // Lictory Intelligence, built in.
  "intelligence",
  // The built-in model loop executed by Lictory's own worker, with
  // Lictory's capabilities as its tools (docs/internals/agents-at-work.md).
  "hosted",
]);

export const agentSessionStatus = pgEnum("agent_session_status", [
  "queued",
  "assigned",
  "running",
  "waiting",
  "completed",
  "failed",
  "canceled",
]);

export const agentApprovalStatus = pgEnum("agent_approval_status", [
  "pending",
  "approved",
  "denied",
  "expired",
  // A question (a request naming no action) a person answered in words.
  "answered",
]);

// A named, non-human member of an organization. It acts with its owner's
// permissions narrowed by its scope (`access`, `project_ids`), and never for
// anyone else.
export const agent = pgTable(
  "agent",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    // Lowercase, unique in the organization: `@forge` in channels.
    handle: text("handle").notNull(),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    // What it is for, as people read it beside its name ("Developer").
    // Information for people and for its briefing; it grants nothing.
    role: text("role").notNull().default(""),
    // Where it belongs: the organization (both null), one project, or one
    // team of a project (the team implies its project). Inside its scope.
    homeProjectId: text("home_project_id").references(() => project.id, {
      onDelete: "set null",
    }),
    homeTeamId: text("home_team_id").references(() => team.id, {
      onDelete: "set null",
    }),
    // A short visual token (an emoji or a palette name), never a URL.
    avatar: text("avatar"),
    // The accountable person. The agent never has more access than they do.
    ownerId: text("owner_id")
      .notNull()
      .references(() => user.id),
    kind: agentKind("kind").notNull(),
    // Runner agents: which harness runs them and with which model.
    harness: text("harness"),
    model: text("model"),
    // On a machine: whose model it uses. Null: the only connection that fits.
    modelConnectionId: text("model_connection_id").references(
      () => modelConnection.id,
      { onDelete: "set null" },
    ),
    way: text("way").$type<Way>().notNull().default("solo"),
    mayStartTasks: boolean("may_start_tasks").notNull().default(false),
    crew: jsonb("crew").$type<string[]>().notNull().default([]),
    // Its coding tool's own options, such as `effort`, and what it may do
    // alone there: everything its container allows (`full-access`), or
    // edits without commands (`auto-accept-edits`).
    toolOptions: jsonb("tool_options")
      .$type<Record<string, string | boolean>>()
      .notNull()
      .default({}),
    runtimeMode: text("runtime_mode")
      .$type<RuntimeMode>()
      .notNull()
      .default("full-access"),
    // Or the one agent of a fleet that runs it; harness and model are null.
    fleetAgentId: text("fleet_agent_id"),
    // The current steering: what its owner tells it with every session
    // (the harness's instructions). Every change adds an immutable
    // `agent_steering_version`; `steering_version` is the current one's
    // number, 0 while it has never had steering.
    instructions: text("instructions").notNull().default(""),
    steeringVersion: integer("steering_version").notNull().default(0),
    // `read` agents only reach queries.
    access: text("access").notNull().default("write"),
    // Null: every project of the organization. Otherwise only these.
    projectIds: text("project_ids").array(),
    // Other members may start sessions with it (it still acts as its owner).
    shared: boolean("shared").notNull().default(false),
    defaultRunnerId: text("default_runner_id").references(() => runner.id, {
      onDelete: "set null",
    }),
    // Limits of its runner sessions (docs/internals/factory.md#limits): how
    // long one may work (time waiting on a person does not count) and how
    // many it works at once. Its owner raises them.
    maxWorkMinutes: integer("max_work_minutes").notNull().default(120),
    maxConcurrentSessions: integer("max_concurrent_sessions")
      .notNull()
      .default(3),
    createdById: text("created_by_id")
      .notNull()
      .references(() => user.id),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("agent_handle_idx").on(t.organizationId, t.handle),
    index("agent_owner_idx").on(t.ownerId),
    check("agent_access", sql`${t.access} in ('read', 'write')`),
    check("agent_handle_format", sql`${t.handle} ~ '^[a-z][a-z0-9_]{2,29}$'`),
    check("agent_name_present", sql`length(trim(${t.name})) > 0`),
    check("agent_role_length", sql`length(${t.role}) <= 60`),
    check(
      "agent_runtime_mode",
      sql`${t.runtimeMode} in ('full-access', 'auto-accept-edits')`,
    ),
    check(
      "agent_session_limits",
      sql`${t.maxWorkMinutes} between 5 and 1440 and ${t.maxConcurrentSessions} between 1 and 20`,
    ),
    check(
      "agent_home_team_project",
      sql`${t.homeTeamId} is null or ${t.homeProjectId} is not null`,
    ),
  ],
);

// One version of an agent's steering. Immutable: an edit or a restore adds
// a version. Sessions record the version they received.
export const agentSteeringVersion = pgTable(
  "agent_steering_version",
  {
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    agentId: text("agent_id")
      .notNull()
      .references(() => agent.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    text: text("text").notNull(),
    // The owner who wrote it (only owners change steering).
    authorId: text("author_id")
      .notNull()
      .references(() => user.id),
    // Set when this version restored an earlier one's text.
    restoredFrom: integer("restored_from"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.agentId, t.version] }),
    index("agent_steering_version_organization_idx").on(t.organizationId),
    check("agent_steering_version_positive", sql`${t.version} > 0`),
  ],
);

// A note an agent keeps for its future sessions, or one its owner or an
// administrator added. Private to the owner and administrators (the agent
// reads with its owner's access), so never projected to browsers. Immutable:
// retiring keeps the record.
export const agentMemoryNote = pgTable(
  "agent_memory_note",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    agentId: text("agent_id")
      .notNull()
      .references(() => agent.id, { onDelete: "cascade" }),
    content: text("content").notNull(),
    // The session that wrote it (the agent), or null when a person added it.
    sessionId: text("session_id"),
    // The person who added it; for a note the agent wrote, its owner (as
    // whom it acted).
    createdById: text("created_by_id")
      .notNull()
      .references(() => user.id),
    createdByAgent: boolean("created_by_agent").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    retiredAt: timestamp("retired_at", { withTimezone: true }),
    retiredById: text("retired_by_id").references(() => user.id),
    // Set when the agent itself retired it (from this session).
    retiredBySessionId: text("retired_by_session_id"),
  },
  (t) => [
    index("agent_memory_note_agent_idx").on(
      t.organizationId,
      t.agentId,
      t.createdAt,
    ),
    check(
      "agent_memory_note_content",
      sql`length(trim(${t.content})) > 0 and length(${t.content}) <= 2000`,
    ),
  ],
);

// What a machine has of one coding agent.
export type MachineAgent = {
  use: string | null;
  since: string;
  // The versions a session ended well with on this machine, the last first.
  ran: string[];
  previous: string | null;
  // What it is on its way to.
  next: string | null;
};

// A machine that executes agent sessions. Organization runners run any
// eligible agent; personal runners (`owner_id`) only their owner's agents.
// One `hosted` runner per organization is Lictory itself: its worker runs
// hosted agents' sessions in-process, so it has no credential, no machine
// and no creator, and nobody revokes or edits it.
export const runner = pgTable(
  "runner",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    ownerId: text("owner_id").references(() => user.id),
    name: text("name").notNull(),
    hosted: boolean("hosted").notNull().default(false),
    // SHA-256 of the runner credential; the secret is shown once. Null only
    // for the hosted runner, which never authenticates.
    credentialHash: text("credential_hash"),
    credentialPrefix: text("credential_prefix").notNull(),
    os: text("os").notNull().default(""),
    arch: text("arch").notNull().default(""),
    version: text("version").notNull().default(""),
    hostname: text("hostname").notNull().default(""),
    // Harnesses detected on the machine: [{ id, version, permissions? }].
    harnesses: jsonb("harnesses")
      .$type<{ id: string; version: string | null; permissions?: string }[]>()
      .notNull()
      .default([]),
    labels: text("labels").array().notNull().default([]),
    maxSessions: integer("max_sessions").notNull().default(2),
    // `host` or `container`.
    isolation: text("isolation").notNull().default("host"),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
    // The last problem the runner reported in a heartbeat, and when it met
    // it (the runner's clock).
    lastError: text("last_error"),
    lastErrorAt: timestamp("last_error_at", { withTimezone: true }),
    // What a fleet behind this runner takes, as its last heartbeat said.
    // Null for a single machine.
    fleet: jsonb("fleet").$type<FleetReport>(),
    // 1: `lictory-runner`. 2: `lictory-machine`, which runs each attempt of a
    // session in a container of its own (docs/internals/factory.md#machines).
    protocol: integer("protocol").notNull().default(1),
    // A machine's own report, whole, and the versions of the coding agents
    // its sessions get. Those its image brings are not among `agents`.
    report: jsonb("report").$type<MachineReport>(),
    agents: jsonb("agents")
      .$type<Partial<Record<CodingTool, MachineAgent>>>()
      .notNull()
      .default({}),
    // `draining`: it finishes what it has. `quarantined`: it lost that too.
    state: text("state")
      .$type<"active" | "draining" | "quarantined">()
      .notNull()
      .default("active"),
    // It takes nothing now, for a reason of its own (`last_error`).
    refusing: boolean("refusing").notNull().default(false),
    // Null only for the hosted runner, which Lictory creates.
    createdById: text("created_by_id").references(() => user.id),
    registeredAt: timestamp("registered_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    revokedById: text("revoked_by_id").references(() => user.id, {
      onDelete: "set null",
    }),
  },
  (t) => [
    uniqueIndex("runner_credential_idx").on(t.credentialHash),
    index("runner_organization_idx").on(t.organizationId),
    // One hosted runner per organization, created lazily.
    uniqueIndex("runner_hosted_idx")
      .on(t.organizationId)
      .where(sql`${t.hosted}`),
    check(
      "runner_hosted_shape",
      sql`(${t.hosted} and ${t.credentialHash} is null and ${t.ownerId} is null) or (not ${t.hosted} and ${t.credentialHash} is not null and ${t.createdById} is not null)`,
    ),
    check("runner_isolation", sql`${t.isolation} in ('host', 'container')`),
    check("runner_max_sessions", sql`${t.maxSessions} between 1 and 128`),
    check(
      "runner_state",
      sql`${t.state} in ('active', 'draining', 'quarantined')`,
    ),
    check(
      "runner_protocol",
      sql`${t.protocol} in (1, 2) and (${t.protocol} = 1 or ${t.report} is not null)`,
    ),
  ],
);

// A one-time registration token, valid for an hour. Exchanged once for a
// runner credential by `lictory-runner register`.
export const runnerRegistration = pgTable(
  "runner_registration",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    // Set for a personal runner.
    ownerId: text("owner_id").references(() => user.id),
    // Which program may use it (`runner.protocol`).
    protocol: integer("protocol").notNull().default(1),
    tokenHash: text("token_hash").notNull(),
    prefix: text("prefix").notNull(),
    createdById: text("created_by_id")
      .notNull()
      .references(() => user.id),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    runnerId: text("runner_id").references(() => runner.id, {
      onDelete: "set null",
    }),
  },
  (t) => [
    uniqueIndex("runner_registration_token_idx").on(t.tokenHash),
    index("runner_registration_organization_idx").on(t.organizationId),
    check("runner_registration_protocol", sql`${t.protocol} in (1, 2)`),
  ],
);

// Why a session's next attempt on a machine runs, and so what it is told
// besides its task. `publish`: the agent is done, and only its saved work
// has to reach the code host.
export type SessionReason =
  "start" | "retry" | "recovery" | "follow_up" | "answer" | "tasks" | "publish";

// People are referenced without cascades: accounts are anonymized, never
// deleted (docs/internals/account-deletion.md), and history keeps them.

// One run of an agent on one task. Its lease (`lease_token`, renewed by the
// runner) fences every write from the runner that claimed it.
export const agentSession = pgTable(
  "agent_session",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    agentId: text("agent_id")
      .notNull()
      .references(() => agent.id, { onDelete: "cascade" }),
    // The runner holding (or that last held) the session.
    runnerId: text("runner_id").references(() => runner.id, {
      onDelete: "set null",
    }),
    // Only this runner may claim it, when set.
    requestedRunnerId: text("requested_runner_id").references(() => runner.id, {
      onDelete: "set null",
    }),
    // The accountable person: authority (the agent acts as its owner) and
    // who may steer and answer. For a session an autonomy policy started,
    // the agent's owner; `startedByPolicy` says who started it.
    requestedById: text("requested_by_id")
      .notNull()
      .references(() => user.id),
    // Everyone else whose words directed the agent: messages, answers,
    // interruptions and retries. A fleet's four eyes discount their
    // approval (`fleetRequires`).
    // Null until a previous API's session has been backfilled.
    steeredBy: text("steered_by").array(),
    // Set when an autonomy policy started the session (the dispatcher, or
    // Code's reviewer dispatch): the policy level and the administrator who
    // set it, to whom the start is attributed. `claimId`: the dispatcher's
    // claim the session works under (absent on review sessions and on
    // sessions started before it was recorded).
    startedByPolicy: jsonb("started_by_policy").$type<{
      level: "build" | "autopilot";
      setById: string;
      claimId?: string;
    }>(),
    // Set when one of the agent's responsibilities started the session:
    // which one, at which version, and the person who set it
    // (docs/internals/agents-at-work.md#responsibilities).
    startedByResponsibility: jsonb(
      "started_by_responsibility",
    ).$type<StartedByResponsibility>(),
    status: agentSessionStatus("status").notNull().default("queued"),
    // Why a queued session does not start on a runner that could run it, or
    // why a running one is held there. Ends with the next status.
    waitingFor: jsonb("waiting_for").$type<SessionWait>(),
    // How often in a row a fleet gave it back: it waits longer each time.
    returns: integer("returns").notNull().default(0),
    // It only reads (a review): nothing it changes is published.
    readOnly: boolean("read_only").notNull().default(false),
    title: text("title").notNull(),
    // The task in the words of whoever gave it (a person, or the policy).
    prompt: text("prompt").notNull(),
    // What Lictory told the agent besides the task (where it was asked, the
    // conversation quoted as information). The harness receives it after
    // the task; the transcript shows it as Lictory's, never as a person's.
    context: text("context"),
    // The steering version the session received (0: none), and what its
    // briefing carried: role and home, the Context entry versions and the
    // memory notes (docs/internals/agents-at-work.md#the-briefing).
    steeringVersion: integer("steering_version"),
    briefing: jsonb("briefing").$type<SessionBriefingRecord>(),
    workItemId: text("work_item_id").references(() => workItem.id, {
      onDelete: "set null",
    }),
    projectId: text("project_id").references(() => project.id, {
      onDelete: "set null",
    }),
    repositoryUrl: text("repository_url"),
    // The Code module's repository the session works in (text; Code owns
    // it), chosen when it started or when its workspace was resolved.
    repositoryId: text("repository_id"),
    baseBranch: text("base_branch"),
    branch: text("branch"),
    jobUrl: text("job_url"),
    headSha: text("head_sha"),
    // Private to the runner protocol. Only a digest of the final request.
    completionReceipt: text("completion_receipt"),
    // One publication per completed session. A future due time leases it.
    pendingPublication: jsonb("pending_publication").$type<
      SessionCompletion & { failures?: number }
    >(),
    publicationDueAt: timestamp("publication_due_at", { withTimezone: true }),
    // The conversation that steers the session (owned by Channels; no
    // foreign keys across modules).
    channelId: text("channel_id"),
    threadRootMessageId: text("thread_root_message_id"),
    // The completed session this one continues (a person's Continue): same
    // agent, item, repository and branch. The parent is never changed; at
    // most one session that did not fail or get canceled continues it.
    parentSessionId: text("parent_session_id").references(
      (): AnyPgColumn => agentSession.id,
      { onDelete: "set null" },
    ),
    resultSummary: text("result_summary"),
    // How many files a session with no repository changed: its scratch
    // workspace was discarded as it ended, so that work was not kept.
    // Null when it had a repository or changed nothing.
    discardedFiles: integer("discarded_files"),
    // What each run consumed, as its harness reported it, keyed by the
    // run's session token id (a run is one claim; a hosted session keeps
    // its run across parking). Replaced, never added to, so a resent report
    // counts once. Null until a harness reports usage.
    usage: jsonb("usage").$type<Record<string, SessionUsage>>(),
    // The code pull request the session opened (owned by Code).
    pullRequestId: text("pull_request_id"),
    pullRequestUrl: text("pull_request_url"),
    error: text("error"),
    attempts: integer("attempts").notNull().default(0),
    maxAttempts: integer("max_attempts").notNull().default(3),
    // Working time (assigned or running; waiting on a person does not
    // count): seconds of earlier stretches, and when the current one began
    // (null while it is not working). Kept by store.ts's updateSession.
    workedSeconds: integer("worked_seconds").notNull().default(0),
    workingSince: timestamp("working_since", { withTimezone: true }),
    leaseToken: text("lease_token"),
    leaseExpiresAt: timestamp("lease_expires_at", { withTimezone: true }),
    // Last event sequence written, and the runner's last accepted batch
    // sequence for the current attempt (idempotent event batches).
    eventSequence: integer("event_sequence").notNull().default(0),
    runnerSequence: integer("runner_sequence").notNull().default(0),
    // Last steering input sequence written, and the first one the current
    // run reads after (a retry does not replay an earlier run's cancel).
    inputSequence: integer("input_sequence").notNull().default(0),
    inputCursor: integer("input_cursor").notNull().default(0),
    // The session-scoped Lictory access token issued to the current attempt.
    accessTokenId: text("access_token_id"),
    // On machines (docs/internals/factory.md#machines). Every claim raises the
    // generation: an older one can change nothing.
    way: text("way").$type<Way>().notNull().default("solo"),
    crew: jsonb("crew").$type<CrewChoice[]>().notNull().default([]),
    startedBySessionId: text("started_by_session_id"),
    rootSessionId: text("root_session_id"),
    integratedItems: text("integrated_items").array().notNull().default([]),
    taskDepth: integer("task_depth").notNull().default(0),
    taskLimits: jsonb("task_limits").$type<TaskLimits>(),
    taskWakes: integer("task_wakes").notNull().default(0),
    taskCount: integer("task_count").notNull().default(0),
    openTaskCount: integer("open_task_count").notNull().default(0),
    taskWait: jsonb("task_wait").$type<{
      ids: string[];
      mode: "all" | "next";
      until: string;
    }>(),
    taskPullRequest: boolean("task_pull_request").notNull().default(false),
    refsExpiredThrough: integer("refs_expired_through").notNull().default(0),
    refsRemovedThrough: integer("refs_removed_through").notNull().default(0),
    agentCount: integer("agent_count").notNull().default(0),
    workingCount: integer("working_count").notNull().default(0),
    generation: integer("generation").notNull().default(0),
    // Why the next attempt runs, and what it is told besides the task.
    nextReason: text("next_reason")
      .$type<SessionReason>()
      .notNull()
      .default("start"),
    handoff: text("handoff"),
    // The commit of the base branch it started from.
    baseSha: text("base_sha"),
    // The work saved last: its commit, and the ref on the code host that holds
    // it. Without a ref Lictory itself has it (`session_work`).
    checkpointRef: text("checkpoint_ref"),
    checkpointSha: text("checkpoint_sha"),
    // Attempts lost in a row, for no known reason and with nothing new saved.
    recoveries: integer("recoveries").notNull().default(0),
    // Waiting for a person without a machine, since then.
    parkedAt: timestamp("parked_at", { withTimezone: true }),
    // No machine is offered it before this time.
    notBefore: timestamp("not_before", { withTimezone: true }),
    // Why it failed.
    cause: text("cause").$type<Cause>(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    assignedAt: timestamp("assigned_at", { withTimezone: true }),
    startedAt: timestamp("started_at", { withTimezone: true }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
  },
  (t) => [
    index("agent_session_tasks_idx")
      .on(t.organizationId, t.startedBySessionId)
      .where(sql`${t.startedBySessionId} is not null`),
    index("agent_session_root_idx")
      .on(t.organizationId, t.rootSessionId)
      .where(sql`${t.rootSessionId} is not null`),
    index("agent_session_task_wait_idx")
      .on(t.parkedAt)
      .where(sql`${t.taskWait} is not null`),
    index("agent_session_publication_idx")
      .on(t.publicationDueAt)
      .where(sql`${t.publicationDueAt} is not null`),
    index("agent_session_queue_idx").on(
      t.organizationId,
      t.status,
      t.createdAt,
    ),
    index("agent_session_runner_idx").on(t.runnerId, t.status),
    index("agent_session_lease_idx").on(t.status, t.leaseExpiresAt),
    index("agent_session_agent_idx").on(t.agentId, t.createdAt),
    // A reply in a channel thread finds the session it steers.
    index("agent_session_thread_idx").on(
      t.organizationId,
      t.threadRootMessageId,
    ),
    uniqueIndex("agent_session_parent_unique")
      .on(t.parentSessionId)
      .where(sql`${t.status} not in ('failed', 'canceled')`),
    check(
      "agent_session_next_reason",
      sql`${t.nextReason} in ('start', 'retry', 'recovery', 'follow_up', 'answer', 'tasks', 'publish')`,
    ),
    check(
      "agent_session_attempts",
      sql`${t.maxAttempts} between 1 and 10 and ${t.attempts} >= 0`,
    ),
  ],
);

// The session's append-only event log, shaped for synchronization: bounded
// payloads, per-session sequence, no credentials. Written only by
// factory/sessions.ts.
export const sessionMember = pgTable(
  "session_member",
  {
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    sessionId: text("session_id")
      .notNull()
      .references(() => agentSession.id, { onDelete: "cascade" }),
    generation: integer("generation").notNull(),
    memberId: text("member_id").notNull(),
    data: jsonb("data").$type<SessionAgent>().notNull(),
  },
  (t) => [
    primaryKey({
      columns: [t.organizationId, t.sessionId, t.generation, t.memberId],
    }),
  ],
);

export const agentSessionEvent = pgTable(
  "agent_session_event",
  {
    memberId: text("member_id"),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    sessionId: text("session_id")
      .notNull()
      .references(() => agentSession.id, { onDelete: "cascade" }),
    sequence: integer("sequence").notNull(),
    type: text("type").notNull(),
    data: jsonb("data").$type<Record<string, unknown>>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.sessionId, t.sequence] }),
    index("session_member_events_idx")
      .on(t.sessionId, t.memberId, t.sequence)
      .where(sql`${t.memberId} is not null`),
  ],
);

// Steering inputs for the runner (messages, interrupt, cancel, approval
// answers), read by the runner's long-poll after a cursor.
export const agentSessionInput = pgTable(
  "agent_session_input",
  {
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    sessionId: text("session_id")
      .notNull()
      .references(() => agentSession.id, { onDelete: "cascade" }),
    sequence: integer("sequence").notNull(),
    kind: text("kind").notNull(),
    data: jsonb("data").$type<Record<string, unknown>>().notNull(),
    createdById: text("created_by_id").references(() => user.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.sessionId, t.sequence] }),
    check(
      "agent_session_input_kind",
      sql`${t.kind} in ('message', 'interrupt', 'cancel', 'approval_answer', 'keep_open', 'workspace')`,
    ),
  ],
);

// Something the agent asked a person to decide (a permission it lacks, a
// command it wants to run: `detail.tool` and `detail.input`) or, when it
// names no action, a question. Answering is a person's decision.
export const agentApproval = pgTable(
  "agent_approval",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    sessionId: text("session_id")
      .notNull()
      .references(() => agentSession.id, { onDelete: "cascade" }),
    // The runner's id for the request, unique within the session.
    requestKey: text("request_key").notNull(),
    title: text("title").notNull(),
    detail: jsonb("detail").$type<Record<string, unknown>>().notNull(),
    status: agentApprovalStatus("status").notNull().default("pending"),
    // The attempt on a machine that asked. Null: a runner, or `askPerson`.
    generation: integer("generation"),
    // A person decided while no agent was there. The next attempt asks the
    // same again and gets this answer, once.
    carried: boolean("carried").notNull().default(false),
    decidedById: text("decided_by_id").references(() => user.id, {
      onDelete: "set null",
    }),
    note: text("note"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("agent_approval_request_idx").on(t.sessionId, t.requestKey),
    index("agent_approval_pending_idx").on(t.organizationId, t.status),
  ],
);

// Factory read projections replicated by Zero: agents, runners and session
// summaries (`data` is a protocol projection, never a raw row). `key` is
// `${type}:${id}`.
export const factoryEntity = pgTable(
  "factory_entity",
  {
    sessionId: text("session_id"),
    key: text("key").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    type: text("type").notNull(),
    // The work item a session works on, so an item's page reads all of its
    // sessions rather than those among the organization's newest.
    workItemId: text("work_item_id"),
    data: jsonb("data").$type<Record<string, unknown>>().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index("factory_entity_session_idx")
      .on(t.sessionId)
      .where(sql`${t.sessionId} is not null`),
    index("factory_entity_scope_idx").on(t.organizationId, t.type, t.updatedAt),
    index("factory_entity_work_item_idx")
      .on(t.workItemId)
      .where(sql`${t.workItemId} is not null`),
  ],
);

// ------------------------------------------------------ responsibilities

// A standing task an agent performs without being asked
// (docs/internals/agents-at-work.md#responsibilities). Set by the agent's
// owner; `version` counts the changes to what it does.
export const agentResponsibilityState = pgEnum("agent_responsibility_state", [
  "active",
  "paused",
]);

export const agentResponsibility = pgTable(
  "agent_responsibility",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    agentId: text("agent_id")
      .notNull()
      .references(() => agent.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    // The task, in the words of the person who set it.
    task: text("task").notNull(),
    // Validated by `responsibilityTriggerSchema`.
    trigger: jsonb("trigger").$type<ResponsibilityTrigger>().notNull(),
    // The event a trigger listens to (null for a schedule): what event
    // producers check, cheaply, before queueing anything.
    eventType: text("event_type"),
    // Optional: the project its sessions work in and whose work item events
    // it listens to.
    projectId: text("project_id").references(() => project.id, {
      onDelete: "set null",
    }),
    // Optional: where its sessions post their card and summary (owned by
    // Channels; no foreign key across modules).
    reportChannelId: text("report_channel_id"),
    allowOverlap: boolean("allow_overlap").notNull().default(false),
    maxPerHour: integer("max_per_hour").notNull().default(6),
    state: agentResponsibilityState("state").notNull().default("active"),
    version: integer("version").notNull().default(1),
    // The next schedule slot (schedules only, while active).
    nextRunAt: timestamp("next_run_at", { withTimezone: true }),
    createdById: text("created_by_id")
      .notNull()
      .references(() => user.id),
    updatedById: text("updated_by_id")
      .notNull()
      .references(() => user.id),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
  },
  (t) => [
    index("agent_responsibility_agent_idx").on(t.organizationId, t.agentId),
    index("agent_responsibility_event_idx")
      .on(t.organizationId, t.eventType)
      .where(sql`${t.state} = 'active' and ${t.archivedAt} is null`),
    index("agent_responsibility_due_idx")
      .on(t.nextRunAt)
      .where(sql`${t.state} = 'active' and ${t.archivedAt} is null`),
    check(
      "agent_responsibility_max_per_hour",
      sql`${t.maxPerHour} between 1 and 60`,
    ),
    check(
      "agent_responsibility_title_present",
      sql`length(trim(${t.title})) > 0`,
    ),
  ],
);

export const agentResponsibilityFiringStatus = pgEnum(
  "agent_responsibility_firing_status",
  [
    // Recorded; its session is being started (leased by `leaseUntil`).
    "pending",
    "started",
    // Not run, by the responsibility's own limits (overlap, rate).
    "skipped",
    // Could not start: the owner left, the agent is archived, no workplace.
    "refused",
    // Starting failed unexpectedly, after retries.
    "failed",
  ],
);

// One firing of a responsibility: at most one per key (the schedule slot,
// the event, a person's "Run now"), whichever worker records it.
export const agentResponsibilityFiring = pgTable(
  "agent_responsibility_firing",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    responsibilityId: text("responsibility_id")
      .notNull()
      .references(() => agentResponsibility.id, { onDelete: "cascade" }),
    // `schedule:<slot ISO>`, `event:<trigger event id>`, `manual:<uuid>`.
    key: text("key").notNull(),
    // The responsibility's version when it fired.
    version: integer("version").notNull(),
    status: agentResponsibilityFiringStatus("status").notNull(),
    reason: text("reason"),
    // What fired it, as identifiers and a short description (the session's
    // trigger context), and what it names.
    trigger: text("trigger").notNull(),
    workItemId: text("work_item_id"),
    repositoryId: text("repository_id"),
    // Who asked, for a manual run.
    requestedById: text("requested_by_id").references(() => user.id),
    sessionId: text("session_id").references(() => agentSession.id, {
      onDelete: "set null",
    }),
    attempts: integer("attempts").notNull().default(0),
    leaseUntil: timestamp("lease_until", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    settledAt: timestamp("settled_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("agent_responsibility_firing_key_idx").on(
      t.responsibilityId,
      t.key,
    ),
    index("agent_responsibility_firing_recent_idx").on(
      t.responsibilityId,
      t.createdAt,
    ),
    index("agent_responsibility_firing_pending_idx")
      .on(t.leaseUntil)
      .where(sql`${t.status} = 'pending'`),
  ],
);

// The trigger outbox: what happened that a responsibility may listen to,
// written in the transaction that caused it (only while a responsibility of
// the organization listens to that event) and matched by the worker
// (factory/responsibilities.ts). Identifiers only: the agent reads the
// subject with its own tools.
export const agentTriggerEvent = pgTable(
  "agent_trigger_event",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    event: text("event").notNull(),
    // Stable per occurrence, so a replayed webhook queues it once.
    dedupeKey: text("dedupe_key").notNull(),
    projectId: text("project_id"),
    workItemId: text("work_item_id"),
    repositoryId: text("repository_id"),
    channelId: text("channel_id"),
    // The event's other identifiers (issue number, message id, session id).
    subject: jsonb("subject")
      .$type<Record<string, string | number | null>>()
      .notNull(),
    actorUserId: text("actor_user_id"),
    // The agent that did it, when one did: its own responsibilities ignore it.
    actorAgentId: text("actor_agent_id"),
    occurredAt: timestamp("occurred_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    processedAt: timestamp("processed_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("agent_trigger_event_dedupe_idx").on(
      t.organizationId,
      t.dedupeKey,
    ),
    index("agent_trigger_event_queue_idx")
      .on(t.occurredAt)
      .where(sql`${t.processedAt} is null`),
  ],
);
