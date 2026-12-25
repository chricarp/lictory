import { expect, test, type Page } from "@playwright/test";
import { consentStatePath } from "../consent-setup";
import { clientAddress } from "../helpers/client-address";
import { seedAgent, seedMachine, seedRepository } from "../helpers/factory";
import { createSpace } from "../helpers/knowledge";
import { seedItem, seedWorkspace, signIn } from "../helpers/seed";

// An organization uses Work & Spaces, the Factory or both
// (docs/internals/parts.md): a part that is off is absent, and comes back
// where it is asked for.

test.beforeEach(async ({ context, page }) => {
  await context.setExtraHTTPHeaders({ "x-forwarded-for": clientAddress() });
  await page.setViewportSize({ width: 1280, height: 800 });
});

const sidebar = (page: Page) =>
  page.getByRole("navigation", { name: "Workspace", exact: true });
const link = (page: Page, name: string) =>
  sidebar(page).getByRole("link", { name, exact: true });

test("a Factory starts a task from one sentence, with nothing of Work & Spaces in sight @smoke", async ({
  page,
}) => {
  const seeded = await seedWorkspace({
    name: "Forge works",
    key: "FRG",
    users: ["Ada"],
    parts: { work: false, factory: true },
  });
  await signIn(page, seeded.owner.email);

  // Without a machine the sentence is kept, and the one missing thing named.
  await page.goto(`/${seeded.slug}`);
  const field = page.getByRole("textbox", { name: "What should we build?" });
  await field.fill("Let customers download their invoices.");
  await expect(page.locator("[data-task-missing=machine]")).toBeVisible();
  await expect(page.getByRole("button", { name: "Start" })).toBeDisabled();

  await seedMachine(seeded, "build-1");
  await seedRepository(seeded, "forge/shop");
  await seedAgent(seeded, "Smith");
  const composer = page.locator("[data-task-composer]");
  await expect(composer.getByText("forge/shop")).toBeVisible();
  await expect(composer.getByText("Smith")).toBeVisible();
  await expect(field).toHaveValue("Let customers download their invoices.");
  await field.press("ControlOrMeta+Enter");
  await expect(page).toHaveURL(/\/frg\/items\/frg-1\?tab=activity/i);
  await expect(
    page.getByRole("heading", {
      name: "Let customers download their invoices",
      level: 1,
    }),
  ).toBeVisible();

  // The other part is absent: no navigation, no assistant, no commands.
  for (const name of ["Home", "Inbox", "Tasks", "Agents", "Machines"])
    await expect(link(page, name)).toBeVisible();
  for (const name of ["Litto", "Proposals", "All spaces", "All channels"])
    await expect(link(page, name)).toHaveCount(0);
  await expect(page.locator("[data-litto-launcher]")).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+k");
  const palette = page.getByRole("dialog", { name: "Command palette" });
  await palette.getByRole("combobox", { name: "Search" }).fill("spaces");
  await expect(
    palette.getByRole("option", { name: "Go to Spaces" }),
  ).toHaveCount(0);
  await page.keyboard.press("Escape");
});

