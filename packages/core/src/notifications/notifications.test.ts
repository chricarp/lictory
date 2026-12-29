import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import { refreshDirectories } from "@lictory/core/domain/projections";
import * as s from "@lictory/core/db/schema";
import { directory, executeMutation } from "@lictory/core/domain/service";
import {
  projectionDrift,
  projectionService,
} from "@lictory/core/domain/projection-reader.test-helper";
import { seedOrganization } from "@lictory/core/domain/organization";
import { PROTOCOL, type Command } from "@lictory/core/contracts/protocol";
import { dispatchNotificationEmails } from "@lictory/core/notifications/email";
import {
  processNotificationEvents,
  queueNotifications,
} from "@lictory/core/notifications/events";
import { mentionToken } from "@lictory/core/notifications/mentions";
import { createNotificationService } from "@lictory/core/notifications/service";

const adminUrl =
  process.env.SCHEMA_TEST_DATABASE_URL ??
  "postgresql://lictory:lictory@localhost:5432/postgres";
const databaseName = `lictory_notify_test_${crypto.randomUUID().replaceAll("-", "")}`;
const admin = postgres(adminUrl, { max: 1, onnotice: () => undefined });
const url = new URL(adminUrl);
url.pathname = `/${databaseName}`;
const client = postgres(url.toString(), { max: 5, onnotice: () => undefined });
const db = drizzle(client, { schema: s });
const sync = projectionService(db);
const notifications = createNotificationService(db);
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

// Owner (project administrator, Product), a reviewer (Engineering, QA) and a
// bystander organization member with no involvement in the project.
async function fixture() {
  const organizationId = crypto.randomUUID();
  const ownerId = crypto.randomUUID();
  const reviewerId = crypto.randomUUID();
  const bystanderId = crypto.randomUUID();
  await db.insert(s.user).values(
    [
      [ownerId, "Olivia Owner"],
      [reviewerId, "Rhea Reviewer"],
      [bystanderId, "Ben Bystander"],
    ].map(([id, name]) => ({
      id: id!,
      name: name!,
      email: `${id}@example.test`,
    })),
  );
  await db.insert(s.organization).values({
    id: organizationId,
    name: "Acme",
    slug: organizationId,
    createdAt: new Date(),
  });
  await db.insert(s.member).values(
    [ownerId, reviewerId, bystanderId].map((userId, i) => ({
      id: crypto.randomUUID(),
      organizationId,
      userId,
      role: i === 0 ? "owner" : "member",
      createdAt: new Date(),
    })),
  );
  await seedOrganization(db, organizationId);
  const command = (command: Command, actor = ownerId) =>
    sync.mutate(actor, {
      protocol: PROTOCOL,
      id: crypto.randomUUID(),
      organizationId,
      command,
    });
  const projectId = crypto.randomUUID();
  await command({
    type: "createProject",
    projectId,
    name: "Payments",
    key: "PAY",
    visibility: "organization",
  });
  const teamId = crypto.randomUUID();
  await command({ type: "createTeam", projectId, teamId, name: "Checkout" });
  const dir = await directory(db, ownerId, organizationId);
  const roles = Object.fromEntries(
    dir.disciplines
      .filter((d) => d.projectId === projectId)
      .map((d) => [d.name, d.id]),
  ) as Record<"Product" | "Engineering" | "QA", string>;
  for (const disciplineId of [roles.Engineering, roles.QA])
    await command({
      type: "setDisciplineMember",
      projectId,
      disciplineId,
      userId: reviewerId,
      member: true,
    });
  const storyType = dir.types.find((t) => t.name === "Story")!.id;
  const statuses = dir.statuses.filter((x) => x.projectId === projectId);
  const itemId = crypto.randomUUID();
  await command({
    type: "createWorkItem",
    projectId,
    workItemId: itemId,
    typeId: storyType,
    teamId,
    parentId: null,
    title: "Safe retries",
    description: "Avoid duplicate payments after timeout.",
  });
  const latest = async () =>
    (
      await db
        .select()
        .from(s.specificationRevision)
        .where(eq(s.specificationRevision.workItemId, itemId))
    ).sort((a, b) => b.number - a.number)[0]!;
  const inbox = async (userId: string) =>
    (await notifications.list(userId, { organizationId })).items;
  const kinds = async (userId: string) =>
    (await inbox(userId)).map((n) => n.kind).sort();
  return {
    organizationId,
    ownerId,
    reviewerId,
    bystanderId,
    roles,
    projectId,
    teamId,
    statuses,
    itemId,
    command,
    latest,
    inbox,
    kinds,
  };
}

