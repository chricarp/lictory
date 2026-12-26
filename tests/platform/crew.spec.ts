import { test, expect } from "@playwright/test";
import { crewStory } from "../helpers/crew";
import { newPerson, signIn } from "../helpers/seed";
import { fillMarkdown } from "../helpers/editor";

test("the crew shares one task, with separate conversations, controls and saved changes", async ({
  page,
  browser,
}) => {
  const w = await crewStory();
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page, w.owner.email);
  await page.goto(w.itemPath(1));
  const rail = page.getByRole("complementary", { name: "Crew" });
  await expect(rail).toContainText("5 agents · 2 working");
  await expect(
    page.getByRole("button", { name: "Stop all", exact: true }),
  ).toBeVisible();
  await expect(page.getByText(/Cache hits take 38 ms/)).toBeVisible();
  await page.getByRole("button", { name: /Handed to Builder/ }).click();
  await expect(page.getByText(/index keeps/)).toBeVisible();
  await expect(page.getByText(/Cache hits take 38 ms/)).toHaveCount(0);
  const input = await fillMarkdown(
    page,
    "Message Builder",
    "Include names with accents.",
  );
  await input.press("Enter");
  const log = page.getByRole("list", { name: "Session transcript" });
  await expect(log).toContainText("Include names with accents.");
  await rail.locator('[data-member="builder"]').press("ArrowDown");
  await expect(page.getByText(/Messages to Explorer go through/)).toBeVisible();
  await expect(page.getByRole("textbox", { name: /Message/ })).toHaveCount(0);
  await rail.locator('[data-member="lead"]').click();
  await expect(
    page.getByLabel("Message Forge", { exact: true }).first(),
  ).toBeVisible();
  await expect(log).not.toContainText("Include names with accents.");
  await rail.getByRole("button", { name: "Stop Builder", exact: true }).click();
  await rail.locator('[data-member="builder"]').click();
  await expect(log).toContainText("asked Builder to stop");
  const other = await newPerson(browser);
  try {
    await signIn(other.page, w.users[1]!.email);
    await other.page.setViewportSize({ width: 1440, height: 900 });
    await other.page.goto(w.itemPath(1));
    await other.page.getByRole("button", { name: /Handed to Builder/ }).click();
    await expect(other.page.getByText(/index keeps/)).toBeVisible();
    await expect(other.page.getByRole("button", { name: /^Stop/ })).toHaveCount(
      0,
    );
    await expect(
      other.page.getByRole("textbox", { name: /Message Builder/ }),
    ).toHaveCount(0);
    await other.page.getByRole("tab", { name: "Changes" }).click();
    await other.page.getByRole("button", { name: /Tester.*passed/ }).click();
    await expect(other.page.getByText(/cache.get\(query\)/)).toBeVisible();
    await expect(
      other.page.getByRole("button", { name: "Use this one" }),
    ).toHaveCount(0);
  } finally {
    await other.context.close();
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: /5 agents/ }).click();
  await page.getByRole("dialog").locator('[data-member="reviewer"]').click();
  await expect(page.getByText(/Two products/)).toBeVisible();
  await w.ask();
  const question = page.locator("[data-approval-request]").first();
  await expect(question).toContainText("Reviewer");
  await expect(question).toContainText("Should tied products");
  await w.finish();
  await page.getByRole("tab", { name: "Changes" }).click();
  await expect(page.getByText(/The lead chose/)).toContainText(
    "first searches faster",
  );
  // The lead took Builder's: that one is the task's change.
  await expect(
    page.getByRole("button", { name: /Builder.*In this task/ }),
  ).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: /Reviewer.*passed/ }).click();
  await expect(page.getByText(/rank\(matches/)).toBeVisible();
  await expect(page.getByText(/It is not in this task’s change/)).toBeVisible();
  await expect(page.getByText("Price unknown").first()).toBeVisible();
  await page.getByRole("button", { name: "Use this one" }).click();
  await page.getByRole("button", { name: "Ask the lead" }).click();
  await expect(page.getByRole("tab", { name: "Activity" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(page.getByText(/Use Reviewer, saved at/).first()).toBeVisible();
  await page.getByRole("button", { name: /View earlier crew/ }).click();
  await page.getByRole("button", { name: /Handed to Builder/ }).click();
  await expect(page.getByText(/index keeps/)).toBeVisible();
  await expect(page.getByLabel("Message Builder", { exact: true })).toHaveCount(
    0,
  );
  await page.getByRole("button", { name: "Back to current session" }).click();
  await expect(page.getByText(/Use Reviewer, saved at/).first()).toBeVisible();
  // A choice is not final.
  await page.getByRole("tab", { name: "Changes" }).click();
  await expect(
    page.getByRole("button", { name: /Reviewer.*In this task/ }),
  ).toBeVisible();
  await page.getByRole("button", { name: /Builder.*passed/ }).click();
  await expect(
    page.getByRole("button", { name: "Use this one" }),
  ).toBeVisible();
});

test("the task composer adds an agent and a connected model without sending the mentions", async ({
  page,
}) => {
  const w = await crewStory();
  await signIn(page, w.owner.email);
  await page.goto("/" + w.slug);
  const form = page.locator("[data-task-composer]");
  const field = form.getByRole("textbox");
  const crew = page.getByRole("listbox", { name: "Add to crew" });
  await form.getByRole("button", { name: /^How:/ }).click();
  await page.getByRole("button", { name: /Several try/ }).click();
  await expect(form.getByText(/at least one other/)).toBeVisible();
  await field.click();
  await expect(form.locator("[data-markdown-editor]")).toBeFocused();
  await field.pressSequentially("Check ranking. @rev");
  await expect(crew.getByRole("option", { name: /Reviewer/ })).toBeVisible();
  await field.press("Enter");
  await expect(field).toHaveText(/^Check ranking\.\s*$/);
  await expect(form.getByText("Reviewer", { exact: true })).toBeVisible();
  await field.pressSequentially("@studio");
  await crew
    .getByRole("option", { name: /Studio Fast/ })
    .first()
    .click();
  await expect(field).toHaveText(/^Check ranking\.\s*$/);
  await field.pressSequentially("@personal");
  await crew.getByRole("option", { name: /Personal plan/ }).click();
  const model = page.getByRole("dialog", { name: /Choose a model/ });
  await model.getByLabel("Model", { exact: true }).fill("plan-fast");
  await model.getByRole("button", { name: "Add to crew" }).click();
  await expect(field).toHaveText(/^Check ranking\.\s*$/);
  const started = page.waitForRequest(/\/startTask$/);
  await form.getByRole("button", { name: "Start", exact: true }).click();
  expect((await started).postDataJSON()).toMatchObject({
    way: "compare",
    prompt: "Check ranking.",
    crew: [
      expect.any(String),
      expect.objectContaining({ model: "studio-fast" }),
      expect.objectContaining({ model: "plan-fast", codingTool: "codex" }),
    ],
  });
  await expect(page).toHaveURL(/SHOP-2/);
  await page.goto("/" + w.slug);
  await expect(
    form.getByRole("button", { name: /^How: Several try/ }),
  ).toBeVisible();
  await expect(form.getByText(/Studio Fast · /)).toBeVisible();
});

test("the workspace opens in the item and in a tab of its own", async ({
  page,
}) => {
  const w = await crewStory();
  await signIn(page, w.owner.email);
  await page.route(/\/sessionWorkspace$/, (r) =>
    r.fulfill({ json: { available: true, reason: null, keepOpen: false } }),
  );
  await page
    .context()
    .route(/\/_workspace\/[\w-]+\/$/, (r) =>
      r.fulfill({ contentType: "text/html", body: "<p>Repository</p>" }),
    );
  await page.route(/\/keepSessionWorkspaceOpen$/, (r) =>
    r.fulfill({ json: { keepOpen: true } }),
  );
  await page.goto(w.itemPath(1));
  await page.getByRole("tab", { name: "Workspace" }).click();
  const frame = page.locator('iframe[title="Live workspace"]');
  await expect(frame.contentFrame().getByText("Repository")).toBeVisible();
  await page.getByRole("button", { name: "Keep open for an hour" }).click();
  await expect(
    page.getByRole("button", { name: "Close when the agent finishes" }),
  ).toBeVisible();
  const popup = page.waitForEvent("popup");
  await page.getByRole("link", { name: "Open in its own tab" }).click();
  const tab = await popup;
  await expect(tab).toHaveURL(/\/_workspace\/[\w-]+\/$/);
  await expect(tab.getByText("Repository")).toBeVisible();
  await tab.close();
});

test("a member of the project talks to the agent, and an administrator gives them terminal access", async ({
  page,
  browser,
}) => {
  const w = await crewStory();
  const [ada, grace] = w.users;
  await w.command({
    type: "setProjectMember",
    projectId: w.projectId,
    userId: grace!.id,
    role: "member",
  });
  await signIn(page, ada!.email);
  await page.goto(w.projectPath("/settings/members"));
  const own = page.getByRole("switch", {
    name: `Terminal access of ${ada!.name}`,
  });
  await expect(own).toBeChecked();
  await own.focus();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Shift+Tab");
  await expect(own).toBeFocused();
  await expect(
    page.getByText("Organization admins always have terminal access."),
  ).toBeVisible();
  await own.press("Space");
  await expect(own).toBeChecked();
  const access = page.getByRole("switch", {
    name: `Terminal access of ${grace!.name}`,
  });
  await expect(access).not.toBeChecked();
  await access.click();
  await expect(access).toBeChecked();

  const other = await newPerson(browser);
  try {
    await signIn(other.page, grace!.email);
    await other.page.goto(w.projectPath("/settings/members"));
    const seen = other.page.getByRole("switch", {
      name: `Terminal access of ${grace!.name}`,
    });
    await expect(seen).toBeChecked();
    await expect(seen).toBeDisabled();
    await other.page.goto(w.itemPath(1));
    const input = await fillMarkdown(
      other.page,
      "Message Forge",
      "Keep the old order for ties.",
    );
    await input.press("Enter");
    await expect(
      other.page.getByRole("list", { name: "Session transcript" }),
    ).toContainText("Keep the old order for ties.");
  } finally {
    await other.context.close();
  }
  await access.click();
  await expect(access).not.toBeChecked();
  await page.reload();
  await expect(access).not.toBeChecked();
});

test("a machine that is too old says so in the workspace's place", async ({
  page,
}) => {
  const w = await crewStory();
  await signIn(page, w.owner.email);
  const reason = "Update this machine to open the workspace.";
  await page.route(/\/sessionWorkspace$/, (r) =>
    r.fulfill({ json: { available: false, reason, keepOpen: false } }),
  );
  await page.goto(w.itemPath(1) + "?tab=workspace");
  await expect(page.getByText(reason)).toBeVisible();
  await expect(page.locator("iframe")).toHaveCount(0);
});

test("the owner orders a default crew, and a new task starts with that order", async ({
  page,
}) => {
  const w = await crewStory();
  await signIn(page, w.owner.email);
  await page.goto("/" + w.slug + "/factory/agents/" + w.forge.id);
  await page.getByRole("button", { name: "Edit crew" }).click();
  const edit = page.getByRole("dialog", { name: /Forge’s crew/ });
  for (const name of ["Tester", "Reviewer"]) {
    await edit.getByRole("button", { name: "Add to crew" }).click();
    await page.getByRole("option", { name: new RegExp(name) }).click();
  }
  await edit.getByRole("button", { name: "Move member 2 up" }).click();
  await edit.getByRole("button", { name: "Save crew" }).click();
  await expect(edit).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Crew" })).toContainText(
    /Reviewer.*Tester/,
  );
  await page
    .getByRole("button", { name: "New task", exact: true })
    .first()
    .click();
  const task = page.getByRole("dialog", { name: "New task" });
  await task.getByLabel("Agent", { exact: true }).click();
  await page.getByRole("option", { name: /Forge/ }).click();
  await expect(
    task.getByRole("button", { name: "How: With its crew" }),
  ).toBeVisible();
  await expect(task).toContainText(/Reviewer.*Tester/);
});
