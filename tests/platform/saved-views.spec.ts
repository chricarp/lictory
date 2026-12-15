import { test, expect } from "@playwright/test";
import { seedItem, seedWorkspace, signIn, type Seeded } from "../helpers/seed";
import { clientAddress } from "../helpers/client-address";

let seeded: Seeded;
const story = "Accept card payments";
const task = "Rotate the signing key";

test.beforeAll(async () => {
  seeded = await seedWorkspace({
    name: "Saved views",
    key: "VEW",
    users: ["Vera Views"],
  });
  await seedItem(seeded, { type: "Story", title: story });
  await seedItem(seeded, { type: "Task", title: task });
});

test.beforeEach(async ({ context }) => {
  await context.setExtraHTTPHeaders({ "x-forwarded-for": clientAddress() });
});

test("a filtered list is saved as a view, survives a reload and opens from the sidebar", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await signIn(page, seeded.owner.email);
  await page.goto(seeded.projectPath("/items"));
  const list = page.getByRole("main");
  await expect(list.getByRole("link", { name: story })).toBeVisible();
  // The default list has nothing to save.
  await expect(page.getByRole("button", { name: "Save view" })).toHaveCount(0);

  // Filter, then save.
  await page
    .getByRole("navigation", { name: "Item types" })
    .getByRole("link", { name: "Task", exact: true })
    .click();
  await expect(list.getByRole("link", { name: story })).toHaveCount(0);
  await page.getByRole("button", { name: "Save view" }).click();
  const dialog = page.getByRole("dialog", { name: "Save view" });
  await dialog.getByRole("textbox", { name: "Name" }).fill("Chores");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page).toHaveURL(/[?&]view=/);
  await expect(
    page.getByRole("heading", { name: "Chores", exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Save view" })).toHaveCount(0);
  // Focus moves to the new view's menu, which took the button's place.
  const options = page.getByRole("button", { name: "View options: Chores" });
  await expect(options).toBeFocused();

  // Shared with the project from the view's menu, and back.
  await options.click();
  await page.getByRole("menuitem", { name: "Share with project" }).click();
  await expect(page.getByText("Shared", { exact: true })).toBeVisible();
  await options.click();
  await page.getByRole("menuitem", { name: "Stop sharing" }).click();
  await expect(page.getByText("Shared", { exact: true })).toHaveCount(0);
  // A dialog opened from the menu hands focus back to it.
  await options.click();
  await page.getByRole("menuitem", { name: "Rename…" }).click();
  await expect(page.getByRole("dialog", { name: "Rename view" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(options).toBeFocused();

  // After a reload, from All items, the sidebar opens the view again.
  await page.reload();
  const sidebar = page.getByRole("navigation", {
    name: "Workspace",
    exact: true,
  });
  await sidebar.getByRole("link", { name: "All items", exact: true }).click();
  await expect(list.getByRole("link", { name: story })).toBeVisible();
  const saved = sidebar.getByRole("link", { name: "Chores", exact: true });
  const views = sidebar.getByRole("button", { name: "Views", exact: true });
  if ((await views.getAttribute("aria-expanded")) === "false")
    await views.click();
  await saved.click();
  await expect(saved).toHaveAttribute("aria-current", "page");
  await expect(
    page.getByRole("heading", { name: "Chores", exact: true }),
  ).toBeVisible();
  await expect(list.getByRole("link", { name: task })).toBeVisible();
  await expect(list.getByRole("link", { name: story })).toHaveCount(0);

  // Deleting asks first, then leaves the list as it was, unnamed.
  await options.click();
  await page.getByRole("menuitem", { name: "Delete…" }).click();
  const confirm = page.getByRole("dialog", { name: "Delete “Chores”?" });
  await confirm.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(confirm).toHaveCount(0);
  await expect(page).not.toHaveURL(/[?&]view=/);
  await expect(
    page.getByRole("heading", { name: "All items", exact: true }),
  ).toBeVisible();
  await expect(saved).toHaveCount(0);
  await expect(list.getByRole("link", { name: story })).toHaveCount(0);
  // The filtered list can be saved again, and focus is there.
  await expect(page.getByRole("button", { name: "Save view" })).toBeFocused();
});

test("an open view keeps Back, selection, the item menu and J/K/X of the list, and shows changed filters as modified", async ({
  page,
}) => {
  const ws = await seedWorkspace({
    name: "View lists",
    key: "VWL",
    users: ["Lee Lists"],
  });
  const tasks = ["Prune old exports", "Renew the TLS bundle", "Index refunds"];
  for (const title of tasks) await seedItem(ws, { type: "Task", title });
  await seedItem(ws, { type: "Story", title: story });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await signIn(page, ws.owner.email);

  // Save the Task rows in a fixed order as "Chores".
  await page.goto(ws.projectPath("/items?sort=number&group=0"));
  await page
    .getByRole("navigation", { name: "Item types" })
    .getByRole("link", { name: "Task", exact: true })
    .click();
  await page.getByRole("button", { name: "Save view" }).click();
  const dialog = page.getByRole("dialog", { name: "Save view" });
  await dialog.getByRole("textbox", { name: "Name" }).fill("Chores");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog).toHaveCount(0);

  // Opening the view from the sidebar is a navigation: Back returns to the
  // list as it was, Forward to the view.
  await page.goto(ws.projectPath("/items"));
  const list = page.getByRole("main");
  await expect(list.getByRole("link", { name: story })).toBeVisible();
  const sidebar = page.getByRole("navigation", {
    name: "Workspace",
    exact: true,
  });
  const views = sidebar.getByRole("button", { name: "Views", exact: true });
  if ((await views.getAttribute("aria-expanded")) === "false")
    await views.click();
  await sidebar.getByRole("link", { name: "Chores", exact: true }).click();
  const heading = page.getByRole("heading", { level: 1 });
  await expect(heading).toHaveText("Chores");
  await expect(list.getByRole("link", { name: story })).toHaveCount(0);
  await page.goBack();
  await expect(heading).toHaveText("All items");
  await expect(page).not.toHaveURL(/[?&]view=/);
  await expect(list.getByRole("link", { name: story })).toBeVisible();
  await page.goForward();
  await expect(heading).toHaveText("Chores");

  // J/K move the cursor, X selects, the bulk bar and the selection's menu
  // work as on the plain list, and none of it changes the view.
  const rows = page.locator("[data-item-row]");
  await expect(rows).toHaveCount(3);
  const bar = page.getByRole("region", { name: "Bulk actions" });
  // The list takes keys once focus is on the page, not in the sidebar.
  await heading.click();
  await page.mouse.move(0, 0);
  await page.keyboard.press("j");
  await page.keyboard.press("j");
  await expect(rows.nth(1)).toHaveAttribute("data-focused");
  await page.keyboard.press("k");
  await expect(rows.nth(0)).toHaveAttribute("data-focused");
  await page.keyboard.press("x");
  await page.keyboard.press("j");
  await page.keyboard.press("x");
  await expect(bar).toContainText("2 selected");
  await rows.nth(0).click({ button: "right" });
  const menu = page.getByRole("menu", { name: "Actions for 2 selected items" });
  await expect(menu).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(bar).toContainText("2 selected");
  await page.keyboard.press("Escape");
  await expect(bar).toBeHidden();
  await expect(page.getByText("Modified", { exact: true })).toHaveCount(0);
  await expect(page).toHaveURL(/[?&]view=/);

  // Changing a filter keeps the view's name but marks it modified; Reset
  // brings back its filters and hands focus to its menu.
  await page
    .getByRole("navigation", { name: "Item types" })
    .getByRole("link", { name: "All types", exact: true })
    .click();
  await expect(list.getByRole("link", { name: story })).toBeVisible();
  await expect(heading).toHaveText("Chores");
  await expect(page.getByText("Modified", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Save view" })).toBeVisible();
  await page.getByRole("button", { name: "Reset view" }).click();
  await expect(list.getByRole("link", { name: story })).toHaveCount(0);
  await expect(page.getByText("Modified", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Save view" })).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "View options: Chores" }),
  ).toBeFocused();
});