void test("review workflow notifies the people it asks something of, never the actor", async () => {
  const f = await fixture();
  const first = await f.latest();
  const reviewId = crypto.randomUUID();
  await f.command({
    type: "requestReview",
    workItemId: f.itemId,
    baseRevisionId: first.id,
    reviewId,
    disciplineId: f.roles.Engineering,
    userId: f.reviewerId,
    required: true,
  });
  const [request] = await f.inbox(f.reviewerId);
  assert.equal(request?.kind, "review_requested");
  assert.equal(request?.detail.itemKey, "PAY-1");
  assert.equal(request?.actorName, "Olivia Owner");
  assert.deepEqual(await f.kinds(f.ownerId), [], "actor is not notified");
  assert.deepEqual(
    await f.kinds(f.bystanderId),
    [],
    "uninvolved member is not notified",
  );
  // Review requests email by default.
  const queued = await db
    .select()
    .from(s.notificationEmail)
    .where(eq(s.notificationEmail.notificationId, request.id));
  assert.equal(queued[0]?.status, "pending");
  // A second required review keeps the item short of ready, so main stays
  // directly editable for the revision below.
  await f.command({
    type: "requestReview",
    workItemId: f.itemId,
    baseRevisionId: first.id,
    reviewId: crypto.randomUUID(),
    disciplineId: f.roles.QA,
    userId: null,
    required: true,
  });

  await f.command(
    {
      type: "decideReview",
      workItemId: f.itemId,
      baseRevisionId: first.id,
      reviewId,
      decision: "approve",
    },
    f.reviewerId,
  );
  assert.ok((await f.kinds(f.ownerId)).includes("review_decided"));
  // The answered request is no longer unread; the QA one still waits.
  assert.deepEqual(
    (await f.inbox(f.reviewerId)).map((n) => [
      n.detail.responsibility,
      n.readAt !== null,
    ]),
    [
      ["QA", false],
      ["Engineering", true],
    ],
  );
  assert.equal((await notifications.unread(f.reviewerId))[f.organizationId], 1);

  // A material revision stales the approval: the reviewer hears exactly that,
  // not an additional "revised" notice for the same change.
  await f.command({
    type: "updateSpecification",
    workItemId: f.itemId,
    baseRevisionId: first.id,
    title: "Safe retries",
    content: "# Safe retries\n\nRetries reuse the original transaction ID.",
  });
  const reviewerKinds = await f.kinds(f.reviewerId);
  assert.equal(
    reviewerKinds.filter((k) => k === "approval_invalidated").length,
    1,
  );
  assert.ok(!reviewerKinds.includes("specification_revised"));
});

void test("an item becomes ready: each person hears it once per revision, however many approvals it takes", async () => {
  const f = await fixture();
  const workItemId = crypto.randomUUID();
  await f.command({
    type: "createWorkItem",
    projectId: f.projectId,
    workItemId,
    typeId: (await directory(db, f.ownerId, f.organizationId)).types.find(
      (t) => t.name === "Story",
    )!.id,
    parentId: null,
    title: "Refunds over the API",
    description:
      "## Behavior\n\nRefunds reuse the original transaction ID.\n\n## Acceptance criteria\n\n- A retry never charges twice.",
  });
  const revision = (
    await db
      .select()
      .from(s.specificationRevision)
      .where(eq(s.specificationRevision.workItemId, workItemId))
  )[0]!;
  // Engineering, then QA: each requested by the owner, approved by the
  // reviewer. The item is ready after the first, not after the second
  // request, and ready again after the second approval.
  for (const disciplineId of [f.roles.Engineering, f.roles.QA]) {
    const reviewId = crypto.randomUUID();
    await f.command({
      type: "requestReview",
      workItemId,
      baseRevisionId: revision.id,
      reviewId,
      disciplineId,
      userId: f.reviewerId,
      required: true,
    });
    await f.command(
      {
        type: "decideReview",
        workItemId,
        baseRevisionId: revision.id,
        reviewId,
        decision: "approve",
      },
      f.reviewerId,
    );
  }
  const changes = await db
    .select()
    .from(s.activity)
    .where(
      and(
        eq(s.activity.workItemId, workItemId),
        eq(s.activity.action, "refinement_changed"),
      ),
    );
  assert.equal(
    changes.filter((a) => a.detail?.to === "ready").length,
    2,
    "two transitions to ready",
  );
  const ready = (await f.inbox(f.ownerId)).filter(
    (n) => n.kind === "item_ready" && n.workItemId === workItemId,
  );
  assert.equal(ready.length, 1);
});

