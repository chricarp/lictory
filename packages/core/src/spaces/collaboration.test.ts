// Proves the live draft persistence contract against real PostgreSQL (the
// migrated Spaces tables) and a real Hocuspocus server.
// See docs/internals/spaces.md#draft-writes-a-narrow-exception-to-the-domain-write-rule.
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { after, before, test } from "node:test";
import {
  HocuspocusProvider,
  HocuspocusProviderWebsocket,
  WebSocketStatus,
} from "@hocuspocus/provider";
import WebSocket from "ws";
import { Hocuspocus } from "@hocuspocus/server";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import * as Y from "yjs";
import * as s from "@lictory/core/db/schema";
import { PROTOCOL } from "@lictory/core/contracts/protocol";
import { seedOrganization } from "@lictory/core/domain/organization";
import { executeMutation } from "@lictory/core/domain/service";
import { draftCollaboration } from "@lictory/core/spaces/collaboration";
import { ResetConnection } from "@hocuspocus/common";
import {
  CLOSE_REASONS,
  draftProviderOptions,
  SAVE_REFUSALS,
  saveRefusalOf,
  stopSendingDraft,
} from "@lictory/core/spaces/collaboration-protocol";
import {
  canReadDraft,
  canWriteDraft,
  draftDocumentName,
  resolveDraftDocument,
} from "@lictory/core/spaces/draft-access";
import { listenCollaboration } from "@lictory/core/spaces/transport";
import {
  documentToMarkdown,
  draftStateToDocument,
} from "@lictory/core/spaces/document";
import {
  appendDraftUpdates,
  COMPACTION,
  compactDraft,
  DRAFT_LIMITS,
  DraftWriter,
  loadDraft,
  recoverDraftEpoch,
  type DraftAccess,
  type DraftRef,
} from "@lictory/core/spaces/drafts";

const adminUrl =
  process.env.SCHEMA_TEST_DATABASE_URL ??
  "postgresql://lictory:lictory@localhost:5432/postgres";
const databaseName = `lictory_spaces_test_${crypto.randomUUID().replaceAll("-", "")}`;
const admin = postgres(adminUrl, { max: 1, onnotice: () => undefined });
const url = new URL(adminUrl);
url.pathname = `/${databaseName}`;
const client = postgres(url.toString(), { max: 12, onnotice: () => undefined });
const db = drizzle(client, { schema: s });
let created = false;

before(async () => {
  await admin`CREATE DATABASE ${admin(databaseName)}`;
  created = true;
  await migrate(db, { migrationsFolder: "drizzle" });
});
after(async () => {
  await client.end();
  if (created) await admin`DROP DATABASE ${admin(databaseName)}`;
  await admin.end();
});

async function organization() {
  const organizationId = crypto.randomUUID();
  const [alice, bob] = [crypto.randomUUID(), crypto.randomUUID()];
  await db
    .insert(s.user)
    .values(
      [alice, bob].map((id) => ({ id, name: id, email: `${id}@example.test` })),
    );
  await db.insert(s.organization).values({
    id: organizationId,
    name: "Workspace",
    slug: organizationId,
    createdAt: new Date(),
  });
  await db.insert(s.member).values(
    [alice, bob].map((userId) => ({
      id: crypto.randomUUID(),
      organizationId,
      userId,
      role: "member",
      createdAt: new Date(),
    })),
  );
  for (const userId of [alice, bob]) await signIn(userId);
  // An organization space (both edit) in Direct publishing: each page's
  // main line has a live draft.
  await seedOrganization(db, organizationId);
  const spaceId = crypto.randomUUID();
  await executeMutation(
    db,
    { userId: alice },
    {
      protocol: PROTOCOL,
      id: crypto.randomUUID(),
      organizationId,
      command: {
        type: "createSpace",
        spaceId,
        name: "Handbook",
        slug: "handbook",
      },
    },
  );
  spaces.set(organizationId, { spaceId, creator: alice });
  return { organizationId, alice, bob };
}
const spaces = new Map<string, { spaceId: string; creator: string }>();

// One Better Auth session per person; the provider sends its token.
const sessions = new Map<string, { sessionId: string; token: string }>();
async function signIn(userId: string) {
  const session = {
    sessionId: crypto.randomUUID(),
    token: crypto.randomUUID(),
  };
  await db.insert(s.session).values({
    id: session.sessionId,
    token: session.token,
    userId,
    expiresAt: new Date(Date.now() + 3_600_000),
    updatedAt: new Date(),
  });
  sessions.set(userId, session);
}
const author = (userId: string) => ({
  userId,
  sessionId: sessions.get(userId)!.sessionId,
});

// A new page's main draft, created through the domain command.
async function draft(organizationId: string): Promise<DraftRef> {
  const { spaceId, creator } = spaces.get(organizationId)!;
  const result = await executeMutation(
    db,
    { userId: creator },
    {
      protocol: PROTOCOL,
      id: crypto.randomUUID(),
      organizationId,
      command: {
        type: "createPage",
        spaceId,
        pageId: crypto.randomUUID(),
        title: "Retries",
      },
    },
  );
  const draftId = result.summary?.draftId;
  assert.equal(typeof draftId, "string");
  return { organizationId, draftId: draftId as string, epoch: 1 };
}

const documentName = draftDocumentName;

