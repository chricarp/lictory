import { and, eq, isNull, not, or } from "drizzle-orm";
import * as s from "@lictory/core/db/schema";
import { anyOf } from "@lictory/core/db/any-of";
import { sendStatement } from "@lictory/core/db/compiled-reads";
import { logoUrl, type LogoKind } from "@lictory/core/branding/logo";
import {
  diffProjections,
  directoryKey,
  organizationProfileKey,
  projectDirectoryKey,
  projectDirectoryType,
  projectionRow,
  splitDirectory,
  type DirectoryProjection,
  type OrganizationProfile,
  type ProjectionOperation,
  type ProjectionRow,
  type ProjectionScope,
} from "@lictory/core/contracts/projection";
import type { Entity } from "@lictory/core/contracts/protocol";
import { directoryRow } from "@lictory/core/domain/project-access";
import { refreshSpaceAccess } from "@lictory/core/spaces/access";
import { rebuildSpaceProjections } from "@lictory/core/spaces/projections";
import { rebuildCodeProjections } from "@lictory/core/code/projections";
import {
  lock,
  organizationDirectory,
  organizationEntities,
  type Database,
  type Tx,
} from "@lictory/core/domain/service";

// Read projections (`sync_entity`) replicated to browsers by Zero. Every
// domain writer maintains them in the same transaction as its domain writes,
// under the organization lock, so a projection never shows a state that was
// not committed and a failed projection write rolls the domain change back.

const BATCH = 500;

function sameRow(a: ProjectionRow, b: typeof s.syncEntity.$inferSelect) {
  return (
    a.projectId === b.projectId &&
    (a.otherProjectId ?? null) === b.otherProjectId &&
    a.workItemId === b.workItemId &&
    a.type === b.type &&
    canonicalJson(a.data) === canonicalJson(b.data)
  );
}

// jsonb does not keep key order, so stored rows compare by canonical JSON.
export function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_, v: unknown) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(
          Object.entries(v as Record<string, unknown>).sort(([a], [b]) =>
            a < b ? -1 : a > b ? 1 : 0,
          ),
        )
      : v,
  );
}

// Upserts projection rows in one statement per batch, written once. A row
// that would stay as it is is not written: an update that only moves
// `updated_at` still writes a row version and its WAL, is replicated to
// zero-cache and pokes every client that holds the row (13% of projection
// updates, measured 2026-12-16). Stored rows that differ are updated in
// place and only new keys go through `on conflict`, which locks a row it
// meets (a WAL record and a dirtied page) before it updates or skips it.
// jsonb compares by value, whatever the key order. Keys are client-chosen
// ids: a row is never moved across tenants, and a key another organization
// holds fails the write.
const upsertStatement = `with input as (
  select * from jsonb_to_recordset($1::jsonb)
    as x(key text, project_id text, other_project_id text, work_item_id text, type text, data jsonb)
), stored as (
  select i.*, e.organization_id as owner,
    (e.project_id, e.other_project_id, e.work_item_id, e.type, e.data)
      is not distinct from (i.project_id, i.other_project_id, i.work_item_id, i.type, i.data)
      as same
  from input i left join sync_entity e using (key)
), updated as (
  update sync_entity e set
    project_id = c.project_id,
    other_project_id = c.other_project_id,
    work_item_id = c.work_item_id,
    type = c.type,
    data = c.data,
    updated_at = now()
  from stored c
  -- Not "=": an index on the organization would do for that, and is chosen
  -- over the key while its statistics are old, reading every row it has.
  where e.key = c.key and e.organization_id is not distinct from $2
    and c.owner = $2 and not c.same
  returning 1
), inserted as (
  insert into sync_entity as e
    (key, organization_id, project_id, other_project_id, work_item_id, type, data, updated_at)
  select key, $2, project_id, other_project_id, work_item_id, type, data, now() from stored
  where owner is null
  -- A row another writer added since this statement began.
  on conflict (key) do update set
    project_id = excluded.project_id,
    other_project_id = excluded.other_project_id,
    work_item_id = excluded.work_item_id,
    type = excluded.type,
    data = excluded.data,
    updated_at = now()
  where e.organization_id = $2
    and (e.project_id, e.other_project_id, e.work_item_id, e.type, e.data)
      is distinct from
      (excluded.project_id, excluded.other_project_id, excluded.work_item_id, excluded.type, excluded.data)
  returning 1
)
select (select count(*) from updated)::int
    + (select count(*) from inserted)::int as written,
  (select count(*) from stored where owner <> $2)::int as foreign`;

