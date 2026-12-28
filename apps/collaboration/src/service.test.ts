// The collaboration service against a disposable database and the real
// Better Auth instance: cookie authentication, access-change and draft
// signals after commit, the single-instance lock and health probes. The
// persistence contract itself is proven in
// packages/core/src/spaces/collaboration.test.ts.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { HocuspocusProvider } from "@hocuspocus/provider";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import WebSocket from "ws";
import * as Y from "yjs";
import * as s from "@lictory/core/db/schema";
import { SPECIFICATION_CLOSE_REASONS } from "@lictory/core/spaces/collaboration-protocol";
import { PROTOCOL, type Command } from "@lictory/core/contracts/protocol";
import type * as Db from "@lictory/core/db";
import type * as Organization from "@lictory/core/domain/organization";
import type * as Service from "@lictory/core/domain/service";
import type * as Auth from "@lictory/core/lib/auth";
import type * as Collaboration from "@lictory/core/spaces/collaboration";
import type * as DraftAccess from "@lictory/core/spaces/draft-access";
import type * as Owner from "@lictory/collaboration/owner";
import type * as CollaborationService from "@lictory/collaboration/service";

const adminUrl =
  process.env.SCHEMA_TEST_DATABASE_URL ??
  "postgresql://lictory:lictory@localhost:5432/postgres";
const databaseName = `lictory_collaboration_test_${crypto.randomUUID().replaceAll("-", "")}`;
const admin = postgres(adminUrl, { max: 1, onnotice: () => undefined });
const url = new URL(adminUrl);
url.pathname = `/${databaseName}`;
const client = postgres(url.toString(), { max: 2, onnotice: () => undefined });
const db = drizzle(client, { schema: s });
const origin = "http://platform.test";
let created = false;

// Application modules read their configuration at import, so they are
// imported after the environment points at this database.
let m: {
  auth: typeof Auth.auth;
  appDb: typeof Db.db;
  closeDatabase: typeof Db.closeDatabase;
  executeMutation: typeof Service.executeMutation;
  seedOrganization: typeof Organization.seedOrganization;
  CLOSE_REASONS: typeof Collaboration.CLOSE_REASONS;
  draftDocumentName: typeof DraftAccess.draftDocumentName;
  OwnerBusy: typeof Owner.OwnerBusy;
  sessionAuthenticator: typeof CollaborationService.sessionAuthenticator;
  startCollaboration: typeof CollaborationService.startCollaboration;
};

before(async () => {
  await admin`CREATE DATABASE ${admin(databaseName)}`;
  created = true;
  await migrate(db, { migrationsFolder: "drizzle" });
  Object.assign(process.env, {
    DATABASE_URL: url.toString(),
    DATABASE_URL_UNPOOLED: url.toString(),
    PLATFORM_URL: origin,
    BETTER_AUTH_SECRET: "test-only-collaboration-secret-not-a-credential",
    LICTORY_SIGNUP_MODE: "",
    LICTORY_ALLOWED_EMAIL_DOMAINS: "",
    LICTORY_ORGANIZATION_CREATION: "",
  });
  const [
    { auth },
    { db: appDb, closeDatabase },
    { executeMutation },
    { seedOrganization },
    { CLOSE_REASONS },
    { draftDocumentName },
    { OwnerBusy },
    { sessionAuthenticator, startCollaboration },
  ] = await Promise.all([
    import("@lictory/core/lib/auth"),
    import("@lictory/core/db"),
    import("@lictory/core/domain/service"),
    import("@lictory/core/domain/organization"),
    import("@lictory/core/spaces/collaboration"),
    import("@lictory/core/spaces/draft-access"),
    import("@lictory/collaboration/owner"),
    import("@lictory/collaboration/service"),
  ]);
  m = {
    auth,
    appDb,
    closeDatabase,
    executeMutation,
    seedOrganization,
    CLOSE_REASONS,
    draftDocumentName,
    OwnerBusy,
    sessionAuthenticator,
    startCollaboration,
  };
});
after(async () => {
  await m?.closeDatabase().catch(() => undefined);
  await client.end();
  if (created) await admin`DROP DATABASE ${admin(databaseName)} WITH (FORCE)`;
  await admin.end();
});

