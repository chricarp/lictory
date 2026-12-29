import { report } from "@lictory/core/factory/machines/machines.test-helper";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import * as s from "@lictory/core/db/schema";
import { PROTOCOL, type Command } from "@lictory/core/contracts/protocol";
import { seedOrganization } from "@lictory/core/domain/organization";
import {
  advanceSchedules,
  executeMutation,
} from "@lictory/core/domain/service";
import { processNotificationEvents } from "@lictory/core/notifications/events";
import { dueKeys, dueWork } from "@lictory/core/jobs/due";

// The planner's answers agree with what each job would claim: nothing on
// an empty database, now for queued work, the right time for work that
// becomes due by the clock, whatever the column's time type.

const adminUrl =
  process.env.SCHEMA_TEST_DATABASE_URL ??
  "postgresql://lictory:lictory@localhost:5432/postgres";
const databaseName = `lictory_due_test_${crypto.randomUUID().replaceAll("-", "")}`;
const admin = postgres(adminUrl, { max: 1, onnotice: () => undefined });
const url = new URL(adminUrl);
url.pathname = `/${databaseName}`;
const client = postgres(url.toString(), { max: 4, onnotice: () => undefined });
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

// Within a few seconds of the expected delay (the statement's own time and
// a slow machine).
const near = (actual: number | null, expected: number) =>
  assert.ok(
    actual !== null && Math.abs(actual - expected) < 5_000,
    `expected about ${expected} ms, got ${actual}`,
  );

async function organization() {
  const organizationId = crypto.randomUUID();
  const userId = crypto.randomUUID();
  await db
    .insert(s.user)
    .values({ id: userId, name: "Owner", email: `${userId}@example.test` });
  await db.insert(s.organization).values({
    id: organizationId,
    name: "Org",
    slug: organizationId,
    createdAt: new Date(),
  });
  await db.insert(s.member).values({
    id: crypto.randomUUID(),
    organizationId,
    userId,
    role: "owner",
    createdAt: new Date(),
  });
  await seedOrganization(db, organizationId);
  const projectId = crypto.randomUUID();
  const command: Command = {
    type: "createProject",
    visibility: "organization",
    projectId,
    name: "Payments",
    key: "PAY",
  };
  await executeMutation(
    db,
    { userId },
    { protocol: PROTOCOL, id: crypto.randomUUID(), organizationId, command },
  );
  return { organizationId, userId, projectId };
}

void test("an empty database has nothing due", async () => {
  const due = await dueWork(db);
  assert.deepEqual(Object.keys(due).sort(), [...dueKeys].sort());
  for (const key of dueKeys) assert.equal(due[key], null, key);
});

void test("notification events are due when queued and again when their retry is", async () => {
  const { organizationId } = await organization();
  // Creating the project queued nothing for anyone else; drain anyway.
  await processNotificationEvents(db);
  assert.equal((await dueWork(db)).notification, null);
  const [event] = await db
    .insert(s.notificationEvent)
    .values({ organizationId, notices: [] })
    .returning();
  assert.ok((await dueWork(db)).notification! <= 0);
  await db
    .update(s.notificationEvent)
    .set({ nextAttemptAt: sql`now() + interval '10 minutes'` })
    .where(eq(s.notificationEvent.id, event!.id));
  near((await dueWork(db)).notification, 10 * 60_000);
  // The job agrees: nothing to claim before then.
  assert.equal((await processNotificationEvents(db)).claimed, 0);
  await db.delete(s.notificationEvent);
});

void test("a running chat is due when its lease runs out", async () => {
  const { organizationId, userId } = await organization();
  const chatId = crypto.randomUUID();
  await db.insert(s.intelligenceChat).values({
    id: chatId,
    organizationId,
    userId,
  });
  await db.insert(s.intelligenceChatRun).values({
    id: crypto.randomUUID(),
    chatId,
    status: "running",
    assistantId: crypto.randomUUID(),
    position: 0,
    checkpoint: {},
    leaseToken: "lease",
    leaseUntil: sql`now() + interval '60 seconds'`,
  });
  near((await dueWork(db)).chat, 60_000);
  await db
    .update(s.intelligenceChatRun)
    .set({ status: "queued", leaseUntil: null })
    .where(eq(s.intelligenceChatRun.chatId, chatId));
  assert.ok((await dueWork(db)).chat! <= 0);
  await db.delete(s.intelligenceChatRun);
});

void test("automatic cycles are due when a project lacks them, then when the active one ends", async () => {
  const { projectId } = await organization();
  await db
    .update(s.project)
    .set({ iterationMode: "automatic" })
    .where(eq(s.project.id, projectId));
  assert.ok((await dueWork(db)).schedules! <= 0);
  await advanceSchedules(db);
  const [active] = await db
    .select()
    .from(s.iteration)
    .where(eq(s.iteration.projectId, projectId))
    .orderBy(s.iteration.number)
    .limit(1);
  assert.equal(active?.state, "active");
  near((await dueWork(db)).schedules, active.endsAt.getTime() - Date.now());
  // Nothing changes before then.
  assert.equal((await advanceSchedules(db)).changedOrganizations, 0);
  await db
    .update(s.project)
    .set({ iterationMode: "manual" })
    .where(eq(s.project.id, projectId));
  assert.equal((await dueWork(db)).schedules, null);
});

