import { allParts } from "@lictory/core/contracts/parts";
import {
  and,
  eq,
  inArray,
  isNotNull,
  isNull,
  type Placeholder,
} from "drizzle-orm";
import type { AnyPgColumn, QueryBuilder } from "drizzle-orm/pg-core";
import type postgres from "postgres";
import {
  claimability,
  type ClaimabilityFacts,
  type ClaimabilityItem,
  type LinkedPullRequestFact,
} from "@lictory/core/claims/claimability";
import type { ClaimEntity } from "@lictory/core/claims/contracts";
import { claimPorts } from "@lictory/core/claims/ports";
import { isHeld, type ClaimableEntry } from "@lictory/core/claims/service";
import { anyOf } from "@lictory/core/db/any-of";
import { compiledRead, readAll } from "@lictory/core/db/compiled-reads";
import * as s from "@lictory/core/db/schema";
import { isTopLevel } from "@lictory/core/lib/work-items";
import {
  directoryKey,
  joinDirectory,
  organizationProfileKey,
  projectDirectoryType,
  type DirectoryProjection,
  type OrganizationProfile,
  type ProjectDirectory,
} from "@lictory/core/contracts/projection";
import {
  projectDirectoryRow,
  projectReadableBy,
  projectReadableText,
  viewerValues,
} from "@lictory/core/domain/project-access";
import type { Entity, EntityOf } from "@lictory/core/contracts/protocol";

import { DomainError } from "@lictory/core/domain/errors";
import {
  authorize,
  snapshotOrder,
  type Database,
  type Tx,
} from "@lictory/core/domain/service";
import { tr } from "@lictory/core/i18n/text";

// What agents, runners and the API read about a workspace, served from the
// stored read projections (docs/internals/synchronization.md#projection-scopes):
// the same `sync_entity` rows browsers synchronize, written in the same
// transaction as every change, so they answer what a recomputation would.
// Each read is one statement, a consistent snapshot by itself, and reads only
// the rows its answer is made of: an item's page reads that item, its
// history, children and relations, never the rest of its project.
//
// Every statement names the organization in its predicates, projection rows
// included (rule 1 of AGENTS.md): a key alone never reads a row. Rows of a
// project also need the person to read that project (`project-access.ts`), so
// a project or item that exists only for others answers as one that does not.

// A membership the capability registry has already checked for this call
// (`invoke`): the person belongs to the organization, its two-factor
// requirement holds for them and it is not scheduled for deletion. Readers
// given one skip their own check; without one they check it themselves.
export type VerifiedMembership = {
  organizationId: string;
  userId: string;
  // `member.role` as stored (`owner`, `admin`, `member`, comma-separated).
  role: string;
};

type Sql = postgres.Sql | postgres.TransactionSql;
function clientOf(db: Database | Tx): Sql {
  const client = (db as { session?: { client?: Sql } }).session?.client;
  if (!client?.unsafe)
    throw new Error("Agent reads need a postgres.js Drizzle database.");
  return client;
}

// One statement with a constant text (so it stays one prepared statement
// per connection) and its parameters.
async function query<Row extends object>(
  db: Database | Tx,
  text: string,
  params: unknown[],
): Promise<Row[]> {
  return await clientOf(db).unsafe<Row[]>(text, params as never[]);
}

// The role a person holds, checked unless the registry already did.
async function memberRole(
  db: Database | Tx,
  userId: string,
  organizationId: string,
  verified: VerifiedMembership | undefined,
) {
  if (verified?.organizationId === organizationId && verified.userId === userId)
    return verified.role;
  return (await authorize(db, userId, organizationId)).role;
}

type Placeholders = Record<string, Placeholder>;
type KeyedPart = { part: number; key: string | null; data: unknown };

// The parameters every statement starts with, and the conditions on them:
// $1 the organization, $2 the directory's keys, $3 and $4 who reads
// (`viewerValues`).
const reader = {
  organization: "$1",
  viewer: "$3",
  viewerProject: "$4",
} as const;
const readerParams = (
  organizationId: string,
  keys: string[],
  userId: string,
) => {
  const { viewer, viewerProject } = viewerValues(userId);
  return [organizationId, keys, viewer, viewerProject];
};
const readableProject = (column: string) => projectReadableText(column, reader);
const readableRow = (alias: string) =>
  `(${alias}.other_project_id is null or ${readableProject(`${alias}.other_project_id`)})`;

