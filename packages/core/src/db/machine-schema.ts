import type { SessionUsage } from "@lictory/core/factory/protocol";
import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  customType,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import type {
  AgentMode,
  AgentRelease,
} from "@lictory/machine-protocol/agent-versions";
import type { Cause, Wait } from "@lictory/machine-protocol/causes";
import type {
  ProjectEnvironment,
  ProjectSecretView,
} from "@lictory/machine-protocol/environment";
import type { CodingTool } from "@lictory/machine-protocol/profiles";
import type { SignInState } from "@lictory/machine-protocol/sign-ins";
import type { DiffFile, Publication } from "@lictory/machine-protocol/work";
import { organization, user } from "@lictory/core/db/auth-schema";
import {
  codeRepository,
  codeRepositoryProject,
} from "@lictory/core/db/code-schema";
import { project } from "@lictory/core/db/domain-schema";
import {
  agent,
  agentSession,
  runner,
  type SessionReason,
} from "@lictory/core/db/factory-schema";
import { modelConnection } from "@lictory/core/db/model-schema";

// What the machines of the Factory do for its sessions
// (docs/internals/factory.md#machines). A session is the work; an attempt is
// one machine working on it. None of these tables is replicated to browsers.

const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType: () => "bytea",
});
const at = (name: string) => timestamp(name, { withTimezone: true });
const org = () =>
  text("organization_id")
    .notNull()
    .references(() => organization.id, { onDelete: "cascade" });
const session = () =>
  text("session_id")
    .notNull()
    .references(() => agentSession.id, { onDelete: "cascade" });

export const attemptStates = [
  "assigned",
  "running",
  "waiting",
  "completed",
  "failed",
  "canceled",
  // Its machine went silent.
  "lost",
  // Its machine gave the session back.
  "released",
] as const;
export type AttemptState = (typeof attemptStates)[number];

// One run of a session on one machine. The hash of its lease fences every
// write of that machine: whoever lost the lease can change nothing.
export const sessionAttempt = pgTable(
  "session_attempt",
  {
    id: text("id").primaryKey(),
    organizationId: org(),
    sessionId: session(),
    // The session's generation it was claimed as.
    generation: integer("generation").notNull(),
    runnerId: text("runner_id")
      .notNull()
      .references(() => runner.id, { onDelete: "cascade" }),
    state: text("state").$type<AttemptState>().notNull().default("assigned"),
    // Why it runs.
    reason: text("reason").$type<SessionReason>().notNull(),
    // The versions of the coding agents it runs with.
    agents: jsonb("agents")
      .$type<Partial<Record<CodingTool, string>>>()
      .notNull()
      .default({}),
    // The plans it uses through its machine's own sign-ins. One attempt at a
    // time has each.
    plans: text("plans").array().notNull().default([]),
    // The model connection that served it. Null: no agent ran.
    connectionId: text("connection_id"),
    // Only the versions it received may be opened again after a crash.
    secretIds: text("secret_ids").array().notNull().default([]),
    // Running totals of what the coding tool said, without gateway calls. Kept
    // after a loss: a machine that returns adds only the difference.
    reportedUsage: jsonb("reported_usage").$type<SessionUsage>(),
    crewTrouble: jsonb("crew_trouble")
      .$type<Record<string, Wait>>()
      .notNull()
      .default({}),
    crewConnections: jsonb("crew_connections")
      .$type<Record<string, string>>()
      .notNull()
      .default({}),
    leaseHash: text("lease_hash").notNull(),
    leaseExpiresAt: at("lease_expires_at").notNull(),
    // When it has worked long enough. Its clock stands still from
    // `clock_stopped_at`: it waits for a person, or publishes.
    allocatedSeconds: integer("allocated_seconds"),
    deadline: at("deadline").notNull(),
    clockStoppedAt: at("clock_stopped_at"),
    // Its session was taken away. It may save what it has, and nothing else.
    stopping: boolean("stopping").notNull().default(false),
    // What its last model call failed with. Gone with the next one that works.
    trouble: jsonb("trouble").$type<Wait>(),
    // The machine's last accepted event.
    acceptedSequence: integer("accepted_sequence").notNull().default(0),
    // Inputs up to here belonged to earlier attempts, those up to `prompted`
    // are in its prompt, and those up to `input_acked` reached the agent.
    inputCursor: integer("input_cursor").notNull(),
    prompted: integer("prompted").notNull(),
    inputAcked: integer("input_acked").notNull(),
    // What became of its work on the code host. Null: it did not get that far.
    publication: text("publication").$type<Publication>(),
    // What the session's branch held when it began, and its work's own head.
    startSha: text("start_sha"),
    headSha: text("head_sha"),
    cause: text("cause").$type<Cause>(),
    error: text("error"),
    startedAt: at("started_at"),
    endedAt: at("ended_at"),
    createdAt: at("created_at").defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex("session_attempt_generation_idx").on(t.sessionId, t.generation),
    // Two machines never work on one session.
    uniqueIndex("session_attempt_live_idx")
      .on(t.sessionId)
      .where(sql`${t.state} in ('assigned', 'running', 'waiting')`),
    index("session_attempt_runner_live_idx")
      .on(t.runnerId)
      .where(sql`${t.state} in ('assigned', 'running', 'waiting')`),
    index("session_attempt_lease_idx")
      .on(t.leaseExpiresAt)
      .where(sql`${t.state} in ('assigned', 'running', 'waiting')`),
    index("session_attempt_ended_idx").on(t.organizationId, t.endedAt),
    check(
      "session_attempt_state",
      sql`${t.state} in ('assigned', 'running', 'waiting', 'completed', 'failed', 'canceled', 'lost', 'released')`,
    ),
    check(
      "session_attempt_ended",
      sql`(${t.endedAt} is null) = (${t.state} in ('assigned', 'running', 'waiting'))`,
    ),
  ],
);

