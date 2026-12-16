// The Hocuspocus side of live drafts (spike): authentication, loading,
// persist-before-apply and revocation. See docs/internals/spaces.md.
//
// Hocuspocus processes one connection's messages in order and awaits
// `beforeHandleMessage` before it applies a message, broadcasts it to other
// editors and acknowledges it to the sender (SyncStatus). Storing document
// changes in that hook therefore makes "Saved" truthful and guarantees peers
// only ever see stored edits. Throwing closes the connection; the client keeps
// its unsaved changes and offers them again when it reconnects.
import type {
  Connection,
  Extension,
  Hocuspocus,
  beforeHandleMessagePayload,
  connectedPayload,
  onAuthenticatePayload,
  onConfigurePayload,
  onLoadDocumentPayload,
  onStatelessPayload,
} from "@hocuspocus/server";
import { Forbidden, MessageTooBig, ResetConnection } from "@hocuspocus/common";
import * as decoding from "lib0/decoding";
import * as Y from "yjs";
import { DomainError } from "@lictory/core/domain/errors";
import { authorize, type Database } from "@lictory/core/domain/service";
import {
  DraftWriter,
  hasSession,
  loadDraftInto,
  openDraftEpochs,
  type DraftAccess,
  type DraftAuthor,
  type DraftRef,
} from "@lictory/core/spaces/drafts";
import {
  closeReasonsFor,
  DRAFT_SEQUENCE_REQUEST,
  SAVE_REFUSALS,
  draftStoredPayload,
} from "@lictory/core/spaces/collaboration-protocol";

export { CLOSE_REASONS } from "@lictory/core/spaces/collaboration-protocol";

export type CollaborationContext = DraftAuthor & { ref: DraftRef };
const contextOf = (connection: Connection) =>
  connection.context as CollaborationContext;

type Options = {
  db: Database;
  // The authenticated person and session, from the request (the Better Auth
  // session cookie in production). Never from the document name or a
  // client-supplied id.
  authenticate: (request: onAuthenticatePayload) => Promise<DraftAuthor | null>;
  // Document names are opaque; the server decides which draft epoch one means.
  resolve: (documentName: string) => Promise<DraftRef | null>;
  canRead: DraftAccess;
  // Must imply `canRead` for the same draft.
  canEdit: DraftAccess;
  // How long a database failure is retried before the connection is reset.
  retryForMs?: number;
  // Every open connection is rechecked this often, bounding how long a missed
  // access-change signal can leave a revoked reader connected.
  revalidateEveryMs?: number;
};

// Yjs sync protocol, as framed by Hocuspocus: document name, message type,
// sync step. Only SyncStep2 and Update carry document changes.
const MESSAGE_SYNC = 0;
const MESSAGE_SYNC_REPLY = 4;
const SYNC_STEP_2 = 1;
const SYNC_UPDATE = 2;

export function documentChange(message: Uint8Array) {
  const decoder = decoding.createDecoder(message);
  decoding.readVarString(decoder);
  const type = decoding.readVarUint(decoder);
  if (type !== MESSAGE_SYNC && type !== MESSAGE_SYNC_REPLY) return null;
  const step = decoding.readVarUint(decoder);
  if (step !== SYNC_STEP_2 && step !== SYNC_UPDATE) return null;
  return {
    kind: step === SYNC_STEP_2 ? ("step2" as const) : ("update" as const),
    update: decoding.readVarUint8Array(decoder),
  };
}

