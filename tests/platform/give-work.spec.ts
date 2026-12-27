import { eq } from "drizzle-orm";
import { test, expect, type Page } from "@playwright/test";
import * as s from "@lictory/core/db/schema";
import { cancelSession } from "@lictory/core/factory/sessions";
import { startTask } from "@lictory/core/factory/tasks";
import { seedAgent, seedRepository } from "../helpers/factory";
import { createPage, createSpace, paragraph, text } from "../helpers/knowledge";
import { machineFor } from "../helpers/machine";
import { seedModels } from "../helpers/model-settings";
import { seedItem, seedWorkspace, signIn, withDb } from "../helpers/seed";

// A person gives an agent work: with which model, and with what they add in
// words and files.

const add = "Add anything the agent should know (optional)";
const picture = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

async function world(key: string, work = true) {
  const seeded = await seedWorkspace({
    name: "Payments",
    key,
    users: ["Ada Lovelace"],
    parts: { work, factory: true },
    settings: { readinessPolicy: "off" },
  });
  const take = await machineFor(seeded, false, ["codex"]);
  await seedModels(seeded);
  const forge = await seedAgent(seeded, "Forge", { model: "big" });
  return { seeded, take, forge };
}
const pickModel = async (page: Page, from: RegExp, to: RegExp) => {
  await page.getByRole("button", { name: from }).click();
  await page.getByRole("option", { name: to }).click();
};

test("an item is given with another model, a few words and files, and Activity shows them @smoke", async ({
  page,
}) => {
  test.slow();
  const { seeded, take, forge } = await world("GIV");
  await seedItem(seeded, { title: "Partial refunds" });
  await seedItem(seeded, { title: "Refund ledger" });
  const space = await createSpace(seeded, "Handbook");
  await createPage(seeded, space, "Refund policy", [
    paragraph("p1", text("Refunds take five days.")),
  ]);
  await signIn(page, seeded.owner.email);
  await page.goto(`${seeded.itemPath(1)}?tab=activity`);
  await page.getByRole("button", { name: /Forge.*Start/ }).click();

  // The item is the task. The words are optional.
  const dialog = page.getByRole("dialog", { name: "Start agent" });
  await expect(dialog.getByRole("region", { name: "Task" })).toContainText(
    "GIV-1Partial refunds",
  );
  const start = dialog.getByRole("button", { name: "Start", exact: true });
  await expect(start).toBeEnabled();

  // A model that needs another coding tool says so.
  await expect(
    dialog.getByRole("button", { name: "Model: Agent’s default · big" }),
  ).toBeVisible();
  await pickModel(page, /^Model:/, /Studio Fast.*with Codex/);
  await expect(
    dialog.getByRole("button", { name: "Model: Studio Fast" }),
  ).toBeVisible();

  const field = dialog.getByRole("textbox", { name: add });
  await field.click();
  await field.pressSequentially("Reuse #ledger");
  await page.getByRole("option", { name: /Refund ledger/ }).click();
  await field.pressSequentially("and #policy");
  await page.getByRole("option", { name: /Refund policy/ }).click();
  await dialog.locator('input[type="file"]').setInputFiles([
    { name: "limits.txt", mimeType: "text/plain", buffer: Buffer.from("100") },
    { name: "screen.png", mimeType: "image/png", buffer: picture },
    { name: "wrong.txt", mimeType: "text/plain", buffer: Buffer.from("x") },
  ]);
  const files = dialog.getByRole("list", { name: "Files to send" });
  await expect(files.locator('[data-draft-file="uploaded"]')).toHaveCount(3);
  await dialog.getByRole("button", { name: "Remove wrong.txt" }).click();
  await expect(files.getByRole("listitem")).toHaveCount(2);

  // What is written stays while the dialog is closed.
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await page.getByRole("button", { name: /Forge.*Start/ }).click();
  await expect(field).toContainText("Reuse GIV-2");
  await expect(files.getByRole("listitem")).toHaveCount(2);
  await pickModel(page, /^Model:/, /Studio Fast/);
  await field.click();
  await field.press("Enter");
  await expect(dialog).toHaveCount(0);

  const log = page.getByRole("list", { name: "Session transcript" });
  await expect(log.getByText("Reuse")).toContainText("Refund policy");
  const sent = log.getByRole("list", { name: "Files sent along" });
  await expect(sent.getByRole("link", { name: "limits.txt" })).toBeVisible();
  await expect
    .poll(() =>
      sent
        .getByRole("img", { name: "screen.png" })
        .evaluate((image: HTMLImageElement) => image.naturalWidth),
    )
    .toBe(1);
  await expect(page.locator("[data-session-meta]")).toContainText(
    "Studio Fast · Codex",
  );

  // The machine gets that model, that tool, the item and the words.
  const attempt = await take();
  expect(attempt.given.profile).toMatchObject({
    harness: "codex",
    model: "studio-fast",
  });
  const told = JSON.stringify(attempt.given);
  expect(told).toContain("Partial refunds");
  expect(told).toContain("limits.txt");
  await attempt.message("Looking at the limits.");

  // A follow-up carries files too, also without a word.
  const steer = page.getByRole("textbox", { name: "Message the agent" });
  await steer.click();
  await page.locator("[data-chat-field] input[type=file]").setInputFiles({
    name: "more.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("200"),
  });
  await expect(page.locator('[data-draft-file="uploaded"]')).toHaveCount(1);
  await page.getByRole("button", { name: "Send message" }).click();
  await expect(log.getByRole("link", { name: "more.txt" })).toBeVisible();
  await expect
    .poll(async () => JSON.stringify(await attempt.hear()))
    .toContain("more.txt");
  await attempt.end("Done.");

  // More work may go on with the agent's own model again.
  await expect(steer).toHaveAttribute("aria-placeholder", /for more/);
  await pickModel(page, /^Model: Studio Fast/, /Agent’s default/);
  await steer.click();
  await steer.pressSequentially("Now the docs.");
  await steer.press("Enter");
  await expect(page.getByText(/^Continued/)).toBeVisible();
  await expect(page.locator("[data-session-meta]")).toContainText(
    "Claude Code",
  );
  const rows = await withDb((db) =>
    db
      .select({ chosen: s.agentSession.chosenModel })
      .from(s.agentSession)
      .where(eq(s.agentSession.agentId, forge.id))
      .orderBy(s.agentSession.createdAt),
  );
  expect(rows.map((r) => r.chosen?.model ?? null)).toEqual([
    "studio-fast",
    null,
  ]);
});

