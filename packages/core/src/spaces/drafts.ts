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
import { sql } from "drizzle-orm";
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
// draft-access.ts.
export type DraftAccess = (
  tx: Tx,
  userId: string,
  ref: DraftRef,
) => Promise<boolean>;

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

async function currentDraft(
  tx: Database | Tx,
  ref: DraftRef,
  forUpdate: boolean,
) {
  const t = tablesOf(ref);
  const rows = await tx.execute<{
    organization_id: string;
    epoch: number;
    sequence: number;
    committed_sequence: number;
    fenced_at: Date | null;
    snapshot: Buffer | null;
    snapshot_sequence: number;
  }>(
    forUpdate
      ? sql`select organization_id, epoch, sequence, committed_sequence, fenced_at, null::bytea as snapshot, snapshot_sequence
              from ${t.draft} where id = ${ref.draftId} and organization_id = ${ref.organizationId}
              for update`
      : sql`select organization_id, epoch, sequence, committed_sequence, fenced_at, snapshot, snapshot_sequence
              from ${t.draft} where id = ${ref.draftId} and organization_id = ${ref.organizationId}`,
  );
  const draft = rows[0];
  if (!draft || draft.fenced_at || draft.epoch !== ref.epoch)
    throw unavailable();
  return draft;
}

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
  return db.transaction(async (tx) => {
    // Shared mode: waits for (and blocks) exclusive domain mutations of the
    // organization, never other drafts. Order: organization lock, member rows,
    // draft row. Never upgraded to exclusive in this transaction.
    await tx.execute(
      sql`select pg_advisory_xact_lock_shared(hashtextextended(${ref.organizationId}, 0))`,
    );
    const denied = new Set<string>();
    const authors = new Map(entries.map((e) => [authorKey(e), e]));
    for (const [key, author] of authors)
      if (!(await authorMayWrite(tx, author, ref, canEdit))) denied.add(key);
    const draft = await currentDraft(tx, ref, true);
    const t = tablesOf(ref);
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
    let sequence = draft.sequence;
    for (const [authorId, updates] of byAuthor) {
      const update = mergeMany(updates);
      const digest = createHash("sha256").update(update).digest();
      const inserted = await tx.execute(
        sql`insert into ${t.update}
              (organization_id, draft_id, epoch, sequence, author_id, digest, "update")
              values (${ref.organizationId}, ${ref.draftId}, ${ref.epoch}, ${sequence + 1},
                      ${authorId}, ${digest}, ${Buffer.from(update)})
              on conflict (draft_id, epoch, digest) do nothing
              returning sequence`,
      );
      if (inserted.length) sequence += 1;
    }
    if (sequence !== draft.sequence)
      await tx.execute(
        sql`update ${t.draft} set sequence = ${sequence}, updated_at = now()
              where id = ${ref.draftId}`,
      );
    // The first stored edit beyond the last commit: projections show
    // "uncommitted changes" from now on (`refreshDraftProjections`).
    const becameDirty =
      draft.sequence <= draft.committed_sequence &&
      sequence > draft.committed_sequence;
    return { sequence, denied, becameDirty, stored: sequence - draft.sequence };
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

type Pending = Entry & {
  resolve: (sequence: number) => void;
  reject: (error: unknown) => void;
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
    const saving = updates.map((update) => this.enqueue(author, update));
    this.flushing ??= this.flush();
    return saving;
  }

  private enqueue(author: DraftAuthor, update: Uint8Array): Promise<number> {
    if (update.byteLength > DRAFT_LIMITS.updateBytes)
      return Promise.reject(
        new DomainError("validation", SAVE_REFUSALS.tooLarge),
      );
    // Never store what cannot be read back: a malformed update would make
    // the draft impossible to load.
    try {
      Y.decodeUpdate(update);
    } catch {
      return Promise.reject(
        new DomainError("validation", SAVE_REFUSALS.unreadable),
      );
    }
    if (this.pendingBytes + update.byteLength > DRAFT_LIMITS.pendingBytes)
      return Promise.reject(
        new DomainError("unavailable", "Saving is behind; reconnecting."),
      );
    this.pendingBytes += update.byteLength;
    return new Promise((resolve, reject) => {
      this.pending.push({ ...author, update, resolve, reject });
    });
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
            entry.reject(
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
        for (const entry of batch) entry.reject(error);
      } finally {
        this.pendingBytes -= bytes;
      }
    }
  }
}
