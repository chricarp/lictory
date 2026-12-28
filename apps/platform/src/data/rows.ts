import { useMemo, useState } from "react";
import type { Entities } from "@lictory/core/contracts/optimistic";
import type { Entity } from "@lictory/core/contracts/protocol";
import {
  directoryTypes,
  type DirectoryProjection,
  type OrganizationProfile,
} from "@lictory/core/contracts/projection";

// Synchronized `sync_entity` rows as the workspace sees them: entities keyed
// by `${type}:${id}`, plus the organization-level directory and profile.

export type SyncRow = {
  readonly key: string;
  readonly type: string;
  readonly data: unknown;
  readonly updatedAt: number;
};

type Cached = { data: unknown; updatedAt: number; entity: Entity };
export type RowCache = Map<string, Cached>;

// Reuses the previous object for every row whose content did not change, and
// the previous record when nothing changed at all, so memoized lists and rows
// only re-render for real changes.
export function reconcileRows(
  rows: readonly SyncRow[],
  cache: RowCache,
  previous: Entities | undefined,
): Entities {
  const next: Entities = {};
  const seen = new Set<string>();
  let changed = !previous;
  for (const row of rows) {
    if (directoryTypes.has(row.type)) continue;
    seen.add(row.key);
    const hit = cache.get(row.key);
    let entity: Entity;
    const unchanged =
      hit !== undefined &&
      (hit.data === row.data ||
        (hit.updatedAt === row.updatedAt &&
          JSON.stringify(hit.data) === JSON.stringify(row.data)));
    if (hit !== undefined && unchanged) {
      entity = hit.entity;
      cache.set(row.key, { ...hit, data: row.data });
    } else {
      entity = row.data as Entity;
      cache.set(row.key, { data: row.data, updatedAt: row.updatedAt, entity });
    }
    next[row.key] = entity;
    if (previous?.[row.key] !== entity) changed = true;
  }
  for (const key of cache.keys()) if (!seen.has(key)) cache.delete(key);
  if (previous && Object.keys(previous).length !== seen.size) changed = true;
  return changed || !previous ? next : previous;
}

export function findRow<T>(rows: readonly SyncRow[], key: string) {
  return rows.find((r) => r.key === key)?.data as T | undefined;
}

export type { DirectoryProjection, OrganizationProfile };

export const emptyDirectoryProjection: DirectoryProjection = {
  projects: [],
  members: [],
  formerMembers: [],
  projectMembers: [],
  disciplines: [],
  teams: [],
  types: [],
  projectTypes: [],
  statuses: [],
  iterations: [],
  readiness: [],
  ai: {
    connected: false,
    provider: null,
    model: null,
    customEndpoint: false,
    dictation: false,
    dictationMode: null,
    dictationProvider: null,
    dictationCustomEndpoint: false,
  },
};

// Archived projects still prove that an organization was set up.
export function hasProjectRows(rows: readonly SyncRow[]) {
  return rows.some((r) => r.type === "project");
}

// Entities from synchronized rows with stable identities (see reconcileRows).
export function createRowMemo() {
  const cache: RowCache = new Map();
  let previous: Entities | undefined;
  return (rows: readonly SyncRow[]) => {
    previous = reconcileRows(rows, cache, previous);
    return previous;
  };
}

export function useStableEntities(rows: readonly SyncRow[]) {
  const [memo] = useState(createRowMemo);
  return useMemo(() => memo(rows), [memo, rows]);
}

// Keeps the previous value while its content is unchanged.
export function createValueMemo<T>() {
  let previous: T | undefined;
  let serialized = "";
  return (next: T): T => {
    const json = JSON.stringify(next);
    if (previous !== undefined && json === serialized) return previous;
    previous = next;
    serialized = json;
    return next;
  };
}

export function useStableValue<T>(next: T): T {
  const [memo] = useState(createValueMemo<T>);
  return memo(next);
}

// Whether the organization has nobody but the person reading it.
export function isAlone(rows: readonly SyncRow[]) {
  const directory = findRow<DirectoryProjection>(rows, "directory");
  return !directory || directory.members.length <= 1;
}
