import { Hocuspocus, type onAuthenticatePayload } from "@hocuspocus/server";
import type { Database, Tx } from "@lictory/core/domain/service";
import { listenForSignals } from "@lictory/core/jobs/listener";
import { draftCollaboration } from "@lictory/core/spaces/collaboration";
import {
  canReadDraft,
  canWriteDraft,
  resolveDraftDocument,
} from "@lictory/core/spaces/draft-access";
import {
  canEditSpecificationDraft,
  readsDraftedItem,
  resolveSpecificationDraftDocument,
} from "@lictory/core/domain/specification-draft-access";
import { isSpecificationDraftName } from "@lictory/core/spaces/collaboration-protocol";
import type {
  DraftAccess,
  DraftAccessMany,
  DraftAuthor,
  DraftGrant,
  DraftRef,
} from "@lictory/core/spaces/drafts";
import {
  SPACES_ACCESS_CHANNEL,
  spacesAccessSignalSchema,
} from "@lictory/core/spaces/signals";
import { listenCollaboration } from "@lictory/core/spaces/transport";
import { describeError, type Log } from "@lictory/collaboration/log";
import { claimOwnership } from "@lictory/collaboration/owner";

// The collaboration service: Hocuspocus for live drafts of Lictory Spaces
// (docs/internals/spaces.md#synchronization-and-the-collaboration-service)
// and of specifications (docs/internals/specification-drafts.md).
// It authenticates every connection with the Better Auth session cookie of
// the WebSocket upgrade, stores each change before anyone sees it, and
// rechecks open connections when access changes (signals after commit) and
// every 30 seconds.

type SessionLookup = (
  headers: Headers,
) => Promise<{ session: { id: string; userId: string } } | null>;

// The person and session behind a connection: the Better Auth session cookie
// sent with the upgrade request (same origin, so the browser sends it).
// Never a token from the URL or the provider's token field, which browsers
// leave empty and which is ignored.
//
// One socket carries every draft a tab opens, each authenticated on its
// own, with the same upgrade request: the session is looked up once per
// socket. Whether it is still valid is checked again for every draft in the
// access transaction (and every stored batch), so a session ended later
// opens nothing more.
export function sessionAuthenticator(getSession: SessionLookup) {
  const sockets = new WeakMap<Headers, Promise<DraftAuthor | null>>();
  return ({
    requestHeaders,
  }: Pick<
    onAuthenticatePayload,
    "requestHeaders"
  >): Promise<DraftAuthor | null> => {
    let author = sockets.get(requestHeaders);
    if (!author) {
      author = requestHeaders.get("cookie")
        ? getSession(requestHeaders).then(
            (found) =>
              found
                ? { userId: found.session.userId, sessionId: found.session.id }
                : null,
            // A failed lookup is not an answer: the draft's open fails as
            // retryable (the socket is reset) and the next one asks again.
            (error: unknown) => {
              sockets.delete(requestHeaders);
              throw error;
            },
          )
        : Promise.resolve(null);
      sockets.set(requestHeaders, author);
    }
    return author;
  };
}

// Page drafts follow space access; specification drafts are opened only by
// the people who may write their line (disciplines, branch collaborators).
// `many` decides a set of requests of both kinds: one statement per kind.
const anyDraftGrants: DraftAccessMany = async (db, requests, options) => {
  const grants = new Array<DraftGrant>(requests.length);
  const kinds = [
    { many: canEditSpecificationDraft.many!, specification: true },
    { many: canWriteDraft.many!, specification: false },
  ];
  await Promise.all(
    kinds.map(async ({ many, specification }) => {
      const at = requests.flatMap((request, i) =>
        (request.ref.kind === "specification") === specification ? [i] : [],
      );
      const decided = await many(
        db,
        at.map((i) => requests[i]!),
        options,
      );
      at.forEach((i, j) => (grants[i] = decided[j]!));
    }),
  );
  return grants;
};
const readAnyDraft: DraftAccess = Object.assign(
  (tx: Tx, userId: string, ref: DraftRef) =>
    ref.kind === "specification"
      ? canEditSpecificationDraft(tx, userId, ref)
      : canReadDraft(tx, userId, ref),
  { many: anyDraftGrants },
);
const writeAnyDraft: DraftAccess = Object.assign(
  (tx: Tx, userId: string, ref: DraftRef) =>
    ref.kind === "specification"
      ? canEditSpecificationDraft(tx, userId, ref)
      : canWriteDraft(tx, userId, ref),
  { many: anyDraftGrants },
);

