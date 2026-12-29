import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test, expect } from "@playwright/test";

// Pictures, diagrams and what a reader takes to an assistant. The pages are
// found by what they contain, so rewriting one does not break these tests.
const content = "apps/docs/content/docs";
const pages = readdirSync(content, { recursive: true, encoding: "utf8" })
  .filter((file) => file.endsWith(".mdx"))
  .sort()
  .map((file) => ({
    path: `/${file.replace(/(^|\/)index\.mdx$|\.mdx$/, "")}`,
    source: readFileSync(join(content, file), "utf8"),
  }));

test("a Mermaid fence is a drawn, named picture that needs no script", async ({
  browser,
  request,
}) => {
  const page = pages.find(({ source }) => source.includes("```mermaid"));
  test.skip(!page, "No page has a diagram.");
  const context = await browser.newContext({ javaScriptEnabled: false });
  const tab = await context.newPage();
  const elsewhere: string[] = [];
  tab.on("request", (made) => {
    if (new URL(made.url()).hostname !== "localhost")
      elsewhere.push(made.url());
  });
  await tab.goto(page!.path);
  const diagram = tab.locator(".docs-diagram").getByRole("img").first();
  await expect(diagram).toBeVisible();
  await expect(diagram).toHaveAccessibleName(/\S/);
  await expect(diagram).toHaveAccessibleDescription(/\S to \S/);
  expect(await diagram.locator("script, style").count()).toBe(0);
  expect(elsewhere).toEqual([]);
  await context.close();

  // Assistants read the source.
  const twin = await request.get(`${page!.path}.md`);
  expect(await twin.text()).toContain("```mermaid");
});

test("a picture reserves its space and opens larger from the keyboard", async ({
  page,
}) => {
  const { path } = pages.find(({ source }) =>
    /^!\[[^\]]+\]\(\/screenshots\/(?!phone)/m.test(source),
  )!;
  await page.goto(path);
  const picture = page.locator(".docs-picture img:visible").first();
  await expect(picture).toHaveAttribute("width", /^\d+$/);
  await expect(picture).toHaveAttribute("height", /^\d+$/);
  await picture.scrollIntoViewIfNeeded();
  const enlarge = page.locator(".docs-picture").first().getByRole("button");
  await enlarge.press("Enter");
  const enlarged = page.getByRole("dialog");
  await expect(enlarged).toBeVisible();
  await expect(enlarged.getByRole("button")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(enlarged).toBeHidden();
  await expect(enlarge).toBeFocused();

  // On a phone it opens larger than it is in the page, and moves both ways.
  await page.setViewportSize({ width: 390, height: 700 });
  const inline = (await picture.boundingBox())!;
  expect(inline.width).toBeLessThanOrEqual(390);
  await enlarge.click();
  const large = enlarged.getByRole("img");
  expect((await large.boundingBox())!.width).toBeGreaterThan(
    inline.width * 1.5,
  );
  const left = () =>
    enlarged.getByRole("group").evaluate((pane) => pane.scrollLeft);
  const start = await left();
  await page.keyboard.press("ArrowLeft");
  await expect.poll(left).toBeLessThan(start);
  await enlarged.getByRole("button").click();
  await expect(enlarged).toBeHidden();
});

test("without script every tab's commands and the Markdown link are on the page", async ({
  browser,
}) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  await page.goto("/factory/machines");
  for (const command of ["--uninstall", "--update", "--remove"])
    await expect(
      page.locator("pre").filter({ hasText: command }).first(),
    ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "View as Markdown" }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: /copy|search/i })).toHaveCount(
    0,
  );
  await context.close();
});

test("a page can be copied as Markdown or opened in an assistant", async ({
  page,
  context,
  request,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/factory/machines");
  await page.getByRole("button", { name: "Copy page" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "Page copied as Markdown" }),
  ).toHaveCount(1);
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
    await (await request.get("/factory/machines.md")).text(),
  );

  const menu = page.getByRole("button", { name: "Open this page in" });
  await menu.press("Enter");
  await expect(menu).toHaveAttribute("aria-expanded", "true");
  for (const [name, host] of [
    ["Open in Claude", "claude.ai"],
    ["Open in ChatGPT", "chatgpt.com"],
  ] as const) {
    const href = await page.getByRole("link", { name }).getAttribute("href");
    const url = new URL(href!);
    expect(url.hostname).toBe(host);
    expect(url.searchParams.toString()).toContain("machines.md");
  }
  await page.keyboard.press("Escape");
  await expect(menu).toHaveAttribute("aria-expanded", "false");
  await expect(menu).toBeFocused();
  await menu.press("Enter");
  await page.getByRole("link", { name: "View as Markdown" }).click();
  await expect(page).toHaveURL(/\/factory\/machines\.md$/);
});

test("a table of three columns fits a phone and stays a table", async ({
  page,
}) => {
  const { path } = pages.find(({ source }) =>
    /^\|([^|\n]+\|){3,}\n\|[ :-]+\|/m.test(source),
  )!;
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(path);
  const table = page
    .getByRole("table")
    .filter({ has: page.getByRole("columnheader").nth(2) })
    .first();
  const cell = table.getByRole("cell").nth(2);
  await cell.scrollIntoViewIfNeeded();
  const box = (await cell.boundingBox())!;
  expect(box.x + box.width).toBeLessThanOrEqual(390);
  const name = await cell.getAttribute("data-column");
  expect(name).toBeTruthy();
  await expect(
    table.getByRole("columnheader", { name: name!, exact: true }),
  ).toHaveCount(1);
});