// A verified person signed in through Better Auth, with the session cookie
// the browser would send.
async function person(name: string) {
  const email = `${name.toLowerCase()}-${crypto.randomUUID().slice(0, 8)}@example.test`;
  const password = "Test-password-123";
  await m.auth.api.provisionUser({ body: { name, email, password } });
  const response = await m.auth.api.signInEmail({
    body: { email, password },
    asResponse: true,
  });
  const cookie = response.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
  const session = (await m.auth.api.getSession({
    headers: new Headers({ cookie }),
  }))!;
  return { id: session.user.id, sessionId: session.session.id, cookie };
}
type Person = Awaited<ReturnType<typeof person>>;

const mutate = (organizationId: string, userId: string, command: Command) =>
  m.executeMutation(
    db,
    { userId },
    { protocol: PROTOCOL, id: crypto.randomUUID(), organizationId, command },
  );

// Alice creates an organization space (both edit) with one page; its main
// line has a live draft.
async function workspace() {
  const [alice, bob] = [await person("Alice"), await person("Bob")];
  const organizationId = crypto.randomUUID();
  await db.insert(s.organization).values({
    id: organizationId,
    name: "Workspace",
    slug: organizationId,
    createdAt: new Date(),
  });
  await db.insert(s.member).values(
    [alice, bob].map((p) => ({
      id: crypto.randomUUID(),
      organizationId,
      userId: p.id,
      role: "member",
      createdAt: new Date(),
    })),
  );
  await m.seedOrganization(db, organizationId);
  const spaceId = crypto.randomUUID();
  await mutate(organizationId, alice.id, {
    type: "createSpace",
    spaceId,
    name: "Handbook",
    slug: "handbook",
  });
  const page = await mutate(organizationId, alice.id, {
    type: "createPage",
    spaceId,
    pageId: crypto.randomUUID(),
    title: "Retries",
  });
  const draftId = page.summary?.draftId as string;
  return {
    organizationId,
    spaceId,
    alice,
    bob,
    documentName: m.draftDocumentName({ draftId, epoch: 1 }),
  };
}

// Periodic revalidation is effectively off, so only signals can close a
// connection within a test.
async function service(options: { ownerWaitMs?: number } = {}) {
  const lost: unknown[] = [];
  const instance = await m.startCollaboration({
    db: m.appDb,
    directUrl: url.toString(),
    port: 0,
    host: "127.0.0.1",
    allowedOrigin: origin,
    authenticate: m.sessionAuthenticator((headers) =>
      m.auth.api.getSession({ headers }),
    ),
    log: () => undefined,
    onOwnershipLost: (error) => lost.push(error),
    revalidateEveryMs: 3_600_000,
    ...options,
  });
  // LISTEN is established asynchronously.
  await until(() => instance.listening());
  return instance;
}
type Instance = Awaited<ReturnType<typeof service>>;

// What a browser on the platform's page sends: its Origin and the session
// cookie. The provider's token stays empty.
function connect(instance: Instance, documentName: string, who?: Person) {
  const headers: Record<string, string> = { origin };
  if (who) headers.cookie = who.cookie;
  class BrowserSocket extends WebSocket {
    constructor(address: string, protocols?: string | string[]) {
      super(address, protocols, { headers });
    }
  }
  const provider = new HocuspocusProvider({
    url: `ws://127.0.0.1:${instance.port}/collaboration`,
    name: documentName,
    document: new Y.Doc(),
    WebSocketPolyfill: BrowserSocket,
  } as ConstructorParameters<typeof HocuspocusProvider>[0]);
  const refused: string[] = [];
  const closed: string[] = [];
  provider.on("authenticationFailed", ({ reason }: { reason: string }) =>
    refused.push(reason),
  );
  provider.on("close", ({ event }: { event: { reason: string } }) =>
    closed.push(event.reason),
  );
  return { provider, refused, closed };
}