void test("a hosted session is due at lease expiry, then its branch at publication time", async () => {
  const { organizationId, userId } = await organization();
  const agentId = crypto.randomUUID();
  await db.insert(s.agent).values({
    id: agentId,
    organizationId,
    name: "Forge",
    handle: "forge",
    ownerId: userId,
    createdById: userId,
    kind: "hosted",
  });
  const sessionId = crypto.randomUUID();
  await db.insert(s.agentSession).values({
    id: sessionId,
    organizationId,
    agentId,
    requestedById: userId,
    title: "Test",
    prompt: "Test",
    status: "running",
    workingSince: sql`now() - interval '3 hours'`,
    leaseExpiresAt: sql`now() + interval '60 seconds'`,
  });
  near((await dueWork(db))["factory-leases"], 60_000);
  await db
    .update(s.agentSession)
    .set({
      status: "completed",
      leaseExpiresAt: null,
      workingSince: null,
      publicationDueAt: sql`now() + interval '2 minutes'`,
    })
    .where(eq(s.agentSession.id, sessionId));
  near((await dueWork(db)).code, 120_000);
  await db.delete(s.agent).where(eq(s.agent.id, agentId));
});

void test("the dispatcher is due only with live claims or a runner online for a Build project", async () => {
  const { organizationId, userId, projectId } = await organization();
  await db.insert(s.autonomyPolicy).values({
    organizationId,
    projectId,
    level: "build",
    implementerAgentIds: [],
    maxConcurrentSessions: 1,
    autopilotRequires: [],
    version: 1,
    updatedById: userId,
  });
  assert.equal((await dueWork(db)).factory, null, "no runner");
  const runnerId = crypto.randomUUID();
  await db.insert(s.runner).values({
    id: runnerId,
    organizationId,
    name: "Laptop",
    credentialPrefix: "lr_test",
    protocol: 2,
    report: report(),
    credentialHash: `test-${runnerId}`,
    createdById: userId,
    lastSeenAt: new Date(Date.now() - 10 * 60_000),
  });
  assert.equal((await dueWork(db)).factory, null, "runner offline");
  await db
    .update(s.runner)
    .set({ lastSeenAt: new Date() })
    .where(eq(s.runner.id, runnerId));
  assert.equal((await dueWork(db)).factory, 0, "runner online");
  await db.delete(s.runner).where(eq(s.runner.id, runnerId));
  await db
    .delete(s.autonomyPolicy)
    .where(eq(s.autonomyPolicy.organizationId, organizationId));
});

void test("connectors are due when their tool list is older than the refresh period", async () => {
  const { organizationId, userId } = await organization();
  const [connector] = await db
    .insert(s.connector)
    .values({
      id: crypto.randomUUID(),
      organizationId,
      name: "Docs",
      key: "docs",
      url: "https://mcp.example.test",
      createdById: userId,
    })
    .returning();
  assert.ok((await dueWork(db)).connectors! <= 0, "never checked");
  await db
    .update(s.connector)
    .set({ lastCheckedAt: new Date() })
    .where(eq(s.connector.id, connector!.id));
  near((await dueWork(db)).connectors, 6 * 60 * 60_000);
  await db.delete(s.connector).where(eq(s.connector.id, connector!.id));
});

void test("a planner statement waiting for a lock fails within its bound, then answers again", async () => {
  const holder = postgres(url.toString(), {
    max: 1,
    onnotice: () => undefined,
  });
  let release!: () => void;
  const released = new Promise<void>((resolve) => (release = resolve));
  let held!: () => void;
  const locked = new Promise<void>((resolve) => (held = resolve));
  // What a migration holds while it rewrites a table the planner reads.
  const holding = holder.begin(async (tx) => {
    await tx`lock table organization_deletion in access exclusive mode`;
    held();
    await released;
  });
  try {
    await locked;
    const started = Date.now();
    await assert.rejects(dueWork(db, 300), (error: { code?: string }) => {
      assert.equal(error.code, "PLAN_TIMEOUT");
      return true;
    });
    assert.ok(Date.now() - started < 3_000);
  } finally {
    release();
    await holding;
    await holder.end();
  }
  assert.equal((await dueWork(db))["organization-deletion"], null);
});

void test("jobs on the process clock are planned on it when it disagrees with the database's", async () => {
  const { organizationId, userId } = await organization();
  await db.insert(s.organizationDeletion).values({
    organizationId,
    requestedById: userId,
    deleteAfter: new Date(Date.now() + 10 * 60_000),
  });
  const real = Date.now;
  try {
    near((await dueWork(db))["organization-deletion"], 10 * 60_000);
    // The worker's clock is a minute behind: it claims a minute later.
    Date.now = () => real() - 60_000;
    near((await dueWork(db))["organization-deletion"], 11 * 60_000);
    // A minute ahead: a minute sooner.
    Date.now = () => real() + 60_000;
    near((await dueWork(db))["organization-deletion"], 9 * 60_000);
  } finally {
    Date.now = real;
    await db
      .delete(s.organizationDeletion)
      .where(eq(s.organizationDeletion.organizationId, organizationId));
  }
});
