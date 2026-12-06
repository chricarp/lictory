import { test, expect, type Page } from "@playwright/test";
import { fillMarkdown } from "../helpers/editor";
import { openDiscussions } from "../helpers/discussions";
import { eq } from "drizzle-orm";
import * as s from "@lictory/core/db/schema";
import { seedItem, seedWorkspace, signIn, withDb } from "../helpers/seed";
import { waitUntilSaved } from "../helpers/sync-helpers";
import { controlZeroConnection } from "../helpers/zero-socket";
import { clientAddress } from "../helpers/client-address";

// Project policy and server capabilities as a person meets them: the server
// enforces readiness even when the browser's view is out of date, and
// features that need unconfigured infrastructure explain why they are
// unavailable.

const properties = (page: Page) =>
  page.getByRole("heading", { name: "Properties", exact: true }).locator("..");

test.beforeEach(async ({ context }) => {
  await context.setExtraHTTPHeaders({ "x-forwarded-for": clientAddress() });
});

test("the server refuses to start a not-ready specification even from an outdated view @smoke", async ({
  page,
}) => {
  const seeded = await seedWorkspace({
    name: "Policy Lab",
    key: "POL",
    users: ["Pia Policy"],
    disciplines: { 0: "Product" },
    settings: { readinessPolicy: "warn" },
  });
  const workItemId = await seedItem(seeded, {
    title: "Refund limits",
    description: "# Behavior\n\nRefunds are capped.",
  });
  const zero = await controlZeroConnection(page.context());
  await signIn(page, seeded.owner.email);
  await page.goto(seeded.itemPath(1));
  await expect(
    properties(page).getByRole("button", {
      name: "Status: Backlog",
      exact: true,
    }),
  ).toBeVisible();
  await waitUntilSaved(page);
  // The project switches to blocking while this browser is not listening.
  await zero.interrupt();
  await seeded.command({
    type: "updateProject",
    projectId: seeded.projectId,
    readinessPolicy: "block",
  });
  // Locally the project still warns, so the browser lets the change through.
  await properties(page)
    .getByRole("button", { name: "Status: Backlog", exact: true })
    .click();
  await page.getByRole("option", { name: /^In Progress/ }).click();
  zero.restore();
  await expect(
    page.locator('[data-slot="toast"]', { hasText: "Change not applied" }),
  ).toContainText("POL-1 is not ready to start", { timeout: 30_000 });
  await expect(
    properties(page).getByRole("button", {
      name: "Status: Backlog",
      exact: true,
    }),
  ).toBeVisible();
  const [row] = await withDb((db) =>
    db
      .select({ statusId: s.workItem.statusId })
      .from(s.workItem)
      .where(eq(s.workItem.id, workItemId)),
  );
  const [status] = await withDb((db) =>
    db
      .select({ category: s.workflowStatus.category })
      .from(s.workflowStatus)
      .where(eq(s.workflowStatus.id, row!.statusId)),
  );
  expect(status!.category).toBe("backlog");
  // Once the local view knows the policy, the browser explains before sending.
  // The refusal can arrive before the synchronized project does; until then
  // the picker still reads "Specification not ready yet" and a second change
  // would only be refused by the server again.
  await properties(page)
    .getByRole("button", { name: "Status: Backlog", exact: true })
    .click();
  const inProgress = page.getByRole("option", { name: /^In Progress/ });
  await expect(inProgress).toContainText(
    "Blocked until the specification is ready",
  );
  await inProgress.click();
  // The stack lists the newest notification first.
  await expect(
    page
      .locator('[data-slot="toast"]', { hasText: "Change not applied" })
      .first(),
  ).toContainText("Complete the required reviews and readiness checks first.");
});

test("without an AI provider or file storage, refinement works and those features explain why they are unavailable", async ({
  page,
}) => {
  const seeded = await seedWorkspace({
    name: "Plain Team",
    key: "PLN",
    users: ["Noor Plain"],
    disciplines: { 0: "Product" },
  });
  const workItemId = await seedItem(seeded, {
    title: "Statement cut-off",
    description: "# Behavior\n\nStatements close at midnight.",
  });
  await signIn(page, seeded.owner.email);
  await page.goto(`/${seeded.slug}/intelligence`);
  await expect(page.getByText("No AI provider is connected.")).toBeVisible();

  // Core refinement does not depend on AI.
  await page.goto(seeded.itemPath(1));
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await fillMarkdown(
    page,
    "Specification",
    "# Behavior\n\nStatements close at midnight UTC.",
  );
  await page.getByRole("button", { name: /Save revision 2/ }).click();
  await expect(page.getByText("Revision 2 ·").first()).toBeVisible();
  await openDiscussions(page);
  await fillMarkdown(
    page,
    "Start a discussion",
    "Which time zone do merchants expect?",
  );
  await page.getByRole("button", { name: "Post", exact: true }).click();
  await expect(
    page
      .getByRole("article", { name: "discussion" })
      .getByText("Which time zone do merchants expect?"),
  ).toBeVisible();

  // Attachments need object storage: no upload is offered, the attachment
  // list says why, and the server refuses uploads from any client.
  const unavailable =
    "Attachments are off on this server: it has no file storage. The person who runs this installation can turn them on with an S3-compatible bucket. Until then, link to files instead.";
  await expect(
    page.getByRole("button", { name: "Insert file or image" }),
  ).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Add files" })).toHaveCount(0);
  await expect(page.getByText(unavailable)).toBeVisible();
  const refused = await page.evaluate(
    async (body) => {
      const response = await fetch("/api/files", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      return {
        status: response.status,
        body: (await response.json()) as unknown,
      };
    },
    {
      action: "start",
      organizationId: seeded.organizationId,
      workItemId,
      filename: "cut-off.png",
      mimeType: "image/png",
      size: 68,
    },
  );
  expect(refused).toEqual({ status: 503, body: { error: unavailable } });
});