async function until(check: () => boolean | Promise<boolean>, ms = 10_000) {
  const deadline = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error("Timed out waiting");
    await new Promise((r) => setTimeout(r, 20));
  }
}

void test("authentication uses the Better Auth session cookie and refuses missing, forged and expired sessions", async () => {
  const alice = await person("Alice");
  const authenticate = m.sessionAuthenticator((headers) =>
    m.auth.api.getSession({ headers }),
  );
  const as = (cookie?: string) =>
    authenticate({
      requestHeaders: new Headers(cookie ? { cookie } : {}),
    });
  assert.deepEqual(await as(alice.cookie), {
    userId: alice.id,
    sessionId: alice.sessionId,
  });
  assert.equal(await as(), null);
  // The raw session token without Better Auth's signature is not a session.
  const [session] = await db
    .select({ token: s.session.token })
    .from(s.session)
    .where(eq(s.session.id, alice.sessionId));
  const name = alice.cookie.split("=")[0]!;
  assert.equal(await as(`${name}=${session!.token}`), null);
  assert.equal(await as(`${name}=forged.signature`), null);
  // An expired (or revoked) session no longer authenticates.
  await db
    .update(s.session)
    .set({ expiresAt: new Date(Date.now() - 1_000) })
    .where(eq(s.session.id, alice.sessionId));
  assert.equal(await as(alice.cookie), null);
});

void test("the session is looked up once per socket, and a failed lookup is asked again", async () => {
  let calls = 0;
  let fail = true;
  const authenticate = m.sessionAuthenticator(async () => {
    calls += 1;
    if (fail) throw new Error("database unavailable");
    return { session: { id: "s", userId: "u" } };
  });
  // Every draft on one socket comes with the same upgrade request headers.
  const requestHeaders = new Headers({ cookie: "session=x" });
  await assert.rejects(authenticate({ requestHeaders }), /unavailable/);
  fail = false;
  const author = { userId: "u", sessionId: "s" };
  assert.deepEqual(await authenticate({ requestHeaders }), author);
  assert.deepEqual(await authenticate({ requestHeaders }), author);
  assert.equal(calls, 2);
  // Another socket looks up its own.
  await authenticate({ requestHeaders: new Headers({ cookie: "session=x" }) });
  assert.equal(calls, 3);
});

void test("a connection without a session is refused; one with a session edits", async () => {
  const { documentName, bob } = await workspace();
  const instance = await service();
  const anonymous = connect(instance, documentName);
  const member = connect(instance, documentName, bob);
  try {
    await until(() => anonymous.refused.length > 0);
    assert.deepEqual(anonymous.refused, [m.CLOSE_REASONS.signedOut]);
    await until(() => member.provider.synced);
    assert.equal(member.provider.authorizedScope, "read-write");
  } finally {
    anonymous.provider.destroy();
    member.provider.destroy();
    await instance.stop();
  }
});

void test("losing access is signalled after commit and closes that person's connection only", async () => {
  const { organizationId, spaceId, documentName, alice, bob } =
    await workspace();
  const instance = await service();
  const a = connect(instance, documentName, alice);
  const b = connect(instance, documentName, bob);
  try {
    await until(() => a.provider.synced && b.provider.synced);
    // Restricted: only named grants count. Alice, the creator, keeps hers;
    // Bob loses access (refreshSpaceAccess reports him and signals).
    await mutate(organizationId, alice.id, {
      type: "setSpaceAccessMode",
      spaceId,
      accessMode: "restricted",
    });
    await until(() => b.closed.length > 0);
    assert.deepEqual(b.closed, [m.CLOSE_REASONS.revoked]);
    assert.deepEqual(a.closed, []);
    assert.equal(
      instance.hocuspocus.documents.get(documentName)?.getConnectionsCount(),
      1,
    );
  } finally {
    a.provider.destroy();
    b.provider.destroy();
    await instance.stop();
  }
});

