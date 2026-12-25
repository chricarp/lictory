import { test, expect } from "@playwright/test";
import { sha } from "@lictory/core/factory/machines/machines.test-helper";
import { seedWorkspace, signIn } from "../helpers/seed";
import { machineFor } from "../helpers/machine";

test("A machine and a model can carry Daylight from Home to an approved change", async ({
  page,
}) => {
  test.setTimeout(150000);
  const w = await seedWorkspace({
    name: "Northwind",
    key: "NW",
    users: ["Ada"],
    parts: { work: false, factory: true },
  });
  const root = "/" + w.slug;
  const take = await machineFor(w, true);
  await signIn(page, w.owner.email);
  await page.goto(root);
  const create = page.getByRole("button", {
    name: "Try it on a sample project",
  });
  await expect(create).toBeVisible();
  await create.click();
  const sample = page.getByRole("region", { name: "Daylight sample project" });
  const start = sample.getByRole("button", {
    name: "Start Fix the failing test",
  });
  await expect(start).toBeEnabled();
  await start.click();
  await expect(page).toHaveURL(/items\/try-1/i);
  const a = await take();
  const head = sha(2),
    base = sha(1);
  await a.message(
    "At 06:28 and 19:12 the walk planner shows 13h 44m instead of 12h 44m. I’ll count only whole hours.",
  );
  await a.keep(base, head);
  await a.change({
    base,
    head,
    truncated: false,
    files: [
      {
        path: "daylight.js",
        status: "modified",
        patch:
          "@@ -11,1 +11,1 @@\n-  const hours = Math.round(total / 60);\n+  const hours = Math.floor(total / 60);",
        additions: 1,
        deletions: 1,
      },
    ],
    patch: null,
  });
  await page.getByRole("tab", { name: /Changes/ }).click();
  await expect(page.getByText("Latest checkpoint")).toBeVisible();
  await a.handOver(
    "Daylight.png",
    Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
      "base64",
    ),
  );
  await a.end("Both tests pass.", {
    headSha: head,
    pushed: {
      branch: a.given.repository.branch,
      headSha: head,
      files: ["daylight.js"],
    },
    publication: "updated",
    machineCheck: { head, passed: true },
  });
  const approve = page.getByRole("button", { name: "Approve and merge" });
  await expect(approve).toBeEnabled({ timeout: 30000 });
  await expect(
    page.getByRole("img", { name: "Daylight.png" }),
  ).toHaveJSProperty("naturalWidth", 1);
  await page.goto(root + "/inbox");
  const waiting = page
    .getByRole("link", { name: /Review requested.*Fix the failing test/i })
    .first();
  await expect(waiting).toBeVisible();
  await waiting.click();
  await expect(approve).toBeEnabled();
  await page
    .getByRole("textbox", { name: "What should change?" })
    .fill("Cover the partial hour in a test too.");
  await page.getByRole("button", { name: "Send back", exact: true }).click();
  const revision = await take();
  expect(revision.given.repository.resumeSha).toBe(head);
  const updated = sha(3);
  await revision.keep(base, updated);
  await revision.change({
    base,
    head: updated,
    truncated: false,
    files: [
      {
        path: "daylight.js",
        status: "modified",
        patch:
          "@@ -11,1 +11,1 @@\n-  const hours = Math.round(total / 60);\n+  const hours = Math.floor(total / 60);",
        additions: 1,
        deletions: 1,
      },
      {
        path: "daylight.test.js",
        status: "modified",
        patch: '@@ -9,0 +10,1 @@\n+  assert.equal(format(59), "0h 59m");',
        additions: 1,
        deletions: 0,
      },
    ],
    patch: null,
  });
  await page.getByRole("tab", { name: /Changes/ }).click();
  await expect(page.getByText("Waiting for the revised change.")).toBeVisible();
  await expect(approve).toHaveCount(0);
  await revision.end("The new test passes.", {
    headSha: updated,
    pushed: {
      branch: revision.given.repository.branch,
      headSha: updated,
      files: ["daylight.js", "daylight.test.js"],
    },
    publication: "updated",
    machineCheck: { head: updated, passed: true },
  });
  await page.getByRole("tab", { name: /Changes/ }).click();
  await expect(
    page
      .getByRole("region", { name: "Files changed" })
      .getByRole("group", { name: "Diff of daylight.test.js" }),
  ).toBeVisible({ timeout: 30000 });
  await approve.click();
  await expect(page.getByText(/Merged into/).first()).toBeVisible({
    timeout: 30000,
  });
  await page.goto(root);
  await expect(sample.getByRole("button", { name: /Start Add/ })).toBeEnabled();
  await sample.getByRole("button", { name: "Remove sample" }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Remove sample" })
    .click();
  await expect(create).toBeVisible();
});
