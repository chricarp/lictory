// Draft identity and access decided in SQL, without the document engine:
// what the API's projections and the collaboration service's checks need
// at startup (spaces/drafts.ts, which stores drafts, re-exports all of it).
import { sql, type SQL } from "drizzle-orm";
import type { Database, Tx } from "@lictory/core/domain/service";

// An author is a person in one signed-in session: signing out or revoking
// the session ends their right to write, even while they stay a member.
export type DraftAuthor = { userId: string; sessionId: string };

// One epoch of one draft. A new epoch replaces the content (restore, merging
// main into a branch); writes for an older epoch are refused. Drafts belong
// to a page line (Lictory Spaces, the default) or to a specification line
// (`kind: "specification"`, docs/internals/specification-drafts.md); both use
// this writer, each with its own tables and access checks.
export type DraftKind = "page" | "specification";
export type DraftRef = {
  organizationId: string;
  draftId: string;
  epoch: number;
  kind?: DraftKind;
};

// The draft row and update log of a kind of draft (same columns).
export function tablesOf(ref: DraftRef) {
  return ref.kind === "specification"
    ? {
        draft: sql.identifier("specification_draft"),
        update: sql.identifier("specification_draft_update"),
      }
    : {
        draft: sql.identifier("space_draft"),
        update: sql.identifier("space_draft_update"),
      };
}

// Which of these drafts still have the epoch they name open (not fenced,
// replaced or deleted): one query per kind of draft, each draft matched on
// its organization too.
export async function openDraftEpochs(
  db: Database | Tx,
  refs: readonly DraftRef[],
) {
  const open = new Set<DraftRef>();
  const byKind = new Map<string, DraftRef[]>();
  for (const ref of refs) {
    const group = byKind.get(ref.kind ?? "space") ?? [];
    group.push(ref);
    byKind.set(ref.kind ?? "space", group);
  }
  await Promise.all(
    [...byKind.values()].map(async (group) => {
      const t = tablesOf(group[0]!);
      const rows = await db.execute<{
        organization_id: string;
        id: string;
        epoch: number;
      }>(
        sql`select d.organization_id, d.id, d.epoch from ${t.draft} d
              join unnest(${sql.param(group.map((r) => r.organizationId))}::text[],
                          ${sql.param(group.map((r) => r.draftId))}::text[])
                as wanted(organization_id, id)
                on d.organization_id = wanted.organization_id and d.id = wanted.id
              where d.fenced_at is null`,
      );
      const current = new Map(
        rows.map((row) => [
          `${row.organization_id}\0${row.id}`,
          Number(row.epoch),
        ]),
      );
      for (const ref of group)
        if (current.get(`${ref.organizationId}\0${ref.draftId}`) === ref.epoch)
          open.add(ref);
    }),
  );
  return open;
}

// Space access, decided inside the writer's transaction. The production
// adapters over the domain checks are `canReadDraft` and `canWriteDraft` in
// draft-access.ts, and `canEditSpecificationDraft` for specification drafts.
//
// `many`, when an adapter has it, decides the same for many requests at once
// in one statement, with the session, organization membership (two-factor
// hold, scheduled deletion) and the draft's epoch folded in: the writer checks
// every author of a stored batch with it, and the collaboration service every
// open connection. It must agree with the adapter plus `hasSession` and
// `authorize` (spaces.test.ts and specification-drafts.test.ts hold them to
// the same answers).
export type DraftAccess = {
  (tx: Tx, userId: string, ref: DraftRef): Promise<boolean>;
  many?: DraftAccessMany;
};
export type DraftRequest = { author: DraftAuthor; ref: DraftRef };
export type DraftGrant = {
  // The draft still has the epoch the request names, unfenced.
  open: boolean;
  // The session exists, is the person's and has not expired.
  session: boolean;
  // A current member, not held by the two-factor requirement and not in an
  // organization scheduled for deletion or with Work & Spaces off (`authorize`).
  member: boolean;
  read: boolean;
  edit: boolean;
};
export type DraftAccessMany = (
  db: Database | Tx,
  requests: readonly DraftRequest[],
  // In the writer's transaction: the requests' member rows are locked in
  // share mode (Better Auth commits removals outside the organization lock).
  options?: { lockMembers?: boolean },
) => Promise<DraftGrant[]>;

// What every kind of draft's `many` reads besides the draft itself, as
// columns of one statement over `requests` (as `r`): the session and
// admitted membership. `body` adds the kind's joins and columns; each
// request comes back once, in order.
export async function draftGrants(
  db: Database | Tx,
  requests: readonly DraftRequest[],
  lockMembers: boolean,
  body: { joins: SQL; read: SQL; edit: SQL; draft: SQL },
): Promise<DraftGrant[]> {
  if (!requests.length) return [];
  const rows = await db.execute<{
    open: boolean;
    session: boolean;
    member: boolean;
    read: boolean;
    edit: boolean;
  }>(
    sql`select
          coalesce(d.fenced_at is null and d.epoch = r.epoch, false) as open,
          exists (select 1 from session se
                   where se.id = r.session_id and se.user_id = r.user_id
                     and se.expires_at > now()) as session,
          (m.id is not null and u.id is not null and o.id is not null
            and not (coalesce(sp_policy.require_two_factor, false)
                     and not coalesce(u.two_factor_enabled, false))
            and od.delete_after is null
            and coalesce(parts.work, true)) as member,
          coalesce(${body.read}, false) as read,
          coalesce(${body.edit}, false) as edit
        from unnest(${sql.param(requests.map((q) => q.author.userId))}::text[],
                    ${sql.param(requests.map((q) => q.author.sessionId))}::text[],
                    ${sql.param(requests.map((q) => q.ref.organizationId))}::text[],
                    ${sql.param(requests.map((q) => q.ref.draftId))}::text[],
                    ${sql.param(requests.map((q) => q.ref.epoch))}::int[])
          with ordinality as r(user_id, session_id, organization_id, draft_id, epoch, i)
        left join lateral (
          select id from member
           where organization_id = r.organization_id and user_id = r.user_id
           limit 1 ${lockMembers ? sql`for share` : sql``}) m on true
        left join "user" u on u.id = r.user_id
        left join organization o on o.id = r.organization_id
        left join organization_security_policy sp_policy
          on sp_policy.organization_id = r.organization_id
        left join organization_deletion od on od.organization_id = r.organization_id
        left join organization_parts parts on parts.organization_id = r.organization_id
        left join ${body.draft} d
          on d.organization_id = r.organization_id and d.id = r.draft_id
        ${body.joins}
        order by r.i`,
  );
  if (rows.length !== requests.length)
    throw new Error("Draft access answered for a different set of requests.");
  return rows.map((row) => ({
    open: row.open,
    session: row.session,
    member: row.member,
    read: row.read,
    edit: row.edit,
  }));
}
