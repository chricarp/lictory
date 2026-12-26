import { machineFor } from "../helpers/machine";
import { test, expect, type Page } from "@playwright/test";
import { createAgent } from "@lictory/core/factory/agents";
import { setAutonomyPolicy } from "@lictory/core/claims/service";
import { defaultAutonomyPolicy } from "@lictory/core/claims/contracts";
import { installFactoryLoop } from "@lictory/core/factory/loop";
import { fillMarkdown, richEditor } from "../helpers/editor";
import {
  currentRevision,
  newPerson,
  seedItem,
  seedWorkspace,
  signIn,
  withDb,
  type Seeded,
} from "../helpers/seed";

async function seedAgent(seeded: Seeded) {
  const handle = `forge${crypto.randomUUID().slice(0, 6)}`;
  const agent = await withDb((db) =>
    createAgent(db, seeded.owner.id, seeded.organizationId, {
      name: "Forge",
      handle,
      kind: "runner",
      harness: "claude-code",
      access: "write",
    }),
  );
  return { ...agent, handle };
}

async function seedChannel(seeded: Seeded, name: string) {
  const channelId = crypto.randomUUID();
  await seeded.command({
    type: "createChannel",
    channelId,
    kind: "public",
    name,
  });
  return channelId;
}

const thread = (page: Page) =>
  page.getByRole("complementary", { name: /thread/i });

