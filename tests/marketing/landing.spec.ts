import { test, expect } from "@playwright/test";

// Lictory is self-hosted: calls to action lead to the laptop trial, then to
// the server installation guide and the source code.
const tryUrl = "https://docs.lictory.com/self-hosting/try";
const installUrl = "https://docs.lictory.com/self-hosting/install";
const repositoryUrl = "https://github.com/chricarp/lictory";
const heroTitle = "Your own software factory.";

for (const width of [320, 390, 1440]) {
  test(`the first screen shows how to start and what happens at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: width < 600 ? 844 : 900 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/");

    const hero = page.getByRole("region", { name: heroTitle });
    await expect(
      hero.getByRole("heading", { level: 1, name: heroTitle }),
    ).toBeInViewport();
    const start = hero.getByRole("link", { name: "Try it now" });
    await expect(start).toBeInViewport({ ratio: 1 });
    await expect(start).toHaveAttribute("href", tryUrl);

    // One described picture for the width, and its three labels, whole.
    await expect(hero.getByRole("img")).toHaveCount(1);
    const labels = hero.getByRole("listitem");
    await expect(labels).toHaveCount(3);
    for (const label of await labels.all()) {
      const box = await label.boundingBox();
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(width);
      if (width === 1440) await expect(label).toBeInViewport({ ratio: 1 });
    }

    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(width);
  });
}

test("the page follows one work item, then says how to start", async ({
  page,
}) => {
  await page.goto("/");
  for (const id of ["plan", "build", "merge"])
    await expect(
      page.locator(`#${id}`).getByText("Retry failed card payments").first(),
    ).toBeVisible();
  const parts = page.locator("#parts");
  await expect(parts.getByRole("heading", { level: 3 })).toHaveText([
    "Work & Spaces",
    "Factory",
  ]);

  const banner = page.getByRole("banner");
  await expect(
    banner.getByRole("link", { name: "Try Lictory" }),
  ).toHaveAttribute("href", tryUrl);
  await expect(banner.getByRole("link", { name: "GitHub" })).toHaveAttribute(
    "href",
    repositoryUrl,
  );
});

test("the prompt and the commands are copied with the keyboard", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/");
  const clipboard = () => page.evaluate(() => navigator.clipboard.readText());
  const status = page.getByRole("status").filter({ hasText: "Copied" });

  await page
    .getByRole("button", { name: "Copy prompt for your agent" })
    .press("Enter");
  await expect(status).toHaveCount(1);
  expect(await clipboard()).toMatch(
    /^Read https:\/\/lictory\.com\/agents\.md\./,
  );

  // The other ways to begin are one arrow key away.
  const setUp = page.locator("#set-up");
  await setUp.getByRole("radio", { name: "Ask your agent" }).focus();
  await page.keyboard.press("ArrowRight");
  await setUp.getByRole("button", { name: "Copy command" }).press("Enter");
  await expect.poll(clipboard).toMatch(/^curl .*try\.sh/);
  await page.getByRole("radio", { name: "Laptop" }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(
    setUp.getByRole("button", { name: "Copy commands" }),
  ).toBeVisible();
  await expect(
    setUp.getByRole("link", { name: "Install on a server" }),
  ).toHaveAttribute("href", installUrl);
});

test("the picture's motion can be held, and reduced motion never starts it", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/");
  const hero = page.getByRole("region", { name: heroTitle });
  const states = () =>
    hero.evaluate((field) =>
      field
        .getAnimations({ subtree: true })
        .filter((animation) => animation instanceof CSSAnimation)
        .map((animation) => animation.playState),
    );
  await expect.poll(states).toContain("running");
  await hero.getByRole("button", { name: "Pause the animation" }).click();
  await expect.poll(states).not.toContain("running");
  await hero.getByRole("button", { name: "Play the animation" }).click();
  await expect.poll(states).toContain("running");

  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect.poll(states).toEqual([]);
});

test("/home permanently redirects to the landing page", async ({
  page,
  request,
}) => {
  const response = await request.get("/home", { maxRedirects: 0 });
  expect(response.status()).toBe(301);
  expect(new URL(response.headers().location!, response.url()).pathname).toBe(
    "/",
  );

  await page.goto("/home");
  expect(new URL(page.url()).pathname).toBe("/");
  // Search engines index the landing page once, at "/".
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
    "href",
    /^https?:\/\/[^/]+\/?$/,
  );
});

test("the phone menu opens, closes and leads to a guide", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  const toggle = page.getByRole("button", { name: "Open navigation" });
  const menu = page.getByRole("navigation", { name: "Menu" });
  await expect(menu).toBeHidden();
  await toggle.press("Enter");
  await expect(menu).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(menu.getByRole("link", { name: "Product" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(toggle).toBeFocused();

  await toggle.click();
  await page.mouse.click(4, 500);
  await expect(menu).toBeHidden();

  // A wider window has its own navigation: the menu does not come back.
  await toggle.click();
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
  await expect(page.locator(".mobile-nav > button")).toHaveAttribute(
    "aria-expanded",
    "false",
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(menu).toBeHidden();

  await toggle.click();
  await menu.getByRole("link", { name: "Guides" }).click();
  await expect(page).toHaveURL(/\/guides$/);
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(
    page
      .getByRole("navigation", { name: "Main" })
      .getByRole("link", { name: "Guides" }),
  ).toHaveAttribute("aria-current", "true");
});
