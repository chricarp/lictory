import { test, expect } from "@playwright/test";

// Lictory is self-hosted: calls to action lead to the laptop trial, then to
// the server installation guide and the source code.
const tryUrl = "https://docs.lictory.com/self-hosting/try";
const installUrl = "https://docs.lictory.com/self-hosting/install";
const repositoryUrl = "https://github.com/chricarp/lictory";
const heroTitle = "One system for people and AI employees. People decide.";

for (const width of [320, 390]) {
  test(`mobile landing makes getting started visible and tells the factory story at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/");

    const heroRegion = page.getByRole("region", { name: heroTitle });
    const start = heroRegion.getByRole("link", { name: "Get started" });
    // Geometry snapshots can race with rendering, even after a visibility check.
    await expect(async () => {
      const startBox = await start.boundingBox();
      expect(startBox).not.toBeNull();
      expect(startBox!.y + startBox!.height).toBeLessThan(500);
      expect(startBox!.height).toBeGreaterThanOrEqual(44);
    }).toPass({ timeout: 30_000 });

    // Each illustration is one described image. Under reduced motion it is a
    // still of its result, with nothing to replay.
    const heroScene = heroRegion.getByRole("img", {
      name: /promotes a customer request.*revision 4.*Priya merges/,
    });
    await expect(heroScene).toBeVisible();
    await expect(
      heroScene.getByText(/is done\. Delivered revision 4\./),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "Replay" })).toHaveCount(0);

    // The loop names who lets work past each gate.
    const loop = page.getByRole("list", {
      name: "The loop from conversation to shipped code",
    });
    await expect(loop.getByRole("listitem")).toHaveCount(5);
    await expect(loop.getByText("Decided by a person:")).toHaveCount(4);
    await expect(loop.getByText("Evidence:")).toHaveCount(1);

    // The product is four parts, and what connects them.
    const parts = page.getByRole("list", { name: "The four parts" });
    await expect(parts.getByRole("heading", { level: 3 })).toHaveText([
      "Lictory Work",
      "Lictory Spaces",
      "Lictory Intelligence",
      "Lictory Factory",
    ]);
    await expect(
      page
        .getByRole("list", { name: "Connected by" })
        .getByRole("heading", { level: 3 }),
    ).toHaveText(["Channels", "Code"]);

    // Agents with a job: each card names its role, its owner, what starts
    // its work and how its last run went.
    const jobs = page.getByRole("list", { name: "Agents at work" });
    await expect(jobs.getByRole("heading", { level: 3 })).toHaveText([
      "Analyst",
      "Issue triager",
      "On-call",
      "Developer",
    ]);
    const analyst = jobs.getByRole("listitem").filter({ hasText: "Analyst" });
    await expect(analyst).toContainText("via Maya Chen");
    await expect(analyst).toContainText("Weekdays at 09:00");
    await expect(
      jobs.getByText("Last run: Waiting on Theo to approve a tool call"),
    ).toBeVisible();
    const jobsBox = await jobs.boundingBox();
    expect(jobsBox!.x + jobsBox!.width).toBeLessThanOrEqual(width);

    const review = page.getByRole("img", {
      name: /blocking question.*revision 13/,
    });
    await review.scrollIntoViewIfNeeded();
    await expect(
      review.getByText("Retries reuse the transaction ID."),
    ).toBeVisible();
    const reviewBox = await review.boundingBox();
    expect(reviewBox!.x).toBeGreaterThanOrEqual(0);
    expect(reviewBox!.x + reviewBox!.width).toBeLessThanOrEqual(width);

    // A person answers the agent's request; the scene rests on that answer.
    const runners = page.getByRole("img", { name: /Theo approves/ });
    await runners.scrollIntoViewIfNeeded();
    await expect(
      runners.locator(".ss-states__item[data-on]", { hasText: /Approved$/ }),
    ).toBeVisible();
    await expect(page.getByRole("img", { name: /same history/ })).toBeVisible();

    // The rules agents work under are listed once, not hidden behind a
    // disclosure.
    await expect(
      page.getByRole("term").filter({ hasText: "Text is never permission" }),
    ).toBeVisible();

    // Phones compare with the tool stack as cards, not a wide table.
    const comparison = page.getByRole("list", {
      name: "What a team needs, in a typical tool stack and in Lictory",
    });
    await expect(comparison.getByText("Run coding agents")).toBeVisible();
    await expect(page.getByRole("table")).toBeHidden();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(width);

    await expect(start).toHaveAttribute("href", tryUrl);
  });
}

test("desktop landing shows the stack comparison and plays the hero story", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/");

  const table = page.getByRole("table", {
    name: "What a team needs, in a typical tool stack and in Lictory",
  });
  await expect(table).toBeVisible();
  await expect(
    table.getByRole("rowheader", { name: "Run coding agents" }),
  ).toBeVisible();

  // The hero plays its story once, ends on the merge, and Replay tells it again.
  const heroScene = page.getByRole("img", { name: /promotes a customer/ });
  const state = (text: string) =>
    heroScene.locator(".ss-states__item[data-on]", {
      hasText: new RegExp(`^${text}$`),
    });
  await expect(state("Open")).toHaveCount(1);
  await expect(state("Merged").first()).toBeVisible({ timeout: 25_000 });
  await expect(heroScene.getByText(/Delivered revision 4/)).toBeVisible();
  await page
    .locator(".hero-scene")
    .getByRole("button", { name: "Replay" })
    .click();
  await expect(state("Open")).toHaveCount(1);
  await expect(state("Merged").first()).toBeVisible({ timeout: 25_000 });
});

test("/home permanently redirects to the landing page", async ({
  page,
  request,
}) => {
  const response = await request.get("/home", { maxRedirects: 0 });
  expect(response.status()).toBe(308);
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

test("calls to action lead to the laptop trial, the server installation and the source code", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/");
  const banner = page.getByRole("banner");
  await expect(
    banner.getByRole("link", { name: "Get started" }),
  ).toHaveAttribute("href", tryUrl);
  await expect(banner.getByRole("link", { name: "GitHub" })).toHaveAttribute(
    "href",
    repositoryUrl,
  );
  const hero = page.getByRole("region", {
    name: heroTitle,
  });
  await expect(hero.getByRole("link", { name: "GitHub" })).toHaveAttribute(
    "href",
    repositoryUrl,
  );
  await expect(
    hero.getByRole("link", { name: "Install on a server" }),
  ).toHaveAttribute("href", installUrl);
});

for (const width of [320, 390, 768, 1280]) {
  test(`marketing navigation exposes the factory and agent sections at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto("/");
    if (width < 960) {
      const toggle = page.getByRole("button", { name: "Open navigation" });
      await toggle.click();
      await expect(
        page.getByRole("navigation", { name: "Mobile sections" }),
      ).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(toggle).toBeFocused();
      await expect(toggle).toHaveAttribute("aria-expanded", "false");
      await toggle.click();
      await page
        .getByRole("navigation", { name: "Mobile sections" })
        .getByRole("link", { name: "Agents", exact: true })
        .click();
      await expect(page).toHaveURL(/#agents$/);
      await expect(toggle).toHaveAttribute("aria-expanded", "false");
    } else {
      await page
        .getByRole("navigation", { name: "Sections", exact: true })
        .getByRole("link", { name: "Agents", exact: true })
        .click();
    }
    await expect(page.locator("#agents h2")).toBeInViewport();
    await expect(async () => {
      const heading = await page.locator("#agents h2").boundingBox();
      const dock = await page.locator(".header-inner").boundingBox();
      expect(heading!.y).toBeGreaterThan(dock!.y + dock!.height);
      expect(dock!.y).toBeGreaterThanOrEqual(0);
      expect(dock!.y + dock!.height).toBeLessThan(100);
    }).toPass();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(width);
  });
}

