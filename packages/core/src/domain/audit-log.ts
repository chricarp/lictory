import { partIds, partNames } from "@lictory/core/contracts/parts";
import { sql, type SQL } from "drizzle-orm";
import {
  auditActions,
  auditCategories,
  type AuditCategory,
  type AuditEntry,
} from "@lictory/core/contracts/audit";
import * as s from "@lictory/core/db/schema";
import { requireAuditReader } from "@lictory/core/domain/audit";
import {
  codeRowReadable,
  connectorReadable,
  projectReadable,
  sharedRowReadable,
} from "@lictory/core/domain/project-access";
import { assertOrganizationAccess } from "@lictory/core/domain/organization-access";
import { DomainError } from "@lictory/core/domain/errors";
import { csvLine } from "@lictory/core/lib/csv";
import type { Database } from "@lictory/core/domain/service";

// Reading the organization audit log. Every source is filtered by the
// organization inside its own query branch (never after fetching), ordered
// newest first and paged with a keyset cursor, so the log reads the same way
// at any size. Only organization administrators may read it, and an entry
// about a project that does not exist for them is not there either: neither
// one recorded for the project (`project_id`), nor one that names it anywhere
// (docs/internals/project-access.md).

export type AuditLogFilters = {
  category?: AuditCategory | null;
  actorId?: string | null;
  // Inclusive UTC calendar days, `YYYY-MM-DD`.
  from?: string | null;
  to?: string | null;
  // Only what concerns this project, which its administrators may read too.
  projectId?: string | null;
};

export const MAX_AUDIT_PAGE = 200;
const day = /^\d{4}-\d{2}-\d{2}$/;

type Cursor = { at: string; id: string };

function encodeCursor(cursor: Cursor) {
  return Buffer.from(JSON.stringify(cursor)).toString("base64url");
}

function decodeCursor(raw: string): Cursor {
  try {
    const value = JSON.parse(
      Buffer.from(raw, "base64url").toString("utf8"),
    ) as Partial<Cursor>;
    if (
      typeof value.at === "string" &&
      /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(\.\d{1,6})?$/.test(value.at) &&
      typeof value.id === "string" &&
      value.id.length <= 160
    )
      return { at: value.at, id: value.id };
  } catch {
    // Fall through to the validation error.
  }
  throw new DomainError(
    "validation",
    "This page of the audit log is no longer valid. Reload it.",
  );
}

type Row = {
  source: AuditEntry["source"];
  id: string;
  at: string;
  cursor_at: string;
  actor_id: string | null;
  actor_name: string | null;
  actor_email: string | null;
  action: string;
  target_type: string | null;
  target_id: string | null;
  target_label: string | null;
  detail: Record<string, unknown> | null;
};

const eventCategories = new Set<AuditCategory>([
  "membership",
  "access",
  "organization",
  // Autopilot's merges; agents' calls come from `capability_invocation`.
  "agent",
]);

function conditions(
  alias: "e" | "c" | "i" | "k",
  actorColumn: string,
  organizationId: string,
  filters: AuditLogFilters,
  cursor: Cursor | null,
) {
  const column = (name: string) => sql.raw(`${alias}.${name}`);
  const parts: SQL[] = [sql`${column("organization_id")} = ${organizationId}`];
  if (filters.actorId)
    parts.push(sql`${column(actorColumn)} = ${filters.actorId}`);
  if (filters.from)
    parts.push(sql`${column("created_at")} >= ${filters.from}::date`);
  if (filters.to)
    parts.push(sql`${column("created_at")} < ${filters.to}::date + 1`);
  if (filters.projectId)
    parts.push(
      alias === "k"
        ? sql`exists (select 1 from agent_session ps
            where ps.organization_id = k.organization_id
              and ps.id = k.session_id and ps.project_id = ${filters.projectId})`
        : sql`${column("project_id")} = ${filters.projectId}`,
    );
  // `k` has no words of its own: it follows its session and agent below.
  if (alias !== "k")
    parts.push(
      sql`not exists (select 1 from hidden h where h.id = ${column("project_id")})`,
    );
  if (alias === "e" || alias === "c")
    parts.push(
      sql`not exists (select 1 from hidden h where position(h.id in ${column("detail")}::text) > 0)`,
    );
  if (cursor)
    parts.push(
      sql`(${column("created_at")}, ${column("id")}) < (${cursor.at}::timestamp, ${cursor.id})`,
    );
  return parts;
}