// A session's whole change, as its last checkpoint or its end left it, so
// people read it without the code host.
export const sessionChange = pgTable("session_change", {
  sessionId: session().primaryKey(),
  organizationId: org(),
  attemptId: text("attempt_id").notNull(),
  base: text("base").notNull(),
  head: text("head").notNull(),
  files: jsonb("files").$type<DiffFile[]>().notNull(),
  // Something is missing: a file without its patch, or files past the limit.
  truncated: boolean("truncated").notNull(),
  // For `git am`: one character is one byte. Null when it is too large.
  patch: text("patch"),
  updatedAt: at("updated_at").defaultNow().notNull(),
});

// Commits the code host did not take, as a git bundle. Gone when it has them.
export const memberWork = pgTable(
  "member_work",
  {
    organizationId: org(),
    sessionId: session(),
    generation: integer("generation").notNull(),
    memberId: text("member_id").notNull(),
    removed: boolean("removed").notNull().default(false),
    savedAt: at("saved_at").notNull().defaultNow(),
    path: text("path").notNull(),
    branch: text("branch").notNull(),
    base: text("base").notNull(),
    head: text("head").notNull(),
    ref: text("ref"),
    bundle: bytea("bundle"),
    files: jsonb("files").$type<DiffFile[]>().notNull().default([]),
    truncated: boolean("truncated").notNull().default(false),
    patch: text("patch"),
  },
  (t) => [
    primaryKey({
      columns: [t.organizationId, t.sessionId, t.generation, t.memberId],
    }),
  ],
);

// Full history of each published change in a repository with no code host.
// The default branch points at one of these commits. A checkpoint may
// expire or be overwritten without changing the commit under review.
export const codeBundle = pgTable(
  "code_bundle",
  {
    organizationId: org(),
    repositoryId: text("repository_id").notNull(),
    head: text("head").notNull(),
    base: text("base").notNull(),
    bundle: bytea("bundle").notNull(),
    files: jsonb("files").$type<DiffFile[]>().notNull(),
    passed: boolean("passed").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.organizationId, t.repositoryId, t.head] }),
    foreignKey({
      columns: [t.organizationId, t.repositoryId],
      foreignColumns: [codeRepository.organizationId, codeRepository.id],
    }).onDelete("cascade"),
  ],
);

export const sessionWork = pgTable("session_work", {
  sessionId: session().primaryKey(),
  organizationId: org(),
  attemptId: text("attempt_id").notNull(),
  base: text("base").notNull(),
  head: text("head").notNull(),
  bundle: bytea("bundle").notNull(),
  createdAt: at("created_at").defaultNow().notNull(),
});

// The agent's own files of its conversation at the last checkpoint, so that
// another machine goes on where this one was. Ciphertext: it holds whatever
// the agent saw, and only the session's next attempt reads it.
export const sessionConversation = pgTable("session_conversation", {
  sessionId: session().primaryKey(),
  organizationId: org(),
  attemptId: text("attempt_id").notNull(),
  // People's input up to here is in it.
  inputSequence: integer("input_sequence").notNull(),
  archive: bytea("archive").notNull(),
  createdAt: at("created_at").defaultNow().notNull(),
});