export type CollaborationOptions = {
  db: Database;
  // Direct (never pooled) connection for LISTEN and the owner lock.
  directUrl: string;
  port: number;
  host: string;
  // The platform's public origin; upgrades from any other Origin are refused.
  allowedOrigin: string | undefined;
  authenticate: (
    request: Pick<onAuthenticatePayload, "requestHeaders">,
  ) => Promise<DraftAuthor | null>;
  log: Log;
  // Called when the owner lock is lost while serving: stop at once.
  onOwnershipLost: (error: unknown) => void;
  ownerWaitMs?: number;
  revalidateEveryMs?: number;
};

export async function startCollaboration(options: CollaborationOptions) {
  const { log } = options;
  const ownership = await claimOwnership(options.directUrl, {
    waitMs: options.ownerWaitMs ?? 15_000,
    onWaiting: () =>
      log("warn", "collaboration.owner_waiting", {
        reason:
          "Another collaboration service holds the owner lock; waiting for it to stop.",
      }),
    onLost: (error) => {
      log("error", "collaboration.owner_lost", { ...describeError(error) });
      options.onOwnershipLost(error);
    },
  });

  const collaboration = draftCollaboration({
    db: options.db,
    authenticate: options.authenticate,
    resolve: (name) =>
      isSpecificationDraftName(name)
        ? resolveSpecificationDraftDocument(options.db, name)
        : resolveDraftDocument(options.db, name),
    canRead: readAnyDraft,
    canEdit: writeAnyDraft,
    // A page's draft is refused only to people who do not read the page.
    isKnown: async (userId, ref) =>
      ref.kind === "specification" && readsDraftedItem(options.db, userId, ref),
    revalidateEveryMs: options.revalidateEveryMs,
  });
  const hocuspocus = new Hocuspocus({
    quiet: true,
    extensions: [collaboration.extension],
  });

  const recheck = (work: Promise<void>, what: string) =>
    work.catch((error: unknown) =>
      log("warn", "collaboration.revalidate_failed", {
        what,
        ...describeError(error),
      }),
    );
  const listener = listenForSignals(options.directUrl, SPACES_ACCESS_CHANNEL, {
    onSignal(payload) {
      let signal;
      try {
        signal = spacesAccessSignalSchema.parse(JSON.parse(payload));
      } catch {
        return;
      }
      for (const userId of signal.userIds)
        void recheck(collaboration.revalidate(hocuspocus, userId), "user");
      if (signal.draftIds.length)
        void recheck(
          collaboration.revalidateDrafts(hocuspocus, signal.draftIds),
          "draft",
        );
    },
    onListening(reconnected) {
      log("info", "collaboration.listening", { reconnected });
      // Signals sent while the connection was down are gone.
      if (reconnected)
        void recheck(collaboration.revalidate(hocuspocus), "all");
    },
    onLost: (error) =>
      log("warn", "collaboration.listen_lost", { ...describeError(error) }),
  });

  let draining = false;
  const transport = await listenCollaboration({
    hocuspocus,
    port: options.port,
    host: options.host,
    allowedOrigin: options.allowedOrigin,
    ready: () => !draining,
  }).catch(async (error: unknown) => {
    await listener.close();
    await ownership.release();
    throw error;
  });

  return {
    port: transport.port,
    hocuspocus,
    listening: () => listener.listening(),
    connections: () => hocuspocus.getConnectionsCount(),
    // Graceful stop: refuse new connections, close open ones (clients keep
    // unsaved changes and resend them on reconnect), wait for pending saves
    // (bounded), then drop LISTEN and the owner lock.
    async stop() {
      draining = true;
      await transport.close();
      await listener.close();
      await ownership.release();
    },
  };
}
