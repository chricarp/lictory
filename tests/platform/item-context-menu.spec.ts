import { test, expect } from "@playwright/test";
import { seedItem, seedWorkspace, signIn } from "../helpers/seed";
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
  await cardMenu.getByRole("menuitem", { name: "Assignee" }).click();
  await expect(
    page.getByRole("menuitemradio", { name: "Ari Product (you)" }),
  ).toBeChecked();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(cardMenu).toBeHidden();

  await card.click({ button: "right" });
  await cardMenu.getByRole("menuitem", { name: "Archive" }).click();
  await expect(card).toHaveCount(0);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(card).toBeVisible();
});