// The stored directory, with this server's AI configuration as `directory()`
// reports it (the stored copy records the configuration of the process that
// wrote it last).
function directoryOf(rows: KeyedPart[], organizationId: string) {
  const stored = rows.find(
    (r) => r.part === 0 && r.key === directoryKey(organizationId),
  )?.data as DirectoryProjection | undefined;
  if (!stored) throw directoryMissing();
  return joinDirectory(
    stored,
    rows
      .filter((r) => r.part === 7)
      .map((r) => r.data as ProjectDirectory)
      .sort(byProjectName),
  );
}
const byProjectName = (a: ProjectDirectory, b: ProjectDirectory) =>
  (a.projects[0]?.name ?? "").localeCompare(b.projects[0]?.name ?? "");

// Every organization has both rows from its creation on (`seedOrganization`
// and the Better Auth hooks write them); a missing one is a projection to
// rebuild, never a reason to answer from nothing.
const directoryMissing = () =>
  new DomainError(
    "unavailable",
    tr(
      "This organization's directory is not available. Retry in a moment; if it persists, an administrator can rebuild its projections.",
    ),
  );

const directoryParts = `
  select 0 as part, se.key, se.data
    from sync_entity se
   where se.organization_id = $1 and se.key = any($2::text[])
  union all
  select 7, se.key, se.data
    from sync_entity se
   where se.organization_id = $1 and se.work_item_id is null
     and se.type = '${projectDirectoryType}'
     and ${readableProject("se.project_id")}`;

// The organization's directory and profile, as synchronized.
const directoryText = `/* agent reads: directory */ ${directoryParts}`;
export async function readStoredDirectory(
  db: Database | Tx,
  userId: string,
  organizationId: string,
  verified?: VerifiedMembership,
) {
  const role = await memberRole(db, userId, organizationId, verified);
  const rows = await query<KeyedPart>(
    db,
    directoryText,
    readerParams(
      organizationId,
      [directoryKey(organizationId), organizationProfileKey(organizationId)],
      userId,
    ),
  );
  const profile = rows.find(
    (r) => r.key === organizationProfileKey(organizationId),
  )?.data as OrganizationProfile | undefined;
  const directory = directoryOf(rows, organizationId);
  if (!profile) throw directoryMissing();
  // The organization as `directory()` lists it for this person.
  const organization = {
    id: profile.id,
    name: profile.name,
    slug: profile.slug,
    role,
    logos: {
      mark: profile.logos.mark,
      full: profile.logos.full,
      icon: profile.logos.icon ?? null,
    },
    brandColor: profile.brandColor ?? null,
    parts: profile.parts ?? allParts,
  };
  return { organization, directory };
}

// --------------------------------------------------------------- one item

// The item (by id, or by key: project key and number), with the directory,
// its project, its summary, its history, its children and its relations, in
// the order `readWorkspace` returns a scope. Part 9 names what was found.
const itemParts = `
  ${directoryParts}
  union all
  select 9, coalesce(t.id, ''), to_jsonb(t.project_id) from target t
  union all
  select 1, se.key, se.data from target t
    join sync_entity se on se.organization_id = $1 and se.key = 'project:' || t.project_id
  union all
  select 2, se.key, se.data from target t
    join sync_entity se on se.organization_id = $1 and se.key = 'workItem:' || t.id
     and se.work_item_id is null
  union all
  select 3, se.key, se.data from target t
    join sync_entity se on se.organization_id = $1 and se.work_item_id = t.id
     and ${readableRow("se")}
  union all
  select 4, se.key, se.data from target t
    join work_item c on c.organization_id = $1 and c.parent_id = t.id
    join sync_entity se on se.organization_id = $1 and se.key = 'workItem:' || c.id
     and se.work_item_id is null and se.project_id = t.project_id
  union all
  select 5, se.key, se.data from target t
    join work_item_relation r on r.organization_id = $1 and (r.from_id = t.id or r.to_id = t.id)
    join sync_entity se on se.organization_id = $1 and se.key = 'relation:' || r.id
     and se.work_item_id is null and se.project_id = t.project_id
     and ${readableRow("se")}`;
