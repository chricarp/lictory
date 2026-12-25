import { test, expect } from "@playwright/test";
import { seedAgent } from "../helpers/factory";
import { seedSpend } from "../helpers/model-settings";
import { seedWorkspace, signIn, newPerson } from "../helpers/seed";

test("spend separates unpriced work and only administrators change budgets", async ({
  page,
  browser,
}) => {
  const w = await seedWorkspace({
    name: "Books",
    key: "USD",
    users: ["Ada", "Ben"],
  });
  const agent = await seedAgent(w, "Smith");
  await seedSpend(w, agent.id);
  const path = "/" + w.slug + "/settings/spend";
  await signIn(page, w.owner.email);
  await page.goto(path);
  for (const name of [
    "Agents on machines",
    "Agents in Lictory",
    "Litto",
    "Reviews and proposals",
    "Summaries",
    "Earlier session reports",
  ])
    await expect(
      page.getByRole("row", { name: new RegExp(name) }),
    ).toBeVisible();
  await page.getByText("Task", { exact: true }).first().click();
  await expect(
    page.getByRole("row", { name: /Not part of a task/ }),
  ).toBeVisible();
  await expect(
    page.getByRole("row", { name: /Removed task/ }).first(),
  ).toBeVisible();
  await page.getByText("Person", { exact: true }).first().click();
  await expect(
    page.getByRole("row", { name: /No person recorded/ }),
  ).toBeVisible();
  await page.getByText("Agent", { exact: true }).first().click();
  await expect(page.getByRole("row", { name: /Smith/ })).toContainText(
    "1 unpriced call",
  );
  await page.getByText("Model", { exact: true }).first().click();
  const unknown = page.getByRole("row", { name: /studio-fast/ });
  await expect(unknown).toContainText("Price unknown");
  await expect(unknown).not.toContainText("$0");
  await page.getByText("Project", { exact: true }).first().click();
  await expect(page.getByRole("row", { name: /Books project/ })).toBeVisible();
  await page.getByRole("button", { name: "Set budget" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("US dollars").fill("0.01");
  await dialog.getByRole("button", { name: "Set budget" }).click();
  await expect(page.getByText("Limit reached")).toBeVisible();
  await page.getByRole("button", { name: "Change", exact: true }).click();
  await dialog.getByLabel("US dollars").fill("150");
  await dialog.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText(/of \$150.00/)).toBeVisible();
  const member = await newPerson(browser);
  await signIn(member.page, w.users[1]!.email);
  await member.page.goto(path);
  await expect(member.page.getByText(/No usage yet/)).toBeVisible();
  await expect(
    member.page.getByText(/No budgets set for your agents/),
  ).toBeVisible();
  await expect(
    member.page.getByRole("button", { name: "Set budget" }),
  ).toHaveCount(0);
  await member.context.close();
  await page.getByRole("button", { name: "Remove", exact: true }).click();
  await dialog.getByRole("button", { name: "Remove" }).click();
  await expect(page.getByText(/No spending limits/)).toBeVisible();
});
