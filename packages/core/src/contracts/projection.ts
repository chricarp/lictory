import {
  entityKey,
  type Directory,
  type Entity,
} from "@lictory/core/contracts/protocol";
import type { OrganizationParts } from "@lictory/core/contracts/parts";

// The read projections synchronized to browsers. Server writers and client
// predictions both route rows through `projectionRow`, so an optimistic row
// and the authoritative row it is replaced by always share key and scope.

// Entities listed at organization level (every list, board and inbox reads
// them). Everything else belongs to one work item's history.
export const organizationLevelTypes: ReadonlySet<Entity["type"]> = new Set([
  "project",
  "label",
  "milestone",
  "workItem",
  "relation",
  // Live claims, autonomy policies, Definitions of Done.
  "claim",
  "autonomyPolicy",
  "definitionOfDone",
]);

// The organization's shared directory, without the per-user organization list
// (which clients derive from their own memberships).
export type DirectoryProjection = Omit<Directory, "organizations">;

// Which parts of a directory belong to its projects.
export type ProjectDirectory = Pick<
  Directory,
  | "projects"
  | "projectMembers"
  | "disciplines"
  | "teams"
  | "projectTypes"
  | "statuses"
  | "iterations"
  | "readiness"
>;
// The directory with only some of its projects.
export function narrowDirectory<T extends ProjectDirectory>(
  directory: T,
  keeps: (projectId: string) => boolean,
): T {
  const own = <X extends { projectId: string }>(rows: X[]) =>
    rows.filter((row) => keeps(row.projectId));
  return {
    ...directory,
    projects: directory.projects.filter((p) => keeps(p.id)),
    projectMembers: own(directory.projectMembers),
    disciplines: own(directory.disciplines),
    teams: own(directory.teams),
    projectTypes: own(directory.projectTypes),
    statuses: own(directory.statuses),
    iterations: own(directory.iterations),
    readiness: own(directory.readiness),
  };
}
// The directory every member receives, and what the readers of each
// members-only project receive beside it (`projectDirectory:{id}`).
export function splitDirectory(directory: DirectoryProjection) {
  const apart = directory.projects.filter((p) => p.visibility === "members");
  const ids = new Set(apart.map((p) => p.id));
  if (!ids.size) return { shared: directory, projects: [] };
  return {
    shared: narrowDirectory(directory, (id) => !ids.has(id)),
    projects: apart.map(({ id }) => {
      const own = narrowDirectory(directory, (projectId) => projectId === id);
      const data: ProjectDirectory = {
        projects: own.projects,
        projectMembers: own.projectMembers,
        disciplines: own.disciplines,
        teams: own.teams,
        projectTypes: own.projectTypes,
        statuses: own.statuses,
        iterations: own.iterations,
        readiness: own.readiness,
      };
      return { projectId: id, data };
    }),
  };
}
// The directory a reader has: the shared one with their projects' parts.
export function joinDirectory<T extends ProjectDirectory>(
  shared: T,
  parts: ProjectDirectory[],
): T {
  if (!parts.length) return shared;
  const ids = new Set(parts.flatMap((x) => x.projects.map((p) => p.id)));
  const rest = narrowDirectory(shared, (id) => !ids.has(id));
  return {
    ...rest,
    projects: [...rest.projects, ...parts.flatMap((x) => x.projects)],
    projectMembers: [
      ...rest.projectMembers,
      ...parts.flatMap((x) => x.projectMembers),
    ],
    disciplines: [...rest.disciplines, ...parts.flatMap((x) => x.disciplines)],
    teams: [...rest.teams, ...parts.flatMap((x) => x.teams)],
    projectTypes: [
      ...rest.projectTypes,
      ...parts.flatMap((x) => x.projectTypes),
    ],
    statuses: [...rest.statuses, ...parts.flatMap((x) => x.statuses)],
    iterations: [...rest.iterations, ...parts.flatMap((x) => x.iterations)],
    readiness: [...rest.readiness, ...parts.flatMap((x) => x.readiness)],
  };
}
export type OrganizationProfile = {
  id: string;
  name: string;
  slug: string;
  // `icon` and `brandColor` are optional for rows written before they existed.
  logos: { mark: string | null; full: string | null; icon?: string | null };
  // The organization's brand color (#rrggbb), or null for Lictory's.
  brandColor?: string | null;
  // The parts of Lictory it uses. Rows written before parts lack it: both.
  parts?: OrganizationParts;
  // Set while an owner has scheduled the organization's deletion: it is
  // locked until `deleteAfter` (ISO), when it is permanently deleted.
  // Optional for clients that predate it.
  deletion?: { deleteAfter: string; requestedBy: string | null } | null;
};

