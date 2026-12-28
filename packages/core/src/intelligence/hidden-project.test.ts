import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { MockLanguageModelV4 } from "ai/test";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import * as s from "@lictory/core/db/schema";
import { itemReviewContext } from "@lictory/core/ai/context";
import { noEffects } from "@lictory/core/capabilities/core";
import {
  hiddenProject,
  mark,
  traces,
  type HiddenProject,
} from "@lictory/core/domain/hidden-project.test-helper";
import { processChatRuns } from "@lictory/core/intelligence/chat/runner";
import { submitChatRun } from "@lictory/core/intelligence/chat/runs";
import type {
  ChatContext,
  ChatMessage,
} from "@lictory/core/intelligence/chat/shared";
import { chatGenerator } from "@lictory/core/intelligence/chat/step";
import { withholdHiddenProjects } from "@lictory/core/intelligence/chat/hidden";
import {
  getChatSnapshot,
  listChats,
  openChat,
} from "@lictory/core/intelligence/chat/store";
import { composeIntelligenceContext } from "@lictory/core/intelligence/compose";
import {
  createIntelligenceContext,
  intelligenceContextHistory,
  listIntelligenceContext,
  reviseIntelligenceContext,
  setIntelligenceContextArchived,
} from "@lictory/core/intelligence/server";

// What Lictory Intelligence is told and tells of a members-only project
// (docs/internals/project-access.md): a prompt about a project carries what
// everyone who reads it may read, and a conversation what its person reads
// now.

const adminUrl =
  process.env.SCHEMA_TEST_DATABASE_URL ??
  "postgresql://lictory:lictory@localhost:5432/postgres";
const databaseName = `lictory_hidden_ai_test_${crypto.randomUUID().replaceAll("-", "")}`;
const admin = postgres(adminUrl, { max: 1, onnotice: () => undefined });
const url = new URL(adminUrl);
url.pathname = `/${databaseName}`;
const client = postgres(url.toString(), { max: 4, onnotice: () => undefined });
const db = drizzle(client, { schema: s });
let created = false;
let f: HiddenProject;
let teamEntryId: string;
let entryId: string;
before(async () => {
  await admin`CREATE DATABASE ${admin(databaseName)}`;
  created = true;
  await migrate(db, { migrationsFolder: "drizzle" });
  f = await hiddenProject(db);
  teamEntryId = (
    await createIntelligenceContext(
      db,
      f.organizationId,
      f.ada,
      { scope: "team", teamId: f.ids.teamId! },
      { title: `${mark} team notes`, content: `${mark} team background` },
    )
  ).id;
  entryId = (
    await db
      .select({ id: s.intelligenceContextEntry.id })
      .from(s.intelligenceContextEntry)
      .where(
        and(
          eq(s.intelligenceContextEntry.organizationId, f.organizationId),
          eq(s.intelligenceContextEntry.projectId, f.projectId),
        ),
      )
  )[0]!.id;
});
after(async () => {
  await client.end();
  if (created) await admin`DROP DATABASE ${admin(databaseName)}`;
  await admin.end();
});

const refusal = async (work: Promise<unknown>) => {
  try {
    await work;
  } catch (error) {
    const { message, status } = error as Error & { status?: number };
    return { message, status };
  }
  throw new Error("It was answered.");
};

void test("context entries of a hidden project and its teams exist for its members only", async () => {
  const listed = async (userId: string) =>
    (await listIntelligenceContext(db, f.organizationId, userId)).entries
      .map((e) => e.id)
      .sort();
  assert.deepEqual(await listed(f.cleo), [entryId, teamEntryId].sort());
  for (const userId of [f.olga, f.ben]) {
    assert.deepEqual(await listed(userId), []);
    const unknown = crypto.randomUUID();
    const org = f.organizationId;
    const input = { title: "Notes", content: "Notes" };
    // Each way to name one, by its address and by one that never existed.
    const named = (ask: (id: string) => Promise<unknown>, hidden: string) =>
      Promise.all([refusal(ask(hidden)), refusal(ask(unknown))]);
    for (const [asked, never] of [
      await named(
        (id) => intelligenceContextHistory(db, org, userId, id),
        teamEntryId,
      ),
      await named(
        (id) => reviseIntelligenceContext(db, org, userId, id, input),
        entryId,
      ),
      await named(
        (id) => setIntelligenceContextArchived(db, org, userId, id, true),
        entryId,
      ),
      await named(
        (projectId) =>
          createIntelligenceContext(
            db,
            org,
            userId,
            { scope: "project", projectId },
            input,
          ),
        f.projectId,
      ),
      await named(
        (teamId) =>
          createIntelligenceContext(
            db,
            org,
            userId,
            { scope: "team", teamId },
            input,
          ),
        f.ids.teamId!,
      ),
    ])
      assert.deepEqual(asked, never);
  }
});

