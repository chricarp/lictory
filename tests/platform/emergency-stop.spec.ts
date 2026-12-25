import { expect, test } from "@playwright/test";
import { consentStatePath } from "../consent-setup";
import { clientAddress } from "../helpers/client-address";
import { seedWorkspace, signIn } from "../helpers/seed";

test("an administrator stops and resumes all agents, visible live to everyone", async ({
  page,
  browser,
  baseURL,
}) => {
  const seeded = await seedWorkspace({
    name: "Northwind",
    key: "NW",
    users: ["Ada Lovelace", "Ben"],
  });
  const context = await browser.newContext({
    baseURL,
    storageState: consentStatePath,
    extraHTTPHeaders: { "x-forwarded-for": clientAddress() },
  });
  try {
    const member = await context.newPage();
    await signIn(member, seeded.users[1]!.email);
    const agents = `/${seeded.slug}/factory/agents`;
    await member.goto(agents);
    await expect(
      member.getByRole("heading", { name: "Agents", exact: true }),
    ).toBeVisible();
    const stop = "Stop all agents";
    const resume = "Let agents work again";
    await expect(member.getByRole("button", { name: stop })).toHaveCount(0);
    await member.goto(`/${seeded.slug}/factory/machines`);
    await signIn(page, seeded.owner.email);
    await page.goto(agents);
    await page.getByRole("button", { name: stop }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText(/automatic merges/)).toBeVisible();
    await dialog.getByRole("button", { name: stop }).click();
    const banner = /Ada Lovelace stopped all agents on/;
    for (const viewer of [member, page])
      await expect(viewer.getByText(banner).locator("time")).toBeVisible();
    await member.reload();
    await expect(member.getByText(banner)).toBeVisible();
    await expect(page.getByRole("button", { name: resume })).toBeVisible();
    for (const viewer of [member, page]) {
      await viewer.keyboard.press("ControlOrMeta+k");
      const palette = viewer.getByRole("dialog", { name: "Command palette" });
      await palette.getByRole("combobox", { name: "Search" }).fill(resume);
      const option = palette.getByRole("option", { name: resume, exact: true });
      if (viewer === member) {
        await expect(option).toHaveCount(0);
        await viewer.keyboard.press("Escape");
      } else await option.click();
    }
    await dialog.getByRole("button", { name: resume }).click();
    await expect(page.getByRole("button", { name: stop })).toBeVisible();
    for (const viewer of [member, page])
      await expect(viewer.getByText(banner)).toHaveCount(0);
  } finally {
    await context.close();
  }
});