const itemByIdText = `/* agent reads: item */ with target as materialized (
  select w.id, w.project_id from work_item w
   where w.organization_id = $1 and w.id = $5
     and ${readableProject("w.project_id")}
) ${itemParts}`;
const itemByKeyText = `/* agent reads: item by key */ with target as materialized (
  select w.id, p.id as project_id from project p
    left join work_item w on w.organization_id = p.organization_id
     and w.project_id = p.id and w.number = $6
   where p.organization_id = $1 and upper(p.key) = $5
     and ${readableProject("p.id")}
   limit 1
) ${itemParts}`;

export type ItemRead = {
  directory: DirectoryProjection;
  item: EntityOf<"workItem">;
  // In `readWorkspace` order: the project, the item and its children and
  // relations, then the item's history.
  entities: Entity[];
};

// One work item as `getWorkItem` shows it. Missing items, items of another
// organization and unknown keys answer the errors `getWorkItem` always gave.
export async function readItem(
  db: Database | Tx,
  userId: string,
  organizationId: string,
  by: { workItemId: string } | { key: string },
  verified?: VerifiedMembership,
): Promise<ItemRead> {
  await memberRole(db, userId, organizationId, verified);
  const from = readerParams(
    organizationId,
    [directoryKey(organizationId)],
    userId,
  );
  const [projectKey, number] =
    "key" in by ? by.key.toUpperCase().split("-") : [];
  const rows =
    "workItemId" in by
      ? await query<KeyedPart>(db, itemByIdText, [...from, by.workItemId])
      : await query<KeyedPart>(db, itemByKeyText, [
          ...from,
          projectKey,
          Number(number),
        ]);
  const target = rows.find((r) => r.part === 9);
  if (!target && "key" in by)
    throw new DomainError(
      "not_found",
      tr("{key} does not exist.", { key: by.key }),
    );
  if (!target?.key)
    throw new DomainError("not_found", tr("This work item is unavailable."));
  const directory = directoryOf(rows, organizationId);
  const entities = rows
    .filter((r) => r.part >= 1 && r.part <= 5)
    .map((r) => r.data as Entity);
  // Children and relations can name the item twice (a relation from and to
  // it is one row; an item is never its own parent), so no dedupe is needed
  // beyond the relation join's OR.
  const unique = [
    ...new Map(entities.map((e) => [`${e.type}:${e.id}`, e])).values(),
  ].sort(snapshotOrder);
  const item = unique.find(
    (e): e is EntityOf<"workItem"> =>
      e.type === "workItem" && e.id === target.key,
  );
  if (!item)
    throw new DomainError("not_found", tr("This work item is unavailable."));
  return { directory, item, entities: unique };
}

// ------------------------------------------------------- a project's rows

// Organization-level rows of one project (or of every project) of the given
// types, with the directory: what `readWorkspace` returns for a project
// scope, limited to the types a reader uses.
const projectRowsText = `/* agent reads: project rows */
  ${directoryParts}
  union all
  select 1, se.key, se.data from sync_entity se
   where se.organization_id = $1 and se.work_item_id is null
     and se.project_id = $5 and se.type = any($6::text[])
     and ${readableProject("se.project_id")} and ${readableRow("se")}`;
const organizationRowsText = `/* agent reads: organization rows */
  ${directoryParts}
  union all
  select 1, se.key, se.data from sync_entity se
   where se.organization_id = $1 and se.work_item_id is null
     and se.type = any($5::text[])
     and ${readableProject("se.project_id")} and ${readableRow("se")}`;

export async function readProjectRows(
  db: Database | Tx,
  userId: string,
  organizationId: string,
  projectId: string | undefined,
  types: readonly Entity["type"][],
  verified?: VerifiedMembership,
  options: { checkProject?: boolean } = {},
) {
  await memberRole(db, userId, organizationId, verified);
  const rows = await query<KeyedPart>(
    db,
    projectId === undefined ? organizationRowsText : projectRowsText,
    [
      ...readerParams(organizationId, [directoryKey(organizationId)], userId),
      ...(projectId === undefined ? [types] : [projectId, types]),
    ],
  );
  const directory = directoryOf(rows, organizationId);
  // As `readWorkspace`: a project outside the directory is not found.
  if (
    options.checkProject !== false &&
    projectId !== undefined &&
    !directory.projects.some((p) => p.id === projectId)
  )
    throw new DomainError("not_found", tr("This item is unavailable."));
  const entities = rows
    .filter((r) => r.part === 1)
    .map((r) => r.data as Entity)
    .sort(snapshotOrder);
  return { directory, entities };
}

