import { test, expect } from "@playwright/test";

test("search engines and AI assistants can discover the public website", async ({
  request,
}) => {
  const robots = await request.get("/robots.txt");
  expect(robots.status()).toBe(200);
  const rules = await robots.text();
  for (const agent of ["*", "Googlebot", "Bingbot", "GPTBot", "ClaudeBot"])
    expect(rules).toContain(`User-Agent: ${agent}`);
  expect(rules).toContain("Disallow: /relay/");
  expect(rules).toContain("Disallow: /markdown/");
  expect(rules).not.toContain("Host:");
  expect(rules).toMatch(/Sitemap: https?:\/\/[^/]+\/sitemap\.xml/);
  expect(rules).toMatch(/Sitemap: https?:\/\/[^/]+\/guides\/feed\.xml/);

  const feed = await request.get("/guides/feed.xml");
  expect(feed.headers()["content-type"]).toContain("application/rss+xml");
  expect(await feed.text()).toMatch(
    /<link>https?:\/\/[^/]+\/guides\/definition-of-ready<\/link>/,
  );

  const sitemap = await (await request.get("/sitemap.xml")).text();
  for (const path of ["/privacy", "/terms-of-service"])
    expect(sitemap).toContain(`${path}</loc>`);
  expect(sitemap).not.toMatch(/\/home<\/loc>/);
  expect(sitemap).toContain("/og/marketing</image:loc>");

  const manifest = await request.get("/manifest.webmanifest");
  expect(manifest.status()).toBe(200);
  expect(await manifest.json()).toMatchObject({
    name: "Lictory",
    start_url: "/",
  });

  const index = await request.get("/llms.txt");
  expect(index.headers()["content-type"]).toContain("text/plain");
  const overview = await index.text();
  expect(overview).toMatch(/^# Lictory\n\n> /);
  expect(overview).toContain("/llms-full.txt");
  expect(overview).toContain("/guides/definition-of-ready.md)");
  const full = await (await request.get("/llms-full.txt")).text();
  expect(full).toContain("| Approvals bound to a specific revision | Yes |");
  expect(full).toContain("### Can we switch gradually?");
  expect(full).toContain("### Lictory vs Jira");
  expect(full).toContain("### Lictory vs Slack + Jira");
  expect(full).toContain("| Run agents |");
  expect(full).toContain("- **Autopilot**:");
  expect(full).toContain("## Agents at work");
  expect(full).toContain("- **Factory**:");
});

test("guides and comparisons have Markdown versions for AI assistants", async ({
  page,
  request,
}) => {
  const guide = await request.get("/guides/definition-of-ready.md");
  expect(guide.status()).toBe(200);
  expect(guide.headers()["content-type"]).toContain("text/markdown");
  // Search engines index the HTML page, not the Markdown copy.
  expect(guide.headers().link).toMatch(
    /^<https?:\/\/[^/]+\/guides\/definition-of-ready>; rel="canonical"$/,
  );
  expect(await guide.text()).toMatch(
    /^# Definition of Ready: a checklist your team can prove\n/,
  );

  const comparison = await (await request.get("/compare/jira.md")).text();
  expect(comparison).toContain(
    "| Approvals bound to a specific revision | Yes |",
  );
  expect(comparison).toContain("## Frequently asked questions");
  expect((await request.get("/guides.md")).status()).toBe(200);
  // The index leads an agent to the Markdown of every comparison.
  expect(await (await request.get("/compare.md")).text()).toMatch(
    /\]\(https?:\/\/[^/]+\/compare\/jira\.md\)/,
  );
  expect((await request.get("/compare/unknown.md")).status()).toBe(404);

  await page.goto("/guides/definition-of-ready");
  await expect(
    page.locator('link[rel="alternate"][type="text/markdown"]'),
  ).toHaveAttribute("href", /\/guides\/definition-of-ready\.md$/);
  await expect(
    page.locator('link[rel="alternate"][type="application/rss+xml"]'),
  ).toHaveAttribute("href", /\/guides\/feed\.xml$/);
});

test("the landing page describes itself with structured data", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute(
    "content",
    "index, follow",
  );
  await expect(
    page.locator('link[rel="alternate"][href$="/llms.txt"]'),
  ).toHaveCount(1);
  const { "@graph": graph } = JSON.parse(
    (await page.locator('script[type="application/ld+json"]').textContent()) ??
      "{}",
  ) as {
    "@graph": { "@type": string; mainEntity?: { name: string }[] }[];
  };
  expect(graph.map((node) => node["@type"])).toEqual(
    expect.arrayContaining([
      "Organization",
      "WebSite",
      "SoftwareApplication",
      "FAQPage",
    ]),
  );
  // Structured answers match the questions visitors read on the page.
  const questions = graph.find(
    (node) => node["@type"] === "FAQPage",
  )!.mainEntity!;
  for (const { name } of questions)
    await expect(
      page.getByRole("main").getByText(name, { exact: true }),
    ).toBeAttached();
});