export type ProjectionRow = {
  key: string;
  organizationId: string;
  projectId: string | null;
  // A second project the row names: it reaches only readers of both.
  otherProjectId?: string | null;
  workItemId: string | null;
  type: string;
  data: Record<string, unknown>;
};

export type ProjectionScope = { projectId: string; workItemId?: string };

export const directoryKey = (organizationId: string) =>
  `directory:${organizationId}`;
export const projectDirectoryType = "projectDirectory";
// Rows of `sync_entity` that hold a directory or the profile, not an entity.
export const directoryTypes: ReadonlySet<string> = new Set([
  "directory",
  "organizationProfile",
  projectDirectoryType,
]);
export const projectDirectoryKey = (projectId: string) =>
  `${projectDirectoryType}:${projectId}`;
export const organizationProfileKey = (organizationId: string) =>
  `organizationProfile:${organizationId}`;

function projectOf(entity: Entity) {
  if (entity.type === "project") return entity.id;
  if ("projectId" in entity && typeof entity.projectId === "string")
    return entity.projectId;
  return undefined;
}

// A relation to another project's item, and the history entry that tells of
// it, concern both projects.
function otherProjectOf(entity: Entity, projectId: string) {
  const other =
    entity.type === "relation"
      ? entity.toProjectId
      : entity.type === "activity"
        ? entity.detail?.otherProjectId
        : undefined;
  return typeof other === "string" && other !== projectId ? other : null;
}

// Item-history entities are routed by their own work item; those that do not
// carry one (assignments, messages) use the command's scope.
export function projectionRow(
  entity: Entity,
  fallback?: ProjectionScope,
): ProjectionRow {
  const projectId = projectOf(entity) ?? fallback?.projectId;
  if (!projectId)
    throw new Error(`No projection scope for ${entity.type}:${entity.id}.`);
  const workItemId = organizationLevelTypes.has(entity.type)
    ? null
    : "workItemId" in entity && typeof entity.workItemId === "string"
      ? entity.workItemId
      : (fallback?.workItemId ?? null);
  if (!organizationLevelTypes.has(entity.type) && !workItemId)
    throw new Error(`No work item scope for ${entity.type}:${entity.id}.`);
  return {
    key: entityKey(entity),
    organizationId: entity.organizationId,
    projectId,
    otherProjectId: otherProjectOf(entity, projectId),
    workItemId,
    type: entity.type,
    data: entity,
  };
}

export type ProjectionOperation =
  | { operation: "upsert"; row: ProjectionRow }
  | { operation: "delete"; key: string };

// Changed entities become upserts and vanished ones deletions. Unchanged
// entities produce nothing, so replication only carries real changes.
export function diffProjections(
  before: Entity[],
  after: Entity[],
  fallback?: ProjectionScope,
): ProjectionOperation[] {
  const operations: ProjectionOperation[] = [];
  const old = new Map(before.map((e) => [entityKey(e), e]));
  const seen = new Set<string>();
  for (const entity of after) {
    const key = entityKey(entity);
    seen.add(key);
    const previous = old.get(key);
    if (previous && JSON.stringify(previous) === JSON.stringify(entity))
      continue;
    operations.push({
      operation: "upsert",
      row: projectionRow(entity, fallback),
    });
  }
  for (const key of old.keys())
    if (!seen.has(key)) operations.push({ operation: "delete", key });
  return operations;
}
