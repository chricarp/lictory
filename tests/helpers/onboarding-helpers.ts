import { expect, type Page } from "@playwright/test";
import { waitUntilSaved } from "./sync-helpers";

export async function createWorkspace(
  page: Page,
  {
    organization,
    handle,
    project,
    key,
    planning = "off",
    finish = true,
  }: {
    organization: string;
    handle?: string;
    project: string;
    key: string;
    planning?: "off" | "manual";
    finish?: boolean;
  },
) {
  await page.getByLabel("Organization", { exact: true }).fill(organization);
  if (handle)
    await page.getByLabel("Organization handle", { exact: true }).fill(handle);
  await page.getByLabel("Project", { exact: true }).fill(project);
  await page.getByLabel("Key", { exact: true }).fill(key);
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await configureFirstProject(page);
  if (finish) {
    await page
      .getByRole("button", { name: "Skip and finish", exact: true })
      .click();
    // Setup ends on Home, whose checklist carries on where setup stops.
    await expect(
      page.getByRole("heading", { name: "Home", level: 1 }),
    ).toBeVisible();
    await expect(page.locator("[data-setup-checklist]")).toBeVisible();
    const org = new URL(page.url()).pathname.split("/")[1]!;
    // The first project starts continuous; sprints are a settings choice.
    if (planning === "manual") {
      await page.goto(`/${org}/${key.toLowerCase()}/settings/planning`);
      await page.getByRole("radio", { name: /^Sprints/ }).click();
      await expect(page.getByRole("radio", { name: /^Sprints/ })).toBeChecked();
      await waitUntilSaved(page);
    }
    // Callers continue from the project's proposals.
    await page.goto(`/${org}/${key.toLowerCase()}/proposals`);
    await expect(
      page.getByRole("heading", { name: "Proposals", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "New", exact: true }).first(),
    ).toBeVisible();
  }
}

/** Setup asks what Lictory is used for (both parts), then who joins. */
export async function configureFirstProject(page: Page) {
  await expect(
    page.getByRole("heading", { name: "What will you use Lictory for?" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: /^Invite people to / }),
  ).toBeVisible();
}