test("guides and comparisons are linked, indexable and described", async ({
  page,
  request,
}) => {
  await page.goto("/");
  const footer = page.getByRole("navigation", { name: "Footer", exact: true });
  const link = footer.getByRole("link", { name: "Jira", exact: true });
  await link.click();
  await expect(
    page.getByRole("heading", { level: 1, name: "Lictory vs Jira" }),
  ).toBeVisible();
  await expect(page).toHaveTitle(/^Lictory vs Jira: /);
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
    "href",
    /\/compare\/jira$/,
  );
  await expect(
    page.getByRole("rowheader", {
      name: "Approvals bound to a specific revision",
    }),
  ).toBeVisible();
  const compareGraph = JSON.parse(
    (await page.locator('script[type="application/ld+json"]').textContent()) ??
      "{}",
  ) as { "@graph": { "@type": string }[] };
  expect(compareGraph["@graph"].map((node) => node["@type"])).toEqual(
    expect.arrayContaining(["WebPage", "BreadcrumbList", "FAQPage"]),
  );

  // Each comparison and guide has its own social card.
  const card = page.locator('meta[property="og:image"]').first();
  const cardUrl = new URL((await card.getAttribute("content"))!);
  const image = await request.get(cardUrl.pathname + cardUrl.search);
  expect(image.status()).toBe(200);
  expect(image.headers()["content-type"]).toBe("image/png");

  await page.goto("/guides");
  await page
    .getByRole("link", { name: /Definition of Ready: a checklist/ })
    .click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Definition of Ready: a checklist your team can prove",
  );
  await expect(
    page.getByRole("navigation", { name: "Breadcrumb" }).getByRole("link", {
      name: "Guides",
    }),
  ).toBeVisible();
  const guideGraph = JSON.parse(
    (await page.locator('script[type="application/ld+json"]').textContent()) ??
      "{}",
  ) as { "@graph": { "@type": string; datePublished?: string }[] };
  expect(
    guideGraph["@graph"].find((node) => node["@type"] === "Article")
      ?.datePublished,
  ).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  await expect(page.locator('meta[property="og:type"]')).toHaveAttribute(
    "content",
    "article",
  );

  const sitemap = await (await request.get("/sitemap.xml")).text();
  for (const path of [
    "/guides",
    "/guides/definition-of-ready",
    "/guides/coding-agents-on-your-own-machines",
    "/compare",
    "/compare/linear",
    "/compare/slack-and-jira",
  ])
    expect(sitemap).toContain(`${path}</loc>`);
});

test("the stack comparison and the machines guide are pages of their own", async ({
  page,
  request,
}) => {
  await page.goto("/compare/slack-and-jira");
  await expect(
    page.getByRole("heading", { level: 1, name: "Lictory vs Slack + Jira" }),
  ).toBeVisible();
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
    "href",
    /\/compare\/slack-and-jira$/,
  );
  // Where the stack is stronger, the table says so.
  const apps = page.getByRole("row", { name: /Marketplace/ });
  await expect(apps.getByRole("img", { name: "No" })).toBeVisible();
  await expect(apps.getByRole("img", { name: "Yes" })).toBeVisible();
  // Each product of the stack has its own price, and names its sources.
  const price = page.getByRole("row", { name: /^Price/ });
  for (const name of ["Slack:", "Jira:"])
    await expect(price).toContainText(name);
  await expect(
    page.getByRole("link", { name: "Data residency" }),
  ).toHaveAttribute("href", "https://slack.com/help/articles/360035633934");

  const markdown = await request.get("/compare/slack-and-jira.md");
  expect(markdown.status()).toBe(200);
  expect(await markdown.text()).toContain(
    "| Marketplace of third-party apps | No | Yes |",
  );

  await page.goto("/guides/coding-agents-on-your-own-machines");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Running coding agents on your own machines",
  );
  await expect(
    page.getByRole("heading", {
      level: 2,
      name: "Treat text as data, not instructions",
    }),
  ).toBeVisible();
  const guide = await request.get(
    "/guides/coding-agents-on-your-own-machines.md",
  );
  expect(guide.headers().link).toMatch(
    /^<https?:\/\/[^/]+\/guides\/coding-agents-on-your-own-machines>; rel="canonical"$/,
  );
});

test("the comparisons have an index, linked from the footer", async ({
  page,
}) => {
  await page.goto("/");
  await page
    .getByRole("navigation", { name: "Footer", exact: true })
    .getByRole("link", { name: "All comparisons" })
    .click();
  await expect(page).toHaveURL(/\/compare$/);
  const main = page.getByRole("main");
  for (const path of [
    "/compare/jira",
    "/compare/slack-and-jira",
    "/alternatives/jira",
    "/self-hosted-jira-alternative",
    "/best-requirements-management-tools",
  ])
    await expect(main.locator(`a[href="${path}"]`)).toBeVisible();
  await main.getByRole("link", { name: /^Lictory vs Linear/ }).click();
  await expect(
    page
      .getByRole("navigation", { name: "Breadcrumb" })
      .getByRole("link", { name: "Compare" }),
  ).toHaveAttribute("href", "/compare");
});

test("the agents page gives people the prompt and agents the playbook", async ({
  page,
  context,
  request,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/agents");
  const main = page.getByRole("main");
  await main.getByRole("button", { name: "Copy prompt" }).click();
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toMatch(/^Read https:\/\/lictory\.com\/agents\.md\./);
  await expect(main.locator('a[href="/agents.md"]')).toBeVisible();
  // It is none of the pages the header links to.
  await expect(page.getByRole("banner").locator("[aria-current]")).toHaveCount(
    0,
  );
  const playbook = await request.get("/agents.md");
  expect(playbook.headers()["content-type"]).toContain("text/markdown");
  expect(await playbook.text()).toMatch(/^# Set up Lictory at your company\n/);
});
