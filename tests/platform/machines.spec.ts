import * as s from "@lictory/core/db/schema";
import { and, eq } from "drizzle-orm";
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
  // Models are still missing here: the way on leads back to the set-up.
  await expect(
    dialog.getByRole("link", { name: "Continue set-up" }),
  ).toHaveAttribute("href", `/${seeded.slug}`);
  await page.keyboard.press("Escape");
  await page.getByRole("link", { name: /Atlas/ }).click();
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

test("an administrator can go back to a working coding tool and resume automatic updates", async ({
  page,
}) => {
  const w = await seedWorkspace({
    name: "Forge",
    key: "FRG",
    users: ["Ada"],
    parts: { factory: true, work: false },
  });
  await withDb(async (db) => {
    const registration = await createRunnerRegistration(
      db,
      w.owner.id,
      w.organizationId,
      { personal: false },
    );
    const { nodeId } = await enroll(db, {
      token: registration.token,
      name: "Atlas",
      machine: report(),
    });
    const since = new Date().toISOString();
    await db.insert(s.codingAgentVersion).values({
      organizationId: w.organizationId,
      tool: "claude",
      stable: "2.1.0",
      newest: "2.1.0",
      releases: ["2.1.0", "2.0.0"].map((version) => ({
        version,
        publishedAt: since,
        integrity: "sha512-" + Buffer.alloc(64).toString("base64"),
        parts: [],
      })),
      nextCheckAt: new Date(Date.now() + 3600000),
    });
    await db
      .update(s.runner)
      .set({
        agents: {
          claude: {
            use: "2.1.0",
            previous: "2.0.0",
            next: null,
            since,
            ran: ["2.0.0", "2.1.0"],
          },
        },
      })
      .where(
        and(
          eq(s.runner.organizationId, w.organizationId),
          eq(s.runner.id, nodeId),
        ),
      );
  });
  await signIn(page, w.owner.email);
  await page.goto(`/${w.slug}/factory/machines`);
  await page.getByRole("link", { name: "Coding tools", exact: true }).click();
  const tool = page.getByRole("region", { name: "Claude Code" });
  await expect(tool.getByRole("link", { name: "Atlas" })).toBeVisible();
  await expect(tool).toContainText("2.1.0");
  const change = tool.getByRole("button", { name: "Change Claude Code" });
  await change.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("Go back to 2.0.0").first()).toBeVisible();
  await dialog.getByRole("button", { name: "Apply" }).click();
  await expect(tool).toContainText("Updates paused");
  await expect(tool).toContainText("2.0.0");
  await change.click();
  await dialog.getByRole("combobox").click();
  await page.getByRole("option", { name: "Update automatically" }).click();
  await dialog.getByRole("button", { name: "Apply" }).click();
  await expect(tool).toContainText("Automatic");
});
