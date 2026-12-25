import { eq } from "drizzle-orm";
import { expect, test, type Page } from "@playwright/test";
import * as s from "@lictory/core/db/schema";
import { paths } from "@lictory/core/lib/paths";
import { startTask } from "@lictory/core/factory/tasks";
import {
  appendRunnerEvents,
  claimSession,
  completeRun,
  startRun,
} from "@lictory/core/factory/sessions";
import { clientAddress } from "../helpers/client-address";
import {
  seedAgent,
  seedMachine,
  seedPullRequest,
  seedRepository,
} from "../helpers/factory";
import { seedWorkspace, signIn, withDb, type Seeded } from "../helpers/seed";

// One page per piece of work: what it is, what the agent does and what it
// changed (docs/internals/factory.md). The header names one state and one
// next action; the parts an organization uses decide what is there at all.

test.beforeEach(async ({ context, page }) => {
  await context.setExtraHTTPHeaders({ "x-forwarded-for": clientAddress() });
  await page.setViewportSize({ width: 1440, height: 900 });
});

const PROMPT = "Show the delivery date.";
const patch = `@@ -1,3 +1,4 @@
 import { Order } from "./types";
+import { deliveryText } from "./delivery";
-const text = "On its way";
+const text = deliveryText();
 export { text };`;

async function seedFactory(seeded: Seeded) {
  const repository = await seedRepository(seeded, "northwind/storefront");
  const forge = await seedAgent(seeded, "Forge");
  const machine = await seedMachine(seeded, "build-1");
  const started = await withDb((db) =>
    startTask(
      db,
      { userId: seeded.owner.id },
      {
        mutationId: crypto.randomUUID(),
        organizationId: seeded.organizationId,
        projectId: seeded.projectId,
        repositoryId: repository.id,
        agentId: forge.id,
        prompt: PROMPT,
      },
    ),
  );
  // The agent works, as its machine reports it, until `end` is called.
  const run = () =>
    withDb(async (db) => {
      const { sessionId, leaseToken } = (await claimSession(db, machine))!;
      await startRun(db, machine, sessionId, leaseToken);
      await appendRunnerEvents(db, machine, sessionId, leaseToken, [
        {
          seq: 1,
          type: "message",
          data: { text: "Reading the page first." },
        },
      ]);
      return {
        sessionId,
        ask: () =>
          withDb((again) =>
            appendRunnerEvents(again, machine, sessionId, leaseToken, [
              {
                seq: 2,
                type: "approval_request",
                data: {
                  requestId: "tool-1",
                  title: "Run the database migration",
                  tool: "Bash",
                  input: { command: "bun run db:migrate" },
                },
              },
            ]),
          ),
        end: () =>
          withDb((again) =>
            completeRun(again, machine, sessionId, {
              leaseToken,
              outcome: "completed",
              summary: "The page shows the date.",
              lastSeq: 2,
            }),
          ),
      };
    });
  return { repository, forge, workItemId: started.workItemId, run };
}

// No host answers behind the seeded repository: the diff of its pull
// request, at the commit Lictory knows.
async function serveFiles(page: Page) {
  await page.route(/\/getCodePullRequestFiles$/, async (route) => {
    const { pullRequestId } = route.request().postDataJSON() as {
      pullRequestId: string;
    };
    const [row] = await withDb((db) =>
      db
        .select({ headSha: s.codePullRequest.headSha })
        .from(s.codePullRequest)
        .where(eq(s.codePullRequest.id, pullRequestId)),
    );
    await route.fulfill({
      json: {
        headSha: row!.headSha,
        files: [
          {
            path: "src/confirmation.ts",
            previousPath: null,
            status: "modified",
            additions: 2,
            deletions: 1,
            patch,
            truncated: false,
          },
        ],
      },
    });
  });
}

const tab = (page: Page, name: string) => page.getByRole("tab", { name });
const state = (page: Page) => page.locator("[data-work-state]");