// ------------------------------------------------------ a page of items

export type ItemFilters = {
  projectId?: string;
  teamId?: string;
  typeId?: string;
  statusId?: string;
  assigneeId?: string | null;
  parentId?: string;
  iterationId?: string;
  refinementState?: string;
  includeArchived: boolean;
  // A lifecycle stage (`lifecycleStage`), from the item's status category.
  lifecycle?: string;
  // Only these ids (a title or key search the caller matched itself).
  ids?: string[];
  offset: number;
  limit: number;
};

// The filters `listWorkItems` takes, on the item columns its summary is made
// of, so the database finds the page with the project's rank index and only
// the page's summaries are read. Statement texts depend only on which
// filters are present.
function itemConditions(f: ItemFilters, params: unknown[]) {
  const where: string[] = [
    "w.organization_id = $1",
    readableProject("w.project_id"),
  ];
  const add = (condition: (n: string) => string, value: unknown) => {
    params.push(value);
    where.push(condition(`$${params.length}`));
  };
  if (f.projectId !== undefined) add((n) => `w.project_id = ${n}`, f.projectId);
  if (!f.includeArchived) where.push("w.archived_at is null");
  if (f.teamId) add((n) => `w.team_id = ${n}`, f.teamId);
  if (f.typeId) add((n) => `w.type_id = ${n}`, f.typeId);
  if (f.statusId) add((n) => `w.status_id = ${n}`, f.statusId);
  if (f.assigneeId === null) where.push("w.assignee_id is null");
  else if (f.assigneeId !== undefined)
    add((n) => `w.assignee_id = ${n}`, f.assigneeId);
  if (f.parentId) add((n) => `w.parent_id = ${n}`, f.parentId);
  if (f.iterationId) add((n) => `w.iteration_id = ${n}`, f.iterationId);
  if (f.refinementState)
    add((n) => `w.refinement_state::text = ${n}`, f.refinementState);
  if (f.ids) add((n) => `w.id = any(${n}::text[])`, f.ids);
  if (f.lifecycle) {
    // `lifecycleStage`: the status category decides first (an unknown
    // status has none), then the accepted revision, then refinement.
    const category = `(select st.category::text from workflow_status st
       where st.organization_id = w.organization_id and st.id = w.status_id)`;
    const stage = f.lifecycle;
    if (stage === "completed") where.push(`${category} = 'done'`);
    else if (stage === "canceled") where.push(`${category} = 'canceled'`);
    else if (stage === "underway") where.push(`${category} = 'started'`);
    else {
      where.push(
        `coalesce(${category} not in ('done', 'canceled', 'started'), true)`,
      );
      where.push(
        stage === "committed"
          ? "w.committed_revision_id is not null"
          : `w.committed_revision_id is null and ${
              stage === "ready"
                ? "w.refinement_state = 'ready'"
                : stage === "review"
                  ? "w.refinement_state = 'in_review'"
                  : stage === "refinement"
                    ? "(w.refinement_state = 'refinement' or w.refinement_state is null)"
                    : stage === "proposal"
                      ? "w.refinement_state not in ('ready', 'in_review', 'refinement')"
                      : "false"
            }`,
      );
    }
  }
  return where.join(" and ");
}

// Backlog order as `listWorkItems` sorts: rank by code unit, then (a stable
// sort over the snapshot's order) creation time to the millisecond and id.
const itemOrder = `w.rank collate "C", date_trunc('milliseconds', w.created_at), w.id collate "C"`;

const pageTexts = new Map<string, string>();
function pageText(conditions: string, slots: number) {
  const key = `${conditions}\u0000${slots}`;
  let text = pageTexts.get(key);
  if (!text) {
    const limit = `$${slots + 1}`;
    const offset = `$${slots + 2}`;
    text = `/* agent reads: item page */ with filtered as materialized (
  select w.id, w.rank, w.created_at from work_item w where ${conditions}
), page as (
  select w.id, row_number() over (order by ${itemOrder}) as n
    from filtered w order by ${itemOrder} limit ${limit} offset ${offset}
)
${directoryParts}
union all
select 8, (select count(*) from filtered)::text, null
union all
select 1, p.n::text, se.data from page p
  join sync_entity se on se.organization_id = $1 and se.key = 'workItem:' || p.id
   and se.work_item_id is null`;
    pageTexts.set(key, text);
  }
  return text;
}