// The document updates waiting on a connection behind the message being
// handled, up to the first message that is not one (awareness and other
// documents' messages are passed over). Hocuspocus handles a connection's
// messages one at a time; its queue is an internal of Hocuspocus 4's
// Connection, and without it every update is simply stored on its own.
const QUEUED_UPDATES = 256;
function queuedUpdates(connection: Connection, documentName: string) {
  const queue = (connection as unknown as { messageQueue?: unknown })
    .messageQueue;
  const found: { message: Uint8Array; update: Uint8Array }[] = [];
  if (!Array.isArray(queue)) return found;
  for (const message of queue.slice(1, 1 + QUEUED_UPDATES)) {
    if (!(message instanceof Uint8Array)) break;
    let change: ReturnType<typeof documentChange>;
    try {
      const decoder = decoding.createDecoder(message);
      const key = decoding.readVarString(decoder);
      if (key.split("\0")[0] !== documentName) continue;
      change = documentChange(message);
    } catch {
      break;
    }
    if (!change) continue;
    if (change.kind !== "update") break;
    found.push({ message, update: change.update });
  }
  return found;
}

// Hocuspocus closes the connection with the `code` and `reason` of what a hook
// throws.
class Refusal extends Error {
  constructor(
    readonly code: number,
    readonly reason: string,
  ) {
    super(reason);
  }
}
const forbidden = (reason: string) => new Refusal(Forbidden.code, reason);

// How a refused save closes the connection. Only domain messages (short, no
// content) reach the client and the log; anything else (a database failure)
// becomes a reset, after which the client reconnects and offers its unsaved
// changes again. Close reasons are limited to 123 bytes.
function refusal(error: unknown) {
  if (error instanceof DomainError && error.category === "validation")
    return new Refusal(MessageTooBig.code, error.message);
  if (
    error instanceof DomainError &&
    (error.category === "forbidden" || error.category === "not_found")
  )
    return forbidden(error.message);
  return new Refusal(
    ResetConnection.code,
    "Changes not saved yet; reconnecting.",
  );
}

