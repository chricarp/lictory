import { test } from "@playwright/test";
import { expectNoAccessibilityViolations } from "../helpers/accessibility";

// The website looks the same in both system themes, on a wide screen and on a
// phone: one page of each kind, and the page that does not exist.
const pages = [
  "/",
  "/agents",
  "/download",
  "/guides",
  "/guides/requirements-review",
  "/compare",
  "/compare/jira",
  "/self-hosted-jira-alternative",
  "/privacy",
  "/missing-page",
];

for (const width of [1280, 390])
  test(`the website has no serious accessibility violations at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    for (const path of pages) {
      await page.goto(path);
      await page.waitForLoadState("networkidle");
      await expectNoAccessibilityViolations(page, `${path} (${width}px)`);
    }
  });