// A file an agent handed to its session, or a person gave with their words.
// Ciphertext. A person's waits without a session until they send it.
export const sessionFile = pgTable(
  "session_file",
  {
    id: text("id").primaryKey(),
    organizationId: org(),
    sessionId: text("session_id").references(() => agentSession.id, {
      onDelete: "cascade",
    }),
    // Null: the agent's.
    uploadedById: text("uploaded_by_id").references(() => user.id),
    name: text("name").notNull(),
    size: integer("size").notNull(),
    // Its machine may send it twice.
    digest: text("digest").notNull(),
    content: bytea("content").notNull(),
    createdAt: at("created_at").defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex("session_file_digest_idx")
      .on(t.sessionId, t.name, t.digest)
      .where(sql`${t.uploadedById} is null`),
    index("session_file_unsent_idx")
      .on(t.organizationId, t.uploadedById, t.createdAt)
      .where(sql`${t.sessionId} is null`),
    check(
      "session_file_owner",
      sql`${t.sessionId} is not null or ${t.uploadedById} is not null`,
    ),
  ],
);

// One key per attempt and connection. The model gateway accepts it only
// while the attempt is live. SHA-256; the key itself is only on the machine.
export const gatewayKey = pgTable(
  "gateway_key",
  {
    agentId: text("agent_id"),
    participantId: text("participant_id"),
    hash: text("hash").primaryKey(),
    organizationId: org(),
    sessionId: session(),
    attemptId: text("attempt_id")
      .notNull()
      .references(() => sessionAttempt.id, { onDelete: "cascade" }),
    connectionId: text("connection_id").notNull(),
    // The only models it may ask for.
    models: text("models").array().notNull(),
    // Somebody named the hosts this attempt reaches, so the provider may not
    // look things up for it either.
    hostsLimited: boolean("hosts_limited").notNull().default(false),
    createdAt: at("created_at").defaultNow().notNull(),
  },
  (t) => [index("gateway_key_attempt_idx").on(t.attemptId)],
);

// Where a plan is signed in, as each machine reports it. The login itself
// never leaves the machine. One that ended stays, so that its owner sees
// where to sign in again.
export const machineSignIn = pgTable(
  "machine_sign_in",
  {
    organizationId: org(),
    connectionId: text("connection_id")
      .notNull()
      .references(() => modelConnection.id, { onDelete: "cascade" }),
    runnerId: text("runner_id")
      .notNull()
      .references(() => runner.id, { onDelete: "cascade" }),
    // Another for every time somebody signs in.
    serial: text("serial").notNull(),
    state: text("state").$type<SignInState>().notNull(),
    account: text("account"),
    until: at("until"),
    problem: text("problem"),
    checkedAt: at("checked_at"),
    // Somebody signed out. The machine forgets it as soon as it hears of it.
    leaving: boolean("leaving").notNull().default(false),
    createdAt: at("created_at").defaultNow().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.connectionId, t.runnerId] }),
    index("machine_sign_in_runner_idx").on(t.organizationId, t.runnerId),
    check(
      "machine_sign_in_state",
      sql`${t.state} in ('signed_in', 'checking', 'ended')`,
    ),
  ],
);

// What agents find around a repository when they work for a project: its
// setup command, services, plain variables and the hosts they reach. One for
// each repository a project administrator linked, because a session can name
// any address and must never get another repository's secrets.
export const projectEnvironment = pgTable(
  "project_environment",
  {
    organizationId: org(),
    projectId: text("project_id").notNull(),
    repositoryId: text("repository_id").notNull(),
    setupCommand: text("setup_command"),
    // Null: whatever the machine allows.
    allowedHosts: jsonb("allowed_hosts").$type<string[]>(),
    environment: jsonb("environment").$type<ProjectEnvironment>().notNull(),
    updatedById: text("updated_by_id")
      .notNull()
      .references(() => user.id),
    updatedAt: at("updated_at").defaultNow().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.organizationId, t.projectId, t.repositoryId] }),
    foreignKey({
      name: "project_environment_link_fk",
      columns: [t.organizationId, t.repositoryId, t.projectId],
      foreignColumns: [
        codeRepositoryProject.organizationId,
        codeRepositoryProject.repositoryId,
        codeRepositoryProject.projectId,
      ],
    }).onDelete("cascade"),
  ],
);

