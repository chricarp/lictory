import { test, expect, type Page } from "@playwright/test";
import { directory } from "@lictory/core/domain/service";
import { paths } from "@lictory/core/lib/paths";
import { consentStatePath } from "../consent-setup";
import { expectNoAccessibilityViolations } from "../helpers/accessibility";
import { clientAddress } from "../helpers/client-address";
import { seedItem, seedWorkspace, signIn, withDb } from "../helpers/seed";

test.beforeEach(async ({ context, page }) => {
  await context.setExtraHTTPHeaders({ "x-forwarded-for": clientAddress() });
  await page.emulateMedia({ reducedMotion: "reduce" });
});

// Press a key and observe synchronously whether any window listener called
// preventDefault() on it (avoids racy negative dialog assertions with lazy overlays).
async function pressAndCheckPrevented(page: Page, key: string) {
  await page.evaluate((targetKey) => {
    const win = window as typeof window & { __keyPrevented: boolean | null };
    win.__keyPrevented = null;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== targetKey) return;
      win.__keyPrevented = event.defaultPrevented;
      window.removeEventListener("keydown", onKey);
    };
    window.addEventListener("keydown", onKey);
  }, key);
  await page.keyboard.press(key);
  return page.evaluate(
    () =>
      (window as typeof window & { __keyPrevented: boolean | null })
        .__keyPrevented,
  );
}

