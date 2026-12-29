import { jsonLog } from "@lictory/api/log";
import { timingSafeEqual } from "node:crypto";
import {
  ApplicationError,
  type AnyQuery,
  defineMutator,
  defineMutators,
  mustGetMutator,
  mustGetQuery,
} from "@rocicorp/zero";
import { handleMutateRequest, handleQueryRequest } from "@rocicorp/zero/server";
import { zeroDrizzle } from "@rocicorp/zero/server/adapters/drizzle";
import type { ZeroContext } from "@lictory/zero/context";
import { mutators } from "@lictory/zero/mutators";
import { queries } from "@lictory/zero/queries";
import { schema } from "@lictory/zero/schema";
import { toCapabilityError } from "@lictory/core/capabilities/errors";
import { mutationSchema } from "@lictory/core/contracts/protocol";
import {
  deleteMessageArgs,
  editMessageArgs,
  markReadArgs,
  reactArgs,
  sendMessageArgs,
  threadArgs,
} from "@lictory/core/channels/protocol";
import {
  deleteMessage,
  editMessage,
  markChannelRead,
  postMessage,
  reactToMessage,
  updateThreadParticipation,
} from "@lictory/core/channels/writer";
import { withoutHidden } from "@lictory/core/domain/named-ids";
import { env } from "@lictory/core/lib/env";
import {
  applyMutation,
  type Database,
  type MutationOutcome,
  type Tx,
} from "@lictory/core/domain/service";
import { partEntityTypes, type Part } from "@lictory/core/contracts/parts";
import { organizationsWithPartOff } from "@lictory/core/domain/parts";
import {
  heldOrganizations,
  twoFactorRequiredError,
} from "@lictory/core/domain/two-factor-policy";
import {
  deletionScheduledError,
  isOwnerRole,
  organizationsScheduledForDeletion,
} from "@lictory/core/domain/organization-access";

// Zero's custom query and mutate endpoints. zero-cache calls them with the
// browser's forwarded cookies; the host resolves the session and passes the
// verified user id. Domain errors become Zero application errors whose
// `details` follow the capability error shape, so the client can show the
// same messages as every other surface.

// The server context adds the host's post-commit hook to Zero's context.
type ServerContext = ZeroContext & {
  applied?: (outcome: MutationOutcome) => void;
};

// Postgres asks the client to retry these (serialization failure, deadlock).
const retryable = new Set(["40001", "40P01"]);
function isRetryable(error: unknown): boolean {
  for (
    let e = error;
    e && typeof e === "object";
    e = (e as { cause?: unknown }).cause
  )
    if (retryable.has(String((e as { code?: unknown }).code))) return true;
  return false;
}

function applicationError(error: unknown) {
  const normalized = toCapabilityError(error);
  if (normalized.category === "server")
    jsonLog("error", "zero.mutate.error", {
      error:
        error instanceof Error
          ? { name: error.name, message: error.message, stack: error.stack }
          : String(error),
    });
  return new ApplicationError(normalized.message, {
    details: normalized.toJSON(),
  });
}

// The shared mutators with `workspace.apply` replaced by the domain command,
// run inside Zero's transaction so domain writes, projections, the
// idempotency receipt and Zero's own bookkeeping commit together.
// The conversation writer's operations (Lictory Channels), run inside Zero's
// transaction with the verified user; refusals become application errors.
function channelMutator<A extends { organizationId: string }>(
  parse: (
    args: unknown,
  ) => { success: true; data: A } | { success: false; error: unknown },
  run: (tx: Tx, actor: { userId: string }, args: A) => Promise<unknown>,
) {
  return defineMutator(async ({ tx, args, ctx }) => {
    if (tx.location !== "server")
      throw new Error(
        "channels mutators on the server need a server transaction.",
      );
    tx.retryOn((error) => isRetryable(error));
    const parsed = parse(args);
    if (!parsed.success) throw applicationError(parsed.error);
    try {
      const { userID: userId } = ctx as ServerContext;
      const db = tx.dbTransaction.wrappedTransaction as Tx;
      const { input } = await withoutHidden(
        db,
        userId,
        parsed.data.organizationId,
        parsed.data,
      );
      await run(db, { userId }, input);
    } catch (error) {
      if (isRetryable(error)) throw error;
      throw applicationError(error);
    }
  });
}

