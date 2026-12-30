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
import { msg, tr, type Message } from "@lictory/core/i18n/text";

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
    tr("This page of the audit log is no longer valid. Reload it."),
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
      throw new DomainError("validation", tr("Dates must be YYYY-MM-DD."));
  if (options.category && !auditCategories.includes(options.category))
    throw new DomainError("validation", tr("Unknown audit category."));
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

// "updateProject" → "Updated project": the log says what happened, in the
// past tense like every other entry ("Added an agent event webhook"). For a
// command without words of its own below; it has no translation.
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

// Configuration commands in words: of a project, and of the organization.
const projectChanges: Record<string, (project: string) => string> = {
  updateProject: (project) => tr("Updated project in {project}", { project }),
  archiveProject: (project) => tr("Archived project in {project}", { project }),
  publishReadinessChecks: (project) =>
    tr("Published readiness checks in {project}", { project }),
  createDiscipline: (project) =>
    tr("Created discipline in {project}", { project }),
  updateDiscipline: (project) =>
    tr("Updated discipline in {project}", { project }),
  createTeam: (project) => tr("Created team in {project}", { project }),
  updateTeam: (project) => tr("Updated team in {project}", { project }),
  setTeamMembership: (project) =>
    tr("Set team membership in {project}", { project }),
  setProjectType: (project) => tr("Set project type in {project}", { project }),
  createStatus: (project) => tr("Created status in {project}", { project }),
  updateStatus: (project) => tr("Updated status in {project}", { project }),
  archiveStatus: (project) => tr("Archived status in {project}", { project }),
  createLabel: (project) => tr("Created label in {project}", { project }),
  updateLabel: (project) => tr("Updated label in {project}", { project }),
  createMilestone: (project) =>
    tr("Created milestone in {project}", { project }),
  updateMilestone: (project) =>
    tr("Updated milestone in {project}", { project }),
  createSpace: (project) => tr("Created space in {project}", { project }),
  setAutonomyPolicy: (project) =>
    tr("Set autonomy policy in {project}", { project }),
  setDefinitionOfDone: (project) =>
    tr("Set definition of done in {project}", { project }),
  setDefaultCodeRepository: (project) =>
    tr("Set default code repository in {project}", { project }),
};
const organizationChanges: Record<string, Message> = {
  updateProject: msg("Updated project"),
  createSpace: msg("Created space"),
  updateSpace: msg("Updated space"),
  archiveSpace: msg("Archived space"),
  createType: msg("Created type"),
  updateType: msg("Updated type"),
  connectCodeHost: msg("Connected code host"),
  rotateCodeHostWebhookSecret: msg("Rotated code host webhook secret"),
  disconnectCodeHost: msg("Disconnected code host"),
  linkCodeRepository: msg("Linked code repository"),
  unlinkCodeRepository: msg("Unlinked code repository"),
  setDefaultCodeRepository: msg("Set default code repository"),
  setSlackIntelligenceReads: msg("Set slack intelligence reads"),
  setAgentEventPolicy: msg("Set agent event policy"),
};

// The commands people look for most in the log name who and what they
// changed; everything else says the command, with its project.
function describeConfiguration(
  action: string,
  detail: Record<string, unknown>,
  names: Record<string, string | null>,
) {
  const command = (detail.command ?? {}) as Record<string, unknown>;
  const person = names.user ?? "someone";
  const { project, discipline, space } = names;
  switch (action) {
    case "setDisciplineMember":
      if (discipline && project)
        return command.member === true
          ? tr("Added {person} to {discipline} in {project}", {
              person,
              discipline,
              project,
            })
          : tr("Removed {person} from {discipline} in {project}", {
              person,
              discipline,
              project,
            });
      break;
    case "setProjectMember":
      if (project)
        return command.role === null
          ? tr("Removed {person} from {project}", { person, project })
          : command.role === "admin"
            ? tr("Set {person}'s role in {project} to admin", {
                person,
                project,
              })
            : tr("Set {person}'s role in {project} to member", {
                person,
                project,
              });
      break;
    case "setProjectVisibility":
      if (project)
        return command.visibility === "members"
          ? tr("Made {project} visible to its members only", { project })
          : tr("Made {project} visible to everyone in the organization", {
              project,
            });
      break;
    case "setTerminalAccess":
      if (project)
        return command.allowed === true
          ? tr("Gave {person} terminal access in {project}", {
              person,
              project,
            })
          : tr("Took {person}'s terminal access in {project} away", {
              person,
              project,
            });
      break;
    case "setSpaceGrant":
      if (space) {
        const self = detail.selfGrant === true;
        switch (command.level) {
          case "view":
            return self
              ? tr("Granted themselves view access to {space}", { space })
              : tr("Gave {person} view access to {space}", { person, space });
          case "comment":
            return self
              ? tr("Granted themselves comment access to {space}", { space })
              : tr("Gave {person} comment access to {space}", {
                  person,
                  space,
                });
          case "edit":
            return self
              ? tr("Granted themselves edit access to {space}", { space })
              : tr("Gave {person} edit access to {space}", { person, space });
          default:
            return tr("Removed {person}'s access to {space}", {
              person,
              space,
            });
        }
      }
      break;
    case "setViewShared":
    case "renameView":
    case "deleteView": {
      const { name: view } = (detail.previous ?? {}) as Record<string, unknown>;
      if (typeof view !== "string" || !project) break;
      if (action === "renameView") {
        if (typeof command.name !== "string") break;
        return tr("Renamed shared view “{view}” to “{name}” in {project}", {
          view,
          name: command.name,
          project,
        });
      }
      if (action === "deleteView")
        return tr("Deleted shared view “{view}” in {project}", {
          view,
          project,
        });
      return command.shared === true
        ? tr("Shared view “{view}” with {project}", { view, project })
        : tr("Stopped sharing view “{view}” in {project}", { view, project });
    }
    case "setSpaceAccessMode":
      if (space)
        return command.accessMode === "restricted"
          ? tr("Restricted {space} to named people", { space })
          : tr("Opened {space} to its home's members", { space });
      break;
  }
  if (project)
    return (
      projectChanges[action]?.(project) ?? `${humanize(action)} in ${project}`
    );
  const change = organizationChanges[action];
  return change ? tr(change) : humanize(action);
}