// Access is a test double here (draft-access.ts adapts the real checks, see
// spaces.test.ts): everyone may read; people in `readOnly` may not edit;
// writes can be slowed to observe ordering.
const writes: {
  delayMs: number;
  checks: number;
  // Runs after a check decided, before its answer is used.
  afterCheck?: (check: number) => Promise<void>;
} = { delayMs: 0, checks: 0 };
const readOnly = new Set<string>();
const canRead: DraftAccess = async () => true;
const canEdit: DraftAccess = async (_, userId) => {
  const check = (writes.checks += 1);
  if (writes.delayMs) await new Promise((r) => setTimeout(r, writes.delayMs));
  const allowed = !readOnly.has(userId);
  await writes.afterCheck?.(check);
  return allowed;
};
// A real database failure for draft writes only: a NOT VALID check constraint
// rejects every new row.
const failWrites = (fail: boolean) =>
  db.execute(
    fail
      ? sql`alter table space_draft_update add constraint test_fail_writes check (false) not valid`
      : sql`alter table space_draft_update drop constraint if exists test_fail_writes`,
  );

// `production`: the real checks (draft-access.ts) instead of the doubles.
// `resolveFails`: how many document resolutions fail like a database error.
const failures = { resolve: 0 };
const collaboration = (
  retryForMs: number,
  revalidateEveryMs: number,
  production = false,
) =>
  draftCollaboration({
    retryForMs,
    revalidateEveryMs,
    db,
    // The token names a session; production reads the Better Auth session
    // cookie instead.
    authenticate: async ({ token }) => {
      const [session] = await db
        .select({ id: s.session.id, userId: s.session.userId })
        .from(s.session)
        .where(sql`${s.session.token} = ${token}`);
      return session ? { userId: session.userId, sessionId: session.id } : null;
    },
    resolve: (name) => {
      if (failures.resolve > 0) {
        failures.resolve -= 1;
        return Promise.reject(new Error("connection terminated unexpectedly"));
      }
      return resolveDraftDocument(db, name);
    },
    canRead: production ? canReadDraft : canRead,
    canEdit: production ? canWriteDraft : canEdit,
  });

async function server(
  port = 0,
  { retryForMs = 10_000, revalidateEveryMs = 30_000, production = false } = {},
) {
  const extension = collaboration(retryForMs, revalidateEveryMs, production);
  const hocuspocus = new Hocuspocus({
    quiet: true,
    extensions: [extension.extension],
  });
  const transport = await listenCollaboration({
    hocuspocus,
    port,
    host: "127.0.0.1",
  });
  return {
    hocuspocus,
    revalidate: () => extension.revalidate(hocuspocus),
    port: transport.port,
    destroy: () => transport.close(),
  };
}
type Instance = Awaited<ReturnType<typeof server>>;

function connect(instance: Instance, ref: DraftRef, userId: string) {
  const document = new Y.Doc();
  const provider = new HocuspocusProvider({
    url: `ws://127.0.0.1:${instance.port}`,
    name: documentName(ref),
    token: sessions.get(userId)!.token,
    document,
  });
  const closes: number[] = [];
  const reasons: string[] = [];
  provider.on(
    "close",
    ({ event }: { event: { code: number; reason: string } }) => {
      closes.push(event.code);
      reasons.push(event.reason);
    },
  );
  return {
    provider,
    document,
    text: document.getText("body"),
    closes,
    reasons,
  };
}

async function until(check: () => boolean | Promise<boolean>, ms = 5000) {
  const deadline = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error("Timed out waiting");
    await new Promise((r) => setTimeout(r, 10));
  }
}

async function stored(ref: DraftRef) {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, (await loadDraft(db, ref)).state);
  return doc.getText("body").toJSON();
}

void test("edits are stored before peers see them, and Saved means stored", async () => {
  const { organizationId, alice, bob } = await organization();
  const ref = await draft(organizationId);
  const instance = await server();
  const a = connect(instance, ref, alice);
  const b = connect(instance, ref, bob);
  try {
    await until(() => a.provider.synced && b.provider.synced);
    writes.delayMs = 300;
    a.text.insert(0, "Retries reuse the transaction ID.");
    await new Promise((r) => setTimeout(r, 150));
    // Mid-write: not stored, not acknowledged, not visible to Bob.
    assert.equal(a.provider.hasUnsyncedChanges, true);
    assert.equal(b.text.toJSON(), "");
    assert.equal(await stored(ref), "");
    await until(() => !a.provider.hasUnsyncedChanges);
    // "Saved": the database already holds it.
    assert.equal(await stored(ref), "Retries reuse the transaction ID.");
    await until(() => b.text.toJSON() === "Retries reuse the transaction ID.");
  } finally {
    writes.delayMs = 0;
    a.provider.destroy();
    b.provider.destroy();
    await instance.destroy();
  }
});

void test("a burst of keystrokes is stored in one transaction, each still before peers see it", async () => {
  const { organizationId, alice, bob } = await organization();
  const ref = await draft(organizationId);
  const instance = await server();
  const a = connect(instance, ref, alice);
  const b = connect(instance, ref, bob);
  try {
    await until(() => a.provider.synced && b.provider.synced);
    writes.delayMs = 200;
    writes.checks = 0;
    // Twenty keystrokes, twenty update messages, while the first is stored.
    for (const letter of "Retries reuse the ID")
      a.text.insert(a.text.length, letter);
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(a.provider.hasUnsyncedChanges, true);
    assert.equal(b.text.toJSON(), "");
    assert.equal(await stored(ref), "");
    await until(() => !a.provider.hasUnsyncedChanges);
    assert.equal(await stored(ref), "Retries reuse the ID");
    await until(() => b.text.toJSON() === "Retries reuse the ID");
    // One write transaction (one access check) for the first keystroke and
    // one for the nineteen that queued behind it, instead of twenty.
    assert.ok(writes.checks <= 2, `${writes.checks} write transactions`);
    // And one log row per author and transaction.
    assert.ok((await logOf(ref)).length <= 2);
  } finally {
    writes.delayMs = 0;
    a.provider.destroy();
    b.provider.destroy();
    await instance.destroy();
  }
});

