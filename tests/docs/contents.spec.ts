import { test, expect } from "@playwright/test";

// A long page with nested sections, whatever they are called.
const path = "/integrations/code-hosts";

test("page contents follow scrolling and nested sections are indented", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(path);
  const contents = page.getByRole("navigation", { name: "On this page" });
  const current = contents.locator('a[aria-current="location"]');
  const section = contents.locator('li[data-depth="2"] a').nth(1);
  const nested = contents.locator('li[data-depth="3"] a').first();
  const title = async (link: typeof nested) => (await link.textContent())!;

  await nested.click();
  await expect(current).toHaveText(await title(nested));
  await expect(contents.locator('a[data-active="true"]')).toHaveCount(1);
  const indent = (link: typeof nested) =>
    link.evaluate((element) => {
      const range = document.createRange();
      range.selectNodeContents(element);
      return range.getBoundingClientRect().left;
    });
  expect(await indent(nested)).toBeGreaterThan(await indent(section));

  // Scrolling the document, independently of clicking the contents, follows
  // the heading too.
  const id = (await section.getAttribute("href"))!;
  await page
    .locator(`article ${id}`)
    .evaluate((heading) => heading.scrollIntoView());
  await expect(current).toHaveText(await title(section));

  // The current entry stays in view when the list is longer than the window.
  await page.setViewportSize({ width: 1440, height: 300 });
  const last = contents.getByRole("link").last();
  await page
    .locator(`article ${await last.getAttribute("href")}`)
    .evaluate((heading) => heading.scrollIntoView());
  await expect(current).toBeInViewport();
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(current).toHaveText(
    await title(contents.getByRole("link").first()),
  );
});

test("mobile page contents navigate to a nested section and close", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(path);
  const heading = page.locator("article h3[id]").first();
  const [id, title] = [
    (await heading.getAttribute("id"))!,
    (await heading.textContent())!,
  ];
  const trigger = page.locator("[data-toc-popover-trigger]");
  // The bar stands above the title, not on it.
  const bar = (await trigger.boundingBox())!;
  const top = (await page.locator("h1").boundingBox())!.y;
  expect(top).toBeGreaterThan(bar.y + bar.height);
  await trigger.click();
  await page
    .locator("[data-toc-popover-content]")
    .getByRole("link", { name: title, exact: true })
    .click();
  await expect(page).toHaveURL(new RegExp(`#${id}$`));
  await expect(trigger).toHaveAttribute("aria-expanded", "false");
  await expect(trigger).toContainText(title);
});