async function upsertRows(
  tx: Tx,
  organizationId: string,
  rows: ProjectionRow[],
) {
  for (const row of rows)
    if (row.organizationId !== organizationId)
      throw new Error(
        `Projection ${row.key} belongs to another organization than its writer.`,
      );
  let written = 0;
  for (let index = 0; index < rows.length; index += BATCH) {
    const batch = rows.slice(index, index + BATCH);
    const [result] = await sendStatement<{ written: number; foreign: number }>(
      tx,
      upsertStatement,
      [
        JSON.stringify(
          batch.map((row) => ({
            key: row.key,
            project_id: row.projectId,
            other_project_id: row.otherProjectId ?? null,
            work_item_id: row.workItemId,
            type: row.type,
            data: row.data,
          })),
        ),
        organizationId,
      ],
    );
    if (result!.foreign)
      throw new Error(
        "A projection key is already used by another organization.",
      );
    written += result!.written;
  }
  return written;
}

const deleteStatement =
  "delete from sync_entity where organization_id = $1 and key = any($2::text[])";
async function deleteKeys(tx: Tx, organizationId: string, keys: string[]) {
  for (let index = 0; index < keys.length; index += BATCH)
    await sendStatement(tx, deleteStatement, [
      organizationId,
      keys.slice(index, index + BATCH),
    ]);
}

export async function writeOperations(
  tx: Tx,
  organizationId: string,
  operations: ProjectionOperation[],
) {
  const upserts = new Map<string, ProjectionRow>();
  const deletes = new Set<string>();
  for (const op of operations)
    if (op.operation === "upsert") {
      upserts.set(op.row.key, op.row);
      deletes.delete(op.row.key);
    } else {
      deletes.add(op.key);
      upserts.delete(op.key);
    }
  // Disjoint keys: both are sent at once.
  await Promise.all([
    upsertRows(tx, organizationId, [...upserts.values()]),
    deleteKeys(tx, organizationId, [...deletes]),
  ]);
}

// Writes what changed between two snapshots of the same scope, and entities
// of other scopes the same writer changed (`writeEntities`) with them.
export async function writeProjections(
  tx: Tx,
  organizationId: string,
  before: Entity[],
  after: Entity[],
  fallback?: ProjectionScope,
  others: { entity: Entity; scope?: ProjectionScope }[] = [],
) {
  await writeOperations(tx, organizationId, [
    ...others.map(upsertOf),
    ...diffProjections(before, after, fallback),
  ]);
}

// Writes entities that live in another scope than the command's own (a
// parent's readiness, runs owned by other items, readiness moves).
export async function writeEntities(
  tx: Tx,
  organizationId: string,
  entries: { entity: Entity; scope?: ProjectionScope }[],
) {
  if (!entries.length) return;
  await writeOperations(tx, organizationId, entries.map(upsertOf));
}

function upsertOf({
  entity,
  scope,
}: {
  entity: Entity;
  scope?: ProjectionScope;
}): ProjectionOperation {
  return { operation: "upsert", row: projectionRow(entity, scope) };
}

async function organizationProfile(
  tx: Tx,
  organizationId: string,
): Promise<OrganizationProfile | undefined> {
  const [[organization], logos] = await Promise.all([
    tx
      .select({
        id: s.organization.id,
        name: s.organization.name,
        slug: s.organization.slug,
        deleteAfter: s.organizationDeletion.deleteAfter,
        requestedBy: s.organizationDeletion.requestedByName,
        brandColor: s.organizationBranding.brandColor,
        work: s.organizationParts.work,
        factory: s.organizationParts.factory,
      })
      .from(s.organization)
      .leftJoin(
        s.organizationBranding,
        eq(s.organizationBranding.organizationId, s.organization.id),
      )
      .leftJoin(
        s.organizationParts,
        eq(s.organizationParts.organizationId, s.organization.id),
      )
      .leftJoin(
        s.organizationDeletion,
        eq(s.organizationDeletion.organizationId, s.organization.id),
      )
      .where(eq(s.organization.id, organizationId)),
    tx
      .select({
        kind: s.organizationLogo.kind,
        sha256: s.organizationLogo.sha256,
      })
      .from(s.organizationLogo)
      .where(eq(s.organizationLogo.organizationId, organizationId)),
  ]);
  if (!organization) return undefined;
  const url = (kind: LogoKind) => {
    const logo = logos.find((l) => l.kind === kind);
    return logo ? logoUrl(organizationId, kind, logo.sha256) : null;
  };
  return {
    id: organization.id,
    name: organization.name,
    slug: organization.slug,
    logos: { mark: url("mark"), full: url("full"), icon: url("icon") },
    brandColor: organization.brandColor,
    // No row: both parts.
    parts: {
      work: organization.work ?? true,
      factory: organization.factory ?? true,
    },
    deletion: organization.deleteAfter
      ? {
          deleteAfter: organization.deleteAfter.toISOString(),
          requestedBy: organization.requestedBy,
        }
      : null,
  };
}