void test("updates stored with a burst reach the room even if the connection turned read-only before their turn", async () => {
  const { organizationId, alice, bob } = await organization();
  const ref = await draft(organizationId);
  const instance = await server();
  const a = connect(instance, ref, alice);
  const b = connect(instance, ref, bob);
  try {
    await until(() => a.provider.synced && b.provider.synced);
    writes.delayMs = 200;
    writes.checks = 0;
    // The second transaction (the keystrokes queued behind the first) is
    // allowed, then Alice loses edit access before it commits.
    writes.afterCheck = async (check) => {
      if (check !== 2) return;
      readOnly.add(alice);
      await instance.revalidate();
    };
    for (const letter of "Retries reuse the ID")
      a.text.insert(a.text.length, letter);
    await until(async () => (await stored(ref)) === "Retries reuse the ID");
    // What the database holds is what the room shows.
    await until(() => b.text.toJSON() === "Retries reuse the ID");
    const late = connect(instance, ref, bob);
    try {
      await until(() => late.provider.synced);
      assert.equal(late.text.toJSON(), "Retries reuse the ID");
    } finally {
      late.provider.destroy();
    }
  } finally {
    writes.delayMs = 0;
    writes.afterCheck = undefined;
    readOnly.delete(alice);
    a.provider.destroy();
    b.provider.destroy();
    await instance.destroy();
  }
});

void test("a burst is stored up to its first refused or failed update, never past it", async () => {
  const { organizationId, alice } = await organization();
  const ref = await draft(organizationId);
  // A text update of `bytes` bytes, each continuing the one before.
  const doc = new Y.Doc();
  const next = (chars: number) => {
    const before = Y.encodeStateVector(doc);
    doc.getText("body").insert(doc.getText("body").length, "x".repeat(chars));
    return Y.encodeStateAsUpdate(doc, before);
  };
  // Refused at the door: too large, then a small change that depends on it.
  const writer = new DraftWriter(db, ref, async () => true);
  const [tooLarge, after] = writer.submitAll(author(alice), [
    next(DRAFT_LIMITS.updateBytes + 1),
    next(1),
  ]);
  await assert.rejects(tooLarge!, /too large/);
  await assert.rejects(after!, /too large/);
  assert.equal((await logOf(ref)).length, 0);
  // Over 4 MB, so two transactions; the first fails, the second must not
  // store what depends on it.
  let calls = 0;
  const failing = new DraftWriter(
    db,
    ref,
    async () => {
      calls += 1;
      if (calls === 1) throw new Error("connection terminated unexpectedly");
      return true;
    },
    0,
  );
  const burst = Array.from({ length: 11 }, () => next(400_000));
  const results = await Promise.allSettled(
    failing.submitAll(author(alice), burst),
  );
  assert.deepEqual(
    results.map((r) => r.status),
    burst.map(() => "rejected"),
  );
  assert.equal(calls, 1);
  assert.equal((await logOf(ref)).length, 0);
});

void test("a database outage keeps edits unsaved and private until they are stored", async () => {
  const { organizationId, alice, bob } = await organization();
  const ref = await draft(organizationId);
  const instance = await server();
  const a = connect(instance, ref, alice);
  const b = connect(instance, ref, bob);
  try {
    await until(() => a.provider.synced && b.provider.synced);
    await failWrites(true);
    a.text.insert(0, "Timeout after 30 seconds.");
    await new Promise((r) => setTimeout(r, 500));
    assert.equal(a.provider.hasUnsyncedChanges, true);
    assert.equal(b.text.toJSON(), "");
    assert.equal(await stored(ref), "");
    await failWrites(false);
    await until(() => !a.provider.hasUnsyncedChanges);
    assert.equal(await stored(ref), "Timeout after 30 seconds.");
    await until(() => b.text.toJSON() === "Timeout after 30 seconds.");
    assert.deepEqual(a.closes, []);
  } finally {
    await failWrites(false);
    a.provider.destroy();
    b.provider.destroy();
    await instance.destroy();
  }
});

void test("a long outage resets the connection and the edits are saved after reconnecting", async () => {
  const { organizationId, alice, bob } = await organization();
  const ref = await draft(organizationId);
  const instance = await server(0, { retryForMs: 300 });
  const a = connect(instance, ref, alice);
  const b = connect(instance, ref, bob);
  try {
    await until(() => a.provider.synced && b.provider.synced);
    await failWrites(true);
    a.text.insert(0, "Cancellation after settlement is unsupported.");
    await until(() => a.closes.length > 0);
    // A reset, retried by reconnecting: never shown as a failed save.
    assert.equal(
      a.reasons.some((r) => saveRefusalOf(r) !== null),
      false,
    );
    assert.equal(b.text.toJSON(), "");
    await failWrites(false);
    await until(
      async () =>
        (await stored(ref)) === "Cancellation after settlement is unsupported.",
    );
    await until(
      () => b.text.toJSON() === "Cancellation after settlement is unsupported.",
    );
  } finally {
    await failWrites(false);
    a.provider.destroy();
    b.provider.destroy();
    await instance.destroy();
  }
});

