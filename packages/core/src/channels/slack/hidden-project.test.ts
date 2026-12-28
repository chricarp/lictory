import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { desc, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import * as s from "@lictory/core/db/schema";
import {
  hiddenProject,
  traces,
  type HiddenProject,
} from "@lictory/core/domain/hidden-project.test-helper";
import { installFactoryLoop } from "@lictory/core/factory/loop";
import { appendSystemMessage } from "@lictory/core/channels/writer";
import { slackClient } from "@lictory/core/channels/slack/api";
import {
  completeSlackInstall,
  readSlackConnection,
  saveSlackApp,
  startSlackInstall,
} from "@lictory/core/channels/slack/installation";
import {
  linkSlackChannel,
  listSlackChannels,
} from "@lictory/core/channels/slack/links";
import {
  processSlackEvents,
  receiveSlackRequest,
} from "@lictory/core/channels/slack/inbound";
import { processChannelMirrors } from "@lictory/core/channels/slack/outbound";
import { createFakeSlack } from "../../../../../scripts/e2e-fakes/slack";

// What Slack hears of a members-only project, and what its links tell
// (docs/internals/project-access.md#what-is-told-elsewhere).

process.env.DELIVERY_CREDENTIALS_KEY ??=
  "slack-test-credentials-key-0123456789";
const adminUrl =
  process.env.SCHEMA_TEST_DATABASE_URL ??
  "postgresql://lictory:lictory@localhost:5432/postgres";
const databaseName = `lictory_slack_hidden_test_${crypto.randomUUID().replaceAll("-", "")}`;
const admin = postgres(adminUrl, { max: 1, onnotice: () => undefined });
const url = new URL(adminUrl);
url.pathname = `/${databaseName}`;
const client = postgres(url.toString(), { max: 4, onnotice: () => undefined });
const db = drizzle(client, { schema: s });
let created = false;
let f: HiddenProject;

const app = {
  appId: "A0HIDDEN",
  clientId: "1000001.2000001",
  clientSecret: "01aabbccddeeff00112233445566778",
  signingSecret: "01ffeeddccbbaa99887766554433221",
  teamId: "T0HIDDEN",
  teamName: "Fjord",
  botUserId: "U0BOT",
  botId: "B0BOT",
};
const fake = createFakeSlack({
  app,
  deliver: (request) =>
    receiveSlackRequest(db, {
      organizationId: f.organizationId,
      kind: "events",
      headers: request.headers,
      body: request.body,
    }),
});
const slack = slackClient({ fetch: fake.fetch });

async function drain() {
  for (let i = 0; i < 20; i++) {
    await fake.settled();
    const events = await processSlackEvents(db, slack);
    const mirrors = await processChannelMirrors(db, slack);
    await fake.settled();
    if (!events.claimed && !mirrors.claimed) return;
  }
  throw new Error("The worker did not settle.");
}
const link = (userId: string, channelId: string, slackChannelId: string) =>
  linkSlackChannel(db, slack, userId, {
    organizationId: f.organizationId,
    channelId,
    slackChannelId,
  });
const sent = () => fake.calls.filter((c) => c.method === "chat.postMessage");
const latest = async (channelId: string) =>
  (
    await db
      .select()
      .from(s.channelMessage)
      .where(eq(s.channelMessage.channelId, channelId))
      .orderBy(desc(s.channelMessage.sequence))
      .limit(1)
  )[0]!;

before(async () => {
  await admin`CREATE DATABASE ${admin(databaseName)}`;
  created = true;
  await migrate(db, { migrationsFolder: "drizzle" });
  installFactoryLoop(db);
  f = await hiddenProject(db);
  // The links here are made through the fake Slack.
  await db.delete(s.channelMirror);
  await db.delete(s.channelExternalLink);
  await db.update(s.user).set({ emailVerified: true });
  fake.setEventsUrl(
    `https://lictory.test/api/slack/events/${f.organizationId}`,
  );
  for (const [id, userId] of [
    ["UBEN", f.ben],
    ["UCLEO", f.cleo],
  ] as const) {
    const [person] = await db
      .select()
      .from(s.user)
      .where(eq(s.user.id, userId));
    fake.addPerson({ id, name: person!.name, email: person!.email });
  }
  await saveSlackApp(
    db,
    f.olga,
    { organizationId: f.organizationId, ...app },
    { client: slack },
  );
  const authorize = new URL(
    (await startSlackInstall(db, f.olga, f.organizationId)).url,
  );
  await completeSlackInstall(db, slack, {
    userId: f.olga,
    state: authorize.searchParams.get("state")!,
    code: fake.authorize(authorize.searchParams.get("redirect_uri")!),
  });
  fake.addChannel({ id: "C0OPEN", name: "general" });
  fake.addChannel({ id: "C0WIDE", name: "wide" });
  fake.addChannel({ id: "C0SECRET", name: "heliotrope-talk", isPrivate: true });
});
after(async () => {
  await client.end();
  if (created) await admin`DROP DATABASE ${admin(databaseName)}`;
  await admin.end();
});

void test("a members-only project's channel links only to a private Slack channel", async () => {
  await assert.rejects(
    link(f.ada, f.ids.channelId!, "C0WIDE"),
    /members-only project/,
  );
  await link(f.ada, f.ids.channelId!, "C0SECRET");
  await link(f.ada, f.open.channelId, "C0OPEN");
});

void test("its link is told to nobody outside the project", async () => {
  const channels = await listSlackChannels(db, slack, f.olga, f.organizationId);
  assert.deepEqual(channels.channels.map((c) => c.id).sort(), [
    "C0OPEN",
    "C0WIDE",
  ]);
  const count = async (userId: string) =>
    (await readSlackConnection(db, userId, f.organizationId)).connection
      .linkedChannels;
  assert.equal(await count(f.olga), 1);
  assert.equal(await count(f.ada), 2);
  // Someone who names it is not told what holds it.
  const channelId = crypto.randomUUID();
  await f.web(f.ben)("createChannel", {
    channelId,
    kind: "private",
    name: "bens",
  });
  await assert.rejects(
    link(f.ben, channelId, "C0SECRET"),
    (error: unknown) =>
      error instanceof Error && error.message.includes("can't be linked"),
  );
});

void test("an agent answers in Slack only whoever reads the channel", async () => {
  // How often the agent was called: its mention is what calls it.
  const called = async () =>
    (
      await db
        .select({ body: s.channelMessage.body })
        .from(s.channelMessage)
        .where(eq(s.channelMessage.channelId, f.ids.channelId!))
    ).filter((m) => m.body.includes(`agent:${f.open.agentId}`)).length;
  const before = await called();
  await fake.say({ channel: "C0SECRET", user: "UBEN", text: "@forge go" });
  await drain();
  // What Ben writes there is a guest's: he does not read the channel.
  const { body, authorUserId } = await latest(f.ids.channelId!);
  assert.deepEqual([body, authorUserId], ["@forge go", null]);
  assert.equal(await called(), before);
  await fake.say({ channel: "C0SECRET", user: "UCLEO", text: "@forge go" });
  await drain();
  assert.equal(await called(), before + 1);
});

void test("another channel's Slack hears nothing of it", async () => {
  const before = sent().length;
  const card = (payload: Record<string, unknown>, body: string) =>
    db.transaction((tx) =>
      appendSystemMessage(tx, {
        organizationId: f.organizationId,
        channelId: f.open.channelId,
        actorId: f.ada,
        kind: "card",
        body,
        payload,
      }),
    );
  await card({ workItemId: f.ids.workItemId }, "Heliotrope story");
  await card({ sessionId: f.ids.sessionId }, "Heliotrope session");
  await card({ workItemId: f.open.itemId }, "Refund retries");
  await drain();
  const told = sent().slice(before);
  assert.equal(told.length, 1);
  assert.deepEqual(traces(f, told), []);
});

void test("nothing more is sent once everyone in Slack reads the channel", async () => {
  const post = (body: string) =>
    f.web(f.ada)("postChannelMessage", { channelId: f.ids.channelId, body });
  await post("Heliotrope one");
  await drain();
  assert.match(JSON.stringify(sent().at(-1)), /Heliotrope one/);
  const before = sent().length;
  fake.addChannel({ id: "C0SECRET", name: "heliotrope-talk" });
  await post("Heliotrope two");
  await drain();
  assert.equal(sent().length, before);
  const [failing] = await db
    .select()
    .from(s.channelExternalLink)
    .where(eq(s.channelExternalLink.externalId, "C0SECRET"));
  assert.equal(failing!.health, "failing");
  assert.match(failing!.lastError!, /private Slack channel/);
});
