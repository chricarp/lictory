import { test, expect } from "@playwright/test";
import { seedAgent, seedMachine } from "../helpers/factory";
import { seedPlan, seedUsage } from "../helpers/model-settings";
import { seedWorkspace, signIn, newPerson } from "../helpers/seed";

test("usage is read by tool, model and time, and a price nobody knows is not zero", async ({
  page,
  browser,
}) => {
  const w = await seedWorkspace({
    name: "Books",
    key: "BK",
    users: ["Ada", "Ben"],
  });
  const smith = await seedAgent(w, "Smith");
  const scout = await seedAgent(w, "Scout", { harness: "codex" });
  await seedUsage(w, [
    { id: smith.id, model: "claude-opus-5-6", plan: true },
    { id: scout.id, model: "gpt-6.3-astra" },
  ]);
  await signIn(page, w.owner.email);
  await page.goto("/" + w.slug);
  await page.getByRole("link", { name: "Usage", exact: true }).click();
  await expect(page).toHaveURL(new RegExp("/" + w.slug + "/usage$"));
  await expect(page.getByRole("heading", { name: "Usage" })).toBeVisible();

  const overview = page.getByRole("region", { name: "Overview" });
  await expect(overview.getByRole("listitem")).toContainText([
    /Claude Code/,
    /Codex/,
    /Lictory/,
  ]);
  await expect(
    page.getByRole("list", { name: "Cost by access" }),
  ).toContainText("Coding plans");
  // The chart's figures for who cannot see it: a row for every day.
  await expect(
    page.getByRole("table", { name: "Cost by day" }).getByRole("row"),
  ).toHaveCount(31);
  await page.locator("[data-usage-plot]").hover();
  await expect(page.locator("[data-usage-plot]")).toContainText("Total");

  const unknown = page.getByRole("row", { name: /studio-fast/ });
  await expect(unknown).toContainText("Unpriced");
  await expect(unknown).not.toContainText("$0");
  await page.getByRole("button", { name: "claude-opus-5-6" }).click();
  const dialog = page.getByRole("dialog", { name: "claude-opus-5-6" });
  await expect(dialog).toContainText("Cache savings");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);

  const breakdown = page.getByRole("radiogroup", {
    name: "Break usage down by",
  });
  for (const [by, row] of [
    ["Purpose", /Reviews and proposals/],
    ["Task", /Not part of a task/],
    ["Person", /No person recorded/],
    ["Agent", /Smith/],
    ["Project", /Books/],
    ["Day", /Codex/],
  ] as const) {
    await breakdown.getByText(by, { exact: true }).click();
    await expect(
      page.getByRole("main").getByRole("row", { name: row }).last(),
    ).toBeVisible();
  }

  // The choices are in the address and survive a reload.
  await page.getByText("24 hours", { exact: true }).click();
  await page.getByText("Tokens", { exact: true }).first().click();
  await expect(page).toHaveURL(/period=24h/);
  await expect(page).toHaveURL(/metric=tokens/);
  await page.reload();
  await expect(
    page.getByRole("table", { name: "Tokens by hour" }).getByRole("row"),
  ).toHaveCount(25);

  // Nobody else's use is shown to a member, and nothing can be limited.
  const member = await newPerson(browser);
  await signIn(member.page, w.users[1]!.email);
  await member.page.goto("/" + w.slug + "/usage");
  await expect(member.page.getByText("No usage in this period")).toBeVisible();
  await member.context.close();
});

test("coding plans show their own limits, and accounts only to who manages them", async ({
  page,
  browser,
}) => {
  const w = await seedWorkspace({
    name: "Books",
    key: "BK",
    users: ["Ada", "Ben"],
  });
  await signIn(page, w.owner.email);
  await page.goto("/" + w.slug + "/usage?metric=limits");
  await expect(page.getByText("No coding plans")).toBeVisible();

  const machine = await seedMachine(w, "Studio");
  const inHours = (hours: number) =>
    new Date(Date.now() + hours * 3_600_000).toISOString();
  await seedPlan(w, machine.id, {
    name: "Team plan",
    tool: "codex",
    account: "team@example.test",
    windows: [
      {
        kind: "session",
        model: null,
        minutes: 300,
        usedPercent: 94,
        resetsAt: inHours(2),
      },
      {
        kind: "weekly",
        model: null,
        minutes: 10_080,
        usedPercent: 31,
        resetsAt: inHours(-1),
      },
    ],
  });
  await seedPlan(w, machine.id, {
    name: "Copilot",
    tool: "copilot",
    personal: true,
    account: "team",
    windows: null,
  });
  await page.getByRole("button", { name: "Refresh usage" }).click();
  const plan = page.getByRole("region", { name: "Team plan" });
  await expect(plan).toContainText("team@example.test");
  await expect(plan.getByRole("listitem")).toContainText([
    /Session.*94% used.*Resets in 2 hours/,
    /Weekly.*Reset/,
  ]);
  await expect(page.getByRole("region", { name: "Copilot" })).toContainText(
    "does not say how much",
  );

  const member = await newPerson(browser);
  await signIn(member.page, w.users[1]!.email);
  await member.page.goto("/" + w.slug + "/usage?metric=limits");
  await expect(
    member.page.getByRole("region", { name: "Team plan" }),
  ).toContainText("94% used");
  await expect(member.page.getByText("team@example.test")).toHaveCount(0);
  await expect(
    member.page.getByRole("region", { name: "Copilot" }),
  ).toHaveCount(0);
  await member.context.close();
});