void test("a refused change closes only its draft with a reason the editor recognises; a new session on the same socket stores truthfully", async () => {
  const { organizationId, alice, bob } = await organization();
  const ref = await draft(organizationId);
  const other = await draft(organizationId);
  const instance = await server();
  // One socket for Alice's sessions, as in the browser.
  const socket = new HocuspocusProviderWebsocket({
    url: `ws://127.0.0.1:${instance.port}`,
  });
  const session = (draftRef = ref) => {
    const document = new Y.Doc();
    const provider = new HocuspocusProvider({
      websocketProvider: socket,
      name: documentName(draftRef),
      ...draftProviderOptions,
      token: sessions.get(alice)!.token,
      document,
    });
    const reasons: string[] = [];
    provider.on("close", ({ event }: { event: { reason: string } }) =>
      reasons.push(event.reason),
    );
    provider.attach();
    return { provider, document, text: document.getText("body"), reasons };
  };
  const a = session();
  const b = connect(instance, ref, bob);
  const elsewhere = session(other);
  try {
    await until(
      () => a.provider.synced && b.provider.synced && elsewhere.provider.synced,
    );
    // Over the update limit, under the frame limit: the service refuses it.
    a.text.insert(0, "x".repeat(600 * 1024));
    await until(() => a.reasons.length > 0);
    assert.deepEqual(a.reasons, [SAVE_REFUSALS.tooLarge]);
    assert.equal(saveRefusalOf(a.reasons[0]), SAVE_REFUSALS.tooLarge);
    // Only the draft was closed: the socket stays open, the edit unsaved,
    // and nobody sees the refused text.
    assert.equal(socket.status, WebSocketStatus.Connected);
    assert.equal(a.provider.hasUnsyncedChanges, true);
    assert.equal(await stored(ref), "");
    assert.equal(b.text.toJSON(), "");
    // A change already on its way when the refusal arrived reaches the
    // service after it closed the draft, and is queued there. (Under a client
    // id of its own, so the service could apply it without the refused one.)
    a.document.clientID += 1;
    a.document.getText("late").insert(0, "Sent before the refusal arrived.");
    // Delivered: the service stored a later frame of the same socket (it
    // queues a frame for a closed draft as it receives it).
    elsewhere.text.insert(0, "Later on the same socket.");
    await until(() => !elsewhere.provider.hasUnsyncedChanges);
    assert.equal(await stored(other), "Later on the same socket.");
    // As DraftSession on a refusal.
    stopSendingDraft(a.provider);
    a.text.insert(0, "Typed after the refusal. ");
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(await stored(ref), "");
    a.provider.destroy();
    // Reopening: a new session for the same draft on the same socket syncs,
    // stays open, and its Saved means stored.
    const reopened = session();
    await until(() => reopened.provider.synced);
    reopened.text.insert(0, "Retries reuse the transaction ID.");
    await until(() => !reopened.provider.hasUnsyncedChanges);
    assert.equal(await stored(ref), "Retries reuse the transaction ID.");
    await until(() => b.text.toJSON() === "Retries reuse the transaction ID.");
    reopened.text.insert(0, "Yes. ");
    await until(() => !reopened.provider.hasUnsyncedChanges);
    assert.equal(await stored(ref), "Yes. Retries reuse the transaction ID.");
    assert.deepEqual(reopened.reasons, []);
    // The earlier session's queued change was never applied to (or
    // acknowledged to) the new one, so its Saved counted only its own edits.
    const state = new Y.Doc();
    Y.applyUpdate(state, (await loadDraft(db, ref)).state);
    assert.equal(state.getText("late").toJSON(), "");
    reopened.provider.destroy();
  } finally {
    a.provider.destroy();
    b.provider.destroy();
    elsewhere.provider.destroy();
    socket.destroy();
    await instance.destroy();
  }
});

void test("a removed member can no longer write or read", async () => {
  const { organizationId, alice, bob } = await organization();
  const ref = await draft(organizationId);
  const instance = await server(0, { revalidateEveryMs: 200 });
  const a = connect(instance, ref, alice);
  const b = connect(instance, ref, bob);
  try {
    await until(() => a.provider.synced && b.provider.synced);
    a.text.insert(0, "Shared. ");
    await until(() => b.text.toJSON() === "Shared. ");
    await db.execute(
      sql`delete from member where organization_id = ${organizationId} and user_id = ${alice}`,
    );
    a.text.insert(a.text.length, "Written after removal.");
    await until(() => a.closes.length > 0);
    assert.equal(await stored(ref), "Shared. ");
    assert.equal(b.text.toJSON(), "Shared. ");
    // Bob only reads; periodic revalidation closes his connection without
    // any signal.
    await db.execute(
      sql`delete from member where organization_id = ${organizationId} and user_id = ${bob}`,
    );
    await until(() => b.closes.length > 0);
  } finally {
    a.provider.destroy();
    b.provider.destroy();
    await instance.destroy();
  }
});

void test("with the production checks, a removed member can no longer write or read", async () => {
  const { organizationId, alice, bob } = await organization();
  const ref = await draft(organizationId);
  const instance = await server(0, {
    revalidateEveryMs: 200,
    production: true,
  });
  const a = connect(instance, ref, alice);
  const b = connect(instance, ref, bob);
  try {
    await until(() => a.provider.synced && b.provider.synced);
    a.text.insert(0, "Shared. ");
    await until(() => b.text.toJSON() === "Shared. ");
    await db.execute(
      sql`delete from member where organization_id = ${organizationId} and user_id = ${alice}`,
    );
    a.text.insert(a.text.length, "Written after removal.");
    await until(() => a.closes.length > 0);
    assert.equal(await stored(ref), "Shared. ");
    assert.equal(b.text.toJSON(), "Shared. ");
    await db.execute(
      sql`delete from member where organization_id = ${organizationId} and user_id = ${bob}`,
    );
    await until(() => b.closes.length > 0);
    assert.ok(b.reasons.includes(CLOSE_REASONS.revoked));
  } finally {
    a.provider.destroy();
    b.provider.destroy();
    await instance.destroy();
  }
});