test("persistent navigation tracks reading position and works from a guide", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/");
  const nav = page.getByRole("navigation", { name: "Sections", exact: true });
  const mainOffset = await page
    .locator("main")
    .evaluate((node) => node.getBoundingClientRect().top + window.scrollY);
  await page
    .locator("#self-hosted")
    .evaluate((node) =>
      node.scrollIntoView({ block: "start", behavior: "instant" }),
    );
  await expect(
    nav.getByRole("link", { name: "Self-hosted", exact: true }),
  ).toHaveAttribute("aria-current", "location");
  await expect(page.getByRole("banner")).toHaveAttribute("data-scrolled");
  await expect(
    page.getByRole("banner").getByRole("link", { name: "Get started" }),
  ).toBeInViewport();
  expect(
    await page
      .locator("main")
      .evaluate((node) => node.getBoundingClientRect().top + window.scrollY),
  ).toBe(mainOffset);

  await nav.getByRole("link", { name: "Guides", exact: true }).click();
  await expect(page).toHaveURL(/\/guides$/);
  await expect(
    nav.getByRole("link", { name: "Guides", exact: true }),
  ).toHaveAttribute("aria-current", "location");
  await nav.getByRole("link", { name: "How it works", exact: true }).click();
  await expect(page).toHaveURL(/\/#how-it-works$/);
  await expect(
    nav.getByRole("link", { name: "How it works", exact: true }),
  ).toHaveAttribute("aria-current", "location");
  await expect(page.locator("#how-it-works-title")).toBeInViewport();
});

