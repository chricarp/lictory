import { test, expect } from "@playwright/test";
import { heroTitle } from "../../apps/marketing/src/components/landing/content";

// Lictory is self-hosted: calls to action lead to the laptop trial, then to
// the server installation guide and the source code.
const tryUrl = "https://docs.lictory.com/self-hosting/try";
const installUrl = "https://docs.lictory.com/self-hosting/install";
const repositoryUrl = "https://github.com/chricarp/lictory";

for (const width of [320, 390, 1440]) {
  test(`the first screen says what Lictory is and how to start at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: width < 600 ? 844 : 900 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/");

    const hero = page.getByRole("region", { name: heroTitle });
    await expect(
      hero.getByRole("heading", { level: 1, name: heroTitle }),
    ).toBeInViewport();
    const start = hero.getByRole("link", { name: "Try Lictory" });
    await expect(start).toBeInViewport({ ratio: 1 });
    await expect(start).toHaveAttribute("href", tryUrl);

    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(width);
  });
}

test("the page follows one work item, then says how to start", async ({
  page,
}) => {
  await page.goto("/");
  // Each moment's picture names the item and where it stands.
  await expect(
    page.locator("#story").getByRole("img", { name: /^BIL-42, / }),
  ).toHaveCount(5);

  const banner = page.getByRole("banner");
  await expect(
    banner.getByRole("link", { name: "Try Lictory" }),
  ).toHaveAttribute("href", tryUrl);
  await expect(banner.getByRole("link", { name: "GitHub" })).toHaveAttribute(
    "href",
    repositoryUrl,
  );
});

test("a picture's dots react to a click, then the picture is back", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  const image = page.locator(".deck picture.dots img").first();
  await expect(image).toHaveJSProperty("complete", true);
  // A canvas takes the image's place while the dots move, however briefly.
  const replaced = image.evaluate(
    (element: HTMLElement) =>
      new Promise<void>((resolve) => {
        new MutationObserver(() => {
          if (element.style.opacity === "0") resolve();
        }).observe(element, { attributeFilter: ["style"] });
      }),
  );
  await page.mouse.click(1150, 750);
  await replaced;
  await expect(image).toHaveCSS("opacity", "1", { timeout: 20_000 });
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
    .getByRole("region", { name: heroTitle })
    .getByRole("button", { name: "Copy prompt for your agent" })
    .press("Enter");
  await expect(status).toHaveCount(1);
  expect(await clipboard()).toMatch(
    /^Read https:\/\/lictory\.com\/agents\.md\./,
  );

  const setUp = page.locator("#set-up");
  await setUp
    .getByRole("button", { name: "Copy trial command" })
    .press("Enter");
  await expect.poll(clipboard).toMatch(/^curl .*try\.sh/);

  await setUp.getByText("Install on a server").press("Enter");
  await expect(
    setUp.getByRole("button", { name: "Copy installation commands" }),
  ).toBeVisible();
  await expect(
    setUp.getByRole("link", { name: "Installation guide" }),
  ).toHaveAttribute("href", installUrl);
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
  const menu = page.getByRole("dialog", { name: "Menu" });
  const close = menu.getByRole("button", { name: "Close navigation" });
  await expect(menu).toBeHidden();
  await toggle.press("Enter");
  await expect(menu).toBeVisible();
  await expect(close).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(menu.getByRole("link", { name: "Product" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  const ring = toggle.and(page.locator(":focus-visible"));
  await expect(ring).toBeFocused();

  await toggle.click();
  await close.click();
  await expect(menu).toBeHidden();
  await expect(ring).toHaveCount(0);

  // A wider window has its own navigation: the menu does not come back.
  await toggle.click();
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
  await expect(menu).toBeHidden();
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

test("the phone menu reaches Product and opens again over cobalt", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  const banner = page.getByRole("banner");
  const open = banner.getByRole("button", { name: "Open navigation" });
  const menu = page.getByRole("dialog", { name: "Menu" });
  await open.click();
  await menu.getByRole("link", { name: "Product" }).click();
  await expect(menu).toBeHidden();
  await expect(page).toHaveURL(/#product$/);
  await expect
    .poll(async () => (await page.locator("#product").boundingBox())!.y)
    .toBeCloseTo(0, 0);
  const heading = await page.locator("#product h2").first().boundingBox();
  expect(heading!.y).toBeGreaterThanOrEqual(
    (await banner.boundingBox())!.height,
  );

  await page.mouse.wheel(0, 240);
  await expect(page.locator("#product h2").first()).not.toBeInViewport();
  await expect(open).toBeInViewport({ ratio: 1 });
  await open.click();
  await expect(menu).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(open).toBeFocused();
});

test("the header steps aside for the footer and returns on the way back", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  const banner = page.getByRole("banner");
  await page.getByRole("contentinfo").scrollIntoViewIfNeeded();
  await expect(banner).not.toBeInViewport();
  await page.locator("#product").scrollIntoViewIfNeeded();
  await expect(banner).toBeInViewport({ ratio: 1 });
  await banner.getByRole("link", { name: "Guides" }).click();
  await expect(page).toHaveURL(/\/guides$/);
});

for (const stage of ["specification", "agent"]) {
  test(`the ${stage} scene plays once, pauses and replays`, async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.goto("/");
    const moment = page.locator(`.moment.${stage}`);
    const control = moment.getByRole("button");
    await expect(control).toBeVisible();
    await moment.getByRole("img").scrollIntoViewIfNeeded();
    await expect(control).toHaveAccessibleName(/^Pause\b/);
    await control.press("Space");
    await expect(control).toHaveAccessibleName(/^Play\b/);
    const scene = moment.locator("[data-scene]");
    await expect
      .poll(() =>
        scene.evaluate((el) =>
          el
            .getAnimations({ subtree: true })
            .every((a) => a.playState === "paused"),
        ),
      )
      .toBe(true);
    await control.press("Enter");
    await expect(control).toHaveAccessibleName(/^Replay\b/, {
      timeout: 25_000,
    });
    await control.press("Enter");
    await expect(control).toHaveAccessibleName(/^Pause\b/);
    if (stage === "agent")
      await expect(scene.locator("[data-type]")).not.toBeEmpty();
    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect(control).toBeHidden();
    expect(
      await scene.evaluate((el) => el.getAnimations({ subtree: true }).length),
    ).toBe(0);
    await expect(
      scene.locator(stage === "agent" ? ".s-record" : ".s-card-foot").last(),
    ).toBeVisible();
  });
}

test.describe("without JavaScript", () => {
  test.use({ javaScriptEnabled: false });
  test("the finished scenes need no playback controls", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator("#story").getByRole("button")).toHaveCount(0);
    await expect(page.locator(".specification .s-card-foot")).toBeVisible();
    await expect(page.locator(".agent .s-record").last()).toBeVisible();
  });
});
