import { expect, test } from "@playwright/test";
import { report } from "@lictory/core/factory/machines/machines.test-helper";
import { createRunnerRegistration } from "@lictory/core/factory/runners";
import { enroll } from "@lictory/core/factory/machines/enroll";
import { seedWorkspace, signIn, withDb } from "../helpers/seed";

test("connect exactly this machine, take it out of service, put it back and remove it", async ({
  page,
}) => {
  const seeded = await seedWorkspace({
    name: "Northwind",
    key: "NW",
    users: ["Ada"],
  });
  await signIn(page, seeded.owner.email);
  await page.goto(`/${seeded.slug}/factory/runners`);
  await expect(page).toHaveURL(/\/factory\/machines$/);
  await expect(
    page
      .getByRole("navigation", { name: "Workspace", exact: true })
      .getByRole("link", { name: "Machines", exact: true }),
  ).toHaveAttribute("aria-current", "page");
  await page.getByRole("link", { name: "Connect a machine" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByText("A Linux server", { exact: true }).click();
  await expect(
    dialog.getByRole("radio", { name: /For everyone/ }),
  ).toBeChecked();
  await dialog.getByText("This computer (Docker)", { exact: true }).click();
  await expect(
    dialog.getByRole("radio", { name: /Only for me/ }),
  ).toBeChecked();
  await dialog.getByRole("button", { name: "Show command" }).click();
  const command = dialog.getByLabel("Install and connect");
  await expect(command).toContainText("/api/machine/docker.sh | sh -s --");
  const token = (await command.textContent())?.match(/lrt_[\w-]+/)?.[0];
  expect(!!token).toBe(true);
  await expect(dialog.getByText(/works once for one hour/)).toBeVisible();

  await withDb(async (db) => {
    const other = await createRunnerRegistration(
      db,
      seeded.owner.id,
      seeded.organizationId,
      { personal: false },
    );
    await enroll(db, {
      token: other.token,
      name: "Another machine",
      machine: report(),
    });
  });
  await expect(
    page.getByText("Another machine", { exact: true }),
  ).toBeAttached();
  await expect(command).toBeVisible();
  const result = await page.request.post("/api/machine/v1/enroll", {
    data: { token, name: "Atlas", machine: report() },
  });
  expect(result.ok()).toBe(true);
  await expect(dialog.getByText("Atlas is connected.")).toBeVisible();
  await expect(command).toHaveCount(0);
  await dialog.getByRole("link", { name: "View machine" }).click();
  await expect(page.getByRole("heading", { name: "Atlas" })).toBeVisible();
  const tools = page.getByRole("region", { name: "Coding tools" });
  await expect(tools.getByRole("listitem")).toContainText(
    /Claude Code\s*2\.1\.0/,
  );
  const act = async (name: string) => {
    await page.getByRole("button", { name, exact: true }).click();
    await dialog.getByRole("button", { name, exact: true }).click();
    await expect(dialog).toBeHidden();
  };
  await act("Stop taking work");
  await expect(
    page.getByText("Not taking work", { exact: true }),
  ).toBeVisible();
  await act("Take out of service");
  await expect(
    page.getByText("Taken out of service", { exact: true }),
  ).toBeVisible();
  await act("Put back");
  await expect(page.getByText("Ready", { exact: true })).toBeVisible();
  await act("Remove");
  await expect(
    page.getByRole("link", { name: "Another machine" }),
  ).toBeVisible();
  await expect(page.getByRole("link", { name: "Atlas" })).toHaveCount(0);
});