void test("one access statement authorizes every author of a stored batch, in its transaction", async () => {
  const { organizationId, alice, bob } = await organization();
  const ref = await draft(organizationId);
  let statements = 0;
  const counted = Object.assign(
    (...args: Parameters<typeof canWriteDraft>) => canWriteDraft(...args),
    {
      many: ((...args) => {
        statements += 1;
        return canWriteDraft.many!(...args);
      }) satisfies typeof canWriteDraft.many,
    },
  );
  const change = (text: string) => {
    const doc = new Y.Doc();
    doc.getText("body").insert(0, text);
    return Y.encodeStateAsUpdate(doc);
  };
  const both = await appendDraftUpdates(
    db,
    ref,
    [
      { ...author(alice), update: change("A") },
      { ...author(bob), update: change("B") },
      { ...author(alice), update: change("C") },
    ],
    counted,
  );
  assert.equal(statements, 1);
  assert.equal(both.denied.size, 0);
  assert.equal(both.stored, 2);
  // Removed between batches: the next batch refuses only her changes.
  const e = change("E");
  await db.execute(
    sql`delete from member where organization_id = ${organizationId} and user_id = ${alice}`,
  );
  const next = await appendDraftUpdates(
    db,
    ref,
    [
      { ...author(alice), update: change("D") },
      { ...author(bob), update: e },
    ],
    counted,
  );
  assert.equal(statements, 2);
  assert.deepEqual(
    [...next.denied],
    [`${alice}\u0000${author(alice).sessionId}`],
  );
  assert.equal(next.stored, 1);
  assert.equal(next.sequence, both.sequence + 1);
  // A retried batch is stored once.
  const again = await appendDraftUpdates(
    db,
    ref,
    [{ ...author(bob), update: e }],
    counted,
  );
  assert.equal(again.stored, 0);
  assert.equal(again.sequence, next.sequence);
});

void test("a database failure while opening a draft reconnects the editor instead of refusing it", async () => {
  const { organizationId, alice } = await organization();
  const ref = await draft(organizationId);
  const instance = await server(0, { production: true });
  const failed: string[] = [];
  failures.resolve = 1;
  const a = connect(instance, ref, alice);
  a.provider.on("authenticationFailed", ({ reason }: { reason: string }) =>
    failed.push(reason),
  );
  try {
    // The socket is reset; the provider reconnects and opens the draft.
    await until(() => a.provider.synced, 15_000);
    assert.equal(failures.resolve, 0);
    assert.ok(a.closes.includes(ResetConnection.code), String(a.closes));
    // Never a refusal, which the editor would show as "no access".
    assert.deepEqual(failed, []);
    a.text.insert(0, "Saved after the retry.");
    await until(async () => (await stored(ref)) === "Saved after the retry.");
  } finally {
    failures.resolve = 0;
    a.provider.destroy();
    await instance.destroy();
  }
});

void test("edits made while the service restarts are saved when it returns", async () => {
  const { organizationId, alice, bob } = await organization();
  const ref = await draft(organizationId);
  let instance = await server();
  const port = instance.port;
  const a = connect(instance, ref, alice);
  try {
    await until(() => a.provider.synced);
    a.text.insert(0, "Before restart. ");
    await until(() => !a.provider.hasUnsyncedChanges);
    await instance.destroy();
    a.text.insert(a.text.length, "While offline.");
    instance = await server(port);
    await until(
      async () => (await stored(ref)) === "Before restart. While offline.",
    );
    const b = connect(instance, ref, bob);
    await until(() => b.text.toJSON() === "Before restart. While offline.");
    b.provider.destroy();
  } finally {
    a.provider.destroy();
    await instance.destroy();
  }
});

void test("writes for a replaced epoch are refused", async () => {
  const { organizationId, alice } = await organization();
  const ref = await draft(organizationId);
  const instance = await server();
  const a = connect(instance, ref, alice);
  try {
    await until(() => a.provider.synced);
    await db.execute(
      sql`update space_draft set epoch = 2 where id = ${ref.draftId}`,
    );
    a.text.insert(0, "Late edit.");
    await until(() => a.closes.length > 0);
    const rows = await db.execute(
      sql`select 1 from space_draft_update where draft_id = ${ref.draftId}`,
    );
    assert.equal(rows.length, 0);
  } finally {
    a.provider.destroy();
    await instance.destroy();
  }
});

void test("revalidation closes rooms of replaced and fenced drafts and keeps the others", async () => {
  const { organizationId, alice } = await organization();
  const [kept, replaced, fenced] = [
    await draft(organizationId),
    await draft(organizationId),
    await draft(organizationId),
  ];
  const instance = await server();
  const [k, r, f] = [kept, replaced, fenced].map((ref) =>
    connect(instance, ref, alice),
  );
  try {
    await until(() => [k, r, f].every((c) => c!.provider.synced));
    await db.execute(
      sql`update space_draft set epoch = 2 where id = ${replaced.draftId}`,
    );
    await db.execute(
      sql`update space_draft set fenced_at = now() where id = ${fenced.draftId}`,
    );
    await instance.revalidate();
    await until(() => r!.closes.length > 0 && f!.closes.length > 0);
    assert.deepEqual(k!.closes, []);
    assert.equal(instance.hocuspocus.documents.has(documentName(kept)), true);
  } finally {
    for (const c of [k, r, f]) c!.provider.destroy();
    await instance.destroy();
  }
});

const update = (text: string) => {
  const doc = new Y.Doc();
  doc.getText("body").insert(0, text);
  return Y.encodeStateAsUpdate(doc);
};