test("mobile navigation dismisses outside, stays closed after resizing and respects reduced motion", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  const toggle = page.getByRole("button", { name: "Open navigation" });
  const menu = page.getByRole("navigation", { name: "Mobile sections" });
  await toggle.focus();
  await page.keyboard.press("Enter");
  await expect(menu).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(
    menu.getByRole("link", { name: "Product", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(toggle).toBeFocused();
  // Closing the menu returns to the page in reading order.
  await page.keyboard.press("Tab");
  await expect(
    page
      .getByRole("region", {
        name: heroTitle,
      })
      .getByRole("link", { name: "Get started" }),
  ).toBeFocused();

  await toggle.click();
  await page.mouse.click(4, 400);
  await expect(menu).toBeHidden();
  await toggle.click();
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(
    page.getByRole("navigation", { name: "Sections", exact: true }),
  ).toBeVisible();
  // CSS responds before the media-query event. Let the desktop transition
  // finish dismissing the menu before returning to a phone viewport.
  await expect(page.locator(".mobile-nav > button")).toHaveAttribute(
    "aria-expanded",
    "false",
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(menu).toBeHidden();
  await expect(page.locator(".header-inner")).toHaveCSS(
    "transition-duration",
    "0s",
  );
  await expect(page.locator("html")).toHaveCSS("scroll-behavior", "auto");
});

test("the page says it is open source and self-hosted, and leads to its code", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  // Above the headline, before any scrolling.
  await expect(
    page
      .getByRole("region", { name: heroTitle })
      .getByText("Open source (MIT) · Self-hosted"),
  ).toBeInViewport();
  await page.getByRole("button", { name: "Open navigation" }).click();
  await page
    .getByRole("navigation", { name: "Mobile sections" })
    .getByRole("link", { name: "Self-hosted", exact: true })
    .click();
  await expect(page).toHaveURL(/#self-hosted$/);
  const section = page.getByRole("region", {
    name: "Open source. Yours to shape.",
  });
  await expect(section).toContainText(
    "Lictory is open source. MIT licensed, every feature included, on your own server.",
  );
  await expect(
    section.getByRole("link", { name: "View on GitHub" }),
  ).toHaveAttribute("href", "https://github.com/chricarp/lictory");
  await expect(
    page.getByText(
      /repository coming soon|release is planned|going open source/i,
    ),
  ).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    390,
  );
});