// The projects that do not exist for the reader, for the conditions above.
const hiddenProjects = (userId: string, organizationId: string) =>
  sql`hidden as materialized (
    select p.id from project p
    where p.organization_id = ${organizationId}
      and not ${projectReadable(userId, organizationId, sql`p.id`)}
  )`;

// An agent that works only in projects hidden from the reader.
const hiddenAgent = (
  userId: string,
  organizationId: string,
  agentId: SQL,
) => sql`exists (
  select 1 from factory_entity fe
  where fe.organization_id = ${organizationId}
    and fe.key = 'agent:' || ${agentId}
    and not ${sharedRowReadable(userId, organizationId, sql`fe.scope_key`)}
)`;

// Whether an event is told to this person. One recorded before entries named
// their project, or by a release that did not, is found by what it is about:
// the log is append-only. `e`: the table's name in the statement.
export function eventReadable(
  userId: string,
  organizationId: string,
  alias: "e" | "audit_event",
) {
  const e = (column: string) => sql.raw(`${alias}.${column}`);
  const target = (...types: string[]) =>
    sql`${e("target_type")} in (${sql.join(
      types.map((type) => sql`${type}`),
      sql`, `,
    )})`;
  const projectOf = (type: string, table: string) =>
    sql`when ${type} then (select t.project_id from ${sql.identifier(table)} t
      where t.organization_id = ${organizationId} and t.id = ${e("target_id")})`;
  return sql`(
    not exists (
      select 1 from project h
      where h.organization_id = ${organizationId}
        and not ${projectReadable(userId, organizationId, sql`h.id`)}
        and (h.id = coalesce(${e("project_id")}, case ${e("target_type")}
          when 'project' then ${e("target_id")}
          ${sql.join(
            Object.entries(targetTables).map(([type, table]) =>
              projectOf(type, table),
            ),
            sql` `,
          )} end)
          or (${e("action")} = 'autopilot.merged'
            and h.key = split_part(${e("detail")}->>'workItem', '-', 1)))
    )
    and not (${target("agent")}
      and ${hiddenAgent(userId, organizationId, e("target_id"))})
    and not (${target("agentSession", "agent_session")} and exists (
      select 1 from agent_session es
      where es.organization_id = ${organizationId}
        and es.id = ${e("target_id")} and es.project_id is null
        and ${hiddenAgent(userId, organizationId, sql`es.agent_id`)}))
    and not (${target("access_token")} and exists (
      select 1 from access_token et
      where et.id = ${e("target_id")} and et.agent_id is not null
        and ${hiddenAgent(userId, organizationId, sql`et.agent_id`)}))
    and not (${target("code_pull_request")} and exists (
      select 1 from ${s.codeEntity}
      where ${s.codeEntity.organizationId} = ${organizationId}
        and ${s.codeEntity.key} = 'codePullRequest:' || ${e("target_id")}
        and not ${codeRowReadable(userId)}))
    and not (${target("connector")} and exists (
      select 1 from ${s.connector}
      where ${s.connector.organizationId} = ${organizationId}
        and ${s.connector.id} = ${e("target_id")}
        and not ${connectorReadable(userId)}))
  )`;
}
const targetTables = {
  work_item: "work_item",
  channel: "channel",
  agentSession: "agent_session",
  agent_session: "agent_session",
  responsibility: "agent_responsibility",
  budget: "budget",
};

const iso = (alias: string) =>
  sql.raw(
    `to_char(${alias}.created_at, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as at, ${alias}.created_at::text as cursor_at`,
  );

export async function readAuditLog(
  db: Database,
  userId: string,
  organizationId: string,
  options: AuditLogFilters & { cursor?: string | null; limit?: number } = {},
): Promise<{ entries: AuditEntry[]; nextCursor: string | null }> {
  await requireAuditReader(db, userId, organizationId, options.projectId);
  // The CSV download route reaches this without the registry's check.
  await assertOrganizationAccess(db, userId, organizationId);
  return auditLogPage(db, userId, organizationId, options);
}