void test("drafts wait for exclusive organization mutations but not for each other", async () => {
  const { organizationId, alice } = await organization();
  const [first, second] = [
    await draft(organizationId),
    await draft(organizationId),
  ];
  // A slow draft write holds the shared lock; another draft still commits.
  let releaseSlow!: () => void;
  const slow = appendDraftUpdates(
    db,
    first,
    [{ ...author(alice), update: update("a") }],
    () =>
      new Promise<boolean>((resolve) => (releaseSlow = () => resolve(true))),
  );
  await until(() => releaseSlow !== undefined);
  await appendDraftUpdates(
    db,
    second,
    [{ ...author(alice), update: update("b") }],
    async () => true,
  );
  releaseSlow();
  await slow;
  // An exclusive domain mutation holds the lock; the draft write waits.
  let releaseExclusive!: () => void;
  const exclusive = db.transaction(async (tx) => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${organizationId}, 0))`,
    );
    await new Promise<void>((resolve) => (releaseExclusive = resolve));
  });
  await until(() => releaseExclusive !== undefined);
  let written = false;
  const waiting = appendDraftUpdates(
    db,
    second,
    [{ ...author(alice), update: update("c") }],
    async () => true,
  ).then(() => (written = true));
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(written, false);
  releaseExclusive();
  await exclusive;
  await waiting;
  assert.equal(written, true);
});

void test("cross-site WebSocket connections are refused before authentication", async () => {
  const hocuspocus = new Hocuspocus({ quiet: true });
  const transport = await listenCollaboration({
    hocuspocus,
    port: 0,
    host: "127.0.0.1",
    allowedOrigin: "https://lictory.example",
  });
  const open = (origin: string) =>
    new Promise<string>((resolve) => {
      const socket = new WebSocket(`ws://127.0.0.1:${transport.port}`, {
        headers: { origin },
      });
      socket.on("open", () => {
        socket.close();
        resolve("open");
      });
      socket.on("error", () => resolve("refused"));
    });
  try {
    assert.equal(await open("https://attacker.example"), "refused");
    assert.equal(await open("https://lictory.example"), "open");
  } finally {
    await transport.close();
  }
});

void test("an ended session can no longer write or read, even for a member", async () => {
  const { organizationId, alice, bob } = await organization();
  const ref = await draft(organizationId);
  const instance = await server(0, { revalidateEveryMs: 200 });
  const a = connect(instance, ref, alice);
  const b = connect(instance, ref, bob);
  try {
    await until(() => a.provider.synced && b.provider.synced);
    await db.delete(s.session).where(sql`${s.session.userId} = ${alice}`);
    a.text.insert(0, "Written after signing out.");
    await until(() => a.closes.length > 0);
    assert.equal(await stored(ref), "");
    assert.equal(b.text.toJSON(), "");
    await db.delete(s.session).where(sql`${s.session.userId} = ${bob}`);
    await until(() => b.closes.length > 0);
  } finally {
    a.provider.destroy();
    b.provider.destroy();
    await instance.destroy();
  }
});

void test("losing edit access is immediate; gaining it needs a new connection", async () => {
  const { organizationId, alice } = await organization();
  const ref = await draft(organizationId);
  const instance = await server();
  readOnly.add(alice);
  const a = connect(instance, ref, alice);
  try {
    await until(() => a.provider.synced);
    const connection = () =>
      instance.hocuspocus.documents
        .get(documentName(ref))!
        .getConnections()[0]!;
    assert.equal(connection().readOnly, true);
    // Promoting mid-message could apply an update the storage hook skipped.
    readOnly.delete(alice);
    await instance.revalidate();
    assert.equal(connection().readOnly, true);
    a.text.insert(0, "Not stored.");
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(await stored(ref), "");
  } finally {
    readOnly.delete(alice);
    a.provider.destroy();
    await instance.destroy();
  }
});

void test("direct connections, which bypass storage, are refused", async () => {
  const instance = await server();
  try {
    await assert.rejects(
      instance.hocuspocus.openDirectConnection("any"),
      /bypass draft storage/,
    );
  } finally {
    await instance.destroy();
  }
});

void test("malformed and repeated updates are never stored", async () => {
  const { organizationId, alice } = await organization();
  const ref = await draft(organizationId);
  const writer = new DraftWriter(db, ref, async () => true);
  await assert.rejects(
    writer.submit(author(alice), new Uint8Array([1, 200, 7, 3, 9])),
    /could not be read/,
  );
  // A retry after a commit whose acknowledgement was lost.
  const entry = { ...author(alice), update: update("Once.") };
  await appendDraftUpdates(db, ref, [entry], async () => true);
  const again = await appendDraftUpdates(db, ref, [entry], async () => true);
  assert.equal(again.sequence, 1);
  const rows = await db.execute(
    sql`select sequence from space_draft_update where draft_id = ${ref.draftId}`,
  );
  assert.equal(rows.length, 1);
  assert.equal(await stored(ref), "Once.");
});

void test("oversized frames and floods disconnect the client, not the service", async () => {
  const hocuspocus = new Hocuspocus({ quiet: true });
  const transport = await listenCollaboration({
    hocuspocus,
    port: 0,
    host: "127.0.0.1",
  });
  const closed = (send: (socket: WebSocket) => void) =>
    new Promise<number>((resolve) => {
      const socket = new WebSocket(`ws://127.0.0.1:${transport.port}`);
      socket.on("open", () => send(socket));
      socket.on("error", () => undefined);
      socket.on("close", (code) => resolve(code));
    });
  try {
    // Above maxPayload.
    assert.equal(
      await closed((socket) => socket.send(new Uint8Array(2 * 1024 * 1024))),
      1009,
    );
    // Under maxPayload each, but beyond the inbound budget together.
    assert.ok(
      [1006, 1008].includes(
        await closed((socket) => {
          for (let i = 0; i < 5; i++) socket.send(new Uint8Array(900 * 1024));
        }),
      ),
    );
    // The service still accepts connections.
    assert.equal(
      await new Promise<string>((resolve) => {
        const socket = new WebSocket(`ws://127.0.0.1:${transport.port}`);
        socket.on("open", () => {
          socket.close();
          resolve("open");
        });
        socket.on("error", () => resolve("error"));
      }),
      "open",
    );
  } finally {
    await transport.close();
  }
});

