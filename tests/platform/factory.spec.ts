import { readFile } from "node:fs/promises";
import { machineFor } from "../helpers/machine";
import { eq } from "drizzle-orm";
import { test, expect } from "@playwright/test";
import * as s from "@lictory/core/db/schema";
import { createAgent } from "@lictory/core/factory/agents";
import { startSession } from "@lictory/core/factory/sessions";
import { seedWorkspace, signIn, withDb } from "../helpers/seed";
import { fillMarkdown } from "../helpers/editor";

test("a person runs an agent on their own machine, steers it and approves what it asks @smoke", async ({
  page,
}) => {
  test.slow();
  const seeded = await seedWorkspace({
    name: "Factory",
    key: "FAC",
    users: ["Ada"],
  });
  // Inside the desktop app (its preload's bridge, recorded): an agent
  // waiting on the person raises the dock badge until it is answered.
  await page.addInitScript(() => {
    const badges: number[] = [];
    Object.assign(window, {
      desktopBadges: badges,
      lictoryDesktop: {
        platform: "linux",
        version: "0.0.0-test",
        notify: () => undefined,
        setBadge: (count: number) => badges.push(count),
        setOrganizationName: () => undefined,
        onNavigate: () => () => undefined,
      },
    });
  });
  const badge = () =>
    page.evaluate(
      () =>
        (
          window as typeof window & { desktopBadges: number[] }
        ).desktopBadges.at(-1) ?? 0,
    );
  await signIn(page, seeded.owner.email);

  const take = await machineFor(seeded);
  await page.goto(`/${seeded.slug}/factory/machines`);
  const sidebar = page.getByRole("navigation", {
    name: "Workspace",
    exact: true,
  });
  await expect(page.getByText("node-1").first()).toBeVisible();
  // Create an agent the person owns.
  await sidebar.getByRole("link", { name: "Agents", exact: true }).click();
  await page.getByRole("button", { name: "New agent" }).first().click();
  const agentDialog = page.getByRole("dialog", { name: "New agent" });
  await agentDialog.getByRole("button", { name: "Start from scratch" }).click();
  // A new agent works in Lictory unless the person picks a machine.
  await agentDialog.getByText("On a machine", { exact: true }).click();
  await agentDialog.getByLabel("Name", { exact: true }).fill("Forge");
  await expect(agentDialog.getByLabel("Handle", { exact: true })).toHaveValue(
    "forge",
  );
  await agentDialog.getByRole("button", { name: "Create agent" }).click();
  await expect(agentDialog).toBeHidden();
  // It opens on its page.
  await expect(page.getByRole("heading", { name: "Forge" })).toBeVisible();
  await expect(page.getByText("@forge")).toBeVisible();
  const agentPage = page.url();
  await page.getByRole("link", { name: "Back to agents" }).click();

  // A session that belongs to no work item, as an MCP client starts it.
  const session = await withDb(async (db) => {
    const [agent] = await db
      .select({ id: s.agent.id })
      .from(s.agent)
      .where(eq(s.agent.organizationId, seeded.organizationId));
    return startSession(
      db,
      { userId: seeded.owner.id },
      {
        organizationId: seeded.organizationId,
        agentId: agent!.id,
        prompt: "Add a changelog for refunds.",
        repositoryUrl: "https://code.example.test/acme/payments.git",
      },
    );
  });
  const sessionPath = `/${seeded.slug}/factory/sessions/${session.id}`;
  await page.goto(sessionPath);

  const attempt = await take();
  await attempt.message("Reading the task and the repository.");
  await attempt.idle();
  // The transcript fills in live: the machine claims it and the agent works.
  const transcript = page.getByRole("list", { name: "Session transcript" });
  await expect(
    transcript.getByText("Add a changelog for refunds."),
  ).toBeVisible();
  await expect(
    transcript.getByText("Reading the task and the repository."),
  ).toBeVisible();
  const steer = await fillMarkdown(
    page,
    "Message the agent",
    "Mention the v2 API.",
  );
  await steer.press("Enter");
  await expect
    .poll(() => attempt.hear())
    .toContainEqual(expect.objectContaining({ text: "Mention the v2 API." }));
  await attempt.message("Got it: Mention the v2 API.");
  await attempt.ask("Run the database migration", {
    kind: "Bash",
    command: "bun run db:migrate",
  });
  await expect(
    transcript.getByText("Got it: Mention the v2 API."),
  ).toBeVisible();

  // It asks for an approval; the session waits on the person.
  await expect(
    page.locator("[data-page-header]").getByText("Waiting on you"),
  ).toBeVisible();
  // The sidebar counts it, and Home lists the question with everything else
  // waiting on me; it opens the session, where it is answered.
  await expect(
    page
      .getByRole("navigation", { name: "Workspace", exact: true })
      .getByRole("link", { name: "Agents", exact: true }),
  ).toHaveAccessibleDescription(/1 waiting on you, from an agent/);
  await expect.poll(badge).toBe(1);
  await page.goto(`/${seeded.slug}`);
  const asks = page.getByRole("region", { name: "Waiting on you" });
  await expect(asks).toBeVisible();
  // The session is listed once: it waits on me, so it is not also in progress.
  await expect(page.getByRole("region", { name: "In progress" })).toBeHidden();
  // A request is reviewed with its context before it can be approved.
  await expect(asks.getByText(/Run the database migration/)).toBeVisible();
  // The row names the exact action, not only the agent's title for it.
  await expect(asks.getByText("$ bun run db:migrate")).toBeVisible();
  await expect(asks.getByRole("button", { name: "Approve" })).toHaveCount(0);
  await asks.getByRole("button", { name: "Review" }).click();
  await expect(asks.getByRole("button", { name: "Approve" })).toBeVisible();
  await asks
    .getByRole("link", { name: "Add a changelog for refunds." })
    .click();
  await expect(page).toHaveURL(new RegExp(`${sessionPath}$`));
  // The request waits above the composer, with its context.
  await page
    .getByRole("region", { name: "Waiting on you" })
    .getByRole("button", { name: "Approve" })
    .click();
  await expect(
    transcript.getByText(/approved “Run the database migration”/),
  ).toBeVisible();
  await attempt.ask("Which API should I document?");
  const waiting = page.getByRole("region", { name: "Waiting on you" });
  await waiting
    .getByRole("textbox", { name: /Your answer to/ })
    .fill("Version two");
  await expect(waiting.getByText(/Nothing to approve/)).toHaveCount(0);
  await expect(waiting.getByRole("button", { name: /^Dismiss/ })).toBeVisible();
  await waiting.getByRole("button", { name: /Send answer/ }).click();
  await expect(waiting).toBeHidden();
  await attempt.handOver("refunds.txt", "Refunds over the v2 API");
  await attempt.end("Added CHANGES.md describing refunds over the API.", {
    usage: {
      inputTokens: 41000,
      cachedInputTokens: 0,
      cacheWriteTokens: 0,
      outputTokens: 900,
    },
  });
  await expect.poll(badge).toBe(0);
  await expect(
    page.getByText("Added CHANGES.md describing refunds over the API.").first(),
  ).toBeVisible();
  const file = transcript.getByRole("link", { name: "refunds.txt" });
  await expect(file).toBeVisible();
  const download = page.waitForEvent("download");
  await file.click();
  const result = await download;
  expect(result.suggestedFilename()).toBe("refunds.txt");
  expect(await readFile(await result.path(), "utf8")).toBe(
    "Refunds over the v2 API",
  );
  // What the run used, as the harness reported it.
  await expect(page.getByText(/41\.9K tokens/)).toBeVisible();
  await expect(page.getByLabel("Message the agent")).toHaveAttribute(
    "placeholder",
    "Ask Forge for more…",
  );
  // Agents' activity lists it, narrowed by where sessions stand. (The
  // workspace announcer's live region also says "Forge finished …", so the
  // session is found as a link.)
  await page.getByRole("link", { name: "Back to agent activity" }).click();
  await expect(page).toHaveURL(/\/factory\/sessions$/);
  await page.getByRole("radio", { name: "Completed" }).click();
  await expect(
    page.getByRole("link", { name: "Add a changelog for refunds." }),
  ).toBeVisible();
  // Every row says who ran it, who started it and for how long.
  const row = page
    .locator("[data-list-row]")
    .filter({ hasText: "Add a changelog for refunds." });
  await expect(row.getByText(/^ran \d+(s|m)/)).toBeVisible();
  await expect(row.getByText(/^Started /).last()).toBeVisible();
  // The filter is in the address, so Back from the session returns to it.
  await expect(page).toHaveURL(/\/factory\/sessions\?status=completed$/);
  await page
    .getByRole("link", { name: "Add a changelog for refunds." })
    .click();
  await expect(page).toHaveURL(/\/factory\/sessions\/[^/?]+$/);
  await page.goBack();
  await expect(page.getByRole("radio", { name: "Completed" })).toBeChecked();
  await expect(
    page.getByRole("link", { name: "Add a changelog for refunds." }),
  ).toBeVisible();
  await page.getByRole("radio", { name: "Failed" }).click();
  await expect(page.getByText("Nothing matches")).toBeVisible();
  // The agent's page sums its sessions of the week.
  await page.goto(agentPage);
  await expect(
    page
      .getByRole("complementary", { name: "About Forge" })
      .getByText(/41\.9K tokens/),
  ).toBeVisible();
});

