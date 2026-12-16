import { and, eq, sql } from "drizzle-orm";
import * as s from "@lictory/core/db/schema";
import type { Database, Tx } from "@lictory/core/domain/service";
import { canEditDraft, canReadSpace } from "@lictory/core/spaces/access";
import {
  draftGrants,
  type DraftAccess,
  type DraftAccessMany,
  type DraftRef,
} from "@lictory/core/spaces/draft-grants";

// What the collaboration service needs from the domain: which draft epoch a
// document name means, and whether a person may read or write it. The
// adapters run inside the caller's transaction (the draft writer's, under the
// organization lock in shared mode) and use the same domain checks as every
// other surface.

// Hocuspocus document names are `<draftId>.<epoch>`: opaque to clients, and
// a name of an old epoch no longer resolves, so its clients reconnect.
export const draftDocumentName = (ref: Pick<DraftRef, "draftId" | "epoch">) =>
  `${ref.draftId}.${ref.epoch}`;

// The current, open epoch a document name refers to, or null (unknown draft,
// an older epoch, or a fenced draft).
export async function resolveDraftDocument(
  db: Database | Tx,
  documentName: string,
): Promise<DraftRef | null> {
  const match = /^([0-9a-f-]{1,64})\.([1-9]\d{0,9})$/.exec(documentName);
  if (!match) return null;
  const [, draftId, epoch] = match;
  const [draft] = await db
    .select({
      organizationId: s.spaceDraft.organizationId,
      epoch: s.spaceDraft.epoch,
      fencedAt: s.spaceDraft.fencedAt,
    })
    .from(s.spaceDraft)
    .where(eq(s.spaceDraft.id, draftId!));
  if (!draft || draft.fencedAt || String(draft.epoch) !== epoch) return null;
  return {
    organizationId: draft.organizationId,
    draftId: draftId!,
    epoch: draft.epoch,
  };
}

async function draftLine(tx: Tx, ref: DraftRef) {
  const [row] = await tx
    .select({ branchId: s.spaceDraft.branchId, spaceId: s.page.spaceId })
    .from(s.spaceDraft)
    .innerJoin(
      s.page,
      and(
        eq(s.page.organizationId, s.spaceDraft.organizationId),
        eq(s.page.id, s.spaceDraft.pageId),
      ),
    )
    .where(
      and(
        eq(s.spaceDraft.organizationId, ref.organizationId),
        eq(s.spaceDraft.id, ref.draftId),
      ),
    );
  return row;
}

// `canReadDraft` and `canWriteDraft` for many requests in one statement
// (`DraftAccess.many`), the same rules written as joins: reading is a
// `space_reader` row of the draft's space; writing is edit level in an active
// space and page through a live branch, main only in Direct spaces, a named
// branch only for its author and collaborators. Both need a membership row,
// as `spaceAccess` and `pageAccess` do.
const pageDraftGrants: DraftAccessMany = (db, requests, options) =>
  draftGrants(db, requests, options?.lockMembers ?? false, {
    draft: sql`space_draft`,
    joins: sql`
      left join page dp on dp.organization_id = d.organization_id and dp.id = d.page_id
      left join space_reader rd
        on rd.organization_id = dp.organization_id and rd.space_id = dp.space_id
       and rd.user_id = r.user_id
      left join page_branch b
        on b.organization_id = d.organization_id and b.id = d.branch_id
       and dp.id is not null
      left join page_branch_collaborator bc
        on bc.organization_id = b.organization_id and bc.branch_id = b.id
       and bc.user_id = r.user_id
      left join page bp on bp.organization_id = b.organization_id and bp.id = b.page_id
      left join space bs on bs.organization_id = bp.organization_id and bs.id = bp.space_id
      left join space_reader re
        on re.organization_id = bs.organization_id and re.space_id = bs.id
       and re.user_id = r.user_id`,
    read: sql`m.id is not null and rd.level is not null`,
    edit: sql`m.id is not null and b.id is not null and b.deleted_at is null
      and bs.archived_at is null and bp.archived_at is null and re.level = 'edit'
      and case when b.is_main then bs.publishing = 'direct'
               else b.author_id = r.user_id or bc.user_id is not null end`,
  });

// Read a draft: read access to its space (`canReadSpace`).
export const canReadDraft: DraftAccess = Object.assign(
  async (tx: Tx, userId: string, ref: DraftRef) => {
    const line = await draftLine(tx, ref);
    return Boolean(
      line &&
      (await canReadSpace(
        tx,
        { organizationId: ref.organizationId, userId },
        line.spaceId,
      )),
    );
  },
  { many: pageDraftGrants },
);

// Write into a draft: `canEditDraft` for its line (edit access to an active
// space and page; main only in Direct spaces; a named branch only for its
// author and collaborators).
export const canWriteDraft: DraftAccess = Object.assign(
  async (tx: Tx, userId: string, ref: DraftRef) => {
    const line = await draftLine(tx, ref);
    return Boolean(
      line &&
      (await canEditDraft(
        tx,
        { organizationId: ref.organizationId, userId },
        line.branchId,
      )),
    );
  },
  { many: pageDraftGrants },
);