void test("a prompt about a project carries nothing only some of its readers know", async () => {
  const compose = (projectId: string | null) =>
    db.transaction((tx) =>
      composeIntelligenceContext(tx, f.organizationId, {
        projectId,
        teamId: f.ids.teamId!,
      }),
    );
  assert.equal((await compose(f.projectId)).entries.length, 2);
  for (const projectId of [f.open.projectId, null])
    assert.deepEqual((await compose(projectId)).entries, []);

  const review = async (workItemId: string) =>
    (
      await db.transaction((tx) =>
        itemReviewContext(tx, f.organizationId, workItemId),
      )
    ).context;
  const open = await review(f.open.itemId);
  assert.deepEqual(open.relations, []);
  await db
    .update(s.workItemRelation)
    .set({ fromId: f.open.itemId, toId: f.ids.workItemId! })
    .where(eq(s.workItemRelation.id, f.ids.relationId!));
  assert.deepEqual((await review(f.open.itemId)).relations, []);
  assert.deepEqual(traces(f, open), []);
  assert.deepEqual((await review(f.ids.workItemId!)).relations, [
    { from: "PAY-1", kind: "blocks", to: "HELIO-1" },
  ]);
});

// ------------------------------------------------------------ conversations

const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
};
type Said = { text: string } | { tool: string; input: unknown };

function conversation(userId: string) {
  const owner = { organizationId: f.organizationId, userId };
  const chatId = crypto.randomUUID();
  // What the provider was sent, its tools left out.
  const sent: string[] = [];
  const ask = async (text: string, said: Said[], context?: ChatContext) => {
    await openChat(db, owner, chatId);
    await submitChatRun(db, owner, chatId, {
      requestId: crypto.randomUUID(),
      message: {
        id: crypto.randomUUID(),
        role: "user",
        parts: [
          ...(context
            ? [{ type: "data-context" as const, data: context }]
            : []),
          { type: "text", text },
        ],
      },
    });
    const answers = [...said];
    const model = new MockLanguageModelV4({
      doStream: async ({ prompt }) => {
        sent.push(JSON.stringify(prompt));
        const next = answers.shift()!;
        return {
          stream: new ReadableStream({
            start(controller) {
              controller.enqueue({ type: "stream-start", warnings: [] });
              if ("tool" in next)
                controller.enqueue({
                  type: "tool-call",
                  toolCallId: crypto.randomUUID(),
                  toolName: next.tool,
                  input: JSON.stringify(next.input),
                });
              else {
                controller.enqueue({ type: "text-start", id: "a" });
                controller.enqueue({
                  type: "text-delta",
                  id: "a",
                  delta: next.text,
                });
                controller.enqueue({ type: "text-end", id: "a" });
              }
              controller.enqueue({
                type: "finish",
                finishReason: {
                  unified: "tool" in next ? "tool-calls" : "stop",
                  raw: undefined,
                },
                usage,
              });
              controller.close();
            },
          }),
        };
      },
    });
    await processChatRuns(db, {
      generate: chatGenerator(() => model),
      context: () => ({
        db,
        effects: noEffects,
        principal: { userId, surface: "agent" },
      }),
    });
    const { run, messages } = await getChatSnapshot(db, owner, chatId);
    assert.equal(run?.status, "completed", run?.error ?? "");
    return textOf(messages.at(-1)!);
  };
  return {
    ask,
    sent,
    snapshot: () => getChatSnapshot(db, owner, chatId),
    listed: () => listChats(db, owner),
  };
}
const textOf = (message: ChatMessage) =>
  message.parts.flatMap((p) => (p.type === "text" ? [p.text] : [])).join("\n");
const place = (
  path: string,
  given: Partial<ChatContext> = {},
): ChatContext => ({
  page: { label: `${mark} board`, path: `/fjord/${path}` },
  project: null,
  item: null,
  selection: null,
  reviewRunId: null,
  ...given,
});
const inProject = (role: "member" | null) =>
  f.web(f.ada)("setProjectMember", {
    projectId: f.projectId,
    userId: f.cleo,
    role,
  });

