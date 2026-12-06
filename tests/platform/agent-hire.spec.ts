import { test, expect } from "@playwright/test";
import { seedWorkspace, signIn } from "../helpers/seed";

// Hiring an agent from a role (docs/internals/agents-at-work.md#roles-you-can-hire):
// the role prefills the form, the person adjusts it, and the agent, its
// first steering and its responsibility are created together. The agent
// is then listed beside the organization's people.

test("a person hires an issue triager from its role and adjusts it first", async ({
  page,
}) => {
  const seeded = await seedWorkspace({
    name: "Hiring",
    key: "HIR",
    users: ["Ada"],
  });
  await signIn(page, seeded.owner.email);

  await page.goto(`/${seeded.slug}/factory/agents`);
  await page.getByRole("button", { name: "New agent" }).first().click();
  const dialog = page.getByRole("dialog", { name: "New agent" });
  await dialog.getByRole("button", { name: /^Issue triager/ }).click();

  // The role filled the form; everything stays editable.
  await expect(dialog.getByLabel("Name", { exact: true })).toHaveValue("Sift");
  await expect(dialog.getByLabel(/^Role/)).toHaveValue("Issue triager");
  await expect(dialog.getByLabel(/^Steering/)).toHaveValue(/duplicates/);
  const responsibilities = dialog.getByRole("group", {
    name: "Responsibilities",
  });
  await expect(responsibilities.getByText("Triage new issues")).toBeVisible();
  await expect(
    responsibilities.getByText("When an issue is opened in any repository"),
  ).toBeVisible();

  await dialog.getByLabel("Name", { exact: true }).fill("Sorter");
  await expect(dialog.getByLabel("Handle", { exact: true })).toHaveValue(
    "sorter",
  );
  await responsibilities
    .getByRole("button", { name: "Edit Triage new issues" })
    .click();
  await responsibilities
    .getByLabel("Name", { exact: true })
    .fill("Triage refund issues");
  await dialog.getByRole("button", { name: "Create agent" }).click();

  // It opens on its page with the role, steering version 1 and the
  // responsibility, set by the person who hired it.
  await expect(page).toHaveURL(/\/factory\/agents\/[0-9a-f-]+$/);
  await expect(page.getByRole("heading", { name: "Sorter" })).toBeVisible();
  const about = page.getByRole("region", { name: "About" });
  await expect(about.getByText("Issue triager")).toBeVisible();
  const steering = page.getByRole("region", { name: "Steering" });
  await expect(steering.getByText(/^Version 1 ·/)).toBeVisible();
  await expect(steering.getByText(/Look for duplicates/)).toBeVisible();
  const duties = page.getByRole("region", { name: "Responsibilities" });
  await expect(duties.getByText("Triage refund issues")).toBeVisible();
  await expect(duties.getByText(/When an issue is opened/)).toBeVisible();

  // The organization's people list it beside its members.
  await page.goto(`/${seeded.slug}/settings/members`);
  const agents = page.getByRole("region", { name: "Agents" });
  await expect(agents.getByRole("link", { name: "Sorter" })).toBeVisible();
  await expect(agents.getByText("Issue triager")).toBeVisible();
  await expect(agents.getByText("Idle")).toBeVisible();
});

test("a role that needs a connector says so on the new agent's page", async ({
  page,
}) => {
  const seeded = await seedWorkspace({
    name: "Analysts",
    key: "ANA",
    users: ["Ada"],
  });
  await signIn(page, seeded.owner.email);

  await page.goto(`/${seeded.slug}/factory/agents?new=1`);
  const dialog = page.getByRole("dialog", { name: "New agent" });
  await dialog.getByRole("button", { name: /^Analyst/ }).click();
  await expect(
    dialog.getByText(/needs a connector to product analytics/),
  ).toBeVisible();
  // Unticked, the morning report is not created.
  await dialog
    .getByRole("checkbox", { name: "Morning analytics report" })
    .click();
  await dialog.getByRole("button", { name: "Create agent" }).click();

  await expect(page).toHaveURL(/\?hired=analyst$/);
  const next = page.getByRole("region", { name: "Next step" });
  await expect(
    next.getByRole("link", {
      name: /Add a connector in Organization settings/,
    }),
  ).toBeVisible();
  await expect(
    page
      .getByRole("region", { name: "Responsibilities" })
      .getByText("Morning analytics report"),
  ).toHaveCount(0);
  await next.getByRole("button", { name: "Dismiss" }).click();
  await expect(next).toBeHidden();
});
