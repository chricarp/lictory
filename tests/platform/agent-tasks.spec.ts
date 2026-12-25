import { test, expect } from "@playwright/test";
import { taskStory } from "../helpers/agent-tasks";
import { signIn, seedWorkspace, newPerson } from "../helpers/seed";
import { seedAgent } from "../helpers/factory";

test("a lead releases its machine, follows separate tasks and can stop without stopping them", async ({
  page,
  request,
}) => {
  test.slow();
  const w = await taskStory(request);
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page, w.owner.email);
  await page.goto(w.itemPath(1));
  await expect(page.getByText(/same search takes/)).toBeVisible();
  const rail = page.getByRole("complementary", { name: "Tasks" });
  await expect(rail).toHaveCount(0);
  await w.start();
  await expect(rail).toContainText("Tasks 3 · 1 working");
  await expect(rail).toContainText("Atlas");
  const transcript = page.getByRole("list", { name: "Session transcript" });
  await expect(transcript.getByText("Started 3 tasks")).toBeVisible();
  await w.wait();
  await expect(transcript).toContainText(
    "Waiting for 3 tasks. No machine is in use.",
  );
  await expect(page.locator("[data-work-state]")).toHaveText(
    "Waiting for tasks",
  );
  await expect(
    page.getByRole("textbox", { name: "Message the agent" }),
  ).toHaveCount(0);
  await page.goto("/" + w.slug + "/factory/machines");
  await expect(
    page.getByRole("listitem").filter({ hasText: "node-1" }),
  ).toContainText("4 of 4 slots free");
  await page.goto("/" + w.slug);
  await expect(page.getByText("Waiting for tasks").first()).toBeVisible();
  await expect(
    page.getByRole("region", { name: "Waiting on you" }),
  ).toHaveCount(0);
  await page.goto(w.projectPath("/board?iteration=all"));
  await expect(
    page.locator("[data-work-line]").filter({ hasText: "Waiting for tasks" }),
  ).toHaveCount(1);
  await page.goto(w.itemPath(1));
  await rail.getByRole("link", { name: /Index product names/ }).click();
  await expect(page.getByText(/checking accented names/)).toBeVisible();
  await page.getByRole("link", { name: /Part of SHOP-1/ }).click();
  await w.fail();
  await expect(
    rail.getByRole("link", { name: /Check the order/ }),
  ).toContainText("Failed");
  await expect(rail).toContainText("Two products");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: /Tasks 3/ }).click();
  await expect(page.getByRole("dialog").getByText("Failed")).toBeVisible();
  await page.keyboard.press("Escape");
  await page
    .locator("[data-work-header]")
    .getByRole("button", { name: "Stop", exact: true })
    .click();
  const stop = page.getByRole("checkbox", {
    name: "Stop its 2 open tasks too",
  });
  await expect(stop).toBeChecked();
  await stop.click();
  await page
    .getByRole("alert")
    .getByRole("button", { name: "Stop", exact: true })
    .click();
  await expect(page.locator("[data-work-state]")).toContainText("Stopped");
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(
    rail.getByRole("link", { name: /Index product names/ }),
  ).toContainText("Running");
  await expect(
    rail.getByRole("link", { name: /Review the query plan/ }),
  ).toContainText("Queued");
});

test("owners opt in to starting tasks and only administrators can change task limits", async ({
  page,
  browser,
}) => {
  const w = await seedWorkspace({
    name: "Northwind",
    key: "SHOP",
    users: ["Ada", "Ben"],
  });
  const lead = await seedAgent(w, "Forge");
  await signIn(page, w.owner.email);
  await page.goto("/" + w.slug + "/factory/agents/" + lead.id);
  const permission = page.getByRole("switch", {
    name: "May start tasks for other agents",
  });
  await expect(permission).not.toBeChecked();
  await permission.click();
  await expect(permission).toBeChecked();
  await page.reload();
  await expect(permission).toBeChecked();
  const url = "/" + w.slug + "/settings/spend";
  await page.goto(url);
  const limit = page.getByLabel("Open at once", { exact: true });
  await expect(limit).toHaveValue("10");
  await limit.fill("4");
  await page.getByRole("button", { name: "Save limits" }).click();
  await expect(page.getByText("Limits saved")).toBeVisible();
  await page.reload();
  await expect(limit).toHaveValue("4");
  await page.getByRole("button", { name: "Restore defaults" }).click();
  await expect(limit).toHaveValue("10");
  const other = await newPerson(browser);
  try {
    await signIn(other.page, w.users[1]!.email);
    await other.page.goto(url);
    await expect(
      other.page.getByRole("heading", { name: "Spend this month" }),
    ).toBeVisible();
    await expect(
      other.page.getByRole("heading", { name: "Task limits" }),
    ).toHaveCount(0);
  } finally {
    await other.context.close();
  }
});

for (const status of ["completed", "failed"] as const) {
  test(`a ${status} lead can stop remaining tasks without replacing its result`, async ({
    page,
    browser,
    request,
  }) => {
    test.slow();
    const w = await taskStory(request);
    await w.start();
    await w.finish(status);
    await page.setViewportSize({ width: 1440, height: 900 });
    await signIn(page, w.owner.email);
    const path = w.itemPath(1) + "?tab=activity";
    await page.goto(path);
    await expect(
      page.getByText("2 tasks are still open on other machines."),
    ).toBeVisible();
    const rail = page.getByRole("complementary", { name: "Tasks" });
    await expect(
      rail.getByRole("link", { name: /Check the order/ }),
    ).toContainText("Not merged");
    await expect(rail.getByText("Not merged")).toHaveCount(1);
    const stop = page.getByRole("button", { name: "Stop tasks" });
    await stop.click();
    await page.getByRole("button", { name: "Keep them running" }).click();
    await expect(stop).toBeVisible();
    await page.route("**/api/capabilities/cancelAgentSession", (route) =>
      route.fulfill({
        json: { session: { ...w.session, status, openTaskCount: 0 } },
      }),
    );
    await stop.click();
    const sent = page.waitForRequest("**/api/capabilities/cancelAgentSession");
    await page
      .getByRole("alert")
      .getByRole("button", { name: "Stop tasks" })
      .click();
    expect((await sent).postDataJSON()).toEqual({
      organizationId: w.organizationId,
      sessionId: w.session.id,
    });
    if (status === "completed") {
      const other = await newPerson(browser);
      try {
        await signIn(other.page, w.users[1]!.email);
        await other.page.goto(path);
        await expect(
          other.page.getByText("2 tasks are still open on other machines."),
        ).toBeVisible();
        await expect(
          other.page.getByRole("button", { name: "Stop tasks" }),
        ).toHaveCount(0);
      } finally {
        await other.context.close();
      }
    }
  });
}