void test("mentions reach members only once, and replies reach thread participants", async () => {
  const f = await fixture();
  const revision = await f.latest();
  const threadId = crypto.randomUUID();
  await f.command(
    {
      type: "createThread",
      workItemId: f.itemId,
      baseRevisionId: revision.id,
      threadId,
      messageId: crypto.randomUUID(),
      body: "What happens after a timeout?",
      section: "",
      blocking: true,
    },
    f.reviewerId,
  );
  assert.deepEqual(await f.kinds(f.ownerId), ["blocking_thread"]);
  const outsider = crypto.randomUUID();
  await db.insert(s.user).values({
    id: outsider,
    name: "Outsider",
    email: `${outsider}@example.test`,
  });
  await f.command({
    type: "replyToThread",
    workItemId: f.itemId,
    threadId,
    messageId: crypto.randomUUID(),
    body: `${mentionToken({ id: f.bystanderId, name: "Ben" })} and ${mentionToken({ id: f.reviewerId, name: "Rhea" })} and ${mentionToken({ id: outsider, name: "X" })}: we retry.`,
  });
  const [mention] = await f.inbox(f.bystanderId);
  assert.equal(mention?.kind, "mentioned");
  assert.match(String(mention?.detail.excerpt), /^@Ben and @Rhea/);
  // The reviewer participates and is mentioned: one notification, the mention.
  const reviewer = await f.kinds(f.reviewerId);
  assert.deepEqual(reviewer, ["mentioned"]);
  assert.equal(
    (await f.inbox(outsider)).length,
    0,
    "non-members never receive",
  );
});

void test("preferences resolve team over project over organization, and email follows in-app", async () => {
  const f = await fixture();
  const assign = (assigneeId: string | null) =>
    f.command({ type: "updateWorkItem", workItemId: f.itemId, assigneeId });
  await notifications.act(f.reviewerId, {
    action: "setPreferences",
    organizationId: f.organizationId,
    scope: "organization",
    scopeId: f.organizationId,
    rules: [{ kind: "assigned", inApp: false, email: false }],
  });
  await assign(f.reviewerId);
  assert.deepEqual(await f.kinds(f.reviewerId), []);
  await notifications.act(f.reviewerId, {
    action: "setPreferences",
    organizationId: f.organizationId,
    scope: "project",
    scopeId: f.projectId,
    rules: [{ kind: "assigned", inApp: true, email: true }],
  });
  await notifications.act(f.reviewerId, {
    action: "setPreferences",
    organizationId: f.organizationId,
    scope: "team",
    scopeId: f.teamId,
    rules: [{ kind: "assigned", inApp: true, email: false }],
  });
  await assign(null);
  await assign(f.reviewerId);
  const [n] = await f.inbox(f.reviewerId);
  assert.equal(n?.kind, "assigned");
  const emails = await db
    .select()
    .from(s.notificationEmail)
    .where(eq(s.notificationEmail.userId, f.reviewerId));
  assert.equal(emails.length, 0, "team rule disabled email");
  // Scope IDs from another organization are rejected.
  const other = await fixture();
  await assert.rejects(
    notifications.act(f.reviewerId, {
      action: "setPreferences",
      organizationId: f.organizationId,
      scope: "project",
      scopeId: other.projectId,
      rules: [{ kind: "assigned", inApp: false, email: false }],
    }),
    /unavailable/,
  );
});