// The page query without authorization, for callers that already checked
// `requireAuditReader` (the CSV export pages through it).
async function auditLogPage(
  db: Database,
  userId: string,
  organizationId: string,
  options: AuditLogFilters & { cursor?: string | null; limit?: number },
) {
  const limit = Math.min(Math.max(options.limit ?? 50, 1), MAX_AUDIT_PAGE);
  for (const value of [options.from, options.to])
    if (value && !day.test(value))
      throw new DomainError("validation", "Dates must be YYYY-MM-DD.");
  if (options.category && !auditCategories.includes(options.category))
    throw new DomainError("validation", "Unknown audit category.");
  const cursor = options.cursor ? decodeCursor(options.cursor) : null;
  const category = options.category ?? null;
  const branches: SQL[] = [];
  // One more row than the page tells whether another page exists.
  const take = limit + 1;

  if (!category || eventCategories.has(category)) {
    const where = conditions("e", "actor_id", organizationId, options, cursor);
    if (category) {
      const actions = Object.entries(auditActions)
        .filter(([, meta]) => meta.category === category)
        .map(([action]) => sql`${action}`);
      where.push(sql`e.action in (${sql.join(actions, sql`, `)})`);
    }
    where.push(eventReadable(userId, organizationId, "e"));
    branches.push(sql`(select 'event' as source, e.id, ${iso("e")},
        e.created_at, e.actor_id,
        coalesce(e.actor_name, u.name) as actor_name,
        coalesce(e.actor_email, u.email) as actor_email,
        e.action, e.target_type, e.target_id, e.target_label, e.detail
      from audit_event e
      left join "user" u on u.id = e.actor_id
      where ${sql.join(where, sql` and `)}
      order by e.created_at desc, e.id desc
      limit ${take})`);
  }
  if (!category || category === "configuration") {
    const where = conditions("c", "actor_id", organizationId, options, cursor);
    // An entry about a space has it by its id alone.
    where.push(sql`not exists (
      select 1 from hidden h where h.id = sp.project_id)`);
    branches.push(sql`(select 'configuration' as source, c.id, ${iso("c")},
        c.created_at, c.actor_id, u.name as actor_name,
        u.email as actor_email, c.action, null::text as target_type,
        null::text as target_id, null::text as target_label,
        c.detail || jsonb_build_object('names', jsonb_build_object(
          'user', su.name, 'discipline', d.name, 'project', p.name,
          'space', sp.name)) as detail
      from configuration_audit c
      left join "user" u on u.id = c.actor_id
      -- Names of what the command touched, so the log reads "Added Ben to
      -- Engineering in Payments" instead of identifiers. Projects and
      -- disciplines only resolve within this organization.
      left join "user" su on su.id = c.detail->'command'->>'userId'
      left join discipline d on d.organization_id = c.organization_id
        and d.id = c.detail->'command'->>'disciplineId'
      left join project p on p.organization_id = c.organization_id
        and p.id = c.detail->'command'->>'projectId'
      left join space sp on sp.organization_id = c.organization_id
        and sp.id = c.detail->'command'->>'spaceId'
      where ${sql.join(where, sql` and `)}
      order by c.created_at desc, c.id desc
      limit ${take})`);
  }
  if (!category || category === "agent") {
    const where = conditions("i", "user_id", organizationId, options, cursor);
    // A call names the token of the agent that made it.
    where.push(sql`(i.token_id is null or not exists (
      select 1 from access_token at
      where at.id = i.token_id and at.agent_id is not null
        and ${hiddenAgent(userId, organizationId, sql`at.agent_id`)}))`);
    branches.push(sql`(select 'agent' as source, i.id, ${iso("i")},
        i.created_at, i.user_id as actor_id, u.name as actor_name,
        u.email as actor_email, i.capability as action,
        case when i.token_id is null then null else 'access_token' end
          as target_type,
        i.token_id as target_id, t.name as target_label,
        jsonb_build_object('surface', i.surface, 'client', i.client,
          'outcome', i.outcome, 'mutationId', i.mutation_id,
          'durationMs', i.duration_ms) as detail
      from capability_invocation i
      join "user" u on u.id = i.user_id
      left join access_token t on t.id = i.token_id
      where ${sql.join(where, sql` and `)}
      order by i.created_at desc, i.id desc
      limit ${take})`);
    // Connector calls hosted agents made, as their owner: which tool of
    // which outside system, how long, how it ended (never the payload).
    const calls = conditions("k", "user_id", organizationId, options, cursor);
    calls.push(
      sql`not ${hiddenAgent(userId, organizationId, sql`k.agent_id`)}`,
      sql`not exists (
        select 1 from agent_session ks join hidden h on h.id = ks.project_id
        where ks.organization_id = k.organization_id and ks.id = k.session_id
      )`,
    );
    branches.push(sql`(select 'connector' as source, k.id, ${iso("k")},
        k.created_at, k.user_id as actor_id, u.name as actor_name,
        u.email as actor_email, k.tool as action,
        'agent' as target_type, k.agent_id as target_id,
        a.name as target_label,
        jsonb_build_object('connector', k.connector_name,
          'connectorId', k.connector_id, 'sessionId', k.session_id,
          'outcome', k.outcome, 'error', k.error,
          'durationMs', k.duration_ms, 'truncated', k.truncated) as detail
      from connector_call k
      left join "user" u on u.id = k.user_id
      left join agent a on a.id = k.agent_id
        and a.organization_id = k.organization_id
      where ${sql.join(calls, sql` and `)}
      order by k.created_at desc, k.id desc
      limit ${take})`);
  }

  const rows = (await db.execute(sql`
    with ${hiddenProjects(userId, organizationId)}
    select source, id, at, cursor_at, actor_id, actor_name, actor_email,
      action, target_type, target_id, target_label, detail
    from (${sql.join(branches, sql` union all `)}) entries
    order by created_at desc, id desc
    limit ${take}`)) as Row[];

  const page = rows.slice(0, limit);
  const last = page.at(-1);
  return {
    entries: page.map(toEntry),
    nextCursor:
      rows.length > limit && last
        ? encodeCursor({ at: last.cursor_at, id: last.id })
        : null,
  };
}