test("a task follows its agent from working to a question, a review, sent back, and working again @smoke", async ({
  page,
}) => {
  const seeded = await seedWorkspace({
    name: "Forge works",
    key: "FRG",
    users: ["Ada Lovelace"],
    parts: { work: false, factory: true },
  });
  const { repository, forge, workItemId, run } = await seedFactory(seeded);
  await signIn(page, seeded.owner.email);
  await serveFiles(page);
  const session = await run();

  // An agent at work: the item opens on what it does.
  await page.goto(seeded.itemPath(1));
  await expect(state(page)).toContainText("Forge is working");
  await expect(tab(page, "Activity")).toHaveAttribute("aria-selected", "true");
  await expect(page.getByText("Reading the page first.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Stop" })).toBeVisible();

  // It asks: the header says so from any tab, and leads to the answer.
  await session.ask();
  await expect(state(page)).toContainText("Forge asks for your approval");
  // So does the list beside it, by who has to act.
  await expect(page.locator("[data-work-item-list]")).toContainText(
    /Needs you.*Forge asks for your approval/s,
  );
  await tab(page, "Overview").click();
  // Nothing of Work & Spaces is there while it is off.
  await expect(
    page.getByRole("heading", { name: "Description" }),
  ).toBeVisible();
  for (const gone of [/Specification/, /Readiness/, /Estimate/, /revision/i])
    await expect(page.locator("main").getByText(gone)).toHaveCount(0);
  await page.getByRole("button", { name: "Decide" }).click();
  await page
    .getByRole("region", { name: "Waiting on you" })
    .getByRole("button", { name: "Approve" })
    .click();
  await expect(state(page)).toContainText("Forge is working");

  // It is done, with a change: the item opens on the change.
  await session.end();
  const change = await seedPullRequest(seeded, repository, {
    number: 41,
    title: "Show the delivery date",
    workItemId,
    agentId: forge.id,
    agentSessionId: session.sessionId,
  });
  await page.goto(seeded.itemPath(1));
  await expect(state(page)).toContainText("Ready for your review");
  await expect(tab(page, "Changes")).toHaveAttribute("aria-selected", "true");

  // Comments on lines, by keyboard, go back to the agent together.
  const lines = page.locator("[data-diff-line]");
  await expect(lines).toHaveCount(5);
  await page
    .getByRole("button", { name: "Comment on added line 2", exact: true })
    .focus();
  await page.keyboard.press("Enter");
  const words = page.getByRole("textbox", { name: "What should change?" });
  await words.first().fill("Import it from the package.");
  await page.getByRole("button", { name: "Add comment" }).click();
  await lines.nth(2).focus();
  await page.keyboard.press("Shift+ArrowDown");
  await page.keyboard.press("Enter");
  await words.first().fill("Keep the constant.");
  await page.getByRole("button", { name: "Send all back" }).click();

  // The page shows the agent on it again, with what was said and where.
  await expect(tab(page, "Activity")).toHaveAttribute("aria-selected", "true");
  await expect(state(page)).toContainText("Forge is about to start");
  const transcript = page.getByRole("list", {
    name: "Session transcript",
    exact: true,
  });
  await expect(transcript.getByText(/Keep the constant\./)).toBeVisible();
  await expect(
    transcript.getByRole("list", { name: "The lines this is about" }),
  ).toContainText('import { deliveryText } from "./delivery";');
  await run();
  await expect(state(page)).toContainText("Forge is working");

  // The list and the board say the same.
  await page.goto(seeded.projectPath("/items"));
  await expect(page.locator("main")).toContainText(
    /Working.*Forge is working/s,
  );
  await page.goto(seeded.projectPath("/board"));
  await expect(page.locator("[data-card]")).toContainText("Forge is working");

  // Earlier addresses lead here: the session's page and the change's.
  await page.goto(`/${seeded.slug}/factory/sessions/${session.sessionId}`);
  await expect(page).toHaveURL(
    new RegExp(`/items/FRG-1\\?tab=activity&session=${session.sessionId}`, "i"),
  );
  await page.goto(paths.codePullRequest(seeded.slug, change));
  await expect(page).toHaveURL(
    new RegExp(`/items/FRG-1\\?tab=changes&change=${change}`, "i"),
  );
});

test("an item has tabs only where the Factory is on, and starts an agent from its empty Activity", async ({
  page,
}) => {
  const seeded = await seedWorkspace({
    name: "Both parts",
    key: "BTH",
    users: ["Ada Lovelace"],
  });
  await seedAgent(seeded, "Forge");
  await seedMachine(seeded, "build-1");
  const workItemId = crypto.randomUUID();
  await seeded.command({
    type: "createWorkItem",
    projectId: seeded.projectId,
    workItemId,
    typeId: seeded.typeId("Task"),
    parentId: null,
    title: "Clean up old flags",
    description: "",
  });
  await signIn(page, seeded.owner.email);
  await page.goto(seeded.itemPath(1));
  await expect(tab(page, "Overview")).toHaveAttribute("aria-selected", "true");
  await expect(state(page)).toContainText("Not started");
  await tab(page, "Activity").click();
  await expect(
    page.getByRole("heading", { name: "Give this to an agent" }),
  ).toBeVisible();
  await page.getByRole("button", { name: /Forge.*Start/ }).click();
  await page
    .getByRole("dialog", { name: "Start an agent session" })
    .getByRole("button", { name: "Start session" })
    .click();
  await expect(state(page)).toContainText("Forge is about to start");
  await expect(tab(page, "Activity")).toHaveAttribute("aria-selected", "true");

  // The Factory is turned off once nothing runs in it.
  await page.getByRole("button", { name: "Stop" }).click();
  await page.getByRole("alert").getByRole("button", { name: "Stop" }).click();
  await expect(state(page)).toContainText("Stopped");
  await seeded.setParts({ work: true, factory: false });
  await expect(page.getByRole("tab")).toHaveCount(0);
  await expect(state(page)).toHaveCount(0);
  await expect(
    page.getByRole("heading", { name: "Clean up old flags", level: 1 }),
  ).toBeVisible();
});