void test("unwatching silences ambient updates but not direct requests", async () => {
  const f = await fixture();
  await f.command({
    type: "updateWorkItem",
    workItemId: f.itemId,
    assigneeId: f.reviewerId,
  });
  await notifications.act(f.reviewerId, {
    action: "watch",
    organizationId: f.organizationId,
    workItemId: f.itemId,
    watching: false,
  });
  const done = f.statuses.find((x) => x.category === "started")!.id;
  await f.command({
    type: "updateWorkItem",
    workItemId: f.itemId,
    statusId: done,
  });
  assert.deepEqual(await f.kinds(f.reviewerId), ["assigned"]);
  // A bystander who watches hears about status changes.
  await notifications.act(f.bystanderId, {
    action: "watch",
    organizationId: f.organizationId,
    workItemId: f.itemId,
    watching: true,
  });
  const todo = f.statuses.find((x) => x.category === "unstarted")!.id;
  await f.command({
    type: "updateWorkItem",
    workItemId: f.itemId,
    statusId: todo,
  });
  assert.deepEqual(await f.kinds(f.bystanderId), ["status_changed"]);
});

void test("inbox is scoped to the user and to current membership", async () => {
  const f = await fixture();
  await f.command({
    type: "updateWorkItem",
    workItemId: f.itemId,
    assigneeId: f.reviewerId,
  });
  const [n] = await f.inbox(f.reviewerId);
  // Another user cannot mark it read.
  await notifications.act(f.bystanderId, { action: "markRead", ids: [n!.id] });
  assert.equal((await f.inbox(f.reviewerId))[0]?.readAt, null);
  assert.equal((await notifications.unread(f.reviewerId))[f.organizationId], 1);
  await notifications.act(f.reviewerId, { action: "markRead", ids: [n!.id] });
  assert.equal(
    (await notifications.unread(f.reviewerId))[f.organizationId],
    undefined,
  );
  await db
    .delete(s.member)
    .where(
      and(
        eq(s.member.organizationId, f.organizationId),
        eq(s.member.userId, f.reviewerId),
      ),
    );
  // What the Better Auth membership hook does after removing a member.
  await refreshDirectories(db, [f.organizationId]);
  assert.equal((await f.inbox(f.reviewerId)).length, 0);
});

void test("email outbox sends once, retries failures, and skips former members", async () => {
  const f = await fixture();
  await db.delete(s.notificationEmail);
  await f.command({
    type: "updateWorkItem",
    workItemId: f.itemId,
    assigneeId: f.reviewerId,
  });
  const sent: { to: string; subject: string; key: string }[] = [];
  let fail = true;
  const send = async (e: {
    to: string;
    subject: string;
    idempotencyKey: string;
  }) => {
    if (fail) throw new Error("SMTP unavailable");
    sent.push({ to: e.to, subject: e.subject, key: e.idempotencyKey });
  };
  let clock = new Date();
  const now = () => clock;
  assert.deepEqual(await dispatchNotificationEmails(db, { send, now }), {
    sent: 0,
    skipped: 0,
    failed: 0,
    retrying: 1,
    claimed: 1,
  });
  // Not due yet: backoff holds it.
  assert.equal(
    (await dispatchNotificationEmails(db, { send, now })).retrying,
    0,
  );
  fail = false;
  clock = new Date(clock.getTime() + 5 * 60_000);
  assert.equal((await dispatchNotificationEmails(db, { send, now })).sent, 1);
  assert.equal((await dispatchNotificationEmails(db, { send, now })).sent, 0);
  assert.equal(sent.length, 1);
  assert.equal(sent[0]!.to, `${f.reviewerId}@example.test`);
  assert.match(sent[0]!.subject, /assigned PAY-1 to you: Safe retries/);

  await f.command({
    type: "updateWorkItem",
    workItemId: f.itemId,
    assigneeId: f.bystanderId,
  });
  await db
    .delete(s.member)
    .where(
      and(
        eq(s.member.organizationId, f.organizationId),
        eq(s.member.userId, f.bystanderId),
      ),
    );
  // What the Better Auth membership hook does after removing a member.
  await refreshDirectories(db, [f.organizationId]);
  assert.equal(
    (await dispatchNotificationEmails(db, { send, now })).skipped,
    1,
  );
});