// Two people typing into one page draft (the editor's `default` fragment),
// each keystroke stored as its own update, as the service stores them.
function typists(ref: DraftRef, people: string[]) {
  const docs = people.map(() => new Y.Doc());
  const paragraphs = docs.map(() => null as Y.XmlText | null);
  return async function type(who: number, count: number, seed: number) {
    let x = seed;
    const random = () => (x = (x * 1664525 + 1013904223) >>> 0) / 2 ** 32;
    const doc = docs[who]!;
    for (let i = 0; i < count; i++) {
      const updates: Uint8Array[] = [];
      const capture = (u: Uint8Array) => updates.push(u);
      doc.on("update", capture);
      doc.transact(() => {
        const fragment = doc.getXmlFragment("default");
        if (!paragraphs[who] || i % 50 === 49) {
          const paragraph = new Y.XmlElement("paragraph");
          paragraphs[who] = new Y.XmlText();
          paragraph.insert(0, [paragraphs[who]]);
          fragment.insert(fragment.length, [paragraph]);
        }
        const text = paragraphs[who];
        if (random() < 0.15 && text.length) text.delete(text.length - 1, 1);
        else text.insert(text.length, "abcdefgh "[Math.floor(random() * 9)]!);
      });
      doc.off("update", capture);
      await appendDraftUpdates(
        db,
        ref,
        updates.map((u) => ({ ...author(people[who]!), update: u })),
        async () => true,
      );
      for (const other of docs)
        if (other !== doc) Y.applyUpdate(other, updates[0]!);
    }
  };
}

const logOf = async (ref: DraftRef) =>
  db.execute<{ sequence: number; author_id: string }>(
    sql`select sequence, author_id from space_draft_update
          where draft_id = ${ref.draftId} and epoch = ${ref.epoch} order by sequence`,
  );
const draftRow = async (ref: DraftRef) =>
  (
    await db.execute<{
      sequence: number;
      committed_sequence: number;
      snapshot_sequence: number;
      page_id: string;
      branch_id: string;
    }>(
      sql`select sequence, committed_sequence, snapshot_sequence, page_id, branch_id
            from space_draft where id = ${ref.draftId}`,
    )
  )[0]!;
// What sealing reads as the authors since the last commit.
const authorsSince = async (ref: DraftRef, from: number, to: number) =>
  (
    await db.execute<{ author_id: string }>(
      sql`select distinct author_id from space_draft_update
            where draft_id = ${ref.draftId} and epoch = ${ref.epoch}
              and sequence > ${from} and sequence <= ${to} order by author_id`,
    )
  ).map((r) => r.author_id);

void test("compacting the log keeps the content, who wrote since the last commit and every epoch's recovery", async () => {
  const { organizationId, alice, bob } = await organization();
  const ref = await draft(organizationId);
  const type = typists(ref, [alice, bob]);
  await type(0, 120, 1);
  await type(1, 40, 2);
  // Only Alice writes after this cut, which a commit sealed.
  const cut = (await draftRow(ref)).sequence;
  await db.execute(
    sql`update space_draft set committed_sequence = ${cut} where id = ${ref.draftId}`,
  );
  await type(0, 90, 3);
  const actor = { organizationId, userId: alice };
  const before = await recoverDraftEpoch(db, actor, ref.draftId, 1);
  const head = (await draftRow(ref)).sequence;
  assert.deepEqual(await authorsSince(ref, cut, head), [alice]);
  assert.equal((await logOf(ref)).length, 250);

  const result = await compactDraft(db, ref, { keepRecent: 10 });
  assert.equal(result?.folded, 240);
  const after = await draftRow(ref);
  assert.equal(after.sequence, head);
  assert.equal(after.snapshot_sequence, head - 10);
  // Alice's and Bob's folded updates, one each, and the ten newest.
  const log = await logOf(ref);
  assert.equal(log.length, 12);
  assert.deepEqual(
    new Set(log.slice(0, 2).map((r) => r.author_id)),
    new Set([alice, bob]),
  );
  assert.deepEqual(await authorsSince(ref, cut, head), [alice]);
  // Blocks without ids get fresh ones when read, so content compares as
  // Markdown.
  assert.deepEqual(
    {
      ...(await recoverDraftEpoch(db, actor, ref.draftId, 1)),
      content: null,
    },
    { ...before, content: null },
  );
  assert.equal(
    documentToMarkdown(draftStateToDocument((await loadDraft(db, ref)).state)),
    before.markdown,
  );

  // A cut before the fold point is refused; the head seals.
  const commit = (expectedSequence: number) =>
    executeMutation(
      db,
      { userId: alice },
      {
        protocol: PROTOCOL,
        id: crypto.randomUUID(),
        organizationId,
        command: {
          type: "commitDraft",
          pageId: after.page_id,
          branchId: after.branch_id,
          draftId: ref.draftId,
          epoch: 1,
          expectedSequence,
          title: "Retries",
        },
      },
    );
  await assert.rejects(commit(head - 11), /compacted since you saw it/);
  await commit(head);
  assert.equal((await draftRow(ref)).committed_sequence, head);

  // Once the epoch is replaced, it is still its seed plus its log.
  await db.execute(
    sql`update space_draft set epoch = 2 where id = ${ref.draftId}`,
  );
  const replaced = await recoverDraftEpoch(db, actor, ref.draftId, 1);
  assert.equal(replaced.markdown, before.markdown);
});

