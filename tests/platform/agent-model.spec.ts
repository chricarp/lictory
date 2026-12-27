import { test, expect } from "@playwright/test";
import { seedWorkspace, signIn, newPerson } from "../helpers/seed";
import { seedModels } from "../helpers/model-settings";

test("the owner picks a listed model, options and time limit, then changes them", async ({
  page,
  browser,
}) => {
  const w = await seedWorkspace({
    name: "Tools",
    key: "TLS",
    users: ["Ada", "Ben"],
  });
  await seedModels(w);
  await signIn(page, w.owner.email);
  await page.goto("/" + w.slug + "/factory/agents?new=1&role=developer");
  const form = page.getByRole("dialog");
  await expect(form.getByLabel("Model", { exact: true })).toContainText(
    "Studio Large",
  );
  await expect(form.getByLabel("Coding tool")).toContainText("Codex");
  await form.getByLabel("Model", { exact: true }).click();
  await page.getByRole("option", { name: "Studio Fast" }).click();
  await form.getByText("Tool options and limits").click();
  await form.getByLabel("Reasoning").click();
  await page.getByRole("option", { name: "High", exact: true }).click();
  await form.getByLabel("Time limit").fill("45");
  await form.getByRole("button", { name: "Create agent" }).click();
  const about = page.getByRole("region", { name: "About", exact: true });
  await expect(about).toContainText("45 minutes");
  await expect(about).toContainText("studio-fast");
  await page.reload();
  await page.getByRole("button", { name: "Edit Forge", exact: true }).click();
  await expect(form.getByLabel("Reasoning")).toContainText("High");
  await form.getByLabel("Time limit").fill("60");
  await form.getByRole("button", { name: "Save", exact: true }).click();
  await expect(about).toContainText("60 minutes");
  const member = await newPerson(browser);
  await signIn(member.page, w.users[1]!.email);
  await member.page.goto(page.url());
  await expect(
    member.page.getByRole("heading", { name: "Forge", exact: true }),
  ).toBeVisible();
  await expect(
    member.page.getByRole("button", { name: "Edit Forge", exact: true }),
  ).toHaveCount(0);
  await member.context.close();
});

test("adding a plan returns to the unfinished agent", async ({ page }) => {
  const w = await seedWorkspace({ name: "Drafts", key: "DRF", users: ["Ada"] });
  await signIn(page, w.owner.email);
  await page.goto("/" + w.slug + "/factory/agents?new=1&role=developer");
  const form = page.getByRole("dialog", { name: /New agent/ });
  await form.getByLabel("Name", { exact: true }).fill("Builder");
  await form.getByRole("button", { name: "Connect a model" }).click();
  const add = page.getByRole("dialog", { name: "Connect a model" });
  await add.getByText("Coding plan", { exact: true }).click();
  await add.getByRole("button", { name: "Add plan" }).click();
  await expect(form.getByLabel("Name", { exact: true })).toHaveValue("Builder");
  await expect(form.getByText(/Tasks wait until/)).toBeVisible();
  await form.getByRole("button", { name: "Create agent" }).click();
  await expect(
    page.getByRole("heading", { name: "Builder", exact: true }),
  ).toBeVisible();
});
