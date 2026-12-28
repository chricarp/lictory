import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import { zeroDrizzle } from "@rocicorp/zero/server/adapters/drizzle";
import * as s from "@lictory/core/db/schema";
import {
  hiddenProject,
  traces,
  type HiddenProject,
} from "@lictory/core/domain/hidden-project.test-helper";
import { queries } from "@lictory/zero/queries";
import { schema } from "@lictory/zero/schema";

// Every synced query, compiled by Zero to SQL and run against a disposable
// database: whoever is not in a members-only project gets nothing of it,
// even naming its ids (docs/internals/project-access.md), and its members
// get all of it.

const adminUrl =
  process.env.SCHEMA_TEST_DATABASE_URL ??
  "postgresql://lictory:lictory@localhost:5432/postgres";
const databaseName = `lictory_hidden_queries_test_${crypto.randomUUID().replaceAll("-", "")}`;
const admin = postgres(adminUrl, { max: 1, onnotice: () => undefined });
const url = new URL(adminUrl);
url.pathname = `/${databaseName}`;
const client = postgres(url.toString(), { max: 4, onnotice: () => undefined });
const db = drizzle(client, { schema: s });
const zql = zeroDrizzle(schema, db);
let created = false;
let f: HiddenProject;

before(async () => {
  await admin`CREATE DATABASE ${admin(databaseName)}`;
  created = true;
  await migrate(db, { migrationsFolder: "drizzle" });
  f = await hiddenProject(db);
});
after(async () => {
  await client.end();
  if (created) await admin`DROP DATABASE ${admin(databaseName)}`;
  await admin.end();
});

// Zero keeps a mark of its own (`~`) beside the queries.
type Name = Exclude<keyof typeof queries, "~">;
function subscribe(name: Name, userID: string, args: Record<string, unknown>) {
  const query = (
    queries[name] as {
      fn: (input: { args: unknown; ctx: { userID: string } }) => unknown;
    }
  ).fn({
    args: { organizationId: f.organizationId, ...args },
    ctx: { userID },
  });
  return zql.run(query as Parameters<typeof zql.run>[0]);
}

// Each query asked for what the hidden project holds; a new query needs an
// entry. `everyone`: it holds nothing of a project.
const asked = (): Record<Name, Record<string, unknown>[] | "everyone"> => {
  const { ids } = f;
  const item = [{ workItemId: ids.workItemId }];
  const page = [{ pageId: ids.pageId }];
  const channel = [{ channelId: ids.channelId }];
  const space = [{ spaceId: ids.spaceId }];
  const session = [{ sessionId: ids.sessionId, limit: 500 }];
  return {
    memberships: "everyone",
    organization: [{}],
    workItem: item,
    workItemReadiness: item,
    spaces: [{}],
    page,
    spacePullRequests: space,
    workItemKnowledge: item,
    pageWork: page,
    spaceWork: space,
    projectContext: [{ projectId: ids.projectId }],
    itemPageLinks: [{}],
    myPagePullRequests: [{}],
    pagePullRequestReviews: [{ pageIds: [ids.pageId] }],
    factory: [{}],
    factorySessions: [{ limit: 500 }],
    workItemSessions: [{ workItemIds: [ids.workItemId] }],
    factorySession: session,
    factorySessionMembers: session,
    factorySessionEvents: [...session, { ...session[0], memberId: "helper" }],
    mySpaceAccess: [{}],
    channels: [{}],
    myChannelMemberships: [{}],
    directConversationMembers: "everyone",
    channelMembers: channel,
    channelMessages: [
      { ...channel[0], limit: 1000 },
      { ...channel[0], limit: 1000, fromSequence: 0 },
      { ...channel[0], limit: 1000, beforeSequence: 100 },
    ],
    channelThread: [{ ...channel[0], rootMessageId: ids.channelMessageId }],
    myChannelThreads: [{}],
    channelMessagesById: [
      { messageIds: [ids.channelMessageId, ids.channelReplyId] },
    ],
    channelExternalLink: channel,
    channelMirrorFailures: channel,
    workItemConversations: [{ workItemId: ids.promotedItemId }],
    savedViews: [{}],
    codeHosts: [{}],
    codeList: [
      { type: "codePullRequest", facet: "open", limit: 500 },
      { type: "codeIssue", facet: "open", limit: 500 },
    ],
    codePullRequest: [
      { pullRequestId: ids.pullRequestId },
      { pullRequestId: ids.sharedPullRequestId },
      { pullRequestId: f.open.pullRequestId },
    ],
    codePullRequests: [
      {
        pullRequestIds: [
          ids.pullRequestId,
          ids.sharedPullRequestId,
          f.open.pullRequestId,
        ],
      },
    ],
    codeWrites: [{}],
    workItemCode: item,
  };
};

void test("no synced query gives an outsider anything of a members-only project", async () => {
  const all = asked();
  assert.deepEqual(
    Object.keys(all).sort(),
    Object.keys(queries)
      .filter((name) => name !== "~")
      .sort(),
  );
  const told: string[] = [];
  const empty: string[] = [];
  for (const [name, inputs] of Object.entries(all) as [
    Name,
    ReturnType<typeof asked>[Name],
  ][])
    for (const args of inputs === "everyone" ? [] : inputs) {
      for (const userId of [f.olga, f.ben]) {
        const found = traces(f, await subscribe(name, userId, args));
        if (found.length) told.push(`${name}: ${found.join(", ")}`);
      }
      // Nothing for its members either would prove nothing.
      if (!traces(f, await subscribe(name, f.cleo, args)).length)
        empty.push(`${name} ${JSON.stringify(args)}`);
    }
  assert.deepEqual(told, []);
  assert.deepEqual(empty, []);
});

void test("leaving the project removes its rows, joining brings them", async () => {
  const all = asked();
  const tracesOf = async (userId: string) => {
    const found = new Set<string>();
    for (const [name, inputs] of Object.entries(all) as [
      Name,
      ReturnType<typeof asked>[Name],
    ][])
      for (const args of inputs === "everyone" ? [] : inputs)
        for (const trace of traces(f, await subscribe(name, userId, args)))
          found.add(trace);
    return [...found];
  };
  const { projectId } = f.ids;
  await f.web(f.ada)("setProjectMember", {
    projectId,
    userId: f.ben,
    role: "member",
  });
  assert.ok((await tracesOf(f.ben)).includes("workItemId"));
  await f.web(f.ada)("setProjectMember", {
    projectId,
    userId: f.ben,
    role: null,
  });
  assert.deepEqual(await tracesOf(f.ben), []);
  // Open to everyone, and closed again.
  await f.web(f.ada)("setProjectVisibility", {
    projectId,
    visibility: "organization",
  });
  assert.ok((await tracesOf(f.olga)).includes("workItemId"));
  await f.web(f.ada)("setProjectVisibility", {
    projectId,
    visibility: "members",
  });
  assert.deepEqual(await tracesOf(f.olga), []);
});
