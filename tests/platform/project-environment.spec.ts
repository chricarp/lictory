import { test, expect } from "@playwright/test";
import { seedWorkspace, signIn, newPerson } from "../helpers/seed";
import { seedRepository } from "../helpers/factory";

test("a project administrator configures a repository and replaces a write-only secret", async ({
  page,
  browser,
}) => {
  const w = await seedWorkspace({
    name: "Store",
    key: "ENV",
    users: ["Ada", "Ben"],
  });
  await seedRepository(w, "store/server");
  await seedRepository(w, "store/client", false);
  const path = w.projectPath("/settings/environment");
  await signIn(page, w.owner.email);
  await page.goto(path);
  const dialog = page.getByRole("dialog");
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const submit = (name: string) =>
    dialog.getByRole("button", { name, exact: true }).click();
  await button("Edit setup").click();
  await dialog.getByLabel("Setup command").fill("npm ci");
  await submit("Save changes");
  await expect(page.getByText("npm ci", { exact: true })).toBeVisible();
  await button("Add service").click();
  await submit("Add service");
  await expect(page.getByText("localhost:5432")).toBeVisible();
  await button("Add secret").click();
  await dialog.getByLabel("Name", { exact: true }).fill("NPM_TOKEN");
  await dialog.getByLabel("Secret value").fill("short");
  await submit("Add secret");
  await expect(dialog.getByRole("alert")).toContainText("8 characters");
  await dialog.getByLabel("Secret value").fill("synthetic-value");
  await submit("Add secret");
  const allow = page.getByRole("switch", {
    name: "Allow on personal machines",
  });
  await expect(allow).not.toBeChecked();
  await allow.click();
  await expect(allow).toBeChecked();
  await button("Replace NPM_TOKEN").click();
  await expect(dialog.getByLabel("Secret value")).toHaveValue("");
  await dialog.getByLabel("Secret value").fill("replacement-value");
  await submit("Save changes");
  await expect(dialog).toHaveCount(0);
  await page.reload();
  await expect(button("Replace NPM_TOKEN")).toBeVisible();
  await expect(page.getByRole("main")).not.toContainText("replacement-value");
  await page.getByLabel("Repository", { exact: true }).click();
  await page.getByRole("option", { name: "store/client" }).click();
  await expect(page.getByText("No secrets", { exact: true })).toBeVisible();
  await expect(allow).toBeChecked();
  await allow.click();
  await expect(allow).not.toBeChecked();
  await page.getByLabel("Repository", { exact: true }).click();
  await page.getByRole("option", { name: "store/server" }).click();
  await button("Delete NPM_TOKEN").click();
  await submit("Delete");
  await expect(page.getByText("No secrets", { exact: true })).toBeVisible();
  const member = await newPerson(browser);
  await signIn(member.page, w.users[1]!.email);
  await member.page.goto(path);
  await expect(
    member.page.getByText(/Only project and organization administrators/),
  ).toBeVisible();
  await expect(
    member.page.getByRole("link", { name: "Agents’ environment" }),
  ).toHaveCount(0);
  await expect(member.page.getByText("npm ci", { exact: true })).toHaveCount(0);
  await member.context.close();
});
