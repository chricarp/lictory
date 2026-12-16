import { test, expect, type Page } from "@playwright/test";
import { expectNoAccessibilityViolations } from "../helpers/accessibility";
import { clientAddress } from "../helpers/client-address";
import { seedItem, seedWorkspace, signIn } from "../helpers/seed";

// Lists longer than a screen draw the rows near the viewport, so a view
// costs what is on screen rather than what the project holds. Every row
// stays reachable by scrolling and by the keyboard, assistive technology
// hears each row's place among all of them, and an item moved off screen
// keeps focus on its Move button.

const COUNT = 90;

test.beforeEach(async ({ context, page }) => {
  await context.setExtraHTTPHeaders({ "x-forwarded-for": clientAddress() });
  await page.emulateMedia({ reducedMotion: "reduce" });
});

async function seedLong(key: string) {
  const seeded = await seedWorkspace({
    name: `Long ${key}`,
    key,
    users: ["Ari Product"],
    disciplines: { 0: "Product" },
    settings: { iterationMode: "manual" },
  });
  for (let i = 1; i <= COUNT; i++)
    await seedItem(seeded, {
      type: "Task",
      title: `Long task ${String(i).padStart(2, "0")}`,
    });
  return seeded;
}

// The list's own scroller, scrolled to its end.
async function scrollToEnd(page: Page, list: string) {
  await page
    .locator(list)
    .first()
    .evaluate((node) => {
      for (let el = node.parentElement; el; el = el.parentElement) {
        const { overflowY } = getComputedStyle(el);
        if (
          (overflowY === "auto" || overflowY === "scroll") &&
          el.scrollHeight > el.clientHeight
        ) {
          el.scrollTop = el.scrollHeight;
          return;
        }
      }
      window.scrollTo(0, document.body.scrollHeight);
    });
}

test("a long item list keeps every row reachable and announces its place", async ({
  page,
}) => {
  test.setTimeout(240_000);
  const seeded = await seedLong("LNG");
  await signIn(page, seeded.owner.email);
  await page.goto(seeded.projectPath("/items"));

  const rows = page.locator("[data-item-row]");
  await expect(rows.first()).toBeVisible();
  // Only the rows near the viewport are drawn; each reads its place.
  expect(await rows.count()).toBeLessThan(COUNT);
  await expect(rows.first()).toHaveAttribute("aria-posinset", "1");
  await expect(rows.first()).toHaveAttribute("aria-setsize", String(COUNT));
  await expectNoAccessibilityViolations(page, "long item list");

  // Scrolling to the end draws the last rows.
  await scrollToEnd(page, "[data-item-row]");
  await expect(
    page.locator(`[data-item-row][aria-posinset="${COUNT}"]`),
  ).toBeInViewport();

  // The keyboard cursor walks to the last row and back to the first.
  await page.goto(seeded.projectPath("/items"));
  await expect(rows.first()).toBeVisible();
  await page.mouse.move(0, 0);
  for (let i = 0; i < COUNT; i++) await page.keyboard.press("ArrowDown");
  const cursor = page.locator("[data-item-row][data-focused]");
  await expect(cursor).toHaveAttribute("aria-posinset", String(COUNT));
  await expect(cursor).toBeInViewport();
  for (let i = 0; i < COUNT; i++) await page.keyboard.press("ArrowUp");
  await expect(cursor).toHaveAttribute("aria-posinset", "1");
  await expect(cursor).toBeInViewport();
});

test("a long backlog moves a row to the bottom and keeps focus on it", async ({
  page,
}) => {
  test.setTimeout(240_000);
  const seeded = await seedLong("LNB");
  await signIn(page, seeded.owner.email);
  await page.goto(seeded.projectPath("/backlog"));

  const backlog = page.getByRole("region", { name: "Backlog" });
  const rows = backlog.locator("[data-row]");
  await expect(rows.first()).toBeVisible();
  expect(await rows.count()).toBeLessThan(COUNT);
  await expectNoAccessibilityViolations(page, "long backlog");

  // The first row goes to the bottom, far below what is drawn: focus
  // follows it, and its Move button reads the new place.
  const key = (await rows
    .first()
    .locator("span.font-mono")
    .first()
    .textContent())!;
  await rows
    .first()
    .getByRole("button", { name: `Move ${key}, 1 of ${COUNT} in Backlog` })
    .focus();
  await page.keyboard.press("Enter");
  await page
    .getByRole("menu", { name: `Move ${key}` })
    .getByRole("menuitem", { name: "Move to bottom" })
    .click();
  const moved = page.getByRole("button", {
    name: `Move ${key}, ${COUNT} of ${COUNT} in Backlog`,
  });
  await expect(moved).toBeFocused();
  // It stays drawn where it went: scrolling to it shows the row itself,
  // still focused.
  await moved.scrollIntoViewIfNeeded();
  await expect(moved).toBeInViewport();
  await expect(moved).toBeFocused();
});
