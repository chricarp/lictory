import { test, expect } from "@playwright/test";

// The widest contents are tables: on the narrowest phone they become blocks,
// and nothing makes the page scroll sideways.
for (const path of [
  "/agents",
  "/compare",
  "/compare/slack-and-jira",
  "/compare/lictory-vs-openproject",
  "/alternatives/jira",
  "/self-hosted-jira-alternative",
  "/best-requirements-management-tools",
  "/guides",
  "/guides/coding-agents-on-your-own-machines",
])
  test(`${path} fits a 320px screen`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 740 });
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(320);
  });

test("a guide's contents lead to its sections", async ({ page }) => {
  await page.goto("/guides/definition-of-ready");
  const contents = page.getByRole("navigation", { name: / contents$/ });
  const targets = await contents
    .getByRole("link")
    .evaluateAll((links) => links.map((link) => link.getAttribute("href")!));
  expect(targets.length).toBeGreaterThan(0);
  for (const target of targets)
    await expect(page.locator(target)).toHaveCount(1);
});

test("a guide's section links leave the heading below the header", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/guides/definition-of-ready");
  const contents = page.getByRole("navigation", { name: / contents$/ });
  const link = contents.getByRole("link").nth(1);
  const target = page.locator((await link.getAttribute("href"))!);
  await link.click();
  const bar = await page.getByRole("banner").boundingBox();
  await expect(target).toBeInViewport();
  expect((await target.boundingBox())!.y).toBeGreaterThanOrEqual(bar!.height);
  expect((await contents.boundingBox())!.y).toBeGreaterThanOrEqual(bar!.height);
});
