import { and, desc, eq, isNull } from "drizzle-orm";
import * as s from "@lictory/core/db/schema";
import type { Directory } from "@lictory/core/contracts/protocol";
import type {
  ChildChange,
  NewChild,
} from "@lictory/core/contracts/decomposition";
import type { Tx } from "@lictory/core/domain/service";
import { DomainError } from "@lictory/core/domain/errors";
import { indexSpecificationRevisions } from "@lictory/core/spaces/knowledge";
import { tr } from "@lictory/core/i18n/text";

// Proposed changes to existing children of a reviewed breakdown.
//
// The child stays authoritative: a change is a reviewed delta against the
// child's state when it was proposed (`base`). It applies only while the
// child still has that revision and parent, and never to work that is
// already accepted, underway or finished. Otherwise merge refuses
// with the child named, so accepted work is never silently rewritten.
export type BreakdownScope = {
  organizationId: string;
  projectId: string;
  projectKey: string;
  // The item whose specification proposes the breakdown.
  parentId: string;
  roster: Directory;
};

const lockedCategories = new Set(["started", "done", "canceled"]);

async function latestRevision(tx: Tx, organizationId: string, id: string) {
  return (
    await tx
      .select()
      .from(s.specificationRevision)
      .where(
        and(
          eq(s.specificationRevision.organizationId, organizationId),
          eq(s.specificationRevision.workItemId, id),
        ),
      )
      .orderBy(desc(s.specificationRevision.number))
      .limit(1)
  )[0];
}

export async function inspectChildChange(
  tx: Tx,
  scope: BreakdownScope,
  change: ChildChange,
  newChildren: NewChild[],
) {
  const { organizationId, projectId, roster } = scope;
  const items = await tx
    .select()
    .from(s.workItem)
    .where(
      and(
        eq(s.workItem.organizationId, organizationId),
        eq(s.workItem.projectId, projectId),
      ),
    );
  const child = items.find((row) => row.id === change.workItemId);
  if (!child)
    throw new DomainError(
      "not_found",
      tr(
        "A child named in this breakdown is no longer available in this project.",
      ),
    );
  const label = `${scope.projectKey}-${child.number}`;
  const type = roster.types.find((t) => t.id === child.typeId);
  if (child.archivedAt)
    throw new DomainError(
      "conflict",
      tr("{label} is archived. Restore it or drop its proposed change.", {
        label,
      }),
    );
  if (child.parentId !== scope.parentId)
    throw new DomainError(
      "conflict",
      tr(
        "{label} is no longer a child of this item. Drop its proposed change or propose it on its current parent.",
        { label },
      ),
    );
  const status = roster.statuses.find((x) => x.id === child.statusId);
  if (
    (status && lockedCategories.has(status.category)) ||
    child.committedRevisionId ||
    child.deliveredRevisionId
  )
    throw new DomainError(
      "conflict",
      tr(
        "{label} is already accepted or underway. Change it on the item itself.",
        { label },
      ),
    );
  if (
    (change.title !== undefined || change.description !== undefined) &&
    type?.hasSpecification
  )
    throw new DomainError(
      "validation",
      tr("{label} has its own specification. Propose its text changes there.", {
        label,
      }),
    );
  const latest = await latestRevision(tx, organizationId, child.id);
  if (latest?.id !== change.base.revisionId)
    throw new DomainError(
      "conflict",
      tr(
        "{label} changed since this change was proposed (now revision {revision}). Review it and propose the change again.",
        { label, revision: latest?.number ?? 0 },
      ),
    );
  if (change.parentId !== undefined && change.parentId !== null) {
    const level = (typeId: string) =>
      roster.types.find((t) => t.id === typeId)?.level ?? -Infinity;
    const proposed = newChildren.find((c) => c.workItemId === change.parentId);
    const target = items.find(
      (row) => row.id === change.parentId && !row.archivedAt,
    );
    if (!proposed && !target)
      throw new DomainError(
        "validation",
        tr("The new parent for {label} is unavailable in this project.", {
          label,
        }),
      );
    if (change.parentId === child.parentId)
      throw new DomainError(
        "validation",
        tr("{label} is already under that parent.", { label }),
      );
    // Moving under one of its own descendants would create a cycle.
    for (
      let cursor = target;
      cursor;
      cursor = items.find((row) => row.id === cursor.parentId)
    )
      if (cursor.id === child.id)
        throw new DomainError(
          "validation",
          tr("{label} cannot be moved under its own descendant.", { label }),
        );
    if (level((proposed ?? target)!.typeId) <= level(child.typeId))
      throw new DomainError(
        "validation",
        type
          ? tr("{label} needs a parent above {type} in the hierarchy.", {
              label,
              type: type.name,
            })
          : tr("{label} needs a parent above its type in the hierarchy.", {
              label,
            }),
      );
  }
  if (
    change.archive &&
    items.some((row) => row.parentId === child.id && !row.archivedAt)
  )
    throw new DomainError(
      "conflict",
      tr("{label} has active children. Archive or move them first.", { label }),
    );
  return { child, latest, label };
}

// Applies one inspected change inside the merge transaction. Returns the
// items whose own scope changed (the child and a new parent).
export async function applyChildChange(
  tx: Tx,
  scope: BreakdownScope & { userId: string; now: Date },
  change: ChildChange,
  newChildren: NewChild[],
  detail: Record<string, unknown>,
) {
  const { organizationId, userId, now } = scope;
  const { child, latest } = await inspectChildChange(
    tx,
    scope,
    change,
    newChildren,
  );
  const patch: Partial<typeof s.workItem.$inferInsert> = { updatedAt: now };
  const changed: string[] = [];
  if (change.title !== undefined || change.description !== undefined) {
    const title = change.title ?? child.title;
    const content = change.description ?? latest?.content ?? "";
    if (title !== child.title || content !== (latest?.content ?? "")) {
      const inserted = await tx
        .insert(s.specificationRevision)
        .values({
          organizationId,
          workItemId: child.id,
          number: (latest?.number ?? 0) + 1,
          title,
          content,
          changeSummary: "Accepted delivery breakdown change",
          authorId: userId,
        })
        .returning({
          id: s.specificationRevision.id,
          workItemId: s.specificationRevision.workItemId,
          content: s.specificationRevision.content,
        });
      await indexSpecificationRevisions(tx, organizationId, inserted);
      patch.title = title;
      if (change.title !== undefined) changed.push("title");
      if (change.description !== undefined) changed.push("description");
    }
  }
  if (change.parentId !== undefined) {
    patch.parentId = change.parentId;
    changed.push(change.parentId ? "parent" : "detached");
  }
  if (change.archive) {
    patch.archivedAt = now;
    changed.push("archived");
  }
  await tx
    .update(s.workItem)
    .set(patch)
    .where(
      and(
        eq(s.workItem.organizationId, organizationId),
        eq(s.workItem.id, child.id),
        isNull(s.workItem.archivedAt),
      ),
    );
  await tx.insert(s.activity).values({
    id: crypto.randomUUID(),
    organizationId,
    projectId: scope.projectId,
    workItemId: child.id,
    actorId: userId,
    action: "breakdown_change_accepted",
    detail: {
      ...detail,
      changeId: change.changeId,
      fromParentId: scope.parentId,
      ...(change.parentId !== undefined ? { toParentId: change.parentId } : {}),
      changed,
    },
    createdAt: now,
  });
  return [child.id, ...(change.parentId ? [change.parentId] : [])];
}