void test("fencing a draft closes its room, and its old name no longer opens", async () => {
  const { organizationId, spaceId, documentName, alice, bob } =
    await workspace();
  const instance = await service();
  const a = connect(instance, documentName, alice);
  const b = connect(instance, documentName, bob);
  try {
    await until(() => a.provider.synced && b.provider.synced);
    // Reviewed publishing closes main's live drafts (a trigger signals).
    await mutate(organizationId, alice.id, {
      type: "updateSpace",
      spaceId,
      publishing: "reviewed",
    });
    await until(() => a.closed.length > 0 && b.closed.length > 0);
    assert.deepEqual(a.closed, [m.CLOSE_REASONS.replaced]);
    assert.deepEqual(b.closed, [m.CLOSE_REASONS.replaced]);
    await until(() => !instance.hocuspocus.documents.has(documentName));
    const again = connect(instance, documentName, alice);
    try {
      await until(() => again.refused.length > 0);
      assert.deepEqual(again.refused, [m.CLOSE_REASONS.replaced]);
    } finally {
      again.provider.destroy();
    }
  } finally {
    a.provider.destroy();
    b.provider.destroy();
    await instance.stop();
  }
});

void test("only one instance serves: a second one refuses while the first holds the owner lock", async () => {
  const first = await service();
  try {
    await assert.rejects(service({ ownerWaitMs: 300 }), m.OwnerBusy);
  } finally {
    await first.stop();
  }
  // Stopping releases the lock.
  const next = await service({ ownerWaitMs: 5_000 });
  await next.stop();
});

void test("health probes: live while running, ready until it starts stopping", async () => {
  const instance = await service();
  const probe = (path: string) =>
    fetch(`http://127.0.0.1:${instance.port}${path}`).then((r) => r.status);
  assert.equal(await probe("/livez"), 200);
  assert.equal(await probe("/readyz"), 200);
  assert.equal(await probe("/collaboration"), 404);
  await instance.stop();
  await assert.rejects(probe("/livez"));
});

// Live drafts of specifications (docs/internals/specification-drafts.md):
// Alice creates a project (she holds every default discipline) with one
// story; Bob joins the project in Product (he edits specifications) or,
// with `bobEdits` false, in Engineering (he only reviews).
async function specification(bobEdits = true) {
  const [alice, bob] = [await person("Alice"), await person("Bob")];
  const organizationId = crypto.randomUUID();
  await db.insert(s.organization).values({
    id: organizationId,
    name: "Workspace",
    slug: organizationId,
    createdAt: new Date(),
  });
  await db.insert(s.member).values(
    [alice, bob].map((p) => ({
      id: crypto.randomUUID(),
      organizationId,
      userId: p.id,
      role: p === alice ? "owner" : "member",
      createdAt: new Date(),
    })),
  );
  await m.seedOrganization(db, organizationId);
  const projectId = crypto.randomUUID();
  await mutate(organizationId, alice.id, {
    type: "createProject",
    visibility: "organization",
    projectId,
    name: "Payments",
    key: "PAY",
  });
  const disciplines = await db
    .select()
    .from(s.discipline)
    .where(eq(s.discipline.projectId, projectId));
  const product = disciplines.find((d) => d.name === "Product")!.id;
  const engineering = disciplines.find((d) => d.name === "Engineering")!.id;
  await mutate(organizationId, alice.id, {
    type: "setProjectMember",
    projectId,
    userId: bob.id,
    role: "member",
  });
  await mutate(organizationId, alice.id, {
    type: "setDisciplineMember",
    projectId,
    disciplineId: bobEdits ? product : engineering,
    userId: bob.id,
    member: true,
  });
  const types = await db
    .select()
    .from(s.workItemType)
    .where(eq(s.workItemType.organizationId, organizationId));
  const workItemId = crypto.randomUUID();
  await mutate(organizationId, alice.id, {
    type: "createWorkItem",
    projectId,
    workItemId,
    typeId: types.find((t) => t.name === "Story")!.id,
    parentId: null,
    title: "Safe retries",
    description: "Retries reuse the transaction ID.\n",
  });
  const opened = await mutate(organizationId, alice.id, {
    type: "openSpecificationDraft",
    workItemId,
  });
  return {
    organizationId,
    projectId,
    product,
    workItemId,
    alice,
    bob,
    draftId: opened.summary?.draftId as string,
    documentName: opened.summary?.documentName as string,
  };
}

