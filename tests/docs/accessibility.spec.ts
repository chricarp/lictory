import { expect, test } from "@playwright/test";
import { expectNoAccessibilityViolations } from "../helpers/accessibility";

// The documentation in light and dark (it follows the system until a reader
// picks a theme), and the layout problems a scan cannot see.
const pages = [
  "/",
  "/getting-started",
  "/factory/agents",
  "/factory/machines",
  "/basics/shortcuts",
  "/integrations/code-hosts",
  "/reference/mcp",
];

for (const colorScheme of ["light", "dark"] as const)
  test(`the documentation has no serious accessibility violations in ${colorScheme} mode`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    for (const path of pages) {
      await page.goto(path);
      await page.waitForLoadState("networkidle");
      await expect(page.locator("html")).toHaveClass(
        colorScheme === "dark" ? /\bdark\b/ : /^(?!.*\bdark\b)/,
      );
      await expectNoAccessibilityViolations(page, `${path} (${colorScheme})`);
    }
  });

test("deep pages keep the sidebar's labels whole and commands readable beside the copy button", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/factory/autonomy");
  await page.waitForLoadState("networkidle");
  const sidebar = page.locator("#nd-sidebar");
  const nav = sidebar.getByRole("navigation", { name: "Documentation" });
  await expect(nav.locator('a[aria-current="page"]')).toHaveAttribute(
    "href",
    "/factory/autonomy",
  );
  expect(await sidebar.evaluate((element) => element.scrollLeft)).toBe(0);
  // The pages are navigation: each group a heading over a list of links. Only
  // the group of this page is open.
  const group = (name: string) =>
    nav
      .getByRole("listitem")
      .filter({ has: page.getByRole("heading", { level: 2, name }) });
  await expect(
    group("Build").getByRole("list").locator('a[aria-current="page"]'),
  ).toBeVisible();
  await expect(group("Host").getByRole("link")).toHaveCount(0);
  const host = group("Host").getByRole("button", { name: "Host" });
  await expect(host).toHaveAttribute("aria-expanded", "false");
  await host.press("Enter");
  await group("Host").getByRole("link").first().click();
  await expect(host).toHaveAttribute("aria-expanded", "true");

  await page.goto("/factory/machines");
  const block = page.locator("figure.shiki").first();
  // The command wraps inside its block instead of running under the copy
  // button or past the edge.
  const fits = await block.evaluate((figure) => {
    const region = figure.querySelector<HTMLElement>("[role=region]")!;
    const pre = figure.querySelector("pre")!;
    const copy = figure.querySelector("button")!.getBoundingClientRect();
    const lines = [...pre.querySelectorAll<HTMLElement>(".line")];
    const text = lines.map((line) => {
      const range = document.createRange();
      range.selectNodeContents(line);
      return range.getBoundingClientRect();
    });
    return {
      scrolls: region.scrollWidth > region.clientWidth,
      underCopy: text.some(
        (box) =>
          box.right > copy.left &&
          box.top < copy.bottom &&
          box.bottom > copy.top,
      ),
    };
  });
  expect(fits).toEqual({ scrolls: false, underCopy: false });
});

test("the MCP reference lists its areas as plain contents entries, never links inside links", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/reference/mcp");
  await page.waitForLoadState("networkidle");
  expect(await page.locator("a a").count()).toBe(0);
  const contents = page.getByRole("navigation", { name: "On this page" });
  const area = contents.getByRole("link", {
    name: "Factory: claims and agent sessions",
    exact: true,
  });
  await expect(area).toBeVisible();
  // One or two lines, not one letter per line.
  expect((await area.boundingBox())!.height).toBeLessThan(60);
  // The sidebar names the folder once: the folder opens the overview.
  const sidebar = page.locator("#nd-sidebar");
  await expect(
    sidebar.getByRole("link", { name: "MCP tools", exact: true }),
  ).toHaveCount(1);
});

test("on a phone the navigation is a drawer the keyboard can enter and leave", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  // Without the animation the drawer is not visible in its first frame.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/factory/autonomy");
  const open = page.getByRole("button", { name: "Open Sidebar" });
  await open.press("Enter");
  const drawer = page.locator("#nd-sidebar-mobile");
  await expect(drawer.locator('a[aria-current="page"]')).toBeFocused();
  await expectNoAccessibilityViolations(page, "navigation drawer");
  // Everything behind it is out of reach.
  await drawer.getByRole("link").last().focus();
  await page.keyboard.press("Tab");
  expect(
    await page.evaluate(
      () =>
        document.activeElement === document.body ||
        !!document.activeElement?.closest("#nd-sidebar-mobile"),
    ),
  ).toBe(true);
  await page.keyboard.press("Escape");
  await expect(drawer).toBeHidden();
  await expect(open).toBeFocused();

  // Nothing makes the page wider than the narrowest phone.
  await page.setViewportSize({ width: 320, height: 720 });
  for (const path of pages) {
    await page.goto(path);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
      path,
    ).toBeLessThanOrEqual(320);
  }
});
