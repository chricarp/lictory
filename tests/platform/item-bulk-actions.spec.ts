import { test, expect } from "@playwright/test";
import { eq } from "drizzle-orm";
import * as s from "@lictory/core/db/schema";
import {
  newPerson,
  seedItem,
  seedWorkspace,
  signIn,
  withDb,
} from "../helpers/seed";
import { clientAddress } from "../helpers/client-address";

test.beforeEach(async ({ context }) => {
  await context.setExtraHTTPHeaders({ "x-forwarded-for": clientAddress() });
});

test("multi-select, range selection, bulk actions with partial refusal, and Escape", async ({
  page,
  browser,
}) => {
  const seeded = await seedWorkspace({
    name: "Bulk Triage",
    key: "BULK",
    users: ["Ari Product", "Eve Engineer", "Val Viewer"],
    disciplines: { 0: "Product", 1: "Engineering" },
    settings: { readinessPolicy: "block", iterationMode: "manual" },
  });
  const task1 = await seedItem(seeded, {
    type: "Task",
    title: "Rotate webhook secret",
  });
  const task2 = await seedItem(seeded, {
    type: "Task",
    title: "Trim stale cache entries",
  });
  const unreadyStory = await seedItem(seeded, {
    type: "Story",
    title: "Retry failed refunds",
    description: "# Behavior\n\nRetries reuse the original idempotency key.",
  });
  const task4 = await seedItem(seeded, {
    type: "Task",
    title: "Document rate limits",
  });
  const sprintId = crypto.randomUUID();
  const startsAt = new Date().toISOString().slice(0, 10);
  const endsAt = new Date(Date.now() + 14 * 86_400_000)
    .toISOString()
    .slice(0, 10);
  await seeded.command({
    type: "createIteration",
    projectId: seeded.projectId,
    iterationId: sprintId,
    name: "Sprint 1",
    goal: null,
    startsAt,
    endsAt,
  });

  await signIn(page, seeded.owner.email);
  // Sort by identifier (un-grouped) so the visible row order is deterministic:
  // BULK-1, BULK-2, BULK-3, BULK-4.
  await page.goto(seeded.projectPath("/items?sort=number&group=0"));

  const rows = page.locator("[data-item-row]");
  await expect(rows).toHaveCount(4);

  const checkboxFor = (key: string) =>
    page.getByRole("checkbox", { name: new RegExp(`^Select ${key}\\b`) });
  const bar = page.getByRole("region", { name: "Bulk actions" });

  // `x` toggles the focused row and announces the bulk bar once.
  await page.keyboard.press("j");
  await page.keyboard.press("x");
  await expect(checkboxFor("BULK-1")).toBeChecked();
  await expect(bar).toBeVisible();
  await expect(bar).toContainText("1 selected");
  await expect(page.locator("[data-announcer]")).toContainText("1 selected");

  // Shift+click selects the contiguous range in the current filtered order.
  await checkboxFor("BULK-3").click({ modifiers: ["Shift"] });
  await expect(checkboxFor("BULK-1")).toBeChecked();
  await expect(checkboxFor("BULK-2")).toBeChecked();
  await expect(checkboxFor("BULK-3")).toBeChecked();
  await expect(checkboxFor("BULK-4")).not.toBeChecked();
  await expect(bar).toContainText("3 selected");
  // The bar was already open: the count is not announced again.
  await expect(page.locator("[data-announcer]")).not.toContainText(
    "3 selected",
  );

  // Bulk status move: the two Tasks move to In Progress, while the unready
  // Story is refused by the server and stays selected.
  await bar.getByRole("button", { name: "Status" }).click();
  await page.getByRole("option", { name: /^In Progress/ }).click();

  const partialToast = page
    .locator('[data-slot="toast"]', { hasText: "2 of 3 moved to In Progress" })
    .first();
  await expect(partialToast).toBeVisible({ timeout: 20_000 });
  await expect(partialToast).toContainText("BULK-3 is not ready to start");

  await expect(bar).toContainText("1 selected");
  await expect(checkboxFor("BULK-1")).not.toBeChecked();
  await expect(checkboxFor("BULK-2")).not.toBeChecked();
  await expect(checkboxFor("BULK-3")).toBeChecked();

  // Escape inside an open picker closes only the picker, keeping selection.
  await bar.getByRole("button", { name: "Priority" }).click();
  await expect(page.getByRole("option", { name: "High" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("option", { name: "High" })).toBeHidden();
  await expect(bar).toBeVisible();
  await expect(checkboxFor("BULK-3")).toBeChecked();

  // Escape with no popover open clears the selection.
  await page.keyboard.press("Escape");
  await expect(bar).toBeHidden();
  await expect(checkboxFor("BULK-3")).not.toBeChecked();
  // Focus returns to the row last checked, not to the page.
  await expect(
    rows.filter({ hasText: "Retry failed refunds" }).locator("a").first(),
  ).toBeFocused();

  // Verify database state after the partial status move.
  const statusRows = await withDb((db) =>
    db
      .select({
        id: s.workItem.id,
        category: s.workflowStatus.category,
      })
      .from(s.workItem)
      .innerJoin(s.workflowStatus, eq(s.workflowStatus.id, s.workItem.statusId))
      .where(eq(s.workItem.projectId, seeded.projectId)),
  );
  const categoryById = new Map(statusRows.map((row) => [row.id, row.category]));
  expect(categoryById.get(task1)).toBe("started");
  expect(categoryById.get(task2)).toBe("started");
  expect(categoryById.get(unreadyStory)).toBe("backlog");

  // Bulk Priority, Assignee, Sprint, Archive and Restore.
  await checkboxFor("BULK-1").click();
  await checkboxFor("BULK-4").click();
  await expect(bar).toContainText("2 selected");

  await bar.getByRole("button", { name: "Priority" }).click();
  await page.getByRole("option", { name: "High" }).click();
  await expect(
    page
      .locator('[data-slot="toast"]', { hasText: "2 set to High priority" })
      .first(),
  ).toBeVisible({ timeout: 20_000 });
  await expect(bar).toBeHidden();

  await checkboxFor("BULK-1").click();
  await checkboxFor("BULK-4").click();
  await bar.getByRole("button", { name: "Assignee" }).click();
  await page.getByRole("option", { name: /Eve Engineer/ }).click();
  await expect(
    page
      .locator('[data-slot="toast"]', { hasText: "2 assigned to Eve Engineer" })
      .first(),
  ).toBeVisible({ timeout: 20_000 });
  await expect(bar).toBeHidden();

  await checkboxFor("BULK-1").click();
  await checkboxFor("BULK-4").click();
  await bar.getByRole("button", { name: "Sprint" }).click();
  await page.getByRole("option", { name: /^Sprint 1/ }).click();
  await expect(
    page
      .locator('[data-slot="toast"]', { hasText: "2 moved to Sprint 1" })
      .first(),
  ).toBeVisible({ timeout: 20_000 });
  await expect(bar).toBeHidden();

  const updated = await withDb((db) =>
    db
      .select({
        id: s.workItem.id,
        priority: s.workItem.priority,
        assigneeId: s.workItem.assigneeId,
        iterationId: s.workItem.iterationId,
      })
      .from(s.workItem)
      .where(eq(s.workItem.projectId, seeded.projectId)),
  );
  for (const id of [task1, task4]) {
    const row = updated.find((entry) => entry.id === id)!;
    expect(row.priority).toBe("high");
    expect(row.assigneeId).toBe(seeded.users[1]!.id);
    expect(row.iterationId).toBe(sprintId);
  }

  // Bulk Archive and Restore.
  await checkboxFor("BULK-2").click();
  await checkboxFor("BULK-4").click();
  await bar.getByRole("button", { name: "Archive" }).click();
  await expect(
    page.locator('[data-slot="toast"]', { hasText: "2 archived" }).first(),
  ).toBeVisible({ timeout: 20_000 });
  await expect(rows).toHaveCount(2);

  await page.goto(seeded.projectPath("/items?sort=number&group=0&archived=1"));
  await expect(rows).toHaveCount(4);
  await checkboxFor("BULK-2").click();
  await checkboxFor("BULK-4").click();
  await bar.getByRole("button", { name: "Restore" }).click();
  await expect(
    page.locator('[data-slot="toast"]', { hasText: "2 restored" }).first(),
  ).toBeVisible({ timeout: 20_000 });
  await expect(bar).toBeHidden();

  // A viewer without changeProperties gets no selection checkboxes or bar.
  const viewer = await newPerson(browser);
  try {
    await signIn(viewer.page, seeded.users[2]!.email);
    await viewer.page.goto(seeded.projectPath("/items?sort=number&group=0"));
    await expect(viewer.page.locator("[data-item-row]")).toHaveCount(4);
    await expect(
      viewer.page.getByRole("checkbox", { name: /^Select BULK-/ }),
    ).toHaveCount(0);
    await viewer.page.keyboard.press("j");
    await viewer.page.keyboard.press("x");
    await expect(
      viewer.page.getByRole("region", { name: "Bulk actions" }),
    ).toHaveCount(0);
  } finally {
    await viewer.context.close();
  }
});