export const serverMutators = defineMutators(mutators, {
  channels: {
    send: channelMutator(
      (a) => sendMessageArgs.safeParse(a),
      (tx, actor, a) => postMessage(tx, actor, a),
    ),
    edit: channelMutator(
      (a) => editMessageArgs.safeParse(a),
      (tx, actor, a) => editMessage(tx, actor, a),
    ),
    remove: channelMutator(
      (a) => deleteMessageArgs.safeParse(a),
      (tx, actor, a) => deleteMessage(tx, actor, a),
    ),
    react: channelMutator(
      (a) => reactArgs.safeParse(a),
      (tx, actor, a) => reactToMessage(tx, actor, a),
    ),
    markRead: channelMutator(
      (a) => markReadArgs.safeParse(a),
      (tx, actor, a) => markChannelRead(tx, actor, a),
    ),
    thread: channelMutator(
      (a) => threadArgs.safeParse(a),
      (tx, actor, a) => updateThreadParticipation(tx, actor, a),
    ),
  },
  workspace: {
    apply: defineMutator(async ({ tx, args, ctx }) => {
      if (tx.location !== "server")
        throw new Error(
          "workspace.apply on the server needs a server transaction.",
        );
      tx.retryOn((error) => isRetryable(error));
      const parsed = mutationSchema.safeParse(args);
      if (!parsed.success) throw applicationError(parsed.error);
      const context = ctx as ServerContext;
      try {
        const db = tx.dbTransaction.wrappedTransaction as Tx;
        const { input: command } = await withoutHidden(
          db,
          context.userID,
          parsed.data.organizationId,
          parsed.data.command,
        );
        await applyMutation(
          db,
          { userId: context.userID },
          { ...parsed.data, command },
          { applied: context.applied },
        );
      } catch (error) {
        if (isRetryable(error)) throw error;
        throw applicationError(error);
      }
    }),
  },
});

// Whether a `/query` body (`["transform", queries]`) names any query.
// Anything else, including a body Zero will refuse, runs no handler.
function asksForQueries(text: string) {
  try {
    const body = JSON.parse(text) as unknown;
    return Array.isArray(body) && Array.isArray(body[1]) && body[1].length > 0;
  } catch {
    return false;
  }
}

async function readOrganizationAccess(db: Database, userID: string) {
  const [held, locked, partial] = await Promise.all([
    heldOrganizations(db, userID),
    organizationsScheduledForDeletion(db, userID),
    organizationsWithPartOff(db, userID),
  ]);
  return {
    held: new Set(held.map((o) => o.id)),
    locked: new Map(locked.map((o) => [o.id, o])),
    partial: new Map(partial.map((o) => [o.id, o])),
  };
}

type QueryName = Exclude<keyof typeof queries, "~">;

// The part of Lictory each query's rows belong to (docs/internals/parts.md);
// null: both parts use them. A new query does not compile until it says.
const queryParts: Record<QueryName, Part | null> = {
  memberships: null,
  organization: null,
  workItem: null,
  workItemReadiness: "work",
  savedViews: "work",
  spaces: "work",
  page: "work",
  spacePullRequests: "work",
  workItemKnowledge: "work",
  pageWork: "work",
  spaceWork: "work",
  projectContext: "work",
  itemPageLinks: "work",
  myPagePullRequests: "work",
  pagePullRequestReviews: "work",
  mySpaceAccess: "work",
  channels: "work",
  myChannelMemberships: "work",
  directConversationMembers: "work",
  channelMembers: "work",
  channelMessages: "work",
  channelThread: "work",
  myChannelThreads: "work",
  channelMessagesById: "work",
  channelExternalLink: "work",
  channelMirrorFailures: "work",
  workItemConversations: "work",
  factory: "factory",
  factorySessions: "factory",
  workItemSessions: "factory",
  factorySession: "factory",
  factorySessionEvents: "factory",
  factorySessionMembers: "factory",
  codeHosts: "factory",
  codeList: "factory",
  codePullRequest: "factory",
  codePullRequests: "factory",
  codeWrites: "factory",
  workItemCode: "factory",
};

