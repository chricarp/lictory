import { test, expect } from "@playwright/test";

test("the static documentation serves its pages and searches them in the browser", async ({
  page,
}) => {
  const response = await page.goto("/");
  expect(response?.status()).toBe(200);
  expect(response?.headers()["x-content-type-options"]).toBe("nosniff");
  await expect(
    page.getByRole("heading", { level: 1, name: "What do you want to do?" }),
  ).toBeVisible();

  // Search downloads the prebuilt index once; no search request is served.
  const index = page.waitForResponse((r) => r.url().endsWith("/search.json"));
  await page.getByRole("button", { name: "Search the docs" }).click();
  await page.getByPlaceholder(/search/i).fill("webhook");
  expect((await index).status()).toBe(200);
  await page.getByRole("dialog").getByRole("option").first().click();
  await expect(page).toHaveURL(/localhost:\d+\/\w/);
  await expect(page.locator("#nd-page")).toContainText(/webhook/i);

  // The sidebar opens the same dialog.
  await page.getByRole("button", { name: "Search" }).first().click();
  await expect(page.getByRole("dialog")).toBeVisible();
});

// Core addresses referenced from the product, README, website and CLIs keep working.
const publishedAddresses = [
  "/getting-started",
  "/getting-started/agent",
  "/develop",
  "/factory",
  "/factory/agents",
  "/factory/responsibilities",
  "/factory/machines",
  "/factory/autonomy",
  "/ai/litto",
  "/channels",
  "/specifications",
  "/review/readiness",
  "/delivery",
  "/spaces",
  "/spaces/editing",
  "/spaces/branches",
  "/integrations/code-hosts",
  "/integrations/slack",
  "/integrations/agents",
  "/self-hosting",
  "/self-hosting/try",
  "/self-hosting/install",
  "/self-hosting/ai-providers",
  "/self-hosting/configuration",
  "/self-hosting/commands",
  "/self-hosting/troubleshooting",
  "/self-hosting/privacy",
];

// Pages merged into another one: the product, READMEs and search engines
// still link to them.
const movedAddresses = {
  "/ai": "/ai/litto",
  "/basics/account": "/basics/navigation",
  "/factory/spend": "/factory/models",
  "/getting-started/both": "/getting-started",
  "/knowledge/in-work": "/knowledge",
  "/organization/members": "/organization",
  "/self-hosting/terminal": "/self-hosting/commands",
  "/spaces/create": "/spaces",
  "/spaces/publishing": "/spaces/branches",
  "/specifications/live-drafts": "/specifications/editor",
};

test("merged pages lead to the page that has their content", async ({
  request,
}) => {
  for (const [from, to] of Object.entries(movedAddresses))
    for (const suffix of ["", ".md"]) {
      const response = await request.get(from + suffix, { maxRedirects: 0 });
      expect(response.status(), from + suffix).toBe(301);
      expect(new URL(response.headers().location!).pathname).toBe(to + suffix);
      expect((await request.get(to + suffix)).status(), to + suffix).toBe(200);
    }
});

test("every page in the navigation loads, and its links and screenshots resolve", async ({
  page,
  request,
}) => {
  test.setTimeout(240_000);
  for (const path of publishedAddresses)
    expect((await request.get(path)).status(), path).toBe(200);

  // The home page has no sidebar; every article has the whole of it.
  await page.goto("/getting-started");
  const pages = [
    ...new Set(
      await page
        .locator("#nd-sidebar a[href^='/']")
        .evaluateAll((links) =>
          links.map((a) => new URL((a as HTMLAnchorElement).href).pathname),
        ),
    ),
  ];
  // The guide covers every part of the product.
  for (const section of [
    "/self-hosting/try",
    "/specifications/editor",
    "/review/readiness",
    "/delivery/iterations",
    "/factory/crew",
    "/spaces/editing",
    "/knowledge",
    "/ai/litto",
    "/inbox",
    "/integrations/agents",
    "/basics/navigation",
    "/organization",
    "/self-hosting/install",
    "/reference/mcp",
  ])
    expect(pages, section).toContain(section);

  const checked = new Map<string, number>();
  const status = async (url: string) => {
    if (!checked.has(url)) checked.set(url, (await request.get(url)).status());
    return checked.get(url)!;
  };
  for (const path of pages) {
    const response = await page.goto(path);
    expect(response?.status(), path).toBe(200);
    await expect(page.locator("h1").first()).toBeVisible();
    const { links, images } = await page
      .locator("#nd-page")
      .evaluate((article) => ({
        links: [...article.querySelectorAll("a[href]")]
          .map((a) => new URL((a as HTMLAnchorElement).href))
          .filter((url) => url.origin === location.origin)
          .map((url) => url.pathname),
        images: [...article.querySelectorAll("img")].map(
          (img) => new URL(img.src).pathname,
        ),
      }));
    for (const link of links)
      expect(await status(link), `${path} links to ${link}`).toBe(200);
    for (const image of images) {
      expect(await status(image), `${path} shows ${image}`).toBe(200);
      expect(
        (
          await page
            .locator(`#nd-page img[src="${image}"]`)
            .first()
            .getAttribute("alt")
        )?.trim(),
        `${image} has alt text on ${path}`,
      ).toBeTruthy();
    }
  }
});