void test("specification drafts: editors edit live, people who cannot edit the line are refused", async () => {
  const { draftId, documentName, alice, bob } = await specification(false);
  const instance = await service();
  const a = connect(instance, documentName, alice);
  const b = connect(instance, documentName, bob);
  try {
    await until(() => a.provider.synced);
    assert.equal(a.provider.authorizedScope, "read-write");
    // Bob reviews in Engineering: without the edit-specifications
    // capability he cannot open main's live draft either.
    await until(() => b.refused.length > 0);
    assert.deepEqual(b.refused, [SPECIFICATION_CLOSE_REASONS.noAccess]);
    // Alice's edit is stored before the service acknowledges it.
    const paragraph = a.provider.document
      .getXmlFragment("default")
      .get(0) as Y.XmlElement;
    (paragraph.get(0) as Y.XmlText).insert(0, "Live: ");
    await until(() => !a.provider.hasUnsyncedChanges);
    const [row] = await db
      .select({ sequence: s.specificationDraft.sequence })
      .from(s.specificationDraft)
      .where(eq(s.specificationDraft.id, draftId));
    assert.equal(row?.sequence, 1);
  } finally {
    a.provider.destroy();
    b.provider.destroy();
    await instance.stop();
  }
});

void test("specification drafts: a revoked discipline closes that editor; a revision saved elsewhere replaces the draft", async () => {
  const f = await specification();
  const instance = await service();
  const a = connect(instance, f.documentName, f.alice);
  const b = connect(instance, f.documentName, f.bob);
  try {
    await until(() => a.provider.synced && b.provider.synced);
    assert.equal(b.provider.authorizedScope, "read-write");
    // Bob leaves Product: the command signals him after commit.
    await mutate(f.organizationId, f.alice.id, {
      type: "setDisciplineMember",
      projectId: f.projectId,
      disciplineId: f.product,
      userId: f.bob.id,
      member: false,
    });
    await until(() => b.closed.length > 0);
    assert.deepEqual(b.closed, [SPECIFICATION_CLOSE_REASONS.revoked]);
    assert.deepEqual(a.closed, []);
    // A revision saved another way (an agent, the API) starts a new epoch:
    // the room closes and the old name no longer opens.
    const [revision] = await db
      .select()
      .from(s.specificationRevision)
      .where(eq(s.specificationRevision.workItemId, f.workItemId));
    await mutate(f.organizationId, f.alice.id, {
      type: "updateSpecification",
      workItemId: f.workItemId,
      baseRevisionId: revision!.id,
      title: revision!.title,
      content: "Retries reuse the original transaction ID.\n",
    });
    await until(() => a.closed.length > 0);
    assert.deepEqual(a.closed, [SPECIFICATION_CLOSE_REASONS.replaced]);
    const again = connect(instance, f.documentName, f.alice);
    try {
      await until(() => again.refused.length > 0);
      assert.deepEqual(again.refused, [SPECIFICATION_CLOSE_REASONS.replaced]);
    } finally {
      again.provider.destroy();
    }
  } finally {
    a.provider.destroy();
    b.provider.destroy();
    await instance.stop();
  }
});

