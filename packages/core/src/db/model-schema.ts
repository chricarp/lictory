import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  date,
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
import type { Cause } from "@lictory/machine-protocol/causes";
import type {
  CodingTool,
  ModelEntry,
  ModelProvider,
  ModelWire,
} from "@lictory/machine-protocol/profiles";
import { organization, user } from "@lictory/core/db/auth-schema";

// Where agents' model calls go, what they used and what they may cost
// (docs/internals/models-and-money.md). None of these tables is
// replicated to browsers: people read them through capabilities, and a
// stored key never leaves the server.

const amount = (name: string) => bigint(name, { mode: "number" });
const at = (name: string) => timestamp(name, { withTimezone: true });
const org = () =>
  text("organization_id")
    .notNull()
    .references(() => organization.id, { onDelete: "cascade" });

// A model provider with its key, a server of the organization's own, or a
// plan a person signs in to on each machine (then nothing secret is here).
export const modelConnection = pgTable(
  "model_connection",
  {
    id: text("id").primaryKey(),
    organizationId: org(),
    name: text("name").notNull(),
    // Set: one person's own, which serves only work they start themselves.
    // Null: the organization's.
    ownerId: text("owner_id").references(() => user.id),
    provider: text("provider").$type<ModelProvider>().notNull(),
    // For a plan or a tool's token: which coding tool signs in with it.
    codingTool: text("coding_tool").$type<CodingTool>(),
    wires: text("wires").array().$type<ModelWire[]>().notNull(),
    baseUrl: text("base_url"),
    // Ciphertext (lib/credentials.ts); never returned by any query.
    secret: text("secret"),
    models: jsonb("models").$type<ModelEntry[]>().notNull(),
    workModel: text("work_model"),
    enabled: boolean("enabled").notNull().default(true),
    // Why the provider did not answer when it was last asked, at `checkedAt`.
    problem: text("problem"),
    checkedAt: at("checked_at"),
    createdById: text("created_by_id")
      .notNull()
      .references(() => user.id),
    createdAt: at("created_at").defaultNow().notNull(),
    updatedAt: at("updated_at").defaultNow().notNull(),
    // Its secret is gone. The row stays for the agents and usage that name it.
    removedAt: at("removed_at"),
  },
  (t) => [
    uniqueIndex("model_connection_work_idx")
      .on(t.organizationId)
      .where(sql`${t.workModel} is not null`),
    check(
      "model_connection_work_shared",
      sql`${t.workModel} is null or (${t.enabled} and ${t.ownerId} is null and ${t.removedAt} is null and (${t.secret} is not null or ${t.provider} = 'self-hosted') and ${t.provider} not in ('plan', 'tool-token'))`,
    ),
    uniqueIndex("model_connection_name_idx")
      .on(t.organizationId, sql`lower(${t.name})`)
      .where(sql`${t.removedAt} is null`),
    check("model_connection_name_present", sql`length(trim(${t.name})) > 0`),
    check(
      "model_connection_removed_secret",
      sql`${t.removedAt} is null or ${t.secret} is null`,
    ),
  ],
);

// What a call in flight may still use. It counts against every budget that
// applies until the call is settled, and is the record of a call whose
// server died before the provider said what it used.
//
// Plain ids here and in the usage tables: what was spent outlives what it
// was spent on.
export type Purpose =
  "machine" | "hosted" | "litto" | "analysis" | "summary" | "legacy";
const purpose = () =>
  text("purpose").$type<Purpose>().notNull().default("machine");
export const modelCall = pgTable(
  "model_call",
  {
    id: text("id").primaryKey(),
    organizationId: org(),
    projectId: text("project_id"),
    purpose: purpose(),
    agentId: text("agent_id"),
    sessionId: text("session_id"),
    attemptId: text("attempt_id"),
    participantId: text("participant_id"),
    connectionId: text("connection_id").notNull(),
    requestedById: text("requested_by_id"),
    model: text("model").notNull(),
    // The most it may use.
    tokens: amount("tokens").notNull(),
    microUsd: amount("micro_usd").notNull(),
    // What it used at least, if nobody ever hears the end of it. Cost null:
    // unknown.
    inputTokens: amount("input_tokens").notNull(),
    costMicroUsd: amount("cost_micro_usd"),
    createdAt: at("created_at").defaultNow().notNull(),
    expiresAt: at("expires_at").notNull(),
  },
  (t) => [
    index("model_call_organization_idx").on(t.organizationId),
    index("model_call_expiry_idx").on(t.expiresAt),
  ],
);