// Narrow rows for a title or key search, matched by the caller as
// `listWorkItems` always has (case-insensitive substring of the title, or
// the exact key).
const searchTexts = new Map<string, string>();
export async function readItemTitles(
  db: Database | Tx,
  userId: string,
  organizationId: string,
  filters: Omit<ItemFilters, "ids" | "offset" | "limit">,
  verified?: VerifiedMembership,
) {
  await memberRole(db, userId, organizationId, verified);
  // $2 is not used here: a parameter still needs a type.
  const params: unknown[] = readerParams(organizationId, [], userId);
  const conditions = itemConditions(
    { ...filters, offset: 0, limit: 0 },
    params,
  );
  let text = searchTexts.get(conditions);
  if (!text) {
    text = `/* agent reads: item titles */ select w.id, w.number, w.title,
  (select p.key from project p where p.organization_id = w.organization_id and p.id = w.project_id) as "projectKey"
  from work_item w where $2::text[] is not null and ${conditions}`;
    searchTexts.set(conditions, text);
  }
  return query<{
    id: string;
    number: number;
    title: string;
    projectKey: string | null;
  }>(db, text, params);
}

export async function readItemPage(
  db: Database | Tx,
  userId: string,
  organizationId: string,
  filters: ItemFilters,
  verified?: VerifiedMembership,
) {
  // The conditions' own parameters number from $5.
  const params: unknown[] = readerParams(
    organizationId,
    [directoryKey(organizationId)],
    userId,
  );
  const conditions = itemConditions(filters, params);
  const text = pageText(conditions, params.length);
  await memberRole(db, userId, organizationId, verified);
  const rows = await query<KeyedPart>(db, text, [
    ...params,
    filters.limit,
    filters.offset,
  ]);
  const directory = directoryOf(rows, organizationId);
  if (
    filters.projectId !== undefined &&
    !directory.projects.some((p) => p.id === filters.projectId)
  )
    throw new DomainError("not_found", tr("This item is unavailable."));
  const total = Number(rows.find((r) => r.part === 8)?.key ?? 0);
  const items = rows
    .filter((r) => r.part === 1)
    .sort((a, b) => Number(a.key) - Number(b.key))
    .map((r) => r.data as EntityOf<"workItem">);
  return { directory, total, items };
}

// ------------------------------------------------------ claimable work

// What `listClaimableItems` judges, in one statement: the directory, the
// summaries and live claims of the project (or of every project), the
// `blocks` relations into its items, the blocking items themselves (they
// may sit in another project) and dispatch backoffs.
function claimableReads(oneProject: boolean) {
  const inScope = (projectId: AnyPgColumn, p: Placeholders) =>
    and(
      oneProject ? eq(projectId, p.projectId!) : isNotNull(projectId),
      projectReadableBy(p, projectId),
    );
  const blocks = (q: QueryBuilder, p: Placeholders) =>
    q
      .select({
        fromId: s.workItemRelation.fromId,
        toId: s.workItemRelation.toId,
      })
      .from(s.workItemRelation)
      .innerJoin(
        s.workItem,
        and(
          eq(s.workItem.organizationId, s.workItemRelation.organizationId),
          eq(s.workItem.id, s.workItemRelation.toId),
        ),
      )
      .where(
        and(
          eq(s.workItemRelation.organizationId, p.organizationId!),
          eq(s.workItemRelation.kind, "blocks"),
          inScope(s.workItem.projectId, p),
        ),
      );
  const tag = oneProject ? "project" : "organization";
  return [
    compiledRead(`claimable.${tag}.directory`, (q, p) =>
      q
        .select({ data: s.syncEntity.data })
        .from(s.syncEntity)
        .where(
          and(
            eq(s.syncEntity.organizationId, p.organizationId!),
            eq(s.syncEntity.key, p.directoryKey!),
          ),
        ),
    ),
    compiledRead(`claimable.${tag}.projectDirectories`, (q, p) =>
      q
        .select({ data: s.syncEntity.data })
        .from(s.syncEntity)
        .where(
          and(
            eq(s.syncEntity.organizationId, p.organizationId!),
            projectDirectoryRow(),
            projectReadableBy(p, s.syncEntity.projectId),
          ),
        ),
    ),
    compiledRead(`claimable.${tag}.rows`, (q, p) =>
      q
        .select({ data: s.syncEntity.data })
        .from(s.syncEntity)
        .where(
          and(
            eq(s.syncEntity.organizationId, p.organizationId!),
            isNull(s.syncEntity.workItemId),
            inScope(s.syncEntity.projectId, p),
            anyOf(s.syncEntity.type, p.types!),
          ),
        ),
    ),
    compiledRead(`claimable.${tag}.blocks`, blocks),
    compiledRead(`claimable.${tag}.blockers`, (q, p) =>
      q
        .select()
        .from(s.workItem)
        .where(
          and(
            eq(s.workItem.organizationId, p.organizationId!),
            projectReadableBy(p, s.workItem.projectId),
            inArray(
              s.workItem.id,
              q
                .select({ id: s.workItemRelation.fromId })
                .from(s.workItemRelation)
                .innerJoin(
                  s.workItem,
                  and(
                    eq(
                      s.workItem.organizationId,
                      s.workItemRelation.organizationId,
                    ),
                    eq(s.workItem.id, s.workItemRelation.toId),
                  ),
                )
                .where(
                  and(
                    eq(s.workItemRelation.organizationId, p.organizationId!),
                    eq(s.workItemRelation.kind, "blocks"),
                    inScope(s.workItem.projectId, p),
                  ),
                ),
            ),
          ),
        ),
    ),
    compiledRead(`claimable.${tag}.backoffs`, (q, p) =>
      q
        .select()
        .from(s.dispatchBackoff)
        .where(eq(s.dispatchBackoff.organizationId, p.organizationId!)),
    ),
  ] as const;
}
const projectClaimableReads = claimableReads(true);
const organizationClaimableReads = claimableReads(false);