const roleName = (role: unknown) =>
  typeof role === "string" && /\b(owner|admin)\b/.test(role)
    ? "admin"
    : "member";

const quotedName = (value: string | null | undefined) =>
  value ? `“${value}”` : "a connector";

const quoted = (value: string | null | undefined) =>
  value ? `“${value}”` : "an access token";

// "updateProject" → "Updated project": the log says what happened, in the
// past tense like every other entry ("Added an agent event webhook").
function humanize(command: string) {
  const [verb = "", ...rest] = command
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(" ");
  const words = [pastTense(verb), ...rest].join(" ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

const unchanged = new Set(["set", "reset", "put"]);
const doubled = new Set(["stop", "plan", "drop", "pin", "unpin", "ship"]);

function pastTense(verb: string) {
  if (unchanged.has(verb) || verb.endsWith("ed")) return verb;
  if (doubled.has(verb)) return `${verb}${verb.at(-1)}ed`;
  if (verb.endsWith("e")) return `${verb}d`;
  if (/[^aeiou]y$/.test(verb)) return `${verb.slice(0, -1)}ied`;
  return `${verb}ed`;
}

// Configuration commands in words, for the ones people look for most in the
// log; everything else keeps the command's name, with its project.
function describeConfiguration(
  action: string,
  detail: Record<string, unknown>,
  names: Record<string, string | null>,
) {
  const command = (detail.command ?? {}) as Record<string, unknown>;
  const person = names.user ?? "someone";
  const project = names.project;
  switch (action) {
    case "setDisciplineMember":
      if (names.discipline && project)
        return command.member === true
          ? `Added ${person} to ${names.discipline} in ${project}`
          : `Removed ${person} from ${names.discipline} in ${project}`;
      break;
    case "setProjectMember":
      if (project)
        return command.role === null
          ? `Removed ${person} from ${project}`
          : `Set ${person}'s role in ${project} to ${command.role === "admin" ? "admin" : "member"}`;
      break;
    case "setProjectVisibility":
      if (project)
        return command.visibility === "members"
          ? `Made ${project} visible to its members only`
          : `Made ${project} visible to everyone in the organization`;
      break;
    case "setTerminalAccess":
      if (project)
        return command.allowed === true
          ? `Gave ${person} terminal access in ${project}`
          : `Took ${person}'s terminal access in ${project} away`;
      break;
    case "setSpaceGrant": {
      const space = names.space ?? "a space";
      const level = typeof command.level === "string" ? command.level : null;
      if (level === null) return `Removed ${person}'s access to ${space}`;
      return detail.selfGrant === true
        ? `Granted themselves ${level} access to ${space}`
        : `Gave ${person} ${level} access to ${space}`;
    }
    case "setViewShared":
    case "renameView":
    case "deleteView": {
      const before = (detail.previous ?? {}) as Record<string, unknown>;
      const view =
        typeof before.name === "string" ? `view “${before.name}”` : "a view";
      const where = project ?? "a project";
      if (action === "renameView")
        return typeof command.name === "string"
          ? `Renamed shared ${view} to “${command.name}” in ${where}`
          : `Renamed shared ${view} in ${where}`;
      if (action === "deleteView") return `Deleted shared ${view} in ${where}`;
      return command.shared === true
        ? `Shared ${view} with ${where}`
        : `Stopped sharing ${view} in ${where}`;
    }
    case "setSpaceAccessMode":
      return command.accessMode === "restricted"
        ? `Restricted ${names.space ?? "a space"} to named people`
        : `Opened ${names.space ?? "a space"} to its home's members`;
  }
  return project ? `${humanize(action)} in ${project}` : humanize(action);
}

function describeEvent(row: Row, detail: Record<string, unknown>) {
  const target = row.target_label ?? "someone";
  switch (row.action) {
    case "project.administrators_replaced":
      return `Made the organization's owners administrators of ${target}: its last administrator left`;
    case "member.role_changed":
      return `Changed ${target}'s application role from ${roleName(detail.from)} to ${roleName(detail.to)}`;
    case "member.added":
      return `Added ${target} as ${roleName(detail.role)}`;
    case "member.joined":
      return `Joined as ${roleName(detail.role)}`;
    case "member.removed":
      return `Removed ${target} from the organization`;
    case "member.account_deleted":
      return "Deleted their account, leaving the organization";
    case "organization.deletion_scheduled":
      return typeof detail.deleteAfter === "string"
        ? `Scheduled the organization's deletion for ${detail.deleteAfter.slice(0, 10)}`
        : auditActions["organization.deletion_scheduled"].label;
    case "invitation.created":
      return `Invited ${target}`;
    case "invitation.cancelled":
      return `Withdrew the invitation for ${target}`;
    case "access_token.created":
      return `Created ${detail.access === "write" ? "write" : "read"} access token ${quoted(row.target_label)}${
        typeof detail.expiresAt === "string"
          ? `, expiring ${detail.expiresAt.slice(0, 10)}`
          : ", without expiry"
      }`;
    case "autopilot.merged":
      return `Autopilot merged ${row.target_label ?? "a pull request"}${
        typeof detail.headSha === "string"
          ? ` at ${detail.headSha.slice(0, 7)}`
          : ""
      }${typeof detail.workItem === "string" ? ` for ${detail.workItem}` : ""} under the autonomy policy${
        typeof detail.policyVersion === "number"
          ? ` (version ${detail.policyVersion})`
          : ""
      } this person set`;
    case "code.merged_without_checks":
      return `Merged ${row.target_label ?? "a pull request"}${
        typeof detail.headSha === "string"
          ? ` at ${detail.headSha.slice(0, 7)}`
          : ""
      } without checks: the code host reported none`;
    case "done_check.overridden":
    case "done_check.override_withdrawn": {
      const check =
        typeof detail.label === "string" ? `“${detail.label}”` : "a check";
      const item = row.target_label ?? "an item";
      const revision =
        typeof detail.revision === "number"
          ? ` (revision ${detail.revision})`
          : "";
      return row.action === "done_check.overridden"
        ? `Passed ${check} by hand on ${item}${revision}${
            typeof detail.reason === "string" && detail.reason
              ? `: “${detail.reason}”`
              : ""
          }`
        : `Withdrew the override of ${check} on ${item}${revision}`;
    }
    case "connector.created":
      return `Connected ${quotedName(row.target_label)}${
        typeof detail.host === "string" ? ` at ${detail.host}` : ""
      }`;
    case "connector.removed":
      return `Removed the connector ${quotedName(row.target_label)}`;
    case "connector.tool_changed":
      return `${
        detail.enabled === true
          ? "Enabled"
          : detail.enabled === false
            ? "Disabled"
            : detail.asksFirst === true
              ? "Made ask first"
              : "Stopped asking first for"
      } ${typeof detail.tool === "string" ? `“${detail.tool}”` : "a tool"} of ${quotedName(row.target_label)}`;
    case "agent.connectors_changed": {
      const added = Array.isArray(detail.added) ? detail.added.length : 0;
      const removed = Array.isArray(detail.removed) ? detail.removed.length : 0;
      return `Changed ${target}'s connectors (${added} given, ${removed} taken away)`;
    }
    case "access_token.revoked":
      return `Revoked access token ${quoted(row.target_label)}`;
    case "organization.parts_changed": {
      const on = partIds.filter((part) => detail[part] === true);
      return on.length
        ? `Set the organization to use ${on.map((p) => partNames[p]).join(" and ")}`
        : auditActions["organization.parts_changed"].label;
    }
    case "two_factor.requirement_changed":
      return detail.requireTwoFactor === true
        ? "Required two-factor authentication for members"
        : "Stopped requiring two-factor authentication for members";
    case "two_factor.member_reset":
      return `Reset ${target}'s two-factor authentication`;
    case "organization.updated": {
      const changed = [
        typeof detail.name === "string" && `name to “${detail.name}”`,
        typeof detail.slug === "string" && `handle to “${detail.slug}”`,
      ].filter(Boolean);
      return changed.length
        ? `Changed the organization's ${changed.join(" and ")}`
        : auditActions["organization.updated"].label;
    }
    default:
      return (
        auditActions[row.action as keyof typeof auditActions]?.label ??
        row.action
      );
  }
}

function toEntry(row: Row): AuditEntry {
  const detail = row.detail ?? {};
  const actor = row.actor_id
    ? { id: row.actor_id, name: row.actor_name, email: row.actor_email }
    : null;
  const target = row.target_type
    ? { type: row.target_type, id: row.target_id, label: row.target_label }
    : null;
  const base = { id: row.id, source: row.source, at: row.at, actor, target };
  if (row.source === "configuration") {
    const { names, ...recorded } = detail as Record<string, unknown> & {
      names?: Record<string, string | null>;
    };
    return {
      ...base,
      category: "configuration",
      action: row.action,
      label: "Changed configuration",
      summary: describeConfiguration(row.action, recorded, names ?? {}),
      detail: recorded,
    };
  }
  if (row.source === "connector") {
    const connector =
      typeof detail.connector === "string" ? detail.connector : "a connector";
    return {
      ...base,
      category: "agent",
      action: row.action,
      label: "Connector call",
      summary: `${row.target_label ?? "An agent"} called ${row.action} on ${connector}${
        typeof detail.outcome === "string" && detail.outcome !== "ok"
          ? ` (${detail.outcome})`
          : ""
      }`,
      detail,
    };
  }
  if (row.source === "agent") {
    const agent =
      detail.surface === "mcp"
        ? `MCP agent${row.target_label ? ` “${row.target_label}”` : ""}`
        : "Litto";
    return {
      ...base,
      category: "agent",
      action: row.action,
      label: "Agent call",
      summary: `${agent} called ${row.action}${
        typeof detail.outcome === "string" && detail.outcome !== "ok"
          ? ` (refused: ${detail.outcome})`
          : ""
      }`,
      detail,
    };
  }
  const meta = auditActions[row.action as keyof typeof auditActions];
  return {
    ...base,
    category: meta?.category ?? "organization",
    action: row.action,
    label: meta?.label ?? row.action,
    summary: describeEvent(row, detail),
    detail,
  };
}

// Every field of an entry, so the export is the whole record: a stable entry
// id (source and id) for de-duplicating overlapping exports, and the actor's
// and target's ids beside their names at the time. docs/internals/audit.md.
const csvHeader = [
  "Time (UTC)",
  "Entry",
  "Category",
  "Actor id",
  "Actor",
  "Actor email",
  "Action",
  "Summary",
  "Target type",
  "Target id",
  "Target",
  "Details",
];

function auditCsvLine(entry: AuditEntry) {
  return csvLine([
    entry.at,
    `${entry.source}:${entry.id}`,
    entry.category,
    entry.actor?.id ?? "",
    entry.actor?.name ?? (entry.actor ? "" : "Lictory"),
    entry.actor?.email ?? "",
    entry.action,
    entry.summary,
    entry.target?.type ?? "",
    entry.target?.id ?? "",
    entry.target?.label ?? "",
    JSON.stringify(entry.detail),
  ]);
}

// The filtered audit log as CSV, page by page, so an export never holds the
// whole log in memory. Authorizes before the first byte.
export async function auditLogCsv(
  db: Database,
  userId: string,
  organizationId: string,
  filters: AuditLogFilters,
): Promise<AsyncGenerator<string>> {
  await requireAuditReader(db, userId, organizationId, filters.projectId);
  // The CSV download route reaches this without the registry's check.
  await assertOrganizationAccess(db, userId, organizationId);
  async function* lines() {
    yield csvLine(csvHeader);
    let cursor: string | null = null;
    do {
      const page = await auditLogPage(db, userId, organizationId, {
        ...filters,
        cursor,
        limit: MAX_AUDIT_PAGE,
      });
      yield page.entries.map(auditCsvLine).join("");
      cursor = page.nextCursor;
    } while (cursor);
  }
  return lines();
}
