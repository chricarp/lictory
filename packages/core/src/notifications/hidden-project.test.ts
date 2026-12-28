import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { and, eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import * as s from "@lictory/core/db/schema";
import {
  hiddenProject,
  traces,
  type HiddenProject,
} from "@lictory/core/domain/hidden-project.test-helper";
import { readingForSession } from "@lictory/core/domain/project-access";
import { processAgentEventDeliveries } from "@lictory/core/agent-events/delivery";
import { latestCursor, readAgentEvents } from "@lictory/core/agent-events/feed";
import {
  createWebhook,
  listSubscriptions,
  subscribeMcp,
} from "@lictory/core/agent-events/subscriptions";
import { queuePullRequestTransitions } from "@lictory/core/code/agent-events";
import { drainNotifications } from "@lictory/core/notifications/drain.test-helper";
import { dispatchNotificationEmails } from "@lictory/core/notifications/email";
import {
  queueNotifications,
  type NotificationNotice,
} from "@lictory/core/notifications/events";
import { createNotificationService } from "@lictory/core/notifications/service";

// Nobody outside a members-only project is told of it, and whoever leaves it
// is not told again of what they were told before
// (docs/internals/project-access.md#what-is-told-elsewhere).

process.env.DELIVERY_CREDENTIALS_KEY ??=
  "told-test-credentials-key-0123456789abcdef";
const adminUrl =
  process.env.SCHEMA_TEST_DATABASE_URL ??
  "postgresql://lictory:lictory@localhost:5432/postgres";
const databaseName = `lictory_told_test_${crypto.randomUUID().replaceAll("-", "")}`;
const admin = postgres(adminUrl, { max: 1, onnotice: () => undefined });
const url = new URL(adminUrl);
url.pathname = `/${databaseName}`;
const client = postgres(url.toString(), { max: 4, onnotice: () => undefined });
const db = drizzle(client, { schema: s });
const service = createNotificationService(db);
let created = false;
let f: HiddenProject;
before(async () => {
  await admin`CREATE DATABASE ${admin(databaseName)}`;
  created = true;
  await migrate(db, { migrationsFolder: "drizzle" });
  f = await hiddenProject(db);
  await drainNotifications(db);
});
after(async () => {
  await client.end();
  if (created) await admin`DROP DATABASE ${admin(databaseName)}`;
  await admin.end();
});

// Everything a notice can name the project by, each on its own: a writer
// that forgets the project's id must not tell of it either.
type Notice = Omit<NotificationNotice, "userIds" | "actorId">;
const noticesAbout = (): Record<string, Notice> => ({
  "its item": {
    kind: "assigned",
    projectId: f.projectId,
    workItemId: f.ids.workItemId,
    detail: { title: "Heliotrope story", itemKey: "HELIO-1" },
  },
  "its session": {
    kind: "agent_session_finished",
    detail: {
      sessionId: f.ids.sessionId,
      sessionTitle: "Heliotrope session",
      status: "completed",
    },
  },
  // On a pull request of one of its items, in a repository both use.
  "a write that failed": {
    kind: "code_write_failed",
    detail: {
      writeId: crypto.randomUUID(),
      summary: "Merge Heliotrope shared change",
      pullRequestId: f.ids.sharedPullRequestId,
    },
  },
  "its agent": {
    kind: "responsibility_failed",
    detail: { agentId: f.ids.agentId, agentName: "Heliotrope bot" },
  },
  "an open item it blocks": {
    kind: "relation_blocked",
    projectId: f.open.projectId,
    workItemId: f.open.itemId,
    detail: {
      itemKey: "PAY-1",
      blockerKey: "HELIO-1",
      blockerId: f.ids.workItemId,
    },
  },
  "its public channel": {
    kind: "channel_mentioned",
    channelId: f.ids.channelId,
    detail: { channelId: f.ids.channelId, channelName: "heliotrope-talk" },
  },
  "its space": {
    kind: "page_mentioned",
    spaceId: f.ids.spaceId,
    pageId: f.ids.pageId,
    detail: { pageTitle: "Heliotrope page", spaceId: f.ids.spaceId },
  },
  "its repository": {
    kind: "code_pull_request_merged",
    detail: {
      repositoryId: f.ids.repositoryId!,
      pullRequestTitle: "Heliotrope change",
    },
  },
  "its pull request in a shared repository": {
    kind: "code_pull_request_merged",
    detail: {
      repositoryId: f.open.repositoryId,
      codePullRequestId: f.ids.sharedPullRequestId!,
      pullRequestTitle: "Heliotrope shared change",
    },
  },
});

async function tell(userIds: string[]) {
  await db.transaction(async (tx) => {
    // One event each: notices of one event compete for a person's slot.
    for (const notice of Object.values(noticesAbout()))
      await queueNotifications(tx, f.organizationId, [
        { ...notice, userIds, actorId: null },
      ]);
  });
  await drainNotifications(db);
}

const stored = async (userIds: string[]) => ({
  notifications: await db
    .select()
    .from(s.notification)
    .where(inArray(s.notification.userId, userIds)),
  events: await db
    .select()
    .from(s.agentEvent)
    .where(inArray(s.agentEvent.userId, userIds)),
});

void test("nobody outside the project is told of it", async () => {
  const outsiders = [f.olga, f.ben];
  assert.deepEqual(traces(f, await stored(outsiders)), []);
  // Watching is no way in either.
  await db.insert(s.workItemWatcher).values({
    organizationId: f.organizationId,
    workItemId: f.ids.workItemId!,
    userId: f.ben,
    watching: true,
  });
  await tell(outsiders);
  assert.deepEqual(traces(f, await stored(outsiders)), []);
});

void test("a pull request of items in both projects is told to each person in one they read", async () => {
  // Assigned: the open item is Ben's, the hidden one Cleo's.
  const assign = (id: string, assigneeId: string) =>
    db.update(s.workItem).set({ assigneeId }).where(eq(s.workItem.id, id));
  await assign(f.open.itemId, f.ben);
  await assign(f.ids.workItemId!, f.cleo);
  const [row] = await db
    .select({ before: s.codePullRequest, repository: s.codeRepository })
    .from(s.codePullRequest)
    .innerJoin(
      s.codeRepository,
      eq(s.codeRepository.id, s.codePullRequest.repositoryId),
    )
    .where(eq(s.codePullRequest.id, f.open.pullRequestId));
  await db.delete(s.notificationEvent);
  await db.transaction((tx) =>
    queuePullRequestTransitions(tx, row!.repository, row!.before, {
      ...row!.before,
      state: "merged",
    }),
  );
  const queued = await db.select().from(s.notificationEvent);
  assert.deepEqual(
    queued
      .flatMap((e) => e.notices)
      .map((n) => [n.projectId, n.userIds])
      .sort(),
    [
      [f.open.projectId, [f.ben]],
      [f.projectId, [f.cleo]],
    ].sort(),
  );
  await drainNotifications(db);
});

void test("an agent's session subscribes to nothing that outlives it", async () => {
  await assert.rejects(
    subscribeMcp(
      db,
      {
        userId: f.ada,
        tokenId: "token",
        agent: {
          id: f.open.agentId,
          organizationId: f.organizationId,
          name: "Forge",
          handle: "forge",
          access: "write",
          projectIds: null,
          sessionId: f.openSession,
        },
      },
      {},
    ),
    /waitForEvents/,
  );
});

void test("whoever leaves the project is not told again of what they were told", async () => {
  const received: string[] = [];
  const server = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk: Buffer) => (body += chunk.toString("utf8")));
    request.on("end", () => {
      received.push(body);
      response.writeHead(200);
      response.end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const allowed = process.env.AGENT_EVENTS_ALLOW_PRIVATE_NETWORKS;
  process.env.AGENT_EVENTS_ALLOW_PRIVATE_NETWORKS = "true";
  try {
    const webhook = {
      name: "Wake me",
      url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/hook`,
      secret: "secret",
      organizationId: f.organizationId,
      eventTypes: [],
    };
    await createWebhook(db, f.cleo, webhook);
    await createWebhook(db, f.cleo, { ...webhook, projectIds: [f.projectId] });
    const start = String((await latestCursor(db, f.cleo)).seq);
    const before = (await stored([f.cleo])).notifications.length;
    await tell([f.cleo]);
    const told = await stored([f.cleo]);
    // Seven kinds reach an inbox; the pull requests, agents only.
    assert.equal(told.notifications.length - before, 7);
    const list = await service.list(f.cleo, {
      organizationId: f.organizationId,
    });
    assert.ok(traces(f, list).includes("sessionId"));
    const events = () =>
      readAgentEvents(db, { userId: f.cleo }, { after: start });
    assert.equal((await events()).events.length, 6);
    const pending = async () =>
      (await listSubscriptions(db, f.cleo)).map((each) => each.pending).sort();
    assert.deepEqual(await pending(), [1, 6]);
    await f.web(f.cleo)("setNotificationPreferences", {
      scope: "project",
      scopeId: f.projectId,
      rules: [{ kind: "assigned", inApp: true, email: false }],
    });

    // A session of another project is held to its own, whoever its person is.
    await readingForSession(f.open.projectId, async () => {
      assert.deepEqual(
        traces(f, await service.list(f.cleo, { limit: 100 })),
        [],
      );
      assert.deepEqual(traces(f, await events()), []);
    });

    await f.web(f.ada)("setProjectMember", {
      projectId: f.projectId,
      userId: f.cleo,
      role: null,
    });
    const now = await service.list(f.cleo, { limit: 100 });
    assert.deepEqual(traces(f, now), []);
    assert.deepEqual(now.unread, {});
    assert.deepEqual(
      traces(f, await service.preferences(f.cleo, f.organizationId)),
      [],
    );
    assert.deepEqual((await events()).events, []);
    assert.deepEqual(await pending(), [0, 0]);
    assert.deepEqual(traces(f, await listSubscriptions(db, f.cleo)), []);
    // Not even how many there were.
    assert.deepEqual(await service.act(f.cleo, { action: "markRead" }), {
      ok: true,
      affected: 0,
    });
    assert.deepEqual(
      await service.act(f.cleo, {
        action: "archive",
        ids: told.notifications.map((n) => n.id),
      }),
      { ok: true, affected: 0 },
    );
    const sent: unknown[] = [];
    await dispatchNotificationEmails(db, {
      baseUrl: "https://lictory.test",
      send: async ({ react, ...email }) => {
        void react;
        if (email.to.startsWith("cleo")) sent.push(email);
      },
    });
    assert.deepEqual(sent, []);
    assert.equal(
      (
        await db
          .select()
          .from(s.notificationEmail)
          .where(
            and(
              eq(s.notificationEmail.userId, f.cleo),
              eq(s.notificationEmail.status, "sent"),
            ),
          )
      ).length,
      0,
    );
    assert.equal((await processAgentEventDeliveries(db)).delivered, 0);
    assert.deepEqual(received, []);
  } finally {
    if (allowed === undefined)
      delete process.env.AGENT_EVENTS_ALLOW_PRIVATE_NETWORKS;
    else process.env.AGENT_EVENTS_ALLOW_PRIVATE_NETWORKS = allowed;
    server.closeAllConnections();
    server.close();
  }
});