void test("the service compacts a draft's log while it is edited and when its last editor leaves", async () => {
  const { organizationId, alice } = await organization();
  const ref = await draft(organizationId);
  const defaults = { ...COMPACTION };
  Object.assign(COMPACTION, { updates: 40, idleUpdates: 5, keepRecent: 4 });
  const instance = await server();
  const a = connect(instance, ref, alice);
  try {
    await until(() => a.provider.synced);
    for (let i = 0; i < 100; i++) {
      a.text.insert(a.text.length, String.fromCharCode(97 + (i % 26)));
      await until(() => !a.provider.hasUnsyncedChanges);
    }
    assert.ok((await draftRow(ref)).snapshot_sequence >= 40);
    assert.ok((await logOf(ref)).length < 100);
    a.provider.destroy();
    await until(() => !instance.hocuspocus.documents.has(documentName(ref)));
    // Closed: all but the newest four are folded (one merged update per
    // compaction remains in the log).
    await until(async () => (await draftRow(ref)).snapshot_sequence === 96);
    assert.ok((await logOf(ref)).length <= 4 + 3);
    assert.equal(await stored(ref), a.text.toJSON());
  } finally {
    Object.assign(COMPACTION, defaults);
    a.provider.destroy();
    await instance.destroy();
  }
});

// The service killed mid-typing (SIGKILL: no graceful stop) and started
// again: what the editor had been told was saved is stored, the rest is
// resent by the editor, and the stored draft ends equal to the editor's.
// The service runs in a child process with the production access checks,
// compacting often so that kills also land in compactions.
void test("killing the service mid-typing loses no edit", async () => {
  const { organizationId, alice } = await organization();
  const ref = await draft(organizationId);
  const script = `
    import { sql } from "drizzle-orm";
    import { drizzle } from "drizzle-orm/postgres-js";
    import postgres from "postgres";
    import { Hocuspocus } from "@hocuspocus/server";
    import * as s from "@lictory/core/db/schema";
    import { draftCollaboration } from "@lictory/core/spaces/collaboration";
    import { canReadDraft, canWriteDraft, resolveDraftDocument } from "@lictory/core/spaces/draft-access";
    import { COMPACTION } from "@lictory/core/spaces/drafts";
    import { listenCollaboration } from "@lictory/core/spaces/transport";
    Object.assign(COMPACTION, { updates: 24, idleUpdates: 4, keepRecent: 4 });
    const db = drizzle(postgres(process.env.KILL_TEST_DATABASE_URL, { max: 4 }), { schema: s });
    const extension = draftCollaboration({
      db,
      authenticate: async ({ token }) => {
        const [row] = await db.execute(sql\`select id, user_id from session where token = \${token}\`);
        return row ? { userId: row.user_id, sessionId: row.id } : null;
      },
      resolve: (name) => resolveDraftDocument(db, name),
      // The production checks: every stored batch is authorized with one
      // access statement in its own transaction.
      canRead: canReadDraft,
      canEdit: canWriteDraft,
    });
    const hocuspocus = new Hocuspocus({ quiet: true, extensions: [extension.extension] });
    const transport = await listenCollaboration({
      hocuspocus, port: Number(process.env.KILL_TEST_PORT), host: "127.0.0.1",
    });
    console.log("listening " + transport.port);
  `;
  const root = new URL("../../../../", import.meta.url).pathname;
  const start = (port: number) =>
    new Promise<{ child: ChildProcess; port: number }>((resolve, reject) => {
      const child = spawn(process.execPath, ["-e", script], {
        cwd: root,
        env: {
          ...process.env,
          KILL_TEST_DATABASE_URL: url.toString(),
          KILL_TEST_PORT: String(port),
        },
        stdio: ["ignore", "pipe", "inherit"],
      });
      child.once("exit", (code) => reject(new Error(`exited ${code}`)));
      child.stdout.on("data", (data: Buffer) => {
        const match = /listening (\d+)/.exec(data.toString());
        if (match) resolve({ child, port: Number(match[1]) });
      });
    });
  let service = await start(0);
  const port = service.port;
  const instance = { port } as Instance;
  const a = connect(instance, ref, alice);
  let stop = true;
  let typist: Promise<void> | undefined;
  try {
    await until(() => a.provider.synced, 20_000);
    // Typing in bursts, each followed by a wait for "Saved": `acked` is the
    // text the editor was last told was stored. The kill lands mid-burst.
    let acked = "";
    let typed = 0;
    stop = false;
    typist = (async () => {
      while (!stop) {
        for (let i = 0; i < 1 + (typed % 7); i++) {
          a.text.insert(
            a.text.length,
            String.fromCharCode(97 + (typed++ % 26)),
          );
          await new Promise((r) => setTimeout(r, 2));
        }
        const waited = Date.now();
        while (a.provider.hasUnsyncedChanges && Date.now() - waited < 3000)
          await new Promise((r) => setTimeout(r, 5));
        if (!a.provider.hasUnsyncedChanges) acked = a.text.toJSON();
      }
    })();
    await until(() => typed >= 100, 30_000);
    service.child.kill("SIGKILL");
    await new Promise((resolve) => service.child.once("exit", resolve));
    const ackedAtKill = acked;
    const storedAtKill = await stored(ref);
    assert.ok(ackedAtKill.length > 0);
    assert.ok(
      storedAtKill.startsWith(ackedAtKill),
      "everything acknowledged is stored",
    );
    assert.ok(a.text.toJSON().startsWith(storedAtKill));
    await until(() => typed >= 108, 30_000);
    service = await start(port);
    await until(() => typed >= 160, 30_000);
    stop = true;
    await typist;
    await until(
      async () =>
        !a.provider.hasUnsyncedChanges &&
        (await stored(ref)) === a.text.toJSON(),
      30_000,
    );
    assert.equal(a.text.length, typed);
  } finally {
    stop = true;
    await typist;
    a.provider.destroy();
    service.child.kill("SIGKILL");
  }
});