// Ciphertext. A new value has a new id, so a machine knows whether it holds
// today's.
export const projectSecret = pgTable(
  "project_secret",
  {
    id: text("id").primaryKey(),
    organizationId: org(),
    projectId: text("project_id").notNull(),
    repositoryId: text("repository_id").notNull(),
    name: text("name").notNull(),
    // `setup`: only the setup command. `agent`: the agent, too.
    scope: text("scope").$type<ProjectSecretView["scope"]>().notNull(),
    value: bytea("value").notNull(),
    updatedById: text("updated_by_id")
      .notNull()
      .references(() => user.id),
    updatedAt: at("updated_at").defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex("project_secret_name_idx").on(
      t.organizationId,
      t.projectId,
      t.repositoryId,
      t.name,
    ),
    foreignKey({
      name: "project_secret_link_fk",
      columns: [t.organizationId, t.repositoryId, t.projectId],
      foreignColumns: [
        codeRepositoryProject.organizationId,
        codeRepositoryProject.repositoryId,
        codeRepositoryProject.projectId,
      ],
    }).onDelete("cascade"),
    check("project_secret_scope", sql`${t.scope} in ('setup', 'agent')`),
  ],
);

// A limit on what agents may spend, that holds before a call is made: for
// the organization, one project or one agent.
export const budget = pgTable(
  "budget",
  {
    id: text("id").primaryKey(),
    organizationId: org(),
    projectId: text("project_id").references(() => project.id, {
      onDelete: "cascade",
    }),
    agentId: text("agent_id").references(() => agent.id, {
      onDelete: "cascade",
    }),
    period: text("period").$type<"day" | "month">().notNull(),
    limitMicroUsd: bigint("limit_micro_usd", { mode: "number" }),
    limitTokens: bigint("limit_tokens", { mode: "number" }),
    createdById: text("created_by_id")
      .notNull()
      .references(() => user.id),
    createdAt: at("created_at").defaultNow().notNull(),
    updatedAt: at("updated_at").defaultNow().notNull(),
  },
  (t) => [
    unique("budget_scope")
      .on(t.organizationId, t.projectId, t.agentId, t.period)
      .nullsNotDistinct(),
    check("budget_period", sql`${t.period} in ('day', 'month')`),
    check(
      "budget_limited",
      sql`coalesce(${t.limitMicroUsd}, ${t.limitTokens}) is not null and coalesce(${t.limitMicroUsd}, 1) > 0 and coalesce(${t.limitTokens}, 1) > 0`,
    ),
    check(
      "budget_one_scope",
      sql`${t.projectId} is null or ${t.agentId} is null`,
    ),
  ],
);

// A version some machine could not run. No machine is offered it any more.
export type StoppedVersion = {
  runnerId: string;
  machine: string;
  reason: string;
  at: string;
  // Its agent did not begin this session.
  sessionId?: string;
};

// What an organization wants of each coding agent, and what the registry
// has. Machines install what this names, not what the vendor calls newest.
export const codingAgentVersion = pgTable(
  "coding_agent_version",
  {
    organizationId: org(),
    tool: text("tool").$type<CodingTool>().notNull(),
    mode: text("mode").$type<AgentMode>().notNull().default("automatic"),
    // With `held` and `fixed`.
    version: text("version"),
    // With `automatic`: somebody took this one before it was due.
    taken: text("taken"),
    // What the vendor calls stable, where it does.
    stable: text("stable"),
    newest: text("newest"),
    // The newest first. Their parts are looked up when machines may need them.
    releases: jsonb("releases")
      .$type<
        (Omit<AgentRelease, "parts"> & { parts?: AgentRelease["parts"] })[]
      >()
      .notNull()
      .default([]),
    stopped: jsonb("stopped")
      .$type<Record<string, StoppedVersion>>()
      .notNull()
      .default({}),
    checkedAt: at("checked_at"),
    nextCheckAt: at("next_check_at").defaultNow().notNull(),
    // Why the last look at the registry failed.
    problem: text("problem"),
  },
  (t) => [
    primaryKey({ columns: [t.organizationId, t.tool] }),
    index("coding_agent_version_due_idx").on(t.nextCheckAt),
    check(
      "coding_agent_version_mode",
      sql`${t.mode} in ('automatic', 'held', 'fixed', 'off')`,
    ),
  ],
);

// Since when machines can be heard (`api`: a process that answers them was
// there; `api-back`: when one came back after none was). After its own
// outage Lictory gives machines one lease before it calls any of them lost.
export const machinePresence = pgTable("machine_presence", {
  id: text("id").primaryKey(),
  at: at("at").defaultNow().notNull(),
});