void test("an email whose runner died is sent once more, with the same idempotency key, after its lease expires", async () => {
  const f = await fixture();
  await db.delete(s.notificationEmail);
  await f.command({
    type: "updateWorkItem",
    workItemId: f.itemId,
    assigneeId: f.reviewerId,
  });
  let clock = new Date();
  const now = () => clock;
  const keys: string[] = [];
  const record = async (e: { idempotencyKey: string }) =>
    void keys.push(e.idempotencyKey);
  // Runner A claims the row and hangs inside the provider call; to everyone
  // else that is indistinguishable from a crash.
  let releaseA!: () => void;
  const hung = new Promise<void>((resolve) => (releaseA = resolve));
  let sending!: () => void;
  const inside = new Promise<void>((resolve) => (sending = resolve));
  const runnerA = dispatchNotificationEmails(db, {
    now,
    send: async (e) => {
      keys.push(e.idempotencyKey);
      sending();
      await hung;
      throw new Error("connection reset");
    },
  });
  await inside;
  assert.equal(
    (await dispatchNotificationEmails(db, { now, send: record })).claimed,
    0,
    "the lease keeps other runners away",
  );
  clock = new Date(clock.getTime() + 3 * 60_000);
  assert.equal(
    (await dispatchNotificationEmails(db, { now, send: record })).sent,
    1,
  );
  // A finishes late and fails: its outcome no longer counts.
  releaseA();
  await runnerA;
  const [row] = await db.select().from(s.notificationEmail);
  assert.equal(row!.status, "sent");
  assert.equal(row!.attempts, 2);
  assert.equal(
    (await dispatchNotificationEmails(db, { now, send: record })).claimed,
    0,
  );
  assert.equal(keys.length, 2);
  assert.equal(keys[0], keys[1]);
  assert.equal(keys[0], `lictory-notification-${row!.notificationId}`);
});

void test("a kind someone turned off does not take the place of a broader one, and a large audience is written in full", async () => {
  const f = await fixture();
  const rule = (kind: string, inApp: boolean) => ({
    userId: f.reviewerId,
    organizationId: f.organizationId,
    scope: "organization" as const,
    scopeId: f.organizationId,
    kind,
    inApp,
    email: false,
  });
  await db
    .insert(s.notificationPreference)
    .values([
      rule("approval_invalidated", false),
      rule("specification_revised", true),
    ]);
  // More recipients than one insert statement carries.
  const crowd = Array.from({ length: 1200 }, () => crypto.randomUUID());
  await db.insert(s.user).values(
    crowd.map((id) => ({
      id,
      name: "Crowd Member",
      email: `${id}@example.test`,
    })),
  );
  await db.insert(s.member).values(
    crowd.map((userId) => ({
      id: crypto.randomUUID(),
      organizationId: f.organizationId,
      userId,
      role: "member",
      createdAt: new Date(),
    })),
  );
  // What the Better Auth membership hook does after adding members.
  await refreshDirectories(db, [f.organizationId]);
  const base = {
    actorId: f.ownerId,
    projectId: f.projectId,
    workItemId: f.itemId,
  };
  await db.transaction((tx) =>
    queueNotifications(tx, f.organizationId, [
      {
        ...base,
        userIds: [f.reviewerId],
        kind: "approval_invalidated",
        detail: { group: "revision" },
      },
      {
        ...base,
        userIds: [f.reviewerId, ...crowd],
        kind: "status_changed",
        detail: { group: "revision" },
      },
      {
        ...base,
        userIds: [f.reviewerId],
        kind: "specification_revised",
        detail: { group: "revision" },
      },
    ]),
  );
  const { notifications: written } = await processNotificationEvents(db);
  assert.equal(written, crowd.length + 1);
  assert.deepEqual(await f.kinds(f.reviewerId), ["status_changed"]);
});

void test("an event naming a kind this worker does not know waits for one that does", async () => {
  const f = await fixture();
  await db.insert(s.notificationEvent).values({
    organizationId: f.organizationId,
    notices: [
      { userIds: [f.reviewerId], kind: "kind_from_the_future", actorId: null },
    ],
  });
  const outcome = await processNotificationEvents(db);
  assert.equal(outcome.retrying, 1);
  const [event] = await queuedEvents(f.organizationId);
  assert.match(event!.lastError!, /Unknown notification kind/);
  // Retried a minute later by the clock that stamped it (the database's).
  const wait = event!.nextAttemptAt.getTime() - event!.createdAt.getTime();
  assert.ok(wait >= 60_000 && wait < 70_000, `retried after ${wait} ms`);
  assert.equal((await processNotificationEvents(db)).claimed, 0);
  assert.deepEqual(await f.kinds(f.reviewerId), []);
  // Leave nothing for the other tests' fan-outs to retry.
  await db
    .delete(s.notificationEvent)
    .where(eq(s.notificationEvent.id, event!.id));
});