test("shortcut help opens with ? and the command palette, respecting WCAG 2.1.4", async ({
  page,
}) => {
  const seeded = await seedWorkspace({
    name: "Shortcuts",
    key: "SHRT",
    users: ["Ada Key"],
    disciplines: { 0: "Product" },
  });
  await page.setViewportSize({ width: 1280, height: 800 });
  await signIn(page, seeded.owner.email);

  await page.goto(paths.org(seeded.slug));
  await expect(
    page.getByRole("heading", { name: "Home", level: 1 }),
  ).toBeVisible();

  // `?` opens the plain shortcut reference when single-key shortcuts are on.
  await page.keyboard.press("?");
  const dialog = page.getByRole("dialog", { name: "Keyboard shortcuts" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText("Command palette")).toBeVisible();
  await expect(dialog.getByText("Create work item")).toBeVisible();
  await expect(dialog.getByText("Go to Home")).toBeVisible();
  await expect(dialog.getByText("Next item")).toBeVisible();
  await expect(dialog.getByText("Select item")).toBeVisible();
  await expect(dialog.getByText("Clear selection")).toBeVisible();
  await expectNoAccessibilityViolations(page, "keyboard shortcuts dialog");

  // `?` toggles it closed.
  await page.keyboard.press("?");
  await expect(dialog).toBeHidden();

  // Turning single-key shortcuts off disables `?`, while the palette command
  // still opens the reference with only always-on bindings.
  await page.goto(paths.account());
  const singleKeys = page.getByRole("switch", { name: "Single-key shortcuts" });
  const saved = () =>
    page.waitForResponse((r) => r.url().endsWith("/api/preferences") && r.ok());
  await expect(singleKeys).toBeChecked();
  await Promise.all([saved(), singleKeys.click()]);
  await expect(singleKeys).not.toBeChecked();

  await page.goto(paths.org(seeded.slug));
  await expect(
    page.getByRole("heading", { name: "Home", level: 1 }),
  ).toBeVisible();
  expect(await pressAndCheckPrevented(page, "?")).toBe(false);
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await page.keyboard.press("ControlOrMeta+k");
  const palette = page.getByRole("dialog", { name: "Command palette" });
  await expect(palette).toBeVisible();
  await palette
    .getByRole("combobox", { name: "Search" })
    .fill("Keyboard shortcuts");
  await palette
    .getByRole("option", { name: "Keyboard shortcuts", exact: true })
    .click();

  await expect(dialog).toBeVisible();
  await expect(dialog.getByText("Command palette")).toBeVisible();
  await expect(dialog.getByText("Next item")).toBeVisible();
  await expect(dialog.getByText("Clear selection")).toBeVisible();
  await expect(dialog.getByText("Create work item")).toHaveCount(0);
  await expect(dialog.getByText("Go to Home")).toHaveCount(0);
  await expect(dialog.getByText("Select item")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
});

test("C opens quick create anywhere the person can create in at least one project", async ({
  page,
  browser,
}) => {
  // Alpha sorts first; the member has no discipline there, only in Beta.
  const seeded = await seedWorkspace({
    name: "Alpha",
    key: "ALPH",
    users: ["Owner One", "Author Two", "Viewer Three"],
    disciplines: { 0: "Product" },
  });
  const betaId = crypto.randomUUID();
  await seeded.command({
    type: "createProject",
    visibility: "organization",
    projectId: betaId,
    name: "Beta project",
    key: "BETA",
  });
  const author = seeded.users[1]!;
  const viewer = seeded.users[2]!;
  await seeded.command({
    type: "setProjectMember",
    projectId: seeded.projectId,
    userId: author.id,
    role: "member",
  });
  await seeded.command({
    type: "setProjectMember",
    projectId: betaId,
    userId: author.id,
    role: "member",
  });
  await seeded.command({
    type: "setProjectMember",
    projectId: seeded.projectId,
    userId: viewer.id,
    role: "member",
  });
  const roster = await withDb((db) =>
    directory(db, seeded.owner.id, seeded.organizationId),
  );
  const betaProduct = roster.disciplines.find(
    (d) => d.projectId === betaId && d.name === "Product",
  )!;
  await seeded.command({
    type: "setDisciplineMember",
    projectId: betaId,
    disciplineId: betaProduct.id,
    userId: author.id,
    member: true,
  });

  await page.setViewportSize({ width: 1280, height: 800 });
  await signIn(page, author.email);

  // Home, Inbox and Channels all open quick create targeting the writable project.
  for (const [href, heading] of [
    [paths.org(seeded.slug), "Home"],
    [paths.inbox(seeded.slug), "Inbox"],
    [paths.channels(seeded.slug), "Channels"],
  ] as const) {
    await page.goto(href);
    await expect(
      page.getByRole("heading", { name: heading, level: 1 }),
    ).toBeVisible();
    await page.keyboard.press("c");
    const createDialog = page.getByRole("dialog", { name: /^Create/ });
    await expect(createDialog).toBeVisible();
    await expect(
      createDialog.getByRole("button", { name: "Project: Beta project" }),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(createDialog).toBeHidden();
  }

  // Someone who cannot create in any project does not open quick create on C.
  const viewerContext = await browser.newContext({
    extraHTTPHeaders: { "x-forwarded-for": clientAddress() },
    storageState: consentStatePath,
    viewport: { width: 1280, height: 800 },
  });
  try {
    const viewerPage = await viewerContext.newPage();
    await signIn(viewerPage, viewer.email);
    await viewerPage.goto(paths.org(seeded.slug));
    await expect(
      viewerPage.getByRole("heading", { name: "Home", level: 1 }),
    ).toBeVisible();
    expect(await pressAndCheckPrevented(viewerPage, "c")).toBe(false);
    await expect(viewerPage.getByRole("dialog")).toHaveCount(0);
  } finally {
    await viewerContext.close();
  }
});

test("shortcuts work after client navigation and do not leak into menus, hidden lists, or buttons", async ({
  page,
}) => {
  const seeded = await seedWorkspace({
    name: "Leaks",
    key: "LEAK",
    users: ["Ada Guard"],
    disciplines: { 0: "Product" },
  });
  await seedItem(seeded, {
    title: "First item",
    description: "# Behavior\n\nDetails for the first item.",
  });
  await seedItem(seeded, {
    title: "Second item",
    description: "# Behavior\n\nDetails for the second item.",
  });

  await page.setViewportSize({ width: 1280, height: 800 });
  await signIn(page, seeded.owner.email);

  // 1. Navigating via the command palette puts focus on #main; J and Enter
  // still navigate and open items in the visible list.
  await page.goto(paths.org(seeded.slug));
  await expect(
    page.getByRole("heading", { name: "Home", level: 1 }),
  ).toBeVisible();
  await page.keyboard.press("ControlOrMeta+k");
  const palette = page.getByRole("dialog", { name: "Command palette" });
  await expect(palette).toBeVisible();
  await palette.getByRole("combobox", { name: "Search" }).fill("All items");
  await palette
    .getByRole("option", { name: /Leaks project · All items/ })
    .click();
  await expect(
    page.getByRole("heading", { name: "All items", level: 1 }),
  ).toBeVisible();
  const rows = page.locator("[data-item-row]");
  await expect(rows).toHaveCount(2);
  await expect(page.locator("#main")).toBeFocused();
  await page.keyboard.press("j");
  await expect(rows.first()).toHaveAttribute("data-focused", "true");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/items\/LEAK-/);

  // 2. Typing C inside an open menu jumps within the menu instead of opening
  // quick create.
  await page.getByRole("button", { name: "Leaks" }).first().click();
  const menu = page.getByRole("menu");
  await expect(menu).toBeVisible();
  await page.keyboard.press("c");
  await expect(
    menu.getByRole("menuitem", { name: "Create organization" }),
  ).toBeFocused();
  await expect(page.getByRole("dialog", { name: /^Create/ })).toHaveCount(0);
  await page.keyboard.press("Escape");

  // 3. Below 65rem the split-view list is hidden and must not intercept ArrowDown.
  await page.setViewportSize({ width: 900, height: 800 });
  await page.goto(seeded.itemPath(1));
  await expect(
    page.getByRole("heading", { name: "First item", level: 1 }),
  ).toBeVisible();
  const splitList = page.locator("[data-work-item-list]");
  await expect(splitList).toBeHidden();
  expect(await pressAndCheckPrevented(page, "ArrowDown")).toBe(false);

  // 4. On a visible list, ArrowDown on a row button is left to that button.
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(seeded.projectPath("/items"));
  await expect(
    page.getByRole("heading", { name: "All items", level: 1 }),
  ).toBeVisible();
  await expect(rows).toHaveCount(2);
  const statusButton = rows.first().getByRole("button", { name: /^Status:/ });
  await statusButton.focus();
  await expect(statusButton).toBeFocused();
  expect(await pressAndCheckPrevented(page, "ArrowDown")).toBe(false);
  await expect(rows.nth(1)).not.toHaveAttribute("data-focused", "true");

  // 5. J/K move the cursor and X selects the highlighted row; in a picker's
  // search field X is typed, and Escape clears that text, then closes the
  // picker, before it clears the selection.
  await page.locator("#main").focus();
  await page.keyboard.press("j");
  await page.keyboard.press("j");
  await expect(rows.nth(1)).toHaveAttribute("data-focused", "true");
  await page.keyboard.press("x");
  const checkbox = (row: number) => rows.nth(row).getByRole("checkbox");
  await expect(checkbox(1)).toBeChecked();
  await page.keyboard.press("k");
  await expect(rows.first()).toHaveAttribute("data-focused", "true");
  await page.keyboard.press("x");
  await expect(checkbox(0)).toBeChecked();
  const bar = page.getByRole("region", { name: "Bulk actions" });
  await expect(bar).toContainText("2 selected");

  await bar.getByRole("button", { name: "Assignee" }).click();
  const people = page.getByPlaceholder("Search people…");
  await expect(people).toBeFocused();
  await page.keyboard.press("x");
  await expect(people).toHaveValue("x");
  await expect(bar).toContainText("2 selected");
  await page.keyboard.press("Escape");
  await expect(people).toHaveValue("");
  await expect(bar).toContainText("2 selected");
  await page.keyboard.press("Escape");
  await expect(people).toBeHidden();
  await expect(bar).toContainText("2 selected");
  await page.keyboard.press("Escape");
  await expect(bar).toBeHidden();
  await expect(checkbox(0)).not.toBeChecked();
  await expect(checkbox(1)).not.toBeChecked();

  // 6. With a filter in the address, J and Enter act on the filtered rows.
  await page.goto(seeded.projectPath("/items?q=Second"));
  await expect(rows).toHaveCount(1);
  await page.locator("#main").focus();
  await page.keyboard.press("j");
  await expect(rows.first()).toHaveAttribute("data-focused", "true");
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("heading", { name: "Second item", level: 1 }),
  ).toBeVisible();
});
