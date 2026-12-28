import { test, expect } from "@playwright/test";

test("missing pages stay readable at 320px and lead back", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  const response = await page.goto("/missing-illustration-page");
  expect(response?.status()).toBe(404);
  await expect(
    page.getByRole("heading", { level: 1, name: "This page does not exist" }),
  ).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    320,
  );
  await expect(
    page.getByRole("banner").getByRole("link", { name: "Get started" }),
  ).toHaveAttribute("href", "https://docs.lictory.com/self-hosting/try");
  await page.getByRole("link", { name: "Go home" }).click();
  await expect(page).toHaveURL("/");
});
