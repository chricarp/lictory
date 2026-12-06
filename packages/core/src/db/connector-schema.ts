import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { organization, user } from "@lictory/core/db/auth-schema";
import { agent, agentSession } from "@lictory/core/db/factory-schema";

// Connectors: remote MCP servers an organization connects once and gives to
// chosen agents that work in Lictory (docs/internals/agents-at-work.md#connectors).
// None of these tables is replicated to browsers or runners: people read
// them through capabilities, and the stored secret never leaves the server.

// One remote MCP server (Streamable HTTP). Its secret is a static header
// value (a bearer token or a custom header), encrypted with the credentials
// module and bound to the organization and the connector.
export const connector = pgTable(
  "connector",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    // The prefix of its tools' names for models (`<key>__<tool>`): lowercase
    // letters, digits and _, unique in the organization.
    key: text("key").notNull(),
    url: text("url").notNull(),
    // `none`, `bearer` (Authorization: Bearer <secret>) or `header`
    // (`<auth_header>: <secret>`).
    authKind: text("auth_kind").notNull().default("none"),
    authHeader: text("auth_header"),
    // Ciphertext (lib/credentials.ts); never returned by any query.
    secret: text("secret"),
    // Paused connectors offer no tools; assignments and choices stay.
    enabled: boolean("enabled").notNull().default(true),
    // Restrictions an administrator sets. Null: every agent (or project).
    // With projects, only agents whose scope lies inside them qualify.
    agentIds: text("agent_ids").array(),
    projectIds: text("project_ids").array(),
    // What the server said about itself at the last successful check.
    serverName: text("server_name"),
    serverVersion: text("server_version"),
    protocolVersion: text("protocol_version"),
    lastCheckedAt: timestamp("last_checked_at", { withTimezone: true }),
    lastSuccessAt: timestamp("last_success_at", { withTimezone: true }),
    // Why the last check failed, in words for the administrator.
    lastError: text("last_error"),
    // A worker refreshing the tool list holds this lease.
    refreshLeaseUntil: timestamp("refresh_lease_until", {
      withTimezone: true,
    }),
    createdById: text("created_by_id")
      .notNull()
      .references(() => user.id),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex("connector_key_idx").on(t.organizationId, t.key),
    index("connector_refresh_idx").on(t.lastCheckedAt),
    check("connector_key_format", sql`${t.key} ~ '^[a-z][a-z0-9_]{1,23}$'`),
    check("connector_name_present", sql`length(trim(${t.name})) > 0`),
    check(
      "connector_auth_kind",
      sql`${t.authKind} in ('none', 'bearer', 'header')`,
    ),
  ],
);

// A tool the server listed. Tools start disabled; an administrator enables
// each one and may make it ask a person first. A tool the server stops
// listing, or whose definition changes, is disabled until an administrator
// looks again: what was enabled is the definition they saw.
export const connectorTool = pgTable(
  "connector_tool",
  {
    connectorId: text("connector_id")
      .notNull()
      .references(() => connector.id, { onDelete: "cascade" }),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    title: text("title"),
    description: text("description").notNull().default(""),
    inputSchema: jsonb("input_schema")
      .$type<Record<string, unknown>>()
      .notNull(),
    // The server's own hints (readOnlyHint, destructiveHint…): claims, not
    // guarantees, shown to the administrator deciding.
    annotations: jsonb("annotations").$type<Record<string, unknown>>(),
    // SHA-256 of name, description and input schema.
    definitionHash: text("definition_hash").notNull(),
    enabled: boolean("enabled").notNull().default(false),
    // The hosted session asks a person (an approval request naming the tool
    // and its input) before every call.
    asksFirst: boolean("asks_first").notNull().default(false),
    // Why it was disabled by Lictory: `removed` (no longer listed) or
    // `changed` (its definition changed after it was enabled).
    disabledReason: text("disabled_reason"),
    removedAt: timestamp("removed_at", { withTimezone: true }),
    firstSeenAt: timestamp("first_seen_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.connectorId, t.name] }),
    index("connector_tool_organization_idx").on(t.organizationId),
    check(
      "connector_tool_disabled_reason",
      sql`${t.disabledReason} is null or ${t.disabledReason} in ('removed', 'changed')`,
    ),
  ],
);

// A connector given to an agent by the agent's owner.
export const agentConnector = pgTable(
  "agent_connector",
  {
    agentId: text("agent_id")
      .notNull()
      .references(() => agent.id, { onDelete: "cascade" }),
    connectorId: text("connector_id")
      .notNull()
      .references(() => connector.id, { onDelete: "cascade" }),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    assignedById: text("assigned_by_id")
      .notNull()
      .references(() => user.id),
    assignedAt: timestamp("assigned_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.agentId, t.connectorId] }),
    index("agent_connector_connector_idx").on(t.connectorId),
    index("agent_connector_organization_idx").on(t.organizationId),
  ],
);

// Every call an agent made through a connector: who, which tool, how long
// and how it ended. Never the input or the result. Append-only; names are
// kept so the record reads after the connector is removed.
export const connectorCall = pgTable(
  "connector_call",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    connectorId: text("connector_id").references(() => connector.id, {
      onDelete: "set null",
    }),
    connectorName: text("connector_name").notNull(),
    tool: text("tool").notNull(),
    agentId: text("agent_id")
      .notNull()
      .references(() => agent.id, { onDelete: "cascade" }),
    sessionId: text("session_id").references(() => agentSession.id, {
      onDelete: "set null",
    }),
    // The agent's owner, as whom the agent acted.
    userId: text("user_id").notNull(),
    // `ok`, `error` (the tool reported an error), `failed` (the server could
    // not be reached or answered badly), `refused` (Lictory refused: not
    // enabled, not approved).
    outcome: text("outcome").notNull(),
    // Why it failed or was refused, in words; never payload.
    error: text("error"),
    durationMs: integer("duration_ms").notNull(),
    resultBytes: integer("result_bytes"),
    truncated: boolean("truncated").notNull().default(false),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [
    index("connector_call_organization_idx").on(t.organizationId, t.createdAt),
    index("connector_call_agent_idx").on(t.agentId, t.createdAt),
    check(
      "connector_call_outcome",
      sql`${t.outcome} in ('ok', 'error', 'failed', 'refused')`,
    ),
  ],
);