test("a person asks a completed session for more, in the same conversation and on its branch", async ({
  page,
}) => {
  const seeded = await seedWorkspace({
    name: "Continue",
    key: "CON",
    users: ["Ada"],
  });
  const ownerId = seeded.owner.id;
  const organizationId = seeded.organizationId;
  const take = await machineFor(seeded);
  const parent = await withDb(async (db) => {
    const agent = await createAgent(db, ownerId, organizationId, {
      name: "Forge",
      handle: `forge${crypto.randomUUID().slice(0, 6)}`,
      kind: "runner",
      harness: "claude-code",
      access: "write",
    });
    const session = await startSession(
      db,
      { userId: ownerId },
      {
        organizationId,
        agentId: agent.id,
        prompt: "Add a changelog for refunds.",
        repositoryUrl: "https://git.example.test/acme/pay.git",
      },
    );
    return session;
  });
  const attempt = await take();
  await attempt.message("Preparing the changelog.");
  await attempt.end("Added CHANGES.md.", {
    pushed: {
      files: ["CHANGES.md"],
      branch: parent.branch!,
      headSha: "a".repeat(40),
    },
  });
  await signIn(page, seeded.owner.email);
  await page.goto(`/${seeded.slug}/factory/sessions/${parent.id}`);
  const header = page.locator("[data-page-header]");
  // Asking for more continues it: one conversation, on the same branch.
  const more = await fillMarkdown(
    page,
    "Message the agent",
    "Also mention partial refunds.",
  );
  await more.press("Enter");
  await expect(
    page
      .getByRole("list", { name: "Session transcript", exact: true })
      .getByText("Also mention partial refunds."),
  ).toBeVisible();
  await expect(
    page
      .getByRole("list", { name: "Earlier session transcript" })
      .getByText("Preparing the changelog."),
  ).toBeVisible();
  await expect(page.getByText(/^Continued/)).toBeVisible();
  await expect(page.locator("[data-session-meta]")).toContainText(
    parent.branch!,
  );

  // The reverse: the new session is stopped like any other.
  await header.getByRole("button", { name: "Stop" }).click();
  await page.getByRole("alert").getByRole("button", { name: "Stop" }).click();
  await expect(header.getByText("Canceled", { exact: true })).toBeVisible();
});