void test("live drafts of a members-only project close for whoever leaves it, and refuse them", async () => {
  const f = await specification();
  // Bob's own branch, whose draft needs no discipline.
  const [revision] = await db
    .select({ id: s.specificationRevision.id })
    .from(s.specificationRevision)
    .where(eq(s.specificationRevision.workItemId, f.workItemId));
  const branchId = crypto.randomUUID();
  await mutate(f.organizationId, f.bob.id, {
    type: "createBranch",
    workItemId: f.workItemId,
    baseRevisionId: revision!.id,
    branchId,
    name: "bob/retries",
  });
  const branch = (
    await mutate(f.organizationId, f.bob.id, {
      type: "openSpecificationDraft",
      workItemId: f.workItemId,
      branchId,
    })
  ).summary?.documentName as string;
  // A space of the project, whose pages every member of it edits.
  const spaceId = crypto.randomUUID();
  await mutate(f.organizationId, f.alice.id, {
    type: "createSpace",
    spaceId,
    name: "Retries",
    slug: "retries",
    home: { projectId: f.projectId },
  });
  const page = m.draftDocumentName({
    draftId: (
      await mutate(f.organizationId, f.alice.id, {
        type: "createPage",
        spaceId,
        pageId: crypto.randomUUID(),
        title: "Retries",
      })
    ).summary?.draftId as string,
    epoch: 1,
  });
  await mutate(f.organizationId, f.alice.id, {
    type: "setProjectVisibility",
    projectId: f.projectId,
    visibility: "members",
  });
  const instance = await service();
  const names = [f.documentName, branch, page];
  const bobs = names.map((name) => connect(instance, name, f.bob));
  const alices = connect(instance, page, f.alice);
  const again: ReturnType<typeof connect>[] = [];
  try {
    await until(() =>
      [...bobs, alices].every(({ provider }) => provider.synced),
    );
    await mutate(f.organizationId, f.alice.id, {
      type: "setProjectMember",
      projectId: f.projectId,
      userId: f.bob.id,
      role: null,
    });
    await until(() => bobs.every(({ closed }) => closed.length > 0));
    assert.deepEqual(alices.closed, []);
    again.push(...names.map((name) => connect(instance, name, f.bob)));
    await until(() => again.every(({ refused }) => refused.length > 0));
    // As drafts that never existed.
    assert.deepEqual(
      again.map(({ refused }) => refused),
      [
        [SPECIFICATION_CLOSE_REASONS.replaced],
        [SPECIFICATION_CLOSE_REASONS.replaced],
        [m.CLOSE_REASONS.replaced],
      ],
    );
    assert.ok(again.every(({ provider }) => !provider.synced));
  } finally {
    for (const { provider } of [...bobs, alices, ...again]) provider.destroy();
    await instance.stop();
  }
});

void test("a project closed to its members closes the live drafts of everyone else", async () => {
  const f = await specification();
  // Carol is in the organization, not in the project.
  const carol = await person("Carol");
  await db.insert(s.member).values({
    id: crypto.randomUUID(),
    organizationId: f.organizationId,
    userId: carol.id,
    role: "admin",
    createdAt: new Date(),
  });
  // She proposes a change on a branch of her own.
  const [revision] = await db
    .select({ id: s.specificationRevision.id })
    .from(s.specificationRevision)
    .where(eq(s.specificationRevision.workItemId, f.workItemId));
  const branchId = crypto.randomUUID();
  await mutate(f.organizationId, carol.id, {
    type: "createBranch",
    workItemId: f.workItemId,
    baseRevisionId: revision!.id,
    branchId,
    name: "carol/retries",
  });
  const branch = (
    await mutate(f.organizationId, carol.id, {
      type: "openSpecificationDraft",
      workItemId: f.workItemId,
      branchId,
    })
  ).summary?.documentName as string;
  const instance = await service();
  const b = connect(instance, f.documentName, f.bob);
  const c = connect(instance, branch, carol);
  try {
    await until(() => [b, c].every(({ provider }) => provider.synced));
    await mutate(f.organizationId, f.alice.id, {
      type: "setProjectVisibility",
      projectId: f.projectId,
      visibility: "members",
    });
    await until(() => c.closed.length > 0);
    assert.deepEqual(c.closed, [SPECIFICATION_CLOSE_REASONS.revoked]);
    assert.deepEqual(b.closed, []);
  } finally {
    for (const { provider } of [b, c]) provider.destroy();
    await instance.stop();
  }
});
