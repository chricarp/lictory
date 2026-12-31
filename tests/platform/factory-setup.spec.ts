import { test, expect } from "@playwright/test";
import { richEditor } from "../helpers/editor";
import { newPerson, seedWorkspace, signIn } from "../helpers/seed";
import { seedRepository, seedMachine } from "../helpers/factory";
import { seedModels } from "../helpers/model-settings";

test("Home follows Factory setup through the first task for members and administrators", async ({
  page,
  browser,
}) => {
  const w = await seedWorkspace({
    name: "Garden",
    key: "GRN",
    users: ["Ada", "Ben"],
    parts: { work: false, factory: true },
  });
  await w.command({
    type: "setProjectMember",
    projectId: w.projectId,
    userId: w.users[1]!.id,
    role: "member",
  });
  const root = "/" + w.slug;
  await signIn(page, w.owner.email);
  await page.goto(root);
  const setup = page.getByRole("region", { name: "Set up Garden" });
  await expect(setup.getByRole("listitem")).toHaveCount(4);
  await expect(setup.getByRole("listitem").first()).toContainText(
    "Connect a repository",
  );
  const member = await newPerson(browser);
  await signIn(member.page, w.users[1]!.email);
  await member.page.goto(root);
  const progress = member.page.getByRole("region", { name: "Set up Garden" });
  await expect(progress.locator('[data-setup-step="task"]')).toContainText(
    "Once an administrator has connected a repository",
  );
  await expect(progress.locator('[data-setup-step="code"]')).toHaveCount(0);
  await seedRepository(w, "garden/web");
  await expect(setup).toContainText("1 of 4 done");
  await setup
    .getByRole("listitem")
    .filter({ hasText: "Connect a model" })
    .getByRole("link")
    .click();
  await expect(page.getByText("In Lictory only")).toBeVisible();
  await seedModels(w, "anthropic-messages");
  await page.goto(root);
  await expect(setup).toContainText("2 of 4 done");
  await seedMachine(w, "Build machine");
  await expect(setup).toContainText("3 of 4 done");
  await member.page.reload();
  await expect(
    member.page.getByRole("heading", { name: "What should we build?" }),
  ).toBeVisible();
  await expect(progress).toContainText("2 of 3 done");
  await expect(
    progress.getByRole("link", { name: "Add an agent" }),
  ).toBeVisible();
  await member.context.close();
  await setup.getByRole("link", { name: "Add an agent" }).click();
  await page.getByRole("button", { name: "Create agent" }).click();
  const task = page.getByRole("dialog", { name: "New task" });
  await (await richEditor(task, "What should be done?")).fill("Fix checkout");
  await task.getByRole("button", { name: "Start", exact: true }).click();
  await expect(page).toHaveURL(/items\/grn-1/i);
  await page.goto(root);
  await expect(
    page.getByRole("heading", { name: "What should we build?" }),
  ).toBeVisible();
  await expect(page.getByText("Fix checkout").first()).toBeVisible();
  await expect(setup).toHaveCount(0);
});

test("Work alone includes models and usage, and leaves environment settings out", async ({
  page,
}) => {
  const w = await seedWorkspace({
    name: "Papers",
    key: "PPR",
    users: ["Ada"],
    parts: { work: true, factory: false },
  });
  await signIn(page, w.owner.email);
  await page.goto("/" + w.slug + "/intelligence");
  await expect(page.getByText("Draft a proposal")).toBeVisible();
  await expect(page.getByText("What are agents working on?")).toHaveCount(0);
  await page.goto("/" + w.slug + "/settings/models");
  await expect(page.getByText("Used by Litto and Work & Spaces")).toBeVisible();
  await page.getByRole("link", { name: "Usage", exact: true }).click();
  await expect(page.getByText("No usage in this period")).toBeVisible();
  await page.goto("/" + w.slug + "/ppr/settings/environment");
  await expect(page.getByText("Factory is off")).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Agents’ environment" }),
  ).toHaveCount(0);
});

test("an administrator can require independent approval and turn it off again", async ({
  page,
  browser,
}) => {
  const w = await seedWorkspace({
    name: "Garden",
    key: "GRN",
    users: ["Ada", "Ben"],
    parts: { work: false, factory: true },
  });
  const path = "/" + w.slug + "/settings/factory";
  await signIn(page, w.owner.email);
  await page.goto(path);
  const name = "Someone else must approve work";
  const rule = page.getByRole("switch", { name });
  await expect(rule).not.toBeChecked();
  await rule.click();
  await expect(rule).toBeChecked();
  await page.reload();
  await expect(rule).toBeChecked();
  await rule.click();
  await expect(rule).not.toBeChecked();
  const member = await newPerson(browser);
  await signIn(member.page, w.users[1]!.email);
  await member.page.goto(path);
  await expect(
    member.page.getByText(
      /Only organization administrators can change approval rules/,
    ),
  ).toBeVisible();
  await expect(member.page.getByRole("switch", { name })).toHaveCount(0);
  await member.context.close();
});
