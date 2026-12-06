import { test, expect } from "@playwright/test";
import { and, eq } from "drizzle-orm";
import * as s from "@lictory/core/db/schema";
import { clientAddress } from "../helpers/client-address";
import { richEditor } from "../helpers/editor";
import { seedWorkspace, signIn, withDb } from "../helpers/seed";

// An agent that works in Lictory (docs/internals/factory.md#hosted-sessions):
// created with nothing to install, asked in a channel like any agent, run by
// Lictory's worker with the organization's model. The model is the browser
// suite's scripted provider (scripts/e2e-fakes/openai.ts): it reads the
// workspace with a real capability call, as the agent, and finishes with a
// summary naming what it read.

test.beforeEach(async ({ context }) => {
  await context.setExtraHTTPHeaders({ "x-forwarded-for": clientAddress() });
});

test("an agent that works in Lictory answers a mention in its thread, with no runner", async ({
  page,
}) => {
  const seeded = await seedWorkspace({
    name: "Hosted",
    key: "HST",
    users: ["Ada"],
  });
  await seeded.command({ type: "setAiPolicy", enabled: true });
  const channelId = crypto.randomUUID();
  await seeded.command({
    type: "createChannel",
    channelId,
    kind: "public",
    name: "refunds",
  });
  await signIn(page, seeded.owner.email);

  // No runner: the new agent works in Lictory unless the person says
  // otherwise, and the form asks for no harness or runner.
  await page.goto(`/${seeded.slug}/factory/agents`);
  await page.getByRole("button", { name: "New agent" }).first().click();
  const dialog = page.getByRole("dialog", { name: "New agent" });
  await dialog.getByRole("button", { name: "Start from scratch" }).click();
  const where = dialog.getByRole("group", { name: "Where it works" });
  await expect(where).toBeVisible();
  await expect(dialog.getByText(/No setup: Lictory runs it/)).toBeVisible();
  await expect(dialog.getByLabel("Harness")).toHaveCount(0);
  await expect(dialog.getByLabel("Runner", { exact: true })).toHaveCount(0);
  await dialog.getByLabel("Name", { exact: true }).fill("Scribe");
  await dialog.getByRole("button", { name: "Create agent" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("@scribe")).toBeVisible();
  await expect(page.getByText("Works in Lictory").first()).toBeVisible();

  // Asked in a channel, like any agent.
  await page.goto(`/${seeded.slug}/channels/${channelId}`);
  const composer = await richEditor(page, "Message #refunds");
  await composer.click();
  await page.keyboard.type("@scribe");
  await page.keyboard.type(" which projects do we have?");
  await expect(
    composer.locator(`[data-type="mention"][data-kind="agent"]`),
  ).toHaveCount(1);
  await page.keyboard.press("Enter");

  // Lictory's worker runs it: it reads the workspace and finishes.
  const summary = "Read the workspace: HST.";
  await expect
    .poll(
      () =>
        withDb((db) =>
          db
            .select({
              status: s.agentSession.status,
              summary: s.agentSession.resultSummary,
            })
            .from(s.agentSession)
            .where(eq(s.agentSession.organizationId, seeded.organizationId)),
        ),
      { timeout: 30_000 },
    )
    .toEqual([{ status: "completed", summary }]);
  // Its summary is its reply in the thread.
  await expect
    .poll(
      () =>
        withDb((db) =>
          db
            .select({ body: s.channelMessage.body })
            .from(s.channelMessage)
            .where(
              and(
                eq(s.channelMessage.channelId, channelId),
                eq(s.channelMessage.body, summary),
              ),
            ),
        ),
      { timeout: 15_000 },
    )
    .toHaveLength(1);

  // The session says where it worked, and what it did, as its log.
  const [session] = await withDb((db) =>
    db
      .select({ id: s.agentSession.id })
      .from(s.agentSession)
      .where(eq(s.agentSession.organizationId, seeded.organizationId)),
  );
  await page.goto(`/${seeded.slug}/factory/sessions/${session!.id}`);
  await expect(page.getByText("Works in Lictory")).toBeVisible();
  const transcript = page.getByRole("list", { name: "Session transcript" });
  await expect(transcript.getByText("getWorkspace").first()).toBeVisible();
  await expect(page.getByText(summary).first()).toBeVisible();

  // The Runners page lists Lictory itself, apart from machines.
  await page.goto(`/${seeded.slug}/factory/runners`);
  await expect(page.getByText("Lictory (hosted)")).toBeVisible();
  await expect(page.getByText("No runners yet")).toBeVisible();
});
