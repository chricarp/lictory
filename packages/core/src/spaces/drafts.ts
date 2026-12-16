// Live draft persistence for Lictory Spaces (tables `space_draft` and
// `space_draft_update`, packages/core/src/db/spaces-schema.ts; see
// docs/internals/spaces.md#draft-writes-a-narrow-exception-to-the-domain-write-rule).
//
// A live draft is a Yjs document stored as a compacted snapshot plus an
// update log that the writer compacts (`compactDraft`). Updates are written
// by one writer per draft that groups everything that arrives while the
// previous transaction is in flight (group commit), so a busy room costs one
// transaction per database round trip instead of one per keystroke.
import { createHash } from "node:crypto";
import { sql, type SQL } from "drizzle-orm";
import * as Y from "yjs";
import {
  authorize,
  type Database,
  type Tx,
} from "@lictory/core/domain/service";
import { DomainError } from "@lictory/core/domain/errors";
import { canEditDraft, type SpaceActor } from "@lictory/core/spaces/access";
import {
  documentToMarkdown,
  draftStateToDocument,
} from "@lictory/core/spaces/document";
import {
  DRAFT_UPDATE_BYTES,
  SAVE_REFUSALS,
  SPECIFICATION_SAVE_REFUSALS,
} from "@lictory/core/spaces/collaboration-protocol";
import { refreshDraftProjections } from "@lictory/core/spaces/projections";
import { refreshSpecificationDraftProjection } from "@lictory/core/domain/specification-drafts";
import {
  applyDraftParts,
  mergeDraftParts,
} from "@lictory/core/spaces/draft-parts";

export { applyDraftParts, mergeDraftParts };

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
function tablesOf(ref: DraftRef) {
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
// `authorize` (draft-access.test.ts holds them to the same answers).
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
  // organization scheduled for deletion (`authorize`).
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
            and od.delete_after is null) as member,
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

export const DRAFT_LIMITS = {
  // A single Yjs update (one message from one editor).
  updateBytes: DRAFT_UPDATE_BYTES,
  // One group-commit transaction.
  batchBytes: 4 * 1024 * 1024,
  // Waiting to be stored per draft; beyond it new changes are refused and the
  // client reconnects, so an outage cannot grow server memory without bound.
  pendingBytes: 8 * 1024 * 1024,
};

const unavailable = () => new DomainError("not_found", SAVE_REFUSALS.draftGone);

// The stored parts of a draft epoch (snapshot, then updates in order) and
// its last stored sequence. One statement reads the draft row and its log
// from the same snapshot, so it needs no transaction (opening a draft costs
// one round trip, not four).
async function draftParts(db: Database | Tx, ref: DraftRef) {
  const t = tablesOf(ref);
  const rows = await db.execute<{
    part: number;
    epoch: number | null;
    sequence: number | null;
    fenced_at: Date | null;
    data: Buffer | null;
  }>(
    sql`select 0 as part, epoch, sequence, fenced_at, snapshot as data, 0 as part_order
          from ${t.draft}
          where id = ${ref.draftId} and organization_id = ${ref.organizationId}
        union all
        select 1, null, null, null, u."update", u.sequence
          from ${t.update} u
          join ${t.draft} d
            on d.id = u.draft_id and d.organization_id = ${ref.organizationId}
          where u.draft_id = ${ref.draftId} and u.epoch = ${ref.epoch}
            and u.sequence > d.snapshot_sequence
        order by part, part_order`,
  );
  const [draft, ...updates] = rows;
  if (draft?.part !== 0 || draft.fenced_at || draft.epoch !== ref.epoch)
    throw unavailable();
  return {
    parts: [
      ...(draft.data ? [new Uint8Array(draft.data)] : []),
      ...updates.map((u) => new Uint8Array(u.data!)),
    ],
    sequence: draft.sequence!,
    log: {
      updates: updates.length,
      snapshotBytes: draft.data?.byteLength ?? 0,
    },
  };
}

// The complete current state of a draft epoch, merged into one update.
export async function loadDraft(db: Database, ref: DraftRef) {
  const { parts, sequence } = await draftParts(db, ref);
  return { state: mergeDraftParts(parts), sequence };
}

// Loads the current state of a draft epoch straight into `doc` (the
// collaboration service's room), without encoding it first, and returns the
// shape of its log for the draft's writer (`DraftWriter`'s `log`).
export async function loadDraftInto(db: Database, ref: DraftRef, doc: Y.Doc) {
  const { parts, sequence, log } = await draftParts(db, ref);
  applyDraftParts(doc, parts);
  return { sequence, log };
}