void test("a conversation says nothing of a project its person left, but their own words", async () => {
  const chat = conversation(f.cleo);
  const read = `${mark} story is unassigned.`;
  const again = "It asks why.";
  assert.equal(
    await chat.ask(
      "What is this about?",
      [
        { tool: "getWorkItem", input: { workItemId: f.ids.workItemId } },
        { text: read },
      ],
      place("HELIO/items/HELIO-1", {
        project: { id: f.projectId, key: "HELIO", name: mark },
        item: {
          id: f.ids.workItemId!,
          key: "HELIO-1",
          title: `${mark} story`,
        },
        selection: { quote: `${mark} text`, section: "Why" },
      }),
    ),
    read,
  );
  // A later answer rests on it without reading anything again.
  assert.equal(await chat.ask("Shorter?", [{ text: again }]), again);
  // And one names the project from what every turn knows.
  const other = conversation(f.cleo);
  const all = `You are in Payments and ${mark}.`;
  assert.equal(await other.ask("My projects?", [{ text: all }]), all);

  await inProject(null);
  for (const kept of [chat, other]) {
    const { messages } = await kept.snapshot();
    assert.deepEqual(traces(f, [messages, await kept.listed()]), []);
    assert.doesNotMatch(JSON.stringify(messages), /It asks why/);
    assert.doesNotMatch(JSON.stringify(messages), /"reader"/);
  }
  assert.match(
    JSON.stringify((await chat.snapshot()).messages),
    /What is this about\?.*Shorter\?/,
  );
  // The next question is answered without it, and that answer stays.
  for (const kept of [chat, other]) {
    kept.sent.length = 0;
    const answer = "I can't find that.";
    assert.equal(await kept.ask("Which one?", [{ text: answer }]), answer);
    assert.deepEqual(traces(f, kept.sent), []);
    assert.doesNotMatch(kept.sent[0]!, /It asks why/);
    assert.match(kept.sent[0]!, /Which one\?/);
  }

  // With their place, the conversation is theirs again.
  await inProject("member");
  assert.match(JSON.stringify((await chat.snapshot()).messages), /It asks why/);
  assert.match(
    JSON.stringify((await other.snapshot()).messages),
    new RegExp(all),
  );
});

void test("nor of one that was open to everyone when it was answered", async () => {
  const limit = (visibility: "organization" | "members") =>
    f.web(f.ada)("setProjectVisibility", {
      projectId: f.projectId,
      visibility,
    });
  await limit("organization");
  await inProject(null);
  const chat = conversation(f.cleo);
  const late = `${mark} is two weeks late.`;
  assert.equal(await chat.ask("What is late?", [{ text: late }]), late);
  // The words of a card count too.
  const answer = (await chat.snapshot()).messages.at(-1)!;
  const card: ChatMessage = {
    ...answer,
    parts: [
      {
        type: "tool-askQuestions",
        toolCallId: "card",
        state: "output-available",
        input: { questions: [{ question: `Is this about ${mark}?` }] },
        output: {},
      },
    ],
    metadata: { reader: { knew: [f.projectId], without: [] } },
  };
  const cardFor = async () =>
    (
      await withholdHiddenProjects(
        db,
        { organizationId: f.organizationId, userId: f.cleo },
        [card],
        "person",
      )
    ).messages.map((m) => m.parts);
  assert.ok(traces(f, await cardFor()).length > 0);

  await limit("members");
  assert.deepEqual(traces(f, (await chat.snapshot()).messages), []);
  assert.deepEqual(traces(f, await cardFor()), []);
  await inProject("member");
});

void test("a conversation does not confirm a hidden address its person names", async () => {
  type Place = [path: string, given: Partial<ChatContext>];
  const about = async (...[path, given]: Place) => {
    const chat = conversation(f.ben);
    await chat.ask(`Is there a ${mark}?`, [{ text: `No ${mark}.` }], {
      ...place(path, given),
    });
    const { messages } = await chat.snapshot();
    return messages.map((m) => m.parts);
  };
  const item = (id: string) => ({
    item: { id, key: "HELIO-1", title: "Story" },
  });
  const unknown = crypto.randomUUID();
  // One after the other: a worker takes whichever conversation waits.
  const pairs: [Place, Place][] = [
    [
      ["HELIO/board", {}],
      ["NEVER/board", {}],
    ],
    [
      ["items/HELIO-1", {}],
      ["items/NEVER-1", {}],
    ],
    [
      ["spaces/heliotrope-space", {}],
      ["spaces/never-space", {}],
    ],
    [
      ["items/PAY-1", item(f.ids.workItemId!)],
      ["items/PAY-1", item(unknown)],
    ],
  ];
  for (const [hidden, never] of pairs)
    assert.deepEqual(await about(...hidden), await about(...never));
  // What they can open is shown as they sent it.
  assert.match(
    JSON.stringify(await about("PAY/board", {})),
    /fjord\/PAY\/board/,
  );
});
