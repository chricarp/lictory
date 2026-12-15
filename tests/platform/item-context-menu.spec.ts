import { test, expect } from "@playwright/test";
import { createAgent } from "@lictory/core/factory/agents";
import { seedItem, seedWorkspace, signIn, withDb } from "../helpers/seed";
import { clientAddress } from "../helpers/client-address";

// The item menu on list rows and board cards: a right-click, Shift+F10 or
// the menu key opens the item's own actions, which run the same commands as
// the item page.

test.beforeEach(async ({ context }) => {
  await context.setExtraHTTPHeaders({ "x-forwarded-for": clientAddress() });
});

test("item menu: change status from a list row, open it from the keyboard, assign and archive from a board card", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const seeded = await seedWorkspace({
    name: "Menu Co",
    key: "ICM",
    users: ["Ari Product"],
    disciplines: { 0: "Product" },
  });
  await seedItem(seeded, { type: "Task", title: "Export refunds as CSV" });
  await seedItem(seeded, { type: "Task", title: "Retry failed payouts" });
  await signIn(page, seeded.owner.email);

  // A right-click on a row opens its menu; Status changes it in place.
  await page.goto(seeded.projectPath("/items"));
  const row = page.locator("[data-item-row]", {
    hasText: "Export refunds as CSV",
  });
  await row.click({ button: "right" });
  const menu = page.getByRole("menu", { name: "Actions for ICM-1" });
  await expect(menu).toBeVisible();
  await menu.getByRole("menuitem", { name: "Status" }).click();
  await page.getByRole("menuitemradio", { name: "Done", exact: true }).click();
  await expect(menu).toBeHidden();
  await expect(row.getByRole("button", { name: "Status: Done" })).toBeVisible();

  // Shift with a right-click leaves the browser's own menu.
  await row.click({ button: "right", modifiers: ["Shift"] });
  await expect(menu).toBeHidden();

  // Shift+F10 on the focused row opens it; Escape returns to the row.
  const link = row.getByRole("link", { name: "Export refunds as CSV" });
  await link.focus();
  await page.keyboard.press("Shift+F10");
  await expect(menu).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: "Copy ID" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(link).toBeFocused();

  // The keyboard cursor's row, not the focused one: the arrow keys move the
  // highlight from the first row to the other, and the menu opens there.
  const other = page.locator("[data-item-row]", {
    hasText: "Retry failed payouts",
  });
  const rows = await page.locator("[data-item-row]").allTextContents();
  const firstIsOther = rows[0]!.includes("Retry failed payouts");
  await page.mouse.move(0, 0);
  await page.keyboard.press(firstIsOther ? "ArrowUp" : "ArrowDown");
  await expect(other).toHaveAttribute("data-focused");
  await expect(link).toBeFocused();
  await page.keyboard.press("Shift+F10");
  const otherMenu = page.getByRole("menu", { name: "Actions for ICM-2" });
  await expect(otherMenu).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(
    other.getByRole("link", { name: "Retry failed payouts" }),
  ).toBeFocused();

  // An archived item only restores, as on its page.
  await row.click({ button: "right" });
  await menu.getByRole("menuitem", { name: "Archive" }).click();
  await expect(row).toHaveCount(0);
  await page.goto(seeded.projectPath("/items?archived=1"));
  await row.click({ button: "right" });
  await expect(menu.getByRole("menuitem", { name: "Status" })).toHaveCount(0);
  await expect(menu.getByRole("menuitem", { name: "Copy ID" })).toBeVisible();
  await menu.getByRole("menuitem", { name: "Restore" }).click();
  await expect(menu).toBeHidden();
  await row.click({ button: "right" });
  await expect(menu.getByRole("menuitem", { name: "Archive" })).toBeVisible();
  await page.keyboard.press("Escape");

  // On the board: assign to me, then archive and undo.
  await page.goto(seeded.projectPath("/board?iteration=all"));
  const card = page.locator("[data-card]", {
    hasText: "Retry failed payouts",
  });
  await card.click({ button: "right" });
  const cardMenu = page.getByRole("menu", { name: "Actions for ICM-2" });
  await cardMenu.getByRole("menuitem", { name: "Assign to me" }).click();
  await expect(cardMenu).toBeHidden();
  await card.click({ button: "right" });
  await expect(
    cardMenu.getByRole("menuitem", { name: "Assign to me" }),
  ).toHaveCount(0);
  // By keyboard: ArrowRight opens the submenu, Escape closes one level each
  // and focus returns to the card.
  await cardMenu
    .getByRole("menuitem", { name: "Assignee" })
    .press("ArrowRight");
  await expect(
    page.getByRole("menuitemradio", { name: "Ari Product (you)" }),
  ).toBeChecked();
  await page.keyboard.press("Escape");
  await expect(
    cardMenu.getByRole("menuitem", { name: "Assignee" }),
  ).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(cardMenu).toBeHidden();
  await expect(
    card.getByRole("link", { name: "Retry failed payouts" }),
  ).toBeFocused();

  await card.click({ button: "right" });
  await cardMenu.getByRole("menuitem", { name: "Archive" }).click();
  await expect(card).toHaveCount(0);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(card).toBeVisible();
});