test("a new task keeps the last model of each person and agent, until it is gone; by keyboard on a phone", async ({
  page,
}) => {
  const { seeded } = await world("MOD", false);
  await seedRepository(seeded, "acme/payments");
  await signIn(page, seeded.owner.email);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/${seeded.slug}`);
  const form = page.locator("[data-task-composer]");
  const field = form.getByRole("textbox");
  await field.click();
  await expect(form.locator("[data-markdown-editor]")).toBeFocused();
  await field.pressSequentially("Round refunds");
  await field.press("Shift+Enter");
  await field.pressSequentially("to cents.");

  // The field is already here, so "New task" goes to it.
  await page.getByRole("button", { name: "New task" }).first().click();
  await expect(form.locator("[data-markdown-editor]")).toBeFocused();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  const model = form.getByRole("button", { name: /^Model:/ });
  await model.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("option", { name: /default/ })).toBeVisible();
  // Listed by whose it is.
  await expect(page.getByRole("group", { name: "Studio" })).toBeVisible();
  await page.getByRole("option", { name: "Studio Large" }).focus();
  await page.keyboard.press("Enter");
  await expect(model).toHaveAccessibleName("Model: Studio Large");
  // Nothing sticks out of the phone's width.
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);

  await field.focus();
  const request = page.waitForRequest(/\/startTask$/);
  await field.press("Enter");
  const body = (await request).postDataJSON() as Record<string, unknown>;
  expect(body.model).toMatchObject({
    codingTool: "codex",
    model: "studio-large",
  });
  expect(String(body.prompt)).toMatch(/^Round refunds\W+to cents\.$/);
  await expect(page).toHaveURL(/\/MOD-1\?/i);
  await expect(page).toHaveTitle(/Round refunds(?!\\)/);

  await page.goto(`/${seeded.slug}`);
  await expect(model).toHaveAccessibleName("Model: Studio Large");
  await withDb((db) =>
    db
      .update(s.modelConnection)
      .set({ enabled: false })
      .where(eq(s.modelConnection.name, "Studio")),
  );
  await page.reload();
  await expect(model).toHaveAccessibleName("Model: Agent’s default · big");
});

test("a long task that is changed and started again keeps its end", async ({
  page,
}) => {
  const { seeded, forge } = await world("LNG");
  const { organizationId } = seeded;
  const person = { userId: seeded.owner.id };
  const { session, workItemId } = await withDb((db) =>
    startTask(db, person, {
      mutationId: crypto.randomUUID(),
      organizationId,
      projectId: seeded.projectId,
      agentId: forge.id,
      prompt: `List the refunds. ${"One more rule. ".repeat(400)}Then stop at the end.`,
    }),
  );
  await withDb((db) =>
    cancelSession(db, person, { organizationId, sessionId: session.id }),
  );
  await signIn(page, seeded.owner.email);
  await page.goto(`${seeded.itemPath(1)}?tab=activity`);
  await page.getByRole("button", { name: "Change the task…" }).click();
  const dialog = page.getByRole("dialog", { name: "Start agent" });
  await expect(dialog.getByRole("textbox").first()).toContainText(
    "Then stop at the end.",
  );
  await dialog.getByRole("button", { name: "Start", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect
    .poll(() =>
      withDb((db) =>
        db
          .select({ prompt: s.agentSession.prompt })
          .from(s.agentSession)
          .where(eq(s.agentSession.workItemId, workItemId)),
      ),
    )
    .toEqual([
      { prompt: expect.stringMatching(/Then stop at the end\.$/) },
      { prompt: expect.stringMatching(/Then stop at the end\.$/) },
    ]);
});