export function draftCollaboration(options: Options) {
  const writers = new Map<string, DraftWriter>();
  // Last stored sequence of each loaded document.
  const stored = new Map<string, number>();
  const remember = (documentName: string, sequence: number) => {
    stored.set(documentName, Math.max(stored.get(documentName) ?? 0, sequence));
    return stored.get(documentName)!;
  };

  // Updates stored ahead of their turn, by message (see beforeHandleMessage).
  const ahead = new WeakMap<Uint8Array, Promise<number>>();

  let timer: ReturnType<typeof setInterval> | undefined;

  // What one signed-in session may do with drafts, decided in one
  // transaction: null when the session ended, else for each draft null (no
  // access) or whether it may be edited. Editing a draft implies reading it
  // (`canEdit` implies `canRead`), so reading is checked only when editing
  // is refused or not asked for (a read-only connection is never promoted).
  const access = (
    author: DraftAuthor,
    wanted: readonly { ref: DraftRef; edit: boolean }[],
  ) =>
    options.db.transaction(async (tx) => {
      if (!(await hasSession(tx, author))) return null;
      const members = new Map<string, boolean>();
      const decisions: ({ edit: boolean } | null)[] = [];
      for (const { ref, edit } of wanted) {
        let member = members.get(ref.organizationId);
        if (member === undefined) {
          member = await authorize(tx, author.userId, ref.organizationId).then(
            () => true,
            () => false,
          );
          members.set(ref.organizationId, member);
        }
        if (!member) decisions.push(null);
        else if (edit && (await options.canEdit(tx, author.userId, ref)))
          decisions.push({ edit: true });
        else
          decisions.push(
            (await options.canRead(tx, author.userId, ref))
              ? { edit: false }
              : null,
          );
      }
      return decisions;
    });

  const extension: Extension = {
    async onConfigure({ instance }: onConfigurePayload) {
      // Direct connections change the document without passing through
      // beforeHandleMessage, so they would bypass storage. Nothing in Lictory
      // needs them; refuse them outright.
      instance.openDirectConnection = () =>
        Promise.reject(
          new Error(
            "Direct connections bypass draft storage and are disabled.",
          ),
        );
      timer = setInterval(() => {
        void revalidate(instance);
      }, options.revalidateEveryMs ?? 30_000);
      timer.unref?.();
    },

    async onAuthenticate(payload: onAuthenticatePayload) {
      const author = await options.authenticate(payload);
      if (!author)
        throw forbidden(closeReasonsFor(payload.documentName).signedOut);
      const ref = await options.resolve(payload.documentName);
      // Unknown, fenced and replaced drafts read the same, so the answer
      // says nothing about drafts the person cannot see.
      if (!ref) throw forbidden(closeReasonsFor(payload.documentName).replaced);
      const decided = await access(author, [{ ref, edit: true }]).catch(
        () => undefined,
      );
      if (decided === null)
        throw forbidden(closeReasonsFor(payload.documentName).signedOut);
      const allowed = decided?.[0];
      if (!allowed)
        throw forbidden(closeReasonsFor(payload.documentName).noAccess);
      payload.connectionConfig.readOnly = !allowed.edit;
      return { ...author, ref } satisfies CollaborationContext;
    },

    async onLoadDocument({
      document,
      documentName,
      context,
    }: onLoadDocumentPayload) {
      const { ref } = context as CollaborationContext;
      const { sequence, log } = await loadDraftInto(options.db, ref, document);
      remember(documentName, sequence);
      writers.set(
        documentName,
        new DraftWriter(
          options.db,
          ref,
          options.canEdit,
          options.retryForMs,
          log,
        ),
      );
      return document;
    },

    async beforeHandleMessage({
      connection,
      document,
      documentName,
      update: message,
    }: beforeHandleMessagePayload) {
      if (connection.readOnly) return;
      // Stored with an earlier message of this connection; if the connection
      // became read-only meanwhile, the update stays stored (it was allowed
      // in its transaction) and the client is told it was not applied.
      let saving = ahead.get(message);
      ahead.delete(message);
      if (!saving) {
        const change = documentChange(message);
        if (!change) return;
        // A reconnecting client's SyncStep2 usually repeats what is stored.
        if (
          change.kind === "step2" &&
          Y.snapshotContainsUpdate(Y.snapshot(document), change.update)
        )
          return;
        const writer = writers.get(documentName);
        if (!writer) throw forbidden(SAVE_REFUSALS.draftGone);
        const { userId, sessionId } = contextOf(connection);
        // The updates this connection sent behind this one (a burst of
        // keystrokes while this one was being stored) join its transaction.
        // Each is still applied, broadcast and acknowledged only in its own
        // turn, after it is stored.
        const behind =
          change.kind === "update"
            ? queuedUpdates(connection, documentName)
            : [];
        const [first, ...rest] = writer.submitAll({ userId, sessionId }, [
          change.update,
          ...behind.map((queued) => queued.update),
        ]);
        rest.forEach((later, i) => {
          later.catch(() => undefined);
          ahead.set(behind[i]!.message, later);
        });
        saving = first!;
      }
      const sequence = await saving.catch((error: unknown) => {
        const event = refusal(error);
        // Closing only this document would leave the client connected but
        // unsynced; resetting the socket makes it reconnect and resend.
        if (event.code === ResetConnection.code)
          connection.webSocket.close(event.code, event.reason);
        throw event;
      });
      // Updates stored together share a sequence: editors hear it once.
      if (sequence > (stored.get(documentName) ?? 0))
        document.broadcastStateless(
          draftStoredPayload(remember(documentName, sequence)),
        );
    },

    async connected({ connection, documentName }: connectedPayload) {
      const sequence = stored.get(documentName);
      if (sequence !== undefined)
        connection.sendStateless(draftStoredPayload(sequence));
    },

    async onStateless({
      connection,
      documentName,
      payload,
    }: onStatelessPayload) {
      let request: unknown;
      try {
        request = JSON.parse(payload);
      } catch {
        return;
      }
      const sequence = stored.get(documentName);
      if (
        (request as { type?: unknown } | null)?.type ===
          DRAFT_SEQUENCE_REQUEST &&
        sequence !== undefined
      )
        connection.sendStateless(draftStoredPayload(sequence));
    },

    // The room is gone: a new one for the same draft gets a writer of its
    // own, so this one leaves the maps at once, then finishes its saves and
    // compacts the log it wrote.
    async afterUnloadDocument({ documentName }) {
      const writer = writers.get(documentName);
      writers.delete(documentName);
      stored.delete(documentName);
      await writer?.settle();
    },

    async onDestroy() {
      clearInterval(timer);
      await Promise.all([...writers.values()].map((w) => w.idle()));
    },
  };

  // Rechecks open connections (all, or one person's) against current access:
  // closes rooms whose draft was fenced or replaced by a new epoch, closes
  // connections that lost read access or whose session ended, and makes
  // read-only those that lost edit access. Runs after access changes
  // (signalled) and periodically.
  //
  // It never promotes a read-only connection: Hocuspocus re-reads `readOnly`
  // after beforeHandleMessage, so promoting mid-message could apply an update
  // the hook skipped as read-only. A person who gains edit access reconnects.
  async function revalidate(instance: Hocuspocus, userId?: string) {
    const rooms = [...instance.documents.values()]
      .map((document) => ({
        document,
        connections: document
          .getConnections()
          .filter((c) => !userId || contextOf(c).userId === userId),
      }))
      .filter((room) => room.connections.length > 0);
    const current: Connection[] = [];
    const open = await openRooms(rooms.map((room) => room.connections[0]!));
    for (const { document, connections } of rooms) {
      if (open.has(connections[0]!)) {
        current.push(...connections);
        continue;
      }
      for (const connection of connections)
        connection.close(forbidden(closeReasonsFor(document.name).replaced));
    }
    // One check per signed-in session, for all of its connections.
    const sessions = new Map<string, Connection[]>();
    for (const connection of current) {
      const { userId, sessionId } = contextOf(connection);
      const key = `${userId}\u0000${sessionId}`;
      const group = sessions.get(key) ?? [];
      group.push(connection);
      sessions.set(key, group);
    }
    await Promise.all(
      [...sessions.values()].map(async (connections) => {
        const decided = await access(
          contextOf(connections[0]!),
          connections.map((c) => ({
            ref: contextOf(c).ref,
            edit: !c.readOnly,
          })),
        ).catch(() => null);
        connections.forEach((connection, i) => {
          const allowed = decided?.[i];
          if (!allowed)
            connection.close(
              forbidden(closeReasonsFor(connection.document.name).revoked),
            );
          else if (!allowed.edit) connection.readOnly = true;
        });
      }),
    );
  }

  // Closes the rooms of these drafts when their epoch is no longer the
  // current one (fenced, replaced, deleted). Signalled after commit.
  async function revalidateDrafts(
    instance: Hocuspocus,
    draftIds: readonly string[],
  ) {
    const wanted = new Set(draftIds);
    const rooms = [...instance.documents.values()]
      .map((document) => ({ document, first: document.getConnections()[0] }))
      .filter(
        (room): room is { document: typeof room.document; first: Connection } =>
          room.first !== undefined &&
          wanted.has(contextOf(room.first).ref.draftId),
      );
    const open = await openRooms(rooms.map((room) => room.first));
    for (const { document, first } of rooms) {
      if (open.has(first)) continue;
      for (const connection of document.getConnections())
        connection.close(forbidden(closeReasonsFor(document.name).replaced));
    }
  }

  // Of these rooms (by a connection of each), those whose draft epoch is
  // still the one their connections opened, in one query per kind of draft.
  // A database failure keeps every room (the next check decides); writes are
  // refused for an old epoch either way.
  async function openRooms(connections: Connection[]) {
    const open = await openDraftEpochs(
      options.db,
      connections.map((c) => contextOf(c).ref),
    ).catch(() => null);
    return new Set(
      connections.filter((c) => !open || open.has(contextOf(c).ref)),
    );
  }

  return { extension, revalidate, revalidateDrafts };
}