test("item menu: a selected row's menu changes the whole selection, another row's only that row, and Escape closes the menu before the selection", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const seeded = await seedWorkspace({
    name: "Menu Select",
    key: "IMS",
    users: ["Ari Product"],
    disciplines: { 0: "Product" },
  });
  await seedItem(seeded, { type: "Task", title: "Export refunds as CSV" });
  await seedItem(seeded, { type: "Task", title: "Retry failed payouts" });
  await seedItem(seeded, { type: "Task", title: "Reconcile the ledger" });
  await signIn(page, seeded.owner.email);
  await page.goto(seeded.projectPath("/items"));
  const row = (title: string) =>
    page.locator("[data-item-row]", { hasText: title });
  const first = row("Export refunds as CSV");
  const second = row("Retry failed payouts");
  const other = row("Reconcile the ledger");
  const bar = page.getByRole("region", { name: "Bulk actions" });
  const select = async () => {
    for (const r of [first, second]) {
      await r.hover();
      await r.getByRole("checkbox").check();
    }
    await expect(bar).toContainText("2 selected");
  };
  await select();

  // On a selected row: the menu is the selection's, and every selected row
  // is marked as what it acts on.
  await first.click({ button: "right" });
  const selectionMenu = page.getByRole("menu", {
    name: "Actions for 2 selected items",
  });
  await expect(selectionMenu).toBeVisible();
  await expect(first).toHaveAttribute("data-menu-target");
  await expect(second).toHaveAttribute("data-menu-target");
  await expect(other).not.toHaveAttribute("data-menu-target");
  // Only the bulk bar's changes: nothing that names one item.
  await expect(
    selectionMenu.getByRole("menuitem", { name: "Copy ID" }),
  ).toHaveCount(0);
  await selectionMenu.getByRole("menuitem", { name: "Status" }).click();
  await page.getByRole("menuitemradio", { name: "Done", exact: true }).click();
  await expect(selectionMenu).toBeHidden();
  for (const r of [first, second])
    await expect(r.getByRole("button", { name: "Status: Done" })).toBeVisible();
  await expect(other.getByRole("button", { name: "Status: Done" })).toHaveCount(
    0,
  );
  await expect(bar).toBeHidden();
  await expect(first).not.toHaveAttribute("data-menu-target");

  // On a row outside the selection: that row alone, and only it is marked.
  await select();
  await other.click({ button: "right" });
  const rowMenu = page.getByRole("menu", { name: "Actions for IMS-3" });
  await expect(rowMenu).toBeVisible();
  await expect(other).toHaveAttribute("data-menu-target");
  await expect(first).not.toHaveAttribute("data-menu-target");
  await expect(second).not.toHaveAttribute("data-menu-target");
  await rowMenu.getByRole("menuitem", { name: "Priority" }).click();
  await page.getByRole("menuitemradio", { name: "High", exact: true }).click();
  await expect(rowMenu).toBeHidden();
  await expect(
    other.getByRole("button", { name: "Priority: High" }),
  ).toBeVisible();
  for (const r of [first, second])
    await expect(r.getByRole("button", { name: "Priority: High" })).toHaveCount(
      0,
    );
  await expect(bar).toContainText("2 selected");

  // From the keyboard on a selected row, then Escape: the menu closes
  // first, the selection stays; the next Escape clears it.
  const link = first.getByRole("link", { name: "Export refunds as CSV" });
  await link.focus();
  await page.keyboard.press("Shift+F10");
  await expect(selectionMenu).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(selectionMenu).toBeHidden();
  await expect(link).toBeFocused();
  await expect(bar).toContainText("2 selected");
  await page.keyboard.press("Escape");
  await expect(bar).toBeHidden();
  await expect(first.getByRole("checkbox")).not.toBeChecked();
});

test("item menu: Start agent… opens the shell's session dialog with the item's task, and Cancel returns to the row", async ({
  page,
}) => {
  const seeded = await seedWorkspace({
    name: "Menu Agent",
    key: "IMA",
    users: ["Ari Product"],
  });
  await withDb((db) =>
    createAgent(db, seeded.owner.id, seeded.organizationId, {
      name: "Forge",
      handle: `forge${crypto.randomUUID().slice(0, 6)}`,
      kind: "runner",
      harness: "claude-code",
      access: "write",
    }),
  );
  await seedItem(seeded, { type: "Task", title: "Add idempotency header" });
  await signIn(page, seeded.owner.email);
  await page.goto(seeded.projectPath("/items"));
  const row = page.locator("[data-item-row]", {
    hasText: "Add idempotency header",
  });
  await row.click({ button: "right" });
  await page
    .getByRole("menu", { name: "Actions for IMA-1" })
    .getByRole("menuitem", { name: "Start agent…" })
    .click();
  const dialog = page.getByRole("dialog", { name: "Start an agent session" });
  await expect(dialog.getByLabel("What should it do?")).toHaveValue(
    "Work on IMA-1: Add idempotency header.",
  );
  await expect(page).toHaveURL(/\/items$/);
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(
    row.getByRole("link", { name: "Add idempotency header" }),
  ).toBeFocused();
});