test("a person asks an agent in a channel, steers it and approves in the thread @smoke", async ({
  page,
  browser,
}) => {
  test.slow();
  const seeded = await seedWorkspace({
    name: "Loop",
    key: "LOP",
    users: ["Ada", "Bo"],
  });
  const agent = await seedAgent(seeded);
  const channelId = await seedChannel(seeded, "builds");
  const take = await machineFor(seeded);
  await signIn(page, seeded.owner.email);
  await page.goto(`/${seeded.slug}/channels/${channelId}`);

  // @handle becomes an agent mention as it is typed.
  const composer = await richEditor(page, "Message #builds");
  await composer.click();
  await page.keyboard.type(`@${agent.handle} add a changelog for refunds`);
  await expect(
    composer.locator(`[data-type="mention"][data-kind="agent"]`),
  ).toBeVisible();
  await page.keyboard.press("Enter");

  // The session card answers in the message's thread, live.
  const message = page
    .locator("[data-message-id]")
    .filter({ hasText: "add a changelog for refunds" })
    .first();
  await message.getByRole("button", { name: /1 reply|replies/ }).click();
  const panel = thread(page);
  const card = panel.getByRole("article", { name: /^Forge session/ });
  await expect(card).toBeVisible();
  await expect(card.getByRole("link", { name: /Open session/ })).toBeVisible();
  const attempt = await take();
  await attempt.message("Reading the task.");
  await attempt.idle();
  // It reads the task and waits for Ada's answer: the card says it waits on
  // her, not that it is running, and the sidebar counts it as hers.
  await expect(card.getByText("Waiting on you")).toBeVisible();
  await expect(card.getByText("Forge waits for your reply.")).toBeVisible();
  await expect(
    page
      .getByRole("navigation", { name: "Workspace", exact: true })
      .getByRole("link", { name: "Agents", exact: true }),
  ).toHaveAccessibleDescription(/1 waiting on you, from an agent/);

  // A reply by the person who asked steers the agent; its answer arrives.
  const reply = await fillMarkdown(
    panel,
    "Reply in thread",
    "Mention the v2 API.",
  );
  await reply.press("Enter");
  await expect(panel.getByText("Mention the v2 API.").first()).toBeVisible();
  await expect
    .poll(() => attempt.hear())
    .toContainEqual(expect.objectContaining({ text: "Mention the v2 API." }));
  await attempt.message("Got it: Mention the v2 API.");
  await attempt.ask("Write CHANGES.md", {
    kind: "Write",
    file_path: "CHANGES.md",
  });
  // The session's card repeats its latest words after "Last step:".
  await expect(
    panel
      .getByRole("paragraph")
      .filter({ hasText: /^Got it: Mention the v2 API\.$/ }),
  ).toBeVisible();

  // It asks for approval. The session's card holds the request, with its
  // context, beside the state that says it waits: one place to decide. The
  // thread keeps one line where it was asked, after the exchange above, so
  // it still reads in order.
  const approval = card.locator("[data-approval-request]");
  const asked = panel.getByRole("article", {
    name: "Forge asks for approval",
  });
  await expect(card.getByText("Waiting on you")).toBeVisible();
  await expect(
    approval.getByText("Write CHANGES.md", { exact: true }),
  ).toBeVisible();
  await expect(
    asked.getByText("Waiting on you. Answer on the session card above."),
  ).toBeVisible();
  await expect(asked.getByRole("button", { name: "Approve" })).toHaveCount(0);
  // Anyone else in the channel is told who decides, and is not offered
  // a decision they cannot take.
  const bo = await newPerson(browser);
  await signIn(bo.page, seeded.users[1]!.email);
  await bo.page.goto(`/${seeded.slug}/channels/${channelId}`);
  await bo.page
    .locator("[data-message-id]")
    .filter({ hasText: "add a changelog for refunds" })
    .first()
    .getByRole("button", { name: /replies/ })
    .click();
  const boThread = thread(bo.page);
  await expect(
    boThread
      .getByRole("article", { name: /^Forge session/ })
      .getByText("Ada decides", { exact: true }),
  ).toBeVisible();
  await expect(
    boThread.getByText("Ada decides on the session card above."),
  ).toBeVisible();
  await expect(boThread.getByRole("button", { name: "Approve" })).toHaveCount(
    0,
  );
  await bo.context.close();
  const order = await panel.locator("[data-message-id]").evaluateAll((nodes) =>
    nodes.map((node) =>
      // The live card may echo the agent's last words; it is not a turn.
      node.querySelector("[data-session-card]")
        ? null
        : node.querySelector("[data-approval-record]")
          ? "request"
          : node.textContent?.includes("Got it: Mention the v2 API.")
            ? "answer"
            : null,
    ),
  );
  expect(order.filter(Boolean)).toEqual(["answer", "request"]);
  // The channel says where the session stands without opening the thread,
  // and the thread's count is the replies it shows.
  await expect(message.getByText("Waiting on you")).toBeVisible();
  const log = panel.getByRole("log", { name: "Thread replies" });
  await expect
    .poll(async () => {
      const n = (await log.locator("[data-message-id]").count()) - 1;
      const label = `${n} ${n === 1 ? "reply" : "replies"}`;
      const inThread = await log.getByText(label, { exact: true }).count();
      const summary = await message
        .getByRole("button", { name: new RegExp(`\\b${label}\\b`) })
        .count();
      return inThread + summary;
    })
    .toBe(2);
  // The exact action is what Ada approves, not the title alone.
  await expect(approval.getByText("CHANGES.md", { exact: true })).toBeVisible();
  await approval.getByRole("button", { name: "Approve" }).click();
  // Answered, it stays where it was asked, as the record of who decided.
  await expect(asked.getByText("Write CHANGES.md")).toBeVisible();
  await expect(asked.getByText(/Approved by Ada/)).toBeVisible();

  // A request that names no command or file is a question: nothing to
  // approve, so Ada answers it in words on the card and the agent hears
  // her words.
  await attempt.ask("Which release should the entry name?");
  const question = panel.getByRole("article", {
    name: "Forge asks: Which release should the entry name?",
  });
  await expect(question).toBeVisible();
  await expect(card.getByLabel("Your answer to Forge")).toBeVisible();
  await expect(card.getByRole("button", { name: "Approve" })).toHaveCount(0);
  await card.getByLabel("Your answer to Forge").fill("Name 2.1.");
  await card.getByRole("button", { name: "Send answer" }).click();
  await expect(
    question.getByText(/Answered by Ada: “Name 2.1.”/),
  ).toBeVisible();

  // A question the agent asks with askPerson arrives the same way, and
  // Ada's answer is the agent's next message: information, not permission.
  await attempt.call(page.request, "askPerson", {
    question: "Should the entry link the pull request?",
  });
  const linked = panel.getByRole("article", {
    name: "Forge asks: Should the entry link the pull request?",
  });
  await expect(linked).toBeVisible();
  await expect(card.getByText("Waiting on you")).toBeVisible();
  await card.getByLabel("Your answer to Forge").fill("Yes, link it.");
  await card.getByRole("button", { name: "Send answer" }).click();
  await expect(
    linked.getByText(/Answered by Ada: “Yes, link it.”/),
  ).toBeVisible();

  await attempt.hear();
  await attempt.end("Added CHANGES.md describing refunds over the API.");
  await expect(
    panel
      .locator("[data-message-id]")
      .filter({ hasText: "Added CHANGES.md describing refunds over the API." })
      .first(),
  ).toBeVisible();
  await expect(card.getByText("Completed")).toBeVisible();
});