// The directory and the organization's profile as a writer read them in its
// transaction, when it changed none of their inputs since.
export type KnownDirectory = {
  directory: DirectoryProjection;
  profile: OrganizationProfile;
  // The stored directory and profile rows, read in the same transaction
  // when nothing since could have written them.
  stored?: { key: string; data: unknown }[];
};

async function directoryRows(
  tx: Tx,
  organizationId: string,
  known?: KnownDirectory,
): Promise<ProjectionRow[]> {
  const [profile, directory] = known
    ? [known.profile, known.directory]
    : await Promise.all([
        organizationProfile(tx, organizationId),
        organizationDirectory(tx, organizationId),
      ]);
  if (!profile) return [];
  const row = (
    key: string,
    type: string,
    data: object,
    projectId: string | null = null,
  ): ProjectionRow => ({
    key,
    organizationId,
    projectId,
    workItemId: null,
    type,
    data: data as Record<string, unknown>,
  });
  // Every member receives the directory; a members-only project's part of it
  // is a row of the project's own (docs/internals/project-access.md).
  const { shared, projects } = splitDirectory(directory);
  return [
    row(directoryKey(organizationId), "directory", shared),
    row(organizationProfileKey(organizationId), "organizationProfile", profile),
    ...projects.map(({ projectId, data }) =>
      row(
        projectDirectoryKey(projectId),
        projectDirectoryType,
        data,
        projectId,
      ),
    ),
  ];
}

// Rewrites the organization's directory and public profile rows when their
// inputs changed: Better Auth organizations, members and users, branding,
// projects, disciplines, workflow, iterations, types, AI policy and readiness revisions. Takes the organization lock so a slower
// writer never replaces a newer directory with an older one.
export async function refreshDirectoryProjection(
  tx: Tx,
  organizationId: string,
) {
  await lock(tx, organizationId);
  return writeDirectoryProjection(tx, organizationId);
}

// The same for a writer that already holds the organization lock. `known` is
// the directory and profile as that writer read them in this transaction: a
// writer that changed none of their inputs since passes them instead of
// having every table read again. The stored rows are still compared with
// them, so a directory that fell behind (a Better Auth change whose refresh
// did not run) is repaired by the next mutation as before.
export async function writeDirectoryProjection(
  tx: Tx,
  organizationId: string,
  known?: KnownDirectory,
) {
  const [rows, stored] = await Promise.all([
    directoryRows(tx, organizationId, known),
    known?.stored ??
      tx
        .select({ key: s.syncEntity.key, data: s.syncEntity.data })
        .from(s.syncEntity)
        .where(
          and(eq(s.syncEntity.organizationId, organizationId), directoryRow()),
        ),
  ]);
  // A deleted organization cascades its projections away.
  if (!rows.length) return false;
  const current = new Map(stored.map((r) => [r.key, canonicalJson(r.data)]));
  const changed = rows.filter(
    (r) => current.get(r.key) !== canonicalJson(r.data),
  );
  const expected = new Set(rows.map((r) => r.key));
  const stale = stored.flatMap((r) => (expected.has(r.key) ? [] : [r.key]));
  await deleteKeys(tx, organizationId, stale);
  await upsertRows(tx, organizationId, changed);
  return changed.length + stale.length > 0;
}

// Directory refresh in its own transaction, for writers outside the domain
// (Better Auth hooks, branding, profile photos, handles).
export async function refreshDirectories(
  db: Database,
  organizationIds: Iterable<string>,
) {
  for (const organizationId of new Set(organizationIds))
    await db.transaction((tx) =>
      refreshDirectoryProjection(tx, organizationId),
    );
}

// After a Better Auth membership change (a member added, removed, leaving,
// accepting an invitation or changing role): the directory lists members and
// Spaces access follows organization membership. Each organization under its
// lock, in its own transaction. `userId` narrows the access recomputation to
// the person whose membership changed.
export async function refreshMemberships(
  db: Database,
  organizationIds: Iterable<string>,
  userId?: string,
) {
  for (const organizationId of new Set(organizationIds))
    await db.transaction(async (tx) => {
      await refreshDirectoryProjection(tx, organizationId);
      await refreshSpaceAccess(
        tx,
        organizationId,
        userId ? { userIds: [userId] } : {},
      );
    });
}

