import { test, expect } from "@playwright/test";
import { and, eq } from "drizzle-orm";
import * as s from "@lictory/core/db/schema";
import { addMachine } from "@lictory/core/gateway/gateway.test-helper";
import { addMachine as enrollMachine } from "@lictory/core/factory/machines/machines.test-helper";
import { newPerson, seedWorkspace, signIn, withDb } from "../helpers/seed";
import { seedModels } from "../helpers/model-settings";

test("a member connects only a personal plan and signs out on the machine", async ({
  page,
  browser,
}) => {
  const w = await seedWorkspace({
    name: "Studio",
    key: "MOD",
    users: ["Ada", "Ben", "Cam"],
  });
  await seedModels(w);
  const member = w.users[1]!;
  const path = "/" + w.slug + "/settings/models";
  await signIn(page, member.email);
  await page.goto(path);
  await expect(page.getByText(/Studio Large by default/)).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Remove", exact: true }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "Connect a model" }).click();
  const form = page.getByRole("dialog");
  await expect(form.getByLabel("API key")).toHaveAttribute("type", "password");
  await expect(form.getByLabel("Who can use it")).toHaveCount(0);
  await form.getByText("Coding plan", { exact: true }).click();
  await form.getByLabel("Connection name").fill("Personal plan");
  await form.getByRole("button", { name: "Add plan" }).click();
  await expect(page.getByText("Sign in needed")).toBeVisible();
  await withDb(async (db) => {
    const runnerId = await addMachine(db, w.organizationId, w.owner.id);
    const [plan] = await db
      .select()
      .from(s.modelConnection)
      .where(
        and(
          eq(s.modelConnection.organizationId, w.organizationId),
          eq(s.modelConnection.ownerId, member.id),
        ),
      );
    await db.insert(s.machineSignIn).values({
      organizationId: w.organizationId,
      runnerId,
      connectionId: plan!.id,
      serial: "sample",
      state: "signed_in",
      account: "Ben",
    });
  });
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect(page.getByText("Signed in · Ben")).toBeVisible();
  const other = await newPerson(browser);
  await signIn(other.page, w.users[2]!.email);
  await other.page.goto(path);
  await expect(other.page.getByText(/Studio Large by default/)).toBeVisible();
  await expect(
    other.page.getByText("Personal plan", { exact: true }),
  ).toHaveCount(0);
  await other.context.close();
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await form.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByText(/Signing out/)).toBeVisible();
  await page.getByRole("button", { name: "Remove", exact: true }).click();
  await form.getByRole("button", { name: "Remove" }).click();
  await expect(page.getByText("Personal plan", { exact: true })).toHaveCount(0);
});

test("an administrator edits a compatible provider and can pause and restore access", async ({
  page,
}) => {
  const w = await seedWorkspace({ name: "Press", key: "PRS", users: ["Ada"] });
  await seedModels(w);
  await signIn(page, w.owner.email);
  await page.goto("/" + w.slug + "/settings/models");
  const dialog = page.getByRole("dialog");
  await page.getByRole("button", { name: "Connect a model" }).click();
  await dialog.getByLabel("API key").fill("an invalid key");
  await dialog.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(dialog.getByRole("alert")).toContainText("Copy it again");
  await expect(dialog.getByRole("alert")).not.toContainText("an invalid key");
  await dialog.getByLabel("Provider", { exact: true }).click();
  await page
    .getByRole("option", { name: "Your own server", exact: true })
    .click();
  await expect(dialog.getByLabel("Server address")).toBeVisible();
  await expect(dialog.getByLabel(/API key/)).toHaveValue("");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  const edit = page.getByRole("button", { name: "Edit", exact: true });
  await edit.click();
  await dialog.getByLabel("Connection name").fill("Publishing");
  await dialog.getByText("Models and prices", { exact: false }).click();
  await dialog.getByLabel("Input", { exact: true }).last().fill("1");
  await dialog.getByLabel("Output", { exact: true }).last().fill("5");
  await dialog.getByText("Allow agents to use this connection").click();
  await dialog.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Off", { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByText("Publishing", { exact: true })).toBeVisible();
  await page.getByText(/Studio Large by default/).click();
  await expect(page.getByText("$1 in · $5 out")).toBeVisible();
  await edit.click();
  await dialog.getByText("Allow agents to use this connection").click();
  await dialog.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Connected", { exact: true })).toBeVisible();
});

test("a coding plan opens a terminal only on demand and handles the machine’s final reply", async ({
  page,
}) => {
  const w = await seedWorkspace({ name: "Studio", key: "MOD", users: ["Ada"] });
  await withDb(async (db) => {
    await enrollMachine(db, w.organizationId, w.owner.id, {
      report: { harnesses: [{ id: "codex", version: "1.2.3" }] },
    });
    await db.insert(s.modelConnection).values({
      id: crypto.randomUUID(),
      organizationId: w.organizationId,
      ownerId: w.owner.id,
      createdById: w.owner.id,
      name: "Studio plan",
      provider: "plan",
      codingTool: "codex",
      models: [],
      wires: [],
    });
  });
  await page.routeWebSocket(/\/api\/machine\/sign-in\?/, (socket) => {
    socket.send(
      Buffer.from("Visit https://chatgpt.com/device and enter TEST-ABCD"),
    );
    socket.onMessage((data) => {
      if (Buffer.isBuffer(data) && data.toString() === "\r")
        socket.send(JSON.stringify({ account: "Ada", problem: null }));
    });
  });
  await signIn(page, w.owner.email);
  await page.goto("/" + w.slug + "/factory/machines");
  await page.getByRole("link", { name: /node-1/ }).click();
  await page.getByRole("link", { name: /Studio plan/ }).click();
  await expect(page).toHaveURL(/settings\/models\?plan=.+&machine=.+/);
  await expect(
    page.getByText("sudo lictory-machine sign-in 'Studio plan'"),
  ).toBeVisible();
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("log")).toContainText("TEST-ABCD");
  await expect(
    dialog.getByRole("link", { name: /Open chatgpt.com/ }),
  ).toHaveAttribute("href", "https://chatgpt.com/device");
  await dialog.getByLabel("Type to Codex").press("Enter");
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText("Signed in as Ada").first()).toBeVisible();
});