test("dispatched work reports to the project's channel, asks there and resumes when answered", async ({
  page,
  browser,
}) => {
  test.slow();
  const seeded = await seedWorkspace({
    name: "Dispatch",
    key: "DSP",
    users: ["Ada", "Bo"],
    disciplines: { 1: "Engineering" },
  });
  const [ada, bo] = seeded.users as [
    (typeof seeded.users)[number],
    (typeof seeded.users)[number],
  ];
  const agent = await seedAgent(seeded);
  const channelId = await seedChannel(seeded, "dispatch");
  const storyId = await seedItem(seeded, {
    type: "Story",
    title: "Refund retries",
    description:
      "## Behavior\n\nRefunds over the API reuse the original transaction ID.\n\n## Acceptance criteria\n\n- A retry never charges twice.",
  });
  const revision = await currentRevision(storyId);
  const reviewId = crypto.randomUUID();
  await seeded.command({
    type: "requestReview",
    workItemId: storyId,
    baseRevisionId: revision.id,
    reviewId,
    disciplineId: seeded.roster.disciplines.find(
      (d) => d.projectId === seeded.projectId && d.name === "Engineering",
    )!.id,
    userId: bo.id,
    required: true,
  });
  await seeded.command(
    {
      type: "decideReview",
      workItemId: storyId,
      baseRevisionId: revision.id,
      reviewId,
      decision: "approve",
    },
    bo.id,
  );
  await seeded.command({
    type: "acceptDeliveryScope",
    workItemId: storyId,
    baseRevisionId: revision.id,
  });
  const take = await machineFor(seeded);
  // Build: the dispatcher starts Forge on the ready story.
  // Saving the policy checks its agents through the Factory's directory,
  // which the API installs at start; this process installs it the same way.
  await withDb((db) => {
    installFactoryLoop(db);
    return setAutonomyPolicy(
      db,
      { userId: ada.id },
      {
        organizationId: seeded.organizationId,
        projectId: seeded.projectId,
        policy: {
          ...defaultAutonomyPolicy,
          level: "build",
          implementerAgentIds: [agent.id],
          reportingChannelId: channelId,
        },
      },
    );
  });

  await signIn(page, ada.email);
  await page.goto(`/${seeded.slug}/channels/${channelId}`);
  // The session's card and Forge's question arrive in the channel.
  const card = page.getByRole("article", { name: /^Forge session/ }).first();
  await expect(card).toBeVisible({ timeout: 90_000 });
  const attempt = await take();
  await attempt.call(page.request, "askQuestion", {
    question: "Does a partial refund reuse the original ID too?",
    section: "Behavior",
    quote: "reuse the original transaction ID",
  });
  await expect(card.getByText("DSP-1").first()).toBeVisible();
  const question = page
    .getByRole("article", { name: "Forge asks a question" })
    .first();
  await expect(
    question.getByText("Does a partial refund reuse the original ID too?"),
  ).toBeVisible({ timeout: 60_000 });

  // Bo answers in the anchored discussion and resolves it.
  const second = await newPerson(browser);
  await signIn(second.page, bo.email);
  await second.page.goto(`/${seeded.slug}/channels/${channelId}`);
  await second.page
    .getByRole("article", { name: "Forge asks a question" })
    .first()
    .getByRole("link", { name: "Answer in the discussion" })
    .click();
  await expect(second.page).toHaveURL(/\/items\//);
  await second.page
    .getByRole("button", { name: /^1 discussion/ })
    .first()
    .click();
  await expect(
    second.page.getByText("Does a partial refund reuse the original ID too?"),
  ).toBeVisible();
  // The only discussion: Forge's question, anchored on the quoted sentence.
  await second.page
    .getByRole("button", { name: "Resolve", exact: true })
    .first()
    .click();

  // Ada watches the channel: the question resolves, the session resumes and
  // completes, live.
  await expect(question).toContainText("Question resolved");
  await attempt.hear();
  await attempt.end("Partial refunds reuse the ID; opened the pull request.");
  await expect(card.getByText("Completed")).toBeVisible({ timeout: 60_000 });
  await expect(card.getByText(/Partial refunds reuse the ID/)).toBeVisible();
});