test("an address of a part that is off turns it on in place, for administrators", async ({
  page,
  browser,
}) => {
  const seeded = await seedWorkspace({
    name: "One part",
    key: "ONE",
    users: ["Ada", "Ben"],
  });
  await seedAgent(seeded, "Smith");
  await createSpace(seeded, "Handbook");
  await seeded.setParts({ work: false, factory: true });
  const member = await browser.newContext({
    baseURL: test.info().project.use.baseURL,
    storageState: consentStatePath,
    extraHTTPHeaders: { "x-forwarded-for": clientAddress() },
  });
  const ben = await member.newPage();
  await signIn(ben, seeded.users[1]!.email);
  await ben.goto(`/${seeded.slug}/spaces`);
  await expect(ben.getByText("Work & Spaces is off")).toBeVisible();
  await expect(ben.getByRole("button", { name: /^Turn on/ })).toHaveCount(0);

  await signIn(page, seeded.owner.email);
  await page.goto(`/${seeded.slug}/spaces`);
  await page.getByRole("button", { name: "Turn on Work & Spaces" }).click();
  await expect(
    page.getByRole("heading", { name: "Spaces", level: 1 }),
  ).toBeVisible();
  await expect(link(page, "All spaces")).toBeVisible();
  // Everyone's open pages follow, with what the part held before.
  await expect(
    ben.getByRole("heading", { name: "Spaces", level: 1 }),
  ).toBeVisible();
  for (const open of [page, ben])
    await expect(link(open, "Handbook")).toBeVisible();

  // Settings turn a part off, and say that nothing is deleted.
  await page.goto(`/${seeded.slug}/settings/general`);
  await page.getByRole("switch", { name: "Factory" }).click();
  const dialog = page.getByRole("dialog", { name: "Turn off Factory?" });
  await expect(dialog.getByText(/Nothing is deleted/)).toBeVisible();
  await dialog.getByRole("button", { name: "Turn off" }).click();
  await expect(page.getByRole("switch", { name: "Factory" })).not.toBeChecked();
  await expect(link(page, "Agents")).toHaveCount(0);
  await expect(link(page, "Machines")).toHaveCount(0);
  // The last part stays on.
  await expect(
    page.getByRole("switch", { name: "Work & Spaces" }),
  ).toBeDisabled();

  // Turned on again, its data is back in every open page, without a reload.
  await ben.goto(`/${seeded.slug}/factory/agents`);
  await expect(ben.getByText("Factory is off")).toBeVisible();
  await page.goto(`/${seeded.slug}/factory/agents`);
  await page.getByRole("button", { name: "Turn on Factory" }).click();
  for (const open of [page, ben])
    await expect(
      open.getByRole("main").getByText("Smith").first(),
    ).toBeVisible();
  await member.close();
});

test("turning on planning offers defaults and separate ways to create work", async ({
  page,
}) => {
  const w = await seedWorkspace({
    name: "Foundry",
    key: "FND",
    users: ["Ada"],
    parts: { work: false, factory: true },
    settings: { readinessPolicy: "off", estimateScale: "none" },
  });
  await signIn(page, w.owner.email);
  const intelligence = await page.request.get(
    `/api/organizations/${w.organizationId}/intelligence-context`,
  );
  expect(intelligence.status()).toBe(403);
  await page.goto(w.projectPath("/board"));
  await expect(
    page.getByText("Start a task and it will appear here."),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: /New item in / })).toHaveCount(
    0,
  );
  await page.getByRole("button", { name: "New task", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "New task" })).toBeVisible();
  await expect(page.getByText(/\b(Story|Epic|specification)\b/i)).toHaveCount(
    0,
  );
  await seedItem(w, { type: "Task", title: "Fix login" });
  await page.goto(w.itemPath(1));
  await page.getByRole("button", { name: "Type: Task" }).click();
  await expect(page.getByText("Bug", { exact: true }).first()).toBeVisible();
  await expect(page.getByText(/\b(Story|Epic|specification)\b/i)).toHaveCount(
    0,
  );
  await page.goto(w.projectPath("/settings/workflow"));
  await expect(page.getByText("Task", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("Bug", { exact: true }).first()).toBeVisible();
  await expect(page.getByText(/\b(Story|Epic|specification)\b/i)).toHaveCount(
    0,
  );
  await page.goto(w.projectPath("/settings/labels"));
  await expect(
    page.getByRole("heading", { name: "Labels", exact: true }).first(),
  ).toBeVisible();
  await expect(page.getByText(/milestone/i)).toHaveCount(0);
  await page.goto(`/${w.slug}/settings/general`);
  await expect(page.getByRole("link", { name: "Connectors" })).toHaveCount(0);
  await page.getByRole("switch", { name: "Work & Spaces" }).click();
  const defaults = page.getByRole("button", { name: "Use defaults" });
  await defaults.click();
  await expect(defaults).toBeHidden();
  await page.goto(`/${w.slug}`);
  const create = page.getByRole("button", {
    name: "New",
    exact: true,
  });
  for (const [label, type] of [
    ["New proposal", "Story"],
    ["New item", "Task"],
  ] as const) {
    await create.click();
    await expect(
      page.getByRole("menuitem", { name: /New task/ }),
    ).toBeVisible();
    await page.getByRole("menuitem", { name: label }).click();
    await expect(
      page.getByRole("button", { name: "Type: " + type }),
    ).toBeVisible();
    await page.keyboard.press("Escape");
  }
});