// The organizations a user belongs to; their directories list the user.
export async function organizationsOf(db: Database | Tx, userId: string) {
  return (
    await db
      .select({ id: s.member.organizationId })
      .from(s.member)
      .where(eq(s.member.userId, userId))
  ).map((r) => r.id);
}

// Every projection row the organization should have, computed from the
// domain tables: organization-level rows, each work item's history and the
// directory and profile, a chunk of items at a time (`organizationEntities`).
// Each chunk names its items: every item-scope row of those items is in it.
export async function* expectedProjectionChunks(
  tx: Tx,
  organizationId: string,
  chunkSize?: number,
): AsyncGenerator<{ workItemIds: string[]; rows: ProjectionRow[] }> {
  for await (const chunk of organizationEntities(
    tx,
    organizationId,
    chunkSize,
  )) {
    const rows = new Map<string, ProjectionRow>();
    for (const { entity, scope } of chunk.entities) {
      const row = projectionRow(entity, scope);
      rows.set(row.key, row);
    }
    yield { workItemIds: chunk.workItemIds, rows: [...rows.values()] };
  }
  yield { workItemIds: [], rows: await directoryRows(tx, organizationId) };
}

// The same rows in one map, for a comparison that holds them all (tests).
export async function expectedProjections(tx: Tx, organizationId: string) {
  const rows = new Map<string, ProjectionRow>();
  for await (const chunk of expectedProjectionChunks(tx, organizationId))
    for (const row of chunk.rows) rows.set(row.key, row);
  return rows;
}

// Reconciles `sync_entity` with the domain (operator recovery and the test
// invariant). Rows that differ are rewritten, missing ones added, stale ones
// removed. Runs under the organization lock, a chunk of items at a time:
// memory follows the chunk, not the organization, beyond the keys of the
// organization-level rows.
export async function rebuildProjections(
  db: Database,
  organizationId: string,
  options: { chunkSize?: number } = {},
) {
  return db.transaction(async (tx) => {
    await lock(tx, organizationId);
    let upserted = 0;
    let unchanged = 0;
    let deleted = 0;
    // Rows without a work item: the organization's own, and summaries.
    const organizationKeys = new Set<string>();
    const itemIds: string[] = [];
    for await (const chunk of expectedProjectionChunks(
      tx,
      organizationId,
      options.chunkSize,
    )) {
      const keys = chunk.rows.flatMap((row) =>
        row.workItemId ? [] : [row.key],
      );
      for (const key of keys) organizationKeys.add(key);
      itemIds.push(...chunk.workItemIds);
      // The stored rows of this chunk: those it expects, and every row of
      // its items, which it must hold.
      const stored = await tx
        .select()
        .from(s.syncEntity)
        .where(
          and(
            eq(s.syncEntity.organizationId, organizationId),
            or(
              anyOf(s.syncEntity.key, keys),
              anyOf(s.syncEntity.workItemId, chunk.workItemIds),
            ),
          ),
        );
      const existing = new Map(stored.map((r) => [r.key, r]));
      const upserts = chunk.rows.filter((row) => {
        const current = existing.get(row.key);
        return !current || !sameRow(row, current);
      });
      const expected = new Set(chunk.rows.map((row) => row.key));
      const stale = stored.flatMap((row) =>
        row.workItemId && !expected.has(row.key) ? [row.key] : [],
      );
      // Deleted before the next chunk: a row filed under another item is
      // removed here and written again by the chunk that expects it.
      await deleteKeys(tx, organizationId, stale);
      await upsertRows(tx, organizationId, upserts);
      deleted += stale.length;
      upserted += upserts.length;
      unchanged += chunk.rows.length - upserts.length;
    }
    // Rows without a work item that nothing expects, and rows of items that
    // no longer exist. Keys only.
    const others = await tx
      .select({ key: s.syncEntity.key, workItemId: s.syncEntity.workItemId })
      .from(s.syncEntity)
      .where(
        and(
          eq(s.syncEntity.organizationId, organizationId),
          or(
            isNull(s.syncEntity.workItemId),
            not(anyOf(s.syncEntity.workItemId, itemIds)),
          ),
        ),
      );
    const deletes = others.flatMap((row) =>
      row.workItemId || !organizationKeys.has(row.key) ? [row.key] : [],
    );
    await deleteKeys(tx, organizationId, deletes);
    deleted += deletes.length;
    // Lictory Spaces keep their own projections and effective access.
    const spaces = await rebuildSpaceProjections(tx, organizationId);
    // The Code module keeps its own projections too.
    const code = await rebuildCodeProjections(tx, organizationId);
    return {
      code,
      upserted,
      deleted,
      unchanged,
      spaces,
    };
  });
}
