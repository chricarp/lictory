import { and, eq } from "drizzle-orm";
import { anyOf } from "@lictory/core/db/any-of";
import * as s from "@lictory/core/db/schema";
import type { Database, Tx } from "@lictory/core/domain/service";

// Projections of what several projects share: agents, repositories, pull
// requests, issues (docs/internals/project-access.md#shared-rows). The row
// itself says only what every member of the organization may know. What
// concerns a members-only project is told to that project alone, in its own
// `entity_scope` row, which the reader's client puts back (`withScopes`).

export type SharedScope = { projectId: string; data: Record<string, unknown> };

// The projects that exist only for their members.
export async function membersOnlyProjects(
  db: Database | Tx,
  organizationId: string,
): Promise<ReadonlySet<string>> {
  const rows = await db
    .select({ id: s.project.id })
    .from(s.project)
    .where(
      and(
        eq(s.project.organizationId, organizationId),
        eq(s.project.visibility, "members"),
      ),
    );
  return new Set(rows.map((r) => r.id));
}

// Who a shared row is for: everyone when it concerns no project or one open
// to the organization, else the readers of the projects it concerns, listed
// under its own key.
export function audienceKey(
  key: string,
  projectIds: readonly string[],
  membersOnly: ReadonlySet<string>,
) {
  return projectIds.length && projectIds.every((id) => membersOnly.has(id))
    ? key
    : null;
}

export async function storedScopes(
  db: Database | Tx,
  organizationId: string,
  keys?: string[],
) {
  const rows = await db
    .select()
    .from(s.entityScope)
    .where(
      and(
        eq(s.entityScope.organizationId, organizationId),
        keys ? anyOf(s.entityScope.key, keys) : undefined,
      ),
    );
  const byKey = new Map<string, SharedScope[]>();
  for (const row of rows)
    byKey.set(row.key, [
      ...(byKey.get(row.key) ?? []),
      { projectId: row.projectId, data: row.data },
    ]);
  return byKey;
}

// Key order aside, as jsonb compares.
const canonical = (value: unknown): string =>
  JSON.stringify(value, (_, v: unknown) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(
          Object.entries(v as Record<string, unknown>).sort(([a], [b]) =>
            a < b ? -1 : a > b ? 1 : 0,
          ),
        )
      : v,
  );
export const sameScopes = (a: SharedScope[], b: SharedScope[]) => {
  const text = (scopes: SharedScope[]) =>
    canonical([...scopes].sort((x, y) => (x.projectId < y.projectId ? -1 : 1)));
  return text(a) === text(b);
};

// Makes the scopes of these keys exactly these (none: removed). Only what
// differs is written.
export async function writeScopes(
  tx: Tx,
  organizationId: string,
  wanted: ReadonlyMap<string, SharedScope[]>,
) {
  if (!wanted.size) return;
  const stored = await storedScopes(tx, organizationId, [...wanted.keys()]);
  const changed = [...wanted].filter(
    ([key, scopes]) => !sameScopes(scopes, stored.get(key) ?? []),
  );
  if (!changed.length) return;
  await tx.delete(s.entityScope).where(
    and(
      eq(s.entityScope.organizationId, organizationId),
      anyOf(
        s.entityScope.key,
        changed.map(([key]) => key),
      ),
    ),
  );
  const rows = changed.flatMap(([key, scopes]) =>
    scopes.map((scope) => ({ key, organizationId, ...scope })),
  );
  if (rows.length) await tx.insert(s.entityScope).values(rows);
}