// One row per model call through the gateway, or per usage report of a
// coding tool that signs in by itself.
export const usageRecord = pgTable(
  "usage_record",
  {
    id: text("id").primaryKey(),
    organizationId: org(),
    projectId: text("project_id"),
    purpose: purpose(),
    agentId: text("agent_id"),
    sessionId: text("session_id"),
    attemptId: text("attempt_id"),
    participantId: text("participant_id"),
    connectionId: text("connection_id"),
    requestedById: text("requested_by_id"),
    model: text("model"),
    source: text("source").$type<"gateway" | "harness" | "lictory">().notNull(),
    // All input, with what was read from and written to a cache.
    inputTokens: amount("input_tokens").notNull().default(0),
    cachedInputTokens: amount("cached_input_tokens").notNull().default(0),
    cacheWriteTokens: amount("cache_write_tokens").notNull().default(0),
    outputTokens: amount("output_tokens").notNull().default(0),
    // Null: the price is unknown. Never treated as zero.
    costMicroUsd: amount("cost_micro_usd"),
    // Only for an unpriced call: the upper bound budgets charge for it.
    unpricedMicroUsd: amount("unpriced_micro_usd").notNull().default(0),
    // The call broke off before the provider said what it used.
    estimated: boolean("estimated").notNull().default(false),
    createdAt: at("created_at").defaultNow().notNull(),
  },
  (t) => [
    index("usage_record_organization_idx").on(t.organizationId, t.createdAt),
    index("usage_record_session_idx").on(t.sessionId),
    index("usage_record_attempt_idx").on(t.attemptId),
    check(
      "usage_record_source",
      sql`${t.source} in ('gateway', 'harness', 'lictory')`,
    ),
  ],
);

// The sums of `usage_record` per UTC day, written with each record. Budgets
// and reports read these, so neither scans every call.
export const usageTotal = pgTable(
  "usage_total",
  {
    organizationId: org(),
    day: date("day", { mode: "string" }).notNull(),
    projectId: text("project_id"),
    purpose: purpose(),
    agentId: text("agent_id"),
    requestedById: text("requested_by_id"),
    model: text("model"),
    inputTokens: amount("input_tokens").notNull().default(0),
    cachedInputTokens: amount("cached_input_tokens").notNull().default(0),
    cacheWriteTokens: amount("cache_write_tokens").notNull().default(0),
    outputTokens: amount("output_tokens").notNull().default(0),
    // What is known; `unpriced` counts the calls it does not cover.
    costMicroUsd: amount("cost_micro_usd").notNull().default(0),
    unpricedMicroUsd: amount("unpriced_micro_usd").notNull().default(0),
    calls: integer("calls").notNull().default(0),
    unpriced: integer("unpriced").notNull().default(0),
    estimated: integer("estimated").notNull().default(0),
  },
  (t) => [
    unique("usage_total_dimensions")
      .on(
        t.organizationId,
        t.day,
        t.purpose,
        t.projectId,
        t.agentId,
        t.requestedById,
        t.model,
      )
      .nullsNotDistinct(),
  ],
);

// The model connections and code hosts that keep failing. Without a row it
// works. Sessions that need it wait instead of failing one by one, one of
// them tries it now and then, and its first success lets all others go on.
export const breaker = pgTable(
  "breaker",
  {
    organizationId: org(),
    kind: text("kind").$type<"model" | "host">().notNull(),
    // The model connection's id, or the repository's address.
    key: text("key").notNull(),
    cause: text("cause").$type<Cause>().notNull(),
    text: text("text").notNull(),
    since: at("since").notNull(),
    failures: integer("failures").notNull(),
    // Nothing uses it before this time. Null: it failed, but not often enough.
    until: at("until"),
    // The one session that finds out whether it works again.
    probeSessionId: text("probe_session_id"),
    probeUntil: at("probe_until"),
  },
  (t) => [
    primaryKey({ columns: [t.organizationId, t.kind, t.key] }),
    check("breaker_kind", sql`${t.kind} in ('model', 'host')`),
  ],
);