// The content of one epoch of a draft as it was last stored, including an
// epoch that a restore, merge or publishing change replaced: the epoch's
// seed (`space_draft_seed`) plus every update stored for it. This is how
// edits discarded by `restorePageCommit` with `discardDraftChanges` (or
// typed into a replaced epoch and stored before the replacement) are
// recovered, by support and operators or a future editor action. Needs the
// right to write the draft's line now (`canEditDraft`); others learn
// nothing about the draft. Nothing is written: recovering is reading, and
// putting text back is an ordinary edit of the current draft.
export async function recoverDraftEpoch(
  db: Database,
  actor: SpaceActor,
  draftId: string,
  epoch: number,
) {
  return db.transaction(
    async (tx) => {
      await authorize(tx, actor.userId, actor.organizationId);
      const rows = await tx.execute<{
        branch_id: string;
        epoch: number;
        snapshot: Buffer | null;
        snapshot_sequence: number;
      }>(
        sql`select branch_id, epoch, snapshot, snapshot_sequence from space_draft
              where id = ${draftId} and organization_id = ${actor.organizationId}`,
      );
      const draft = rows[0];
      if (!draft || !(await canEditDraft(tx, actor, draft.branch_id)))
        throw unavailable();
      if (!Number.isSafeInteger(epoch) || epoch < 1 || epoch > draft.epoch)
        throw new DomainError(
          "not_found",
          `This draft has no epoch ${epoch}; its current epoch is ${draft.epoch}.`,
        );
      const current = epoch === draft.epoch;
      const seed = current
        ? draft.snapshot
        : (
            await tx.execute<{ seed: Buffer }>(
              sql`select seed from space_draft_seed
                    where draft_id = ${draftId} and organization_id = ${actor.organizationId}
                      and epoch = ${epoch}`,
            )
          )[0]?.seed;
      if (!current && !seed)
        throw new DomainError(
          "not_found",
          `The start of epoch ${epoch} of this draft was not kept (it was replaced before seeds were stored), so its edits cannot be reconstructed.`,
        );
      const updates = await tx.execute<{ update: Buffer; sequence: number }>(
        sql`select "update", sequence from space_draft_update
              where draft_id = ${draftId} and organization_id = ${actor.organizationId}
                and epoch = ${epoch}
                and sequence > ${current ? draft.snapshot_sequence : 0}
              order by sequence`,
      );
      const parts = [
        ...(seed ? [new Uint8Array(seed)] : []),
        ...updates.map((u) => new Uint8Array(u.update)),
      ];
      const doc = new Y.Doc();
      try {
        applyDraftParts(doc, parts);
        const state = Y.encodeStateAsUpdate(doc);
        const content = draftStateToDocument(state);
        return {
          epoch,
          current,
          // The epoch's working title (empty when nobody changed it).
          title: doc.getText("title").toJSON(),
          content,
          markdown: documentToMarkdown(content),
          lastSequence: updates.at(-1)?.sequence ?? null,
        };
      } finally {
        doc.destroy();
      }
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}

// An author is a person in one signed-in session: signing out or revoking
// the session ends their right to write, even while they stay a member.
export type DraftAuthor = { userId: string; sessionId: string };
type Entry = DraftAuthor & { update: Uint8Array };

const authorKey = (author: DraftAuthor) =>
  `${author.userId}\u0000${author.sessionId}`;

// Session validity, membership, two-factor policy, scheduled deletion and
// space edit access, decided inside the caller's transaction.
async function authorMayWrite(
  tx: Tx,
  author: DraftAuthor,
  ref: DraftRef,
  canEdit: DraftAccess,
) {
  // Better Auth commits membership changes outside the organization lock;
  // the row lock serializes this write with a concurrent removal.
  const member = await tx.execute(
    sql`select 1 from member
          where organization_id = ${ref.organizationId} and user_id = ${author.userId}
          for share`,
  );
  if (!member.length || !(await hasSession(tx, author))) return false;
  const authorized = await authorize(
    tx,
    author.userId,
    ref.organizationId,
  ).then(
    () => true,
    () => false,
  );
  return authorized && (await canEdit(tx, author.userId, ref));
}

export async function hasSession(tx: Database | Tx, author: DraftAuthor) {
  const rows = await tx.execute(
    sql`select 1 from session
          where id = ${author.sessionId} and user_id = ${author.userId}
            and expires_at > now()`,
  );
  return rows.length > 0;
}

// Which authors of a batch may write the draft now, decided in the writer's
// transaction: one statement for all of them with an adapter's `many`,
// otherwise the adapter per author around the session and membership checks
// (test doubles).
async function deniedAuthors(
  tx: Tx,
  ref: DraftRef,
  authors: Map<string, DraftAuthor>,
  canEdit: DraftAccess,
) {
  const denied = new Set<string>();
  if (canEdit.many) {
    const keys = [...authors.keys()];
    const grants = await canEdit.many(
      tx,
      keys.map((key) => ({ author: authors.get(key)!, ref })),
      { lockMembers: true },
    );
    grants.forEach((grant, i) => {
      if (!(grant.session && grant.member && grant.edit)) denied.add(keys[i]!);
    });
    return denied;
  }
  for (const [key, author] of authors)
    if (!(await authorMayWrite(tx, author, ref, canEdit))) denied.add(key);
  return denied;
}

// Stores each author's merged update as the next sequence, in one
// statement: locks the draft row, checks the epoch, skips updates already
// stored (same digest) and moves the draft's sequence. Null when the draft
// is fenced, replaced or gone.
async function storeUpdates(
  tx: Tx,
  ref: DraftRef,
  rows: { authorId: string; digest: Buffer; update: Buffer }[],
) {
  const t = tablesOf(ref);
  // One parameter per value: postgres.js sends an array of buffers as one
  // bytea, not bytea[].
  const values = rows.length
    ? sql`values ${sql.join(
        rows.map(
          (r, i) =>
            sql`(${r.authorId}::text, ${r.digest}::bytea, ${r.update}::bytea, ${i + 1})`,
        ),
        sql`, `,
      )}`
    : sql`select null::text, null::bytea, null::bytea, 0 where false`;
  const [result] = await tx.execute<{
    found: boolean;
    sequence: number;
    committed_sequence: number;
    stored: number;
  }>(
    sql`with d as (
          select epoch, sequence, committed_sequence, fenced_at from ${t.draft}
           where id = ${ref.draftId} and organization_id = ${ref.organizationId}
           for update),
        ok as (select sequence, committed_sequence from d
                where fenced_at is null and epoch = ${ref.epoch}),
        candidate as (
          select c.author_id, c.digest, c.payload, c.i
            from (${values}) as c(author_id, digest, payload, i)
           where exists (select 1 from ok)
             and not exists (
               select 1 from ${t.update} u
                where u.draft_id = ${ref.draftId} and u.epoch = ${ref.epoch}
                  and u.digest = c.digest)),
        fresh as (
          select author_id, digest, payload,
                 (select sequence from ok) + row_number() over (order by i) as sequence
            from candidate),
        inserted as (
          insert into ${t.update}
            (organization_id, draft_id, epoch, sequence, author_id, digest, "update")
          select ${ref.organizationId}, ${ref.draftId}, ${ref.epoch}, sequence,
                 author_id, digest, payload
            from fresh
          returning sequence),
        moved as (
          update ${t.draft} set sequence = (select max(sequence) from inserted),
                 updated_at = now()
           where id = ${ref.draftId} and organization_id = ${ref.organizationId}
             and exists (select 1 from fresh))
        select exists (select 1 from ok) as found,
               coalesce((select sequence from ok), 0) as sequence,
               coalesce((select committed_sequence from ok), 0) as committed_sequence,
               (select count(*) from fresh)::int as stored`,
  );
  if (!result?.found) return null;
  return {
    before: Number(result.sequence),
    committed: Number(result.committed_sequence),
    stored: Number(result.stored),
  };
}

// Appends updates in one transaction. Updates of authors who lost access are
// refused, the others are stored. An update already stored (a retry after a
// commit whose acknowledgement was lost) is not stored twice: Yjs updates carry
// their client id and clock, so equal bytes are the same change.
export async function appendDraftUpdates(
  db: Database,
  ref: DraftRef,
  entries: Entry[],
  canEdit: DraftAccess,
) {
  const authors = new Map(entries.map((e) => [authorKey(e), e]));
  return db.transaction(async (tx) => {
    // Shared mode: waits for (and blocks) exclusive domain mutations of the
    // organization, never other drafts. Order: organization lock, member rows,
    // draft row. Never upgraded to exclusive in this transaction.
    await tx.execute(
      sql`select pg_advisory_xact_lock_shared(hashtextextended(${ref.organizationId}, 0))`,
    );
    const denied = await deniedAuthors(tx, ref, authors, canEdit);
    // One row per author: what an author sent in this batch is stored as one
    // merged update (a retried batch merges to the same bytes, so it is
    // still stored once).
    const byAuthor = new Map<string, Uint8Array[]>();
    for (const entry of entries) {
      if (denied.has(authorKey(entry))) continue;
      const updates = byAuthor.get(entry.userId) ?? [];
      updates.push(entry.update);
      byAuthor.set(entry.userId, updates);
    }
    const draft = await storeUpdates(
      tx,
      ref,
      [...byAuthor].map(([authorId, updates]) => {
        const update = mergeMany(updates);
        return {
          authorId,
          update: Buffer.from(update),
          digest: createHash("sha256").update(update).digest(),
        };
      }),
    );
    if (!draft) throw unavailable();
    const sequence = draft.before + draft.stored;
    // The first stored edit beyond the last commit: projections show
    // "uncommitted changes" from now on (`refreshDraftProjections`).
    const becameDirty =
      draft.before <= draft.committed && sequence > draft.committed;
    return { sequence, denied, becameDirty, stored: draft.stored };
  });
}

export const COMPACTION = {
  // Updates stored since the snapshot before the writer compacts the log
  // while the draft is being edited.
  updates: 1024,
  // When the last editor leaves, fewer are enough, as long as the log
  // outweighs rewriting the snapshot (an update row costs about 300 bytes).
  idleUpdates: 128,
  rowBytes: 300,
  // The newest updates are never folded: a commit whose cut is a moment
  // behind the head (someone kept typing while it was sent) still seals.
  keepRecent: 64,
  // At most this many updates are folded at once, bounding the pause of a
  // first compaction of a long log.
  maxFold: 16_384,
};

// Merges many updates of one author without the quadratic cost of one large
// `Y.mergeUpdates` call.
function mergeMany(updates: Uint8Array[]): Uint8Array {
  let level = updates;
  while (level.length > 1) {
    const next: Uint8Array[] = [];
    for (let i = 0; i < level.length; i += 32)
      next.push(
        level.length - i === 1
          ? level[i]!
          : Y.mergeUpdates(level.slice(i, i + 32)),
      );
    level = next;
  }
  return level[0]!;
}

// Compacts the update log of a draft epoch: the updates up to a fold point
// become part of the snapshot (the garbage-collected state, so deleted text
// is not kept), and in the log each author's folded updates are replaced by
// one update of theirs, stored at the sequence of their last one. Readers
// keep working unchanged:
// - loading reads the snapshot and the updates after `snapshot_sequence`;
// - sealing a cut at or after the fold point reads the same state, and the
//   authors since the last commit from the log (each author's merged update
//   sits after the last commit exactly when they wrote something since);
//   a cut before the fold point is refused ("compacted since you saw it");
// - an epoch replaced later is still its seed plus every update in the log
//   (`recoverDraftEpoch`).
// Runs in the writer's place (one writer per loaded draft), under the
// organization lock in shared mode and the draft row lock, like a write;
// does nothing for a fenced or replaced epoch. Returns how many updates it
// folded and the new snapshot's size, or null when it did nothing.
export async function compactDraft(
  db: Database,
  ref: DraftRef,
  options: { keepRecent?: number; minimum?: number } = {},
) {
  const keepRecent = options.keepRecent ?? COMPACTION.keepRecent;
  return db.transaction(async (tx) => {
    await tx.execute(
      sql`select pg_advisory_xact_lock_shared(hashtextextended(${ref.organizationId}, 0))`,
    );
    const t = tablesOf(ref);
    const [draft] = await tx.execute<{
      epoch: number;
      fenced_at: Date | null;
      snapshot: Buffer | null;
      snapshot_sequence: number;
    }>(
      sql`select epoch, fenced_at, snapshot, snapshot_sequence from ${t.draft}
            where id = ${ref.draftId} and organization_id = ${ref.organizationId}
            for update`,
    );
    if (!draft || draft.fenced_at || draft.epoch !== ref.epoch) return null;
    const rows = await tx.execute<{
      sequence: number;
      author_id: string;
      update: Buffer;
    }>(
      sql`select sequence, author_id, "update" from ${t.update}
            where draft_id = ${ref.draftId} and epoch = ${ref.epoch}
              and sequence > ${draft.snapshot_sequence}
            order by sequence
            limit ${COMPACTION.maxFold + keepRecent}`,
    );
    const fold = rows.slice(0, Math.max(0, rows.length - keepRecent));
    if (!fold.length || fold.length < (options.minimum ?? 1)) return null;
    const through = fold.at(-1)!.sequence;

    const doc = new Y.Doc();
    let snapshot: Buffer;
    try {
      applyDraftParts(doc, [
        ...(draft.snapshot ? [new Uint8Array(draft.snapshot)] : []),
        ...fold.map((r) => new Uint8Array(r.update)),
      ]);
      snapshot = Buffer.from(Y.encodeStateAsUpdate(doc));
    } finally {
      doc.destroy();
    }

    const byAuthor = new Map<string, typeof fold>();
    for (const row of fold) {
      const own = byAuthor.get(row.author_id);
      if (own) own.push(row);
      else byAuthor.set(row.author_id, [row]);
    }
    const squashed = [...byAuthor.entries()]
      .filter(([, own]) => own.length > 1)
      .map(([authorId, own]) => {
        const update = mergeMany(own.map((r) => new Uint8Array(r.update)));
        return {
          authorId,
          sequence: own.at(-1)!.sequence,
          update: Buffer.from(update),
          digest: createHash("sha256").update(update).digest(),
        };
      });
    for (const author of squashed) {
      await tx.execute(
        sql`delete from ${t.update}
              where draft_id = ${ref.draftId} and epoch = ${ref.epoch}
                and author_id = ${author.authorId}
                and sequence > ${draft.snapshot_sequence} and sequence <= ${through}`,
      );
      await tx.execute(
        sql`insert into ${t.update}
              (organization_id, draft_id, epoch, sequence, author_id, digest, "update")
              values (${ref.organizationId}, ${ref.draftId}, ${ref.epoch}, ${author.sequence},
                      ${author.authorId}, ${author.digest}, ${author.update})
              on conflict (draft_id, epoch, digest) do nothing`,
      );
    }
    await tx.execute(
      sql`update ${t.draft} set snapshot = ${snapshot}, snapshot_sequence = ${through}
            where id = ${ref.draftId} and organization_id = ${ref.organizationId}`,
    );
    return { folded: fold.length, snapshotBytes: snapshot.byteLength };
  });
}

// Updates submitted together (`submitAll`): each depends on the ones before
// it, so once one is refused or fails, the rest of the burst is refused too
// and never stored without it.
type Burst = { failed?: Error };
type Pending = Entry & {
  resolve: (sequence: number) => void;
  reject: (error: unknown) => void;
  burst: Burst;
};

// One writer per loaded draft epoch. `submit` resolves once the update is
// durably stored; the collaboration service applies and broadcasts it only
// then, so nobody sees, and no author is told "Saved" about, an edit the
// database does not hold.
export class DraftWriter {
  private pending: Pending[] = [];
  private pendingBytes = 0;
  private flushing: Promise<void> | null = null;
  // Updates stored after the snapshot (as loaded, plus what this writer
  // stored) and the snapshot's size: when to compact (`compactDraft`).
  private unfolded: number;
  private snapshotBytes: number;
  private compactAt: number = COMPACTION.updates;

  constructor(
    private readonly db: Database,
    readonly ref: DraftRef,
    private readonly canEdit: DraftAccess,
    // A database failure is retried with backoff for this long while the
    // edits stay unsaved (and invisible to peers); after that they are refused
    // and the client reconnects and offers them again. Short on purpose: the
    // client, not the server, holds unsaved work during an outage.
    private readonly retryForMs = 5_000,
    log: { updates: number; snapshotBytes: number } = {
      updates: 0,
      snapshotBytes: 0,
    },
  ) {
    this.unfolded = log.updates;
    this.snapshotBytes = log.snapshotBytes;
  }

  submit(author: DraftAuthor, update: Uint8Array): Promise<number> {
    return this.submitAll(author, [update])[0]!;
  }

  // Several updates of one author, in order, stored in the same transaction
  // (as far as DRAFT_LIMITS.batchBytes allows). Each settles on its own: one
  // refused update does not refuse the others.
  submitAll(author: DraftAuthor, updates: Uint8Array[]): Promise<number>[] {
    const burst: Burst = {};
    const saving = updates.map((update) => this.enqueue(author, update, burst));
    this.flushing ??= this.flush();
    return saving;
  }

  private enqueue(
    author: DraftAuthor,
    update: Uint8Array,
    burst: Burst,
  ): Promise<number> {
    const refused = burst.failed ?? this.refusalOf(update);
    if (refused) {
      burst.failed = refused;
      return Promise.reject(refused);
    }
    this.pendingBytes += update.byteLength;
    return new Promise((resolve, reject) => {
      this.pending.push({ ...author, update, resolve, reject, burst });
    });
  }

  private refusalOf(update: Uint8Array) {
    if (update.byteLength > DRAFT_LIMITS.updateBytes)
      return new DomainError("validation", SAVE_REFUSALS.tooLarge);
    // Never store what cannot be read back: a malformed update would make
    // the draft impossible to load.
    try {
      Y.decodeUpdate(update);
    } catch {
      return new DomainError("validation", SAVE_REFUSALS.unreadable);
    }
    if (this.pendingBytes + update.byteLength > DRAFT_LIMITS.pendingBytes)
      return new DomainError("unavailable", "Saving is behind; reconnecting.");
    return null;
  }

  // Settles one pending update as refused; the rest of its burst follows.
  private refuse(entry: Pending, error: unknown) {
    entry.burst.failed ??=
      error instanceof Error ? error : new Error(String(error));
    entry.reject(entry.burst.failed);
  }

  // Resolves when everything submitted so far is settled.
  async idle() {
    while (this.flushing) await this.flushing;
  }

  private async append(batch: Pending[]) {
    const deadline = Date.now() + this.retryForMs;
    for (let delay = 100; ; delay = Math.min(delay * 2, 2_000)) {
      try {
        return await appendDraftUpdates(this.db, this.ref, batch, this.canEdit);
      } catch (error) {
        // Access and availability decisions are final; only failures of the
        // database itself are worth retrying.
        if (error instanceof DomainError || Date.now() + delay > deadline)
          throw error;
        await new Promise((resolve) => setTimeout(resolve, delay));
      }
    }
  }

  // Compacts the log once the draft is no longer edited here (its room
  // closed), if the log is worth folding into the snapshot.
  async settle() {
    await this.idle();
    if (
      this.unfolded >= COMPACTION.idleUpdates &&
      this.unfolded * COMPACTION.rowBytes >= this.snapshotBytes
    )
      await this.compact();
  }

  // Compaction is housekeeping: a failure (a replaced epoch, a database
  // error) leaves the log as it is and is tried again after more edits.
  private async compact() {
    const result = await compactDraft(this.db, this.ref).catch(() => null);
    if (result) {
      this.unfolded -= result.folded;
      this.snapshotBytes = result.snapshotBytes;
    }
    this.compactAt = this.unfolded + COMPACTION.updates;
  }

  private async flush() {
    try {
      for (;;) {
        await this.store();
        if (this.unfolded < this.compactAt) break;
        await this.compact();
        if (!this.pending.length) break;
      }
    } finally {
      this.flushing = null;
    }
  }

  private async store() {
    while (this.pending.length) {
      // What is left of a burst whose earlier part failed is not stored.
      this.pending = this.pending.filter((entry) => {
        if (!entry.burst.failed) return true;
        this.pendingBytes -= entry.update.byteLength;
        entry.reject(entry.burst.failed);
        return false;
      });
      if (!this.pending.length) break;
      let bytes = 0;
      let count = 0;
      while (
        count < this.pending.length &&
        (count === 0 ||
          bytes + this.pending[count]!.update.byteLength <=
            DRAFT_LIMITS.batchBytes)
      )
        bytes += this.pending[count++]!.update.byteLength;
      const batch = this.pending.splice(0, count);
      try {
        const { sequence, denied, becameDirty, stored } =
          await this.append(batch);
        this.unfolded += stored;
        for (const entry of batch)
          if (denied.has(authorKey(entry)))
            this.refuse(
              entry,
              new DomainError(
                "forbidden",
                this.ref.kind === "specification"
                  ? SPECIFICATION_SAVE_REFUSALS.cannotEdit
                  : SAVE_REFUSALS.cannotEdit,
              ),
            );
          else entry.resolve(sequence);
        // After the authors were told "Saved": a failure here only delays
        // the flag until the next commit or projection rebuild, and the
        // merge gates read the draft itself.
        if (becameDirty)
          await (
            this.ref.kind === "specification"
              ? refreshSpecificationDraftProjection
              : refreshDraftProjections
          )(this.db, this.ref.organizationId, this.ref.draftId).catch(
            () => undefined,
          );
      } catch (error) {
        for (const entry of batch) this.refuse(entry, error);
      } finally {
        this.pendingBytes -= bytes;
      }
    }
  }
}