const queuedEvents = (organizationId: string) =>
  db
    .select()
    .from(s.notificationEvent)
    .where(eq(s.notificationEvent.organizationId, organizationId));

void test("a command only queues its notifications; the fan-out writes them once", async () => {
  const f = await fixture();
  // Straight through the domain, without the fan-out the fixture runs.
  await executeMutation(
    db,
    { userId: f.ownerId },
    {
      protocol: PROTOCOL,
      id: crypto.randomUUID(),
      organizationId: f.organizationId,
      command: {
        type: "requestReview",
        workItemId: f.itemId,
        baseRevisionId: (await f.latest()).id,
        reviewId: crypto.randomUUID(),
        disciplineId: f.roles.Engineering,
        userId: f.reviewerId,
        required: true,
      },
    },
  );
  const [event] = await queuedEvents(f.organizationId);
  assert.ok(event, "the event committed with the command");
  assert.deepEqual(await f.kinds(f.reviewerId), [], "nothing is written yet");

  const first = await processNotificationEvents(db);
  assert.equal(first.notifications, 1);
  assert.equal(first.emails, 1);
  const [notice] = await f.inbox(f.reviewerId);
  assert.equal(notice?.kind, "review_requested");
  assert.equal(
    notice?.createdAt,
    event.createdAt.toISOString(),
    "a notification carries the time of its event",
  );
  assert.deepEqual(await queuedEvents(f.organizationId), []);
  assert.equal((await processNotificationEvents(db)).claimed, 0);
  assert.equal((await f.inbox(f.reviewerId)).length, 1);
});

void test("recipients are decided when an event is fanned out", async () => {
  const f = await fixture();
  const leaverId = crypto.randomUUID();
  await db.insert(s.user).values({
    id: leaverId,
    name: "Lee Leaver",
    email: `${leaverId}@example.test`,
  });
  await db.transaction((tx) =>
    queueNotifications(tx, f.organizationId, [
      {
        // Someone who is not a member, and an actor whose account is gone.
        userIds: [f.reviewerId, leaverId],
        kind: "status_changed",
        actorId: crypto.randomUUID(),
        projectId: f.projectId,
        workItemId: f.itemId,
        detail: { itemKey: "PAY-1", title: "Safe retries" },
        // The bystander watches the item; the reviewer opted out of it.
        watchers: true,
        skipUnwatched: true,
      },
    ]),
  );
  await notifications.act(f.bystanderId, {
    action: "watch",
    organizationId: f.organizationId,
    workItemId: f.itemId,
    watching: true,
  });
  await notifications.act(f.reviewerId, {
    action: "watch",
    organizationId: f.organizationId,
    workItemId: f.itemId,
    watching: false,
  });
  await processNotificationEvents(db);
  const [watched] = await f.inbox(f.bystanderId);
  assert.equal(watched?.kind, "status_changed");
  assert.equal(watched?.actorId, null);
  assert.deepEqual(await f.kinds(f.reviewerId), []);
  assert.deepEqual(
    await db
      .select()
      .from(s.notification)
      .where(eq(s.notification.userId, leaverId)),
    [],
  );
});

void test("an event that cannot be fanned out is retried, then set aside, without holding back the others", async () => {
  const f = await fixture();
  const [broken] = await db
    .insert(s.notificationEvent)
    .values({
      organizationId: f.organizationId,
      notices: [{ kind: "status_changed" } as never],
      createdAt: new Date(Date.now() - 60_000),
      nextAttemptAt: new Date(Date.now() - 60_000),
    })
    .returning();
  await db.transaction((tx) =>
    queueNotifications(tx, f.organizationId, [
      {
        userIds: [f.reviewerId],
        kind: "status_changed",
        actorId: f.ownerId,
        projectId: f.projectId,
        workItemId: f.itemId,
      },
    ]),
  );
  // The queued event is due at the database's now(), in microseconds; a
  // millisecond Date taken in the same millisecond would fall before it, so
  // the test clock starts at the next millisecond.
  let at = new Date(Date.now() + 1);
  const run = () => processNotificationEvents(db, { now: () => at });
  const first = await run();
  assert.equal(first.retrying, 1);
  assert.equal(first.notifications, 1, "the event behind it was delivered");
  assert.deepEqual(await f.kinds(f.reviewerId), ["status_changed"]);
  const waiting = async () =>
    (await queuedEvents(f.organizationId)).find((e) => e.id === broken!.id);
  assert.equal((await waiting())?.attempts, 1);
  assert.ok((await waiting())?.lastError);
  assert.equal((await run()).claimed, 0, "it waits for its backoff");
  for (let attempt = 2; attempt <= 5; attempt++) {
    at = new Date(at.getTime() + 60 * 60_000);
    await run();
  }
  assert.equal((await waiting())?.attempts, 5);
  assert.ok((await waiting())?.failedAt, "it is set aside after five attempts");
  at = new Date(at.getTime() + 60 * 60_000);
  assert.equal((await run()).claimed, 0);
  // Kept for inspection, then removed.
  at = new Date(at.getTime() + 8 * 24 * 60 * 60_000);
  await run();
  assert.equal(await waiting(), undefined);
});