// What happened, with its facts; an event recorded without one of them is
// described by its action alone.
function describeEvent(row: Row, detail: Record<string, unknown>) {
  const name = row.target_label;
  const target = name ?? "someone";
  switch (row.action) {
    case "project.administrators_replaced":
      return tr(
        "Made the organization's owners administrators of {name}: its last administrator left",
        { name: target },
      );
    case "member.role_changed": {
      const from = roleName(detail.from);
      return roleName(detail.to) === "admin"
        ? from === "admin"
          ? tr("Changed {name}'s application role from admin to admin", {
              name: target,
            })
          : tr("Changed {name}'s application role from member to admin", {
              name: target,
            })
        : from === "admin"
          ? tr("Changed {name}'s application role from admin to member", {
              name: target,
            })
          : tr("Changed {name}'s application role from member to member", {
              name: target,
            });
    }
    case "member.added":
      return roleName(detail.role) === "admin"
        ? tr("Added {name} as admin", { name: target })
        : tr("Added {name} as member", { name: target });
    case "member.joined":
      return roleName(detail.role) === "admin"
        ? tr("Joined as admin")
        : tr("Joined as member");
    case "member.removed":
      return tr("Removed {name} from the organization", { name: target });
    case "member.account_deleted":
      return tr("Deleted their account, leaving the organization");
    case "organization.deletion_scheduled":
      if (typeof detail.deleteAfter === "string")
        return tr("Scheduled the organization's deletion for {date}", {
          date: detail.deleteAfter.slice(0, 10),
        });
      break;
    case "invitation.created":
      return tr("Invited {name} to the organization", { name: target });
    case "invitation.cancelled":
      return tr("Withdrew the invitation for {name}", { name: target });
    case "access_token.created": {
      if (!name) break;
      const date =
        typeof detail.expiresAt === "string"
          ? detail.expiresAt.slice(0, 10)
          : null;
      return detail.access === "write"
        ? date
          ? tr("Created write access token “{name}”, expiring {date}", {
              name,
              date,
            })
          : tr("Created write access token “{name}”, without expiry", { name })
        : date
          ? tr("Created read access token “{name}”, expiring {date}", {
              name,
              date,
            })
          : tr("Created read access token “{name}”, without expiry", { name });
    }
    case "autopilot.merged":
      if (
        name &&
        typeof detail.headSha === "string" &&
        typeof detail.workItem === "string" &&
        typeof detail.policyVersion === "number"
      )
        return tr(
          "Autopilot merged {name} at {commit} for {item} under the autonomy policy (version {version}) this person set",
          {
            name,
            commit: detail.headSha.slice(0, 7),
            item: detail.workItem,
            version: detail.policyVersion,
          },
        );
      break;
    case "code.merged_without_checks":
      if (name && typeof detail.headSha === "string")
        return tr(
          "Merged {name} at {commit} without checks: the code host reported none",
          { name, commit: detail.headSha.slice(0, 7) },
        );
      break;
    case "done_check.overridden":
    case "done_check.override_withdrawn": {
      const { label: check, revision, reason } = detail;
      if (!name || typeof check !== "string" || typeof revision !== "number")
        break;
      const facts = { check, item: name, revision };
      if (row.action === "done_check.override_withdrawn")
        return tr(
          "Withdrew the override of “{check}” on {item} (revision {revision})",
          facts,
        );
      return typeof reason === "string" && reason
        ? tr(
            "Passed “{check}” by hand on {item} (revision {revision}): “{reason}”",
            { ...facts, reason },
          )
        : tr("Passed “{check}” by hand on {item} (revision {revision})", facts);
    }
    case "connector.created":
      if (name && typeof detail.host === "string")
        return tr("Connected “{name}” at {host}", { name, host: detail.host });
      break;
    case "connector.removed":
      if (name) return tr("Removed the connector “{name}”", { name });
      break;
    case "connector.tool_changed": {
      const { tool } = detail;
      if (!name || typeof tool !== "string") break;
      if (detail.enabled === true)
        return tr("Enabled “{tool}” of “{name}”", { tool, name });
      if (detail.enabled === false)
        return tr("Disabled “{tool}” of “{name}”", { tool, name });
      return detail.asksFirst === true
        ? tr("Made ask first “{tool}” of “{name}”", { tool, name })
        : tr("Stopped asking first for “{tool}” of “{name}”", { tool, name });
    }
    case "agent.connectors_changed":
      return tr(
        "Changed {name}'s connectors ({added} given, {removed} taken away)",
        {
          name: target,
          added: Array.isArray(detail.added) ? detail.added.length : 0,
          removed: Array.isArray(detail.removed) ? detail.removed.length : 0,
        },
      );
    case "access_token.revoked":
      if (name) return tr("Revoked access token “{name}”", { name });
      break;
    case "organization.parts_changed":
      if (detail.work === true)
        return detail.factory === true
          ? tr("Set the organization to use Work & Spaces and Factory")
          : tr("Set the organization to use Work & Spaces");
      if (detail.factory === true)
        return tr("Set the organization to use Factory");
      break;
    case "two_factor.requirement_changed":
      return detail.requireTwoFactor === true
        ? tr("Required two-factor authentication for members")
        : tr("Stopped requiring two-factor authentication for members");
    case "two_factor.member_reset":
      return tr("Reset {name}'s two-factor authentication", { name: target });
    case "organization.updated": {
      const { name: renamed, slug: handle } = detail;
      if (typeof renamed === "string")
        return typeof handle === "string"
          ? tr(
              "Changed the organization's name to “{name}” and handle to “{handle}”",
              { name: renamed, handle },
            )
          : tr("Changed the organization's name to “{name}”", {
              name: renamed,
            });
      if (typeof handle === "string")
        return tr("Changed the organization's handle to “{handle}”", {
          handle,
        });
    }
  }
  const known = auditActions[row.action as keyof typeof auditActions];
  return known ? tr(known.label) : row.action;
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
      label: tr("Changed configuration"),
      summary: describeConfiguration(row.action, recorded, names ?? {}),
      detail: recorded,
    };
  }
  if (row.source === "connector") {
    const { connector, outcome } = detail;
    const values = {
      agent: row.target_label ?? tr("An agent"),
      tool: row.action,
      connector: typeof connector === "string" ? connector : tr("a connector"),
    };
    return {
      ...base,
      category: "agent",
      action: row.action,
      label: tr("Connector call"),
      summary:
        typeof outcome === "string" && outcome !== "ok"
          ? tr("{agent} called {tool} on {connector} ({outcome})", {
              ...values,
              outcome,
            })
          : tr("{agent} called {tool} on {connector}", values),
      detail,
    };
  }
  if (row.source === "agent") {
    const name = detail.surface === "mcp" ? row.target_label : null;
    const call = { tool: row.action, name: name ?? "" };
    const refused = {
      ...call,
      outcome: typeof detail.outcome === "string" ? detail.outcome : "ok",
    };
    const summary =
      refused.outcome === "ok"
        ? name
          ? tr("MCP agent “{name}” called {tool}", call)
          : detail.surface === "mcp"
            ? tr("MCP agent called {tool}", call)
            : tr("Litto called {tool}", call)
        : name
          ? tr("MCP agent “{name}” called {tool} (refused: {outcome})", refused)
          : detail.surface === "mcp"
            ? tr("MCP agent called {tool} (refused: {outcome})", refused)
            : tr("Litto called {tool} (refused: {outcome})", refused);
    return {
      ...base,
      category: "agent",
      action: row.action,
      label: tr("Agent call"),
      summary,
      detail,
    };
  }
  const meta = auditActions[row.action as keyof typeof auditActions];
  return {
    ...base,
    category: meta?.category ?? "organization",
    action: row.action,
    label: meta ? tr(meta.label) : row.action,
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