export function createZeroEndpoints(
  db: Database,
  options: {
    // Runs after a mutation committed (analytics); never inside it.
    onCommitted?: (outcome: MutationOutcome, request: Request) => void;
  } = {},
) {
  const dbProvider = zeroDrizzle(schema, db);
  // Domain rejections are expected outcomes, not server problems; Zero's
  // per-mutation warnings would otherwise log each one with a stack.
  const logLevel =
    (env("ZERO_SERVER_LOG_LEVEL") as
      "debug" | "info" | "warn" | "error" | undefined) ?? "error";
  return {
    async query(request: Request, userID: string) {
      // Organizations whose two-factor requirement this person does not
      // meet yet: their data is not synchronized until they enroll.
      // Organizations scheduled for deletion are locked for everyone; the
      // memberships query (no organization) still lists them, with the
      // date, so the app can say so. zero-cache's periodic auth
      // revalidation sends no queries: it costs only the session check.
      const text = await request.text();
      const access = asksForQueries(text)
        ? await readOrganizationAccess(db, userID)
        : undefined;
      return handleQueryRequest({
        handler: (name, args) => {
          const organizationId =
            args && typeof args === "object" && "organizationId" in args
              ? args.organizationId
              : undefined;
          if (typeof organizationId === "string") {
            if (!access) throw new Error("Organization access was not read.");
            if (access.held.has(organizationId))
              throw applicationError(twoFactorRequiredError());
            const scheduled = access.locked.get(organizationId);
            if (scheduled)
              throw applicationError(
                deletionScheduledError(
                  scheduled.name,
                  scheduled.deleteAfter,
                  isOwnerRole(scheduled.role),
                ),
              );
          }
          const query = mustGetQuery(queries, name);
          const ctx: ZeroContext = { userID };
          const result: AnyQuery = query.fn({ args, ctx });
          const part = queryParts[name as QueryName];
          const parts =
            typeof organizationId === "string"
              ? access?.partial.get(organizationId)
              : undefined;
          if (parts && (name === "organization" || name === "workItem"))
            return result.where(
              "type",
              "NOT IN",
              partEntityTypes[parts.work ? "factory" : "work"],
            );
          // No rows, not an error: a page still asking when the part goes
          // off shows nothing. zero-cache asks again on reconnect and at its
          // retransform interval, so open pages follow a change by themselves.
          return part && parts && !parts[part]
            ? result.where(({ or }) => or())
            : result;
        },
        schema,
        // The body was read above; Zero parses (and validates) it again.
        request: new Request(request, { body: text }),
        userID,
        logLevel,
      });
    },
    mutate(request: Request, userID: string) {
      return handleMutateRequest({
        dbProvider,
        userID,
        request,
        logLevel,
        handler: async (transact) => {
          let outcome: MutationOutcome | undefined;
          const ctx: ServerContext = {
            userID,
            // Retries re-run the mutator; the last run is the committed one.
            applied: (o) => {
              outcome = o;
            },
          };
          const response = await transact((tx, name, args) =>
            mustGetMutator(serverMutators, name).fn({ tx, args, ctx }),
          );
          if (outcome && !outcome.replayed && !("error" in response.result))
            try {
              options.onCommitted?.(outcome, request);
            } catch {
              // Observability cannot fail a committed mutation.
            }
          return response;
        },
      });
    },
  };
}

// zero-cache authenticates itself with `X-Api-Key` when
// ZERO_QUERY_API_KEY / ZERO_MUTATE_API_KEY are configured on both sides.
export function validApiKey(
  expected: string | undefined,
  given: string | null,
) {
  if (!expected) return true;
  if (!given) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(given);
  return a.length === b.length && timingSafeEqual(a, b);
}