void test("iteration start and completion notify project members once", async () => {
  const f = await fixture();
  await f.command({
    type: "updateProject",
    projectId: f.projectId,
    iterationMode: "manual",
  });
  const iterationId = crypto.randomUUID();
  await f.command({
    type: "createIteration",
    projectId: f.projectId,
    iterationId,
    name: "Sprint 1",
    goal: null,
    startsAt: "2026-01-05",
    endsAt: "2026-01-19",
  });
  await f.command({
    type: "startIteration",
    projectId: f.projectId,
    iterationId,
  });
  await f.command({
    type: "completeIteration",
    projectId: f.projectId,
    iterationId,
    carryOverTo: null,
  });
  const reviewer = await f.inbox(f.reviewerId);
  assert.deepEqual(reviewer.map((n) => n.kind).sort(), [
    "iteration_completed",
    "iteration_started",
  ]);
  assert.equal(reviewer[0]!.detail.projectName, "Payments");
  assert.deepEqual(await f.kinds(f.ownerId), [], "the actor is not notified");
  assert.deepEqual(await f.kinds(f.bystanderId), [], "non-members are not");
});

void test("projections equal a rebuild from the domain", async () => {
  const drift: string[] = [];
  for (const { id } of await db
    .select({ id: s.organization.id })
    .from(s.organization))
    drift.push(...(await projectionDrift(db, id)));
  assert.deepEqual(drift, []);
});

void test("an agent's question waits in Waiting on you; Updates lists and counts only its outcome", async () => {
  const f = await fixture();
  const agentId = crypto.randomUUID();
  await db.insert(s.agent).values({
    id: agentId,
    organizationId: f.organizationId,
    ownerId: f.reviewerId,
    createdById: f.reviewerId,
    kind: "external",
    name: "Forge",
    handle: "forge",
  });
  const sessionId = crypto.randomUUID();
  await db.insert(s.agentSession).values({
    id: sessionId,
    organizationId: f.organizationId,
    agentId,
    requestedById: f.reviewerId,
    title: "Fix refunds",
    prompt: "Fix refunds",
    status: "waiting",
  });
  await db.transaction((tx) =>
    queueNotifications(tx, f.organizationId, [
      {
        userIds: [f.reviewerId],
        kind: "agent_approval_requested",
        actorId: null,
        detail: { group: `ask:${sessionId}`, sessionId, agentName: "Forge" },
      },
      {
        userIds: [f.reviewerId],
        kind: "agent_session_finished",
        actorId: null,
        detail: {
          group: `finished:${sessionId}`,
          sessionId,
          agentName: "Forge",
          status: "completed",
        },
      },
    ]),
  );
  await processNotificationEvents(db);
  // The ask is written (it still emails and wakes agents)...
  const written = await db
    .select({ kind: s.notification.kind })
    .from(s.notification)
    .where(eq(s.notification.userId, f.reviewerId));
  assert.ok(written.some((n) => n.kind === "agent_approval_requested"));
  // ...but Updates shows the outcome alone, and counts it alone.
  assert.deepEqual(await f.kinds(f.reviewerId), ["agent_session_finished"]);
  assert.equal((await notifications.unread(f.reviewerId))[f.organizationId], 1);
  // Asked for by kind, it is listed.
  const asked = await notifications.list(f.reviewerId, {
    organizationId: f.organizationId,
    kinds: ["agent_approval_requested"],
  });
  assert.equal(asked.items.length, 1);
});
