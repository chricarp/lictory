import { AsyncLocalStorage } from "node:async_hooks";
import { and, eq, isNotNull, isNull, or, sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import type { Placeholder } from "drizzle-orm";
import * as s from "@lictory/core/db/schema";
import {
  directoryTypes,
  projectDirectoryType,
} from "@lictory/core/contracts/projection";
import { recordAuditEvent } from "@lictory/core/domain/audit";
import { DomainError } from "@lictory/core/domain/errors";
import type { Database, Tx } from "@lictory/core/domain/service";
import { tr } from "@lictory/core/i18n/text";

// Who reads a project (docs/internals/project-access.md). A project open to
// the organization is read by its members; a members-only one by the people
// listed in `project_member`, whatever their role in the organization. There
// is one rule and it is evaluated live, in the query that reads the rows:
// nothing materializes it, so nothing can fall behind it. Organization
// membership is always checked beside it (`authorize`).
//
// To everyone else the project does not exist. A reader that names one gets
// the answer of an address that never existed, never "forbidden".

// An agent's session is read by everyone who reads its project, so what the
// agent reads for it stays within what they all may read: the projects open
// to the organization and the session's own. Set for the calls of a session's
// token (`capabilities/registry.ts`); it narrows the person, never widens.
const sessionReader = new AsyncLocalStorage<{ projectId: string | null }>();
export function readingForSession<T>(
  projectId: string | null,
  work: () => Promise<T>,
): Promise<T> {
  return sessionReader.run({ projectId }, work);
}
// The members-only project the current call is held to: null for any the
// person belongs to, "" for none.
function heldTo() {
  const session = sessionReader.getStore();
  return session ? (session.projectId ?? "") : null;
}

// The values of the predicate's placeholders in a compiled read (`p.viewer`,
// `p.viewerProject`) or a constant text.
export const viewerValues = (userId: string) => ({
  viewer: userId,
  viewerProject: heldTo(),
});

type Operand = AnyPgColumn | SQL | Placeholder | string;

const readable = (
  organizationId: Operand,
  projectId: Operand,
  viewer: Operand,
  viewerProject: SQL,
) => sql<boolean>`exists (
  select 1 from project rp
  where rp.organization_id = ${organizationId} and rp.id = ${projectId}
    and (rp.visibility = 'organization' or (
      (${viewerProject}::text is null or rp.id = ${viewerProject})
      and exists (
        select 1 from project_member rm
        where rm.organization_id = rp.organization_id
          and rm.project_id = rp.id and rm.user_id = ${viewer}
      )
    ))
)`;

// The person reads the project in this column (or of this id).
export function projectReadable(
  userId: string,
  organizationId: AnyPgColumn | SQL | string,
  projectId: AnyPgColumn | SQL | string,
) {
  return readable(organizationId, projectId, userId, sql`${heldTo()}`);
}

// The same for a row that may belong to no project: the organization's own.
export function rowReadable(
  userId: string,
  organizationId: AnyPgColumn | SQL | string,
  projectId: AnyPgColumn,
) {
  return or(
    isNull(projectId),
    projectReadable(userId, organizationId, projectId),
  )!;
}

// A `sync_entity` row: one that names a second project needs both.
export const syncRowReadable = (userId: string) =>
  and(
    rowReadable(userId, s.syncEntity.organizationId, s.syncEntity.projectId),
    rowReadable(
      userId,
      s.syncEntity.organizationId,
      s.syncEntity.otherProjectId,
    ),
  )!;

// The rows of `sync_entity` that hold a directory or the profile, or the
// members-only projects' directories alone. Found by type, which the index
// answers. The types are written in the statement: as parameters, a plan made
// for any type is estimated so dear that PostgreSQL plans every call anew.
const ofTypes = (types: Iterable<string>) => {
  const list = [...types].map((type) => `'${type}'`).join(", ");
  return and(
    isNull(s.syncEntity.workItemId),
    sql`${s.syncEntity.type} in (${sql.raw(list)})`,
  );
};
export const directoryRow = () => ofTypes(directoryTypes);
export const projectDirectoryRow = () => ofTypes([projectDirectoryType]);

// The same in a compiled read, whose values are `viewerValues`.
export function projectReadableBy(
  p: Record<string, Placeholder>,
  projectId: AnyPgColumn | SQL,
) {
  return readable(
    p.organizationId!,
    projectId,
    p.viewer!,
    sql`${p.viewerProject}`,
  );
}

// The same as text, for statements written once (`agent-reads.ts`): the
// parameters' names in the statement, `$n`.
export const projectReadableText = (
  projectId: string,
  params: { organization: string; viewer: string; viewerProject: string },
) => `exists (
  select 1 from project rp
  where rp.organization_id = ${params.organization} and rp.id = ${projectId}
    and (rp.visibility = 'organization' or (
      (${params.viewerProject}::text is null or rp.id = ${params.viewerProject})
      and exists (
        select 1 from project_member rm
        where rm.organization_id = rp.organization_id
          and rm.project_id = rp.id and rm.user_id = ${params.viewer}
      )
    ))
)`;

// An entity several projects share (`factory_entity`, `code_entity`), by its
// `scope_key`: for everyone, or told to a project the person reads.
export const sharedRowReadable = (
  userId: string,
  organizationId: AnyPgColumn | SQL | string,
  scopeKey: AnyPgColumn | SQL,
) => sql<boolean>`(${scopeKey} is null or exists (
  select 1 from entity_scope es
  where es.organization_id = ${organizationId} and es.key = ${scopeKey}
    and ${projectReadable(userId, organizationId, sql`es.project_id`)}
))`;

// An agent, by the projects it works in: one that works everywhere, or in a
// project open to the organization, is everyone's; one for members-only
// projects alone, their readers' (docs/internals/project-access.md#agents).
// `reads`: whether the audience reads the project `ap.id`.
const agentFor = (reads: SQL) => sql<boolean>`(
  coalesce(cardinality(${s.agent.projectIds}), 0) = 0 or exists (
    select 1
    from unnest(${s.agent.projectIds} || ${s.agent.homeProjectId}) named(id)
    left join project ap on ap.organization_id = ${s.agent.organizationId}
      and ap.id = named.id
    where named.id is not null
      and (ap.id is null or ap.visibility = 'organization' or ${reads})
  )
)`;
export const agentReadable = (userId: string) =>
  agentFor(projectReadable(userId, s.agent.organizationId, sql`ap.id`));

// It exists for everyone in the organization.
export const agentOpenToAll = agentFor(sql`false`);

// An agent's session: by its project, and one that belongs to none, by its
// agent.
export const sessionReadable = (userId: string) =>
  and(
    rowReadable(
      userId,
      s.agentSession.organizationId,
      s.agentSession.projectId,
    ),
    or(
      isNotNull(s.agentSession.projectId),
      sql`exists (select 1 from ${s.agent}
        where ${s.agent.organizationId} = ${s.agentSession.organizationId}
          and ${s.agent.id} = ${s.agentSession.agentId}
          and ${agentReadable(userId)})`,
    ),
  )!;

// Every reader of this project (null: everyone) reads the session too.
export const sessionOpenTo = (projectId: string | null) => sql<boolean>`(
  ${s.agentSession.projectId} is null
  or ${s.agentSession.projectId} = ${projectId}::text
  or exists (select 1 from project sp
    where sp.organization_id = ${s.agentSession.organizationId}
      and sp.id = ${s.agentSession.projectId}
      and sp.visibility = 'organization')
)`;

// A connector limited to projects or agents, by those: one limited to what is
// hidden from the person alone exists for the others.
export const connectorReadable = (userId: string) => sql<boolean>`(
  (coalesce(cardinality(${s.connector.projectIds}), 0) = 0 or exists (
    select 1 from unnest(${s.connector.projectIds}) named(id)
    left join project cp on cp.organization_id = ${s.connector.organizationId}
      and cp.id = named.id
    where cp.id is null
      or ${projectReadable(userId, s.connector.organizationId, sql`cp.id`)}
  ))
  and (coalesce(cardinality(${s.connector.agentIds}), 0) = 0 or exists (
    select 1 from ${s.agent}
    where ${s.agent.organizationId} = ${s.connector.organizationId}
      and ${s.agent.id} = any(${s.connector.agentIds})
      and ${agentReadable(userId)}
  ))
)`;

// Who may be in a channel or answer there: an agent everyone in it reads.
// That is the channel's own members-only project, and in a direct
// conversation what each of its people reads.
export const agentHeardIn = (channelId: string) =>
  agentFor(sql`exists (
    select 1 from channel ac
    where ac.organization_id = ap.organization_id and ac.id = ${channelId}
      and (ac.project_id = ap.id or (ac.kind = 'direct' and not exists (
        select 1 from channel_member acm
        where acm.channel_id = ac.id and acm.user_id is not null
          and not exists (
            select 1 from project_member apm
            where apm.organization_id = ap.organization_id
              and apm.project_id = ap.id and apm.user_id = acm.user_id
          )
      )))
  )`);

// A Factory row: by its project, or by whom its agent is for.
export const factoryRowReadable = (userId: string) =>
  and(
    rowReadable(
      userId,
      s.factoryEntity.organizationId,
      s.factoryEntity.projectId,
    ),
    sharedRowReadable(
      userId,
      s.factoryEntity.organizationId,
      s.factoryEntity.scopeKey,
    ),
  )!;

// A Code row, likewise.
export const codeRowReadable = (userId: string) =>
  and(
    rowReadable(userId, s.codeEntity.organizationId, s.codeEntity.projectId),
    sharedRowReadable(
      userId,
      s.codeEntity.organizationId,
      s.codeEntity.scopeKey,
    ),
  )!;

export async function readableProjectIds(
  db: Database | Tx,
  userId: string,
  organizationId: string,
) {
  const rows = await db
    .select({ id: s.project.id })
    .from(s.project)
    .where(
      and(
        eq(s.project.organizationId, organizationId),
        projectReadable(userId, organizationId, s.project.id),
      ),
    );
  return new Set(rows.map((r) => r.id));
}

export async function canReadProjectNow(
  db: Database | Tx,
  userId: string,
  organizationId: string,
  projectId: string,
) {
  const [row] = await db
    .select({ id: s.project.id })
    .from(s.project)
    .where(
      and(
        eq(s.project.organizationId, organizationId),
        eq(s.project.id, projectId),
        projectReadable(userId, organizationId, s.project.id),
      ),
    );
  return !!row;
}

// Whether the project exists only for its members (false for none).
export async function isMembersOnly(
  db: Database | Tx,
  organizationId: string,
  projectId: string | null,
) {
  if (!projectId) return false;
  const [row] = await db
    .select({ visibility: s.project.visibility })
    .from(s.project)
    .where(
      and(
        eq(s.project.organizationId, organizationId),
        eq(s.project.id, projectId),
      ),
    );
  return row?.visibility === "members";
}

// Refuses as if there were no such project.
export async function requireReadableProject(
  db: Database | Tx,
  userId: string,
  organizationId: string,
  projectId: string,
  message = tr("This project is unavailable."),
) {
  if (!(await canReadProjectNow(db, userId, organizationId, projectId)))
    throw new DomainError("not_found", message);
}

// Which of these people read the project, as members of the organization:
// what a writer asks before it addresses them (a notification, an email, a
// mention, an assignment). Null: the organization's own, so every member.
export async function projectReaders(
  db: Database | Tx,
  organizationId: string,
  projectId: string | null,
  userIds?: readonly string[],
): Promise<string[]> {
  const rows = await db
    .select({ userId: s.member.userId })
    .from(s.member)
    .where(
      and(
        eq(s.member.organizationId, organizationId),
        userIds
          ? sql`${s.member.userId} = any(${sql.param([...userIds])})`
          : undefined,
        projectId === null
          ? undefined
          : readable(organizationId, projectId, s.member.userId, sql`${null}`),
      ),
    );
  return rows.map((r) => r.userId);
}

// Someone left the organization. Their place in members-only projects ends
// with it, so an invitation back opens none of them; a project left without
// an administrator gets the organization's owners, which is recorded. Under
// the organization lock, after the membership is gone.
export async function leaveMembersOnlyProjects(
  tx: Tx,
  organizationId: string,
  userId: string,
) {
  const left = await tx.execute<{ project_id: string }>(sql`
    delete from project_member pm using project p
    where pm.organization_id = ${organizationId} and pm.user_id = ${userId}
      and p.organization_id = pm.organization_id and p.id = pm.project_id
      and p.visibility = 'members'
    returning pm.project_id`);
  const projectIds = left.map((row) => row.project_id);
  if (projectIds.length) {
    const ids = sql.param(projectIds);
    await tx.execute(sql`
      delete from discipline_member dm using discipline d
      where dm.organization_id = ${organizationId} and dm.user_id = ${userId}
        and d.organization_id = dm.organization_id and d.id = dm.discipline_id
        and d.project_id = any(${ids})`);
    await tx.execute(sql`
      delete from team_member tm using team t
      where tm.organization_id = ${organizationId} and tm.user_id = ${userId}
        and t.organization_id = tm.organization_id and t.id = tm.team_id
        and t.project_id = any(${ids})`);
  }
  return adoptProjectsWithoutAdministrator(tx, organizationId);
}

// A project becomes members-only. Whoever left the organization while it was
// open left their place in it behind: that ends now, as it would have had
// they left a members-only project.
export async function dropDepartedMembers(
  tx: Tx,
  organizationId: string,
  projectId: string,
) {
  const departed = (alias: string) =>
    sql`not exists (select 1 from member m
      where m.organization_id = ${organizationId}
        and m.user_id = ${sql.raw(alias)}.user_id)`;
  await tx.execute(sql`
    delete from project_member pm
    where pm.organization_id = ${organizationId}
      and pm.project_id = ${projectId} and ${departed("pm")}`);
  await tx.execute(sql`
    delete from discipline_member dm using discipline d
    where dm.organization_id = ${organizationId} and ${departed("dm")}
      and d.organization_id = dm.organization_id and d.id = dm.discipline_id
      and d.project_id = ${projectId}`);
  await tx.execute(sql`
    delete from team_member tm using team t
    where tm.organization_id = ${organizationId} and ${departed("tm")}
      and t.organization_id = tm.organization_id and t.id = tm.team_id
      and t.project_id = ${projectId}`);
}

// Members-only projects none of whose administrators belong to the
// organization any more: its owners become their administrators.
export async function adoptProjectsWithoutAdministrator(
  tx: Tx,
  organizationId: string,
) {
  const adopted = await tx.execute<{
    project_id: string;
    name: string;
    user_ids: string[];
  }>(sql`
    with orphan as (
      select p.id, p.name from project p
      where p.organization_id = ${organizationId} and p.visibility = 'members'
        and not exists (
          select 1 from project_member pm
          join member m on m.organization_id = pm.organization_id
            and m.user_id = pm.user_id
          where pm.organization_id = p.organization_id
            and pm.project_id = p.id and pm.role = 'admin'
        )
    ), placed as (
      insert into project_member (organization_id, project_id, user_id, role)
      select ${organizationId}, o.id, m.user_id, 'admin'
      from orphan o
      join member m on m.organization_id = ${organizationId}
        and 'owner' = any(string_to_array(m.role, ','))
      on conflict (project_id, user_id) do update set role = 'admin'
      returning project_id, user_id
    )
    select o.id as project_id, o.name,
      to_json(array_agg(p.user_id order by p.user_id)) as user_ids
    from placed p join orphan o on o.id = p.project_id
    group by o.id, o.name`);
  for (const row of adopted)
    await recordAuditEvent(tx, {
      organizationId,
      projectId: row.project_id,
      actor: null,
      action: "project.administrators_replaced",
      target: { type: "project", id: row.project_id, label: row.name },
      detail: { userIds: row.user_ids },
    });
  return adopted.map((row) => row.project_id);
}

// Rows that name a project beside their own content get it completed when the
// project becomes members-only: whatever wrote them before did not have to.
// Agents and repositories, which several projects share, are projected again
// by their own modules.
export async function completeProjectRows(
  tx: Tx,
  organizationId: string,
  projectId: string,
) {
  await tx.execute(sql`
    update factory_entity set project_id = ${projectId}
    where organization_id = ${organizationId}
      and type in ('session', 'responsibility')
      and data->>'projectId' = ${projectId}
      and project_id is distinct from ${projectId}`);
  for (const table of ["channel_promotion", "space_entity"])
    await tx.execute(sql`
      update ${sql.identifier(table)} e set project_id = w.project_id
      from work_item w
      where e.organization_id = ${organizationId}
        and w.organization_id = e.organization_id and w.id = e.work_item_id
        and w.project_id = ${projectId} and e.project_id is null`);
  await tx.execute(sql`
    update space_entity e set project_id = ${projectId}
    where e.organization_id = ${organizationId} and e.type = 'pageActivity'
      and e.project_id is null and (
        e.data->'detail'->>'projectId' = ${projectId}
        or exists (
          select 1 from work_item w
          where w.organization_id = e.organization_id
            and w.id in (
              e.data->'detail'->>'workItemId',
              e.data->'detail'->'origin'->>'workItemId'
            )
            and w.project_id = ${projectId}
        )
      )`);
  await tx.execute(sql`
    update sync_entity e set other_project_id = t.project_id,
      data = e.data || jsonb_build_object('toProjectId', t.project_id)
    from work_item t
    where e.organization_id = ${organizationId} and e.type = 'relation'
      and t.organization_id = e.organization_id and t.id = e.data->>'toId'
      and t.project_id <> e.project_id
      and ${projectId} in (t.project_id, e.project_id)
      and e.other_project_id is null`);
  // The history entry of such a relation, and the row it is projected to. An
  // entry added on one side names the other as `toId`, one removed may name
  // it as `fromId`.
  await tx.execute(sql`
    with named as (
      update activity a
      set detail = a.detail || jsonb_build_object('otherProjectId', o.project_id)
      from work_item o
      where a.organization_id = ${organizationId}
        and a.action in ('relation_added', 'relation_removed')
        and o.organization_id = a.organization_id
        and o.id in (a.detail->>'toId', a.detail->>'fromId')
        and o.id <> a.work_item_id and o.project_id <> a.project_id
        and ${projectId} in (o.project_id, a.project_id)
        and a.detail->>'otherProjectId' is null
      returning a.id, o.project_id
    )
    update sync_entity e set other_project_id = n.project_id,
      data = jsonb_set(e.data, '{detail,otherProjectId}', to_jsonb(n.project_id))
    from named n
    where e.organization_id = ${organizationId}
      and e.key = 'activity:' || n.id`);
}