// `listClaimableItems`: items agents can claim now (or, with `all`, every
// candidate with the reasons it cannot be claimed yet), in rank order, per
// project. Answers as the claims service's `listClaimable` (which computes
// each project's snapshot), from the stored summaries and claims.
export async function readClaimable(
  db: Database,
  userId: string,
  input: {
    organizationId: string;
    projectId?: string;
    all?: boolean;
    limit?: number;
  },
  verified?: VerifiedMembership,
) {
  const { organizationId } = input;
  await memberRole(db, userId, organizationId, verified);
  const [stored, projectDirectories, rows, blocks, blockerRows, backoffs] =
    await readAll(
      db,
      input.projectId === undefined
        ? organizationClaimableReads
        : projectClaimableReads,
      {
        organizationId,
        projectId: input.projectId,
        directoryKey: directoryKey(organizationId),
        types: ["workItem", "claim"],
        ...viewerValues(userId),
      },
    );
  if (!stored[0]) throw directoryMissing();
  const roster = joinDirectory(
    stored[0].data as DirectoryProjection,
    projectDirectories.map((r) => r.data as ProjectDirectory),
  );
  const projects = roster.projects.filter(
    (p) => !p.archivedAt && (!input.projectId || p.id === input.projectId),
  );
  if (input.projectId && !roster.projects.some((p) => p.id === input.projectId))
    throw new DomainError("not_found", tr("This project is unavailable."));
  const entities = rows.map((r) => r.data as Entity).sort(snapshotOrder);
  const now = new Date();
  const statuses = new Map(roster.statuses.map((x) => [x.id, x]));
  const types = new Map(roster.types.map((t) => [t.id, t]));
  const keys = new Map(roster.projects.map((p) => [p.id, p.key]));
  const key = (item: { projectId: string; number: number }) =>
    `${keys.get(item.projectId) ?? "?"}-${item.number}`;
  const backoffOf = new Map(backoffs.map((b) => [b.workItemId, b]));
  const judged = projects.map((project) => {
    const items = entities.filter(
      (e): e is EntityOf<"workItem"> =>
        e.type === "workItem" && e.projectId === project.id,
    );
    const claims = entities.filter(
      (e): e is ClaimEntity => e.type === "claim" && e.projectId === project.id,
    );
    const byId = new Map<string, ClaimabilityItem>(items.map((i) => [i.id, i]));
    // `blocks` relations into this project's items; blocking items of other
    // projects count by their status, as their rows hold it.
    const blocking = blocks.filter((b) => byId.has(b.toId));
    for (const row of blockerRows)
      if (!byId.has(row.id) && blocking.some((b) => b.fromId === row.id))
        byId.set(row.id, {
          id: row.id,
          projectId: row.projectId,
          typeId: row.typeId,
          parentId: row.parentId,
          number: row.number,
          statusId: row.statusId,
          refinementState: row.refinementState,
          committedRevisionId: row.committedRevisionId,
          committedRevisionNumber: null,
          revisionId: "",
          revisionNumber: 0,
          readinessPassed: 0,
          readinessTotal: 0,
          archivedAt: row.archivedAt?.toISOString() ?? null,
        });
    const blockersOf = new Map<string, string[]>();
    // Work the person cannot see does not hold the item back for them.
    for (const b of blocking.filter((x) => byId.has(x.fromId)))
      blockersOf.set(b.toId, [...(blockersOf.get(b.toId) ?? []), b.fromId]);
    const live = new Map(claims.map((c) => [c.workItemId, c]));
    const facts: ClaimabilityFacts = {
      project,
      item: (id) => byId.get(id),
      key,
      category: (id) => statuses.get(id)?.category,
      statusName: (id) => statuses.get(id)?.name,
      hasSpecification: (id) => types.get(id)?.hasSpecification ?? false,
      container: (id) => {
        const type = types.get(id);
        return type ? isTopLevel(type) : false;
      },
      blockers: (id) => blockersOf.get(id) ?? [],
      // Read as this person: a project missing here is hidden from them.
      membersOnly: (id) =>
        roster.projects.find((p) => p.id === id)?.visibility !== "organization",
      liveClaim: (id) => live.get(id),
      hasStartedStatus: roster.statuses.some(
        (x) =>
          x.projectId === project.id &&
          x.category === "started" &&
          !x.archivedAt,
      ),
      now,
    };
    return { project, items, facts };
  });
  // Linked pull requests only matter for work otherwise claimable, so the
  // code evidence is read for those items alone, in one read.
  const candidates = judged.flatMap(({ items, facts }) =>
    items
      .filter((item) => claimability(item, facts).claimable)
      .map((item) => item.id),
  );
  if (candidates.length) {
    const evidence = await claimPorts().evidence.evidence(
      db as Tx,
      organizationId,
      candidates,
    );
    const name = (id: string) =>
      roster.members.find((m) => m.id === id)?.name ??
      roster.formerMembers.find((m) => m.id === id)?.name;
    const linked = new Map<string, LinkedPullRequestFact[]>();
    for (const [itemId, code] of evidence)
      if (code.connected)
        linked.set(
          itemId,
          code.pullRequests.flatMap((pr) =>
            pr.openedByAgent === undefined
              ? []
              : [
                  {
                    number: pr.number ?? null,
                    state: pr.state,
                    openedByAgent: pr.openedByAgent,
                    author:
                      (pr.authorId ? name(pr.authorId) : undefined) ??
                      pr.authorLogin ??
                      null,
                    unlinkedLogin: !pr.authorId && !!pr.authorLogin,
                  },
                ],
          ),
        );
    for (const { facts } of judged)
      facts.linkedPullRequests = (id) => linked.get(id) ?? [];
  }
  const entries: ClaimableEntry[] = [];
  for (const { project, items, facts } of judged)
    for (const item of [...items].sort((a, b) =>
      a.rank < b.rank ? -1 : a.rank > b.rank ? 1 : 0,
    )) {
      const verdict = claimability(item, facts);
      if (verdict.stage === "outside") continue;
      if (!input.all && !verdict.claimable) continue;
      const backoff = backoffOf.get(item.id);
      entries.push({
        workItemId: item.id,
        key: facts.key(item),
        title: item.title,
        projectId: project.id,
        typeId: item.typeId,
        statusId: item.statusId,
        rank: item.rank,
        stage: verdict.stage,
        claimable: verdict.claimable,
        reasons: verdict.reasons,
        revisionNumber: item.revisionNumber,
        committedRevisionNumber: item.committedRevisionNumber ?? null,
        dispatch: backoff
          ? {
              failures: backoff.failures,
              held: isHeld(backoff),
              nextAttemptAt: backoff.nextAttemptAt.toISOString(),
              lastError: backoff.lastError,
            }
          : null,
      });
    }
  return { items: entries.slice(0, input.limit ?? 200) };
}
