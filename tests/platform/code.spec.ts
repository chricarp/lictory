import { test, expect } from "@playwright/test";
import {
  FAKE_GITHUB_SITE,
  FAKE_GITHUB_TOKEN,
} from "../../scripts/e2e-fakes/code-hosts";
import { clientAddress } from "../helpers/client-address";
import { newPerson, seedItem, seedWorkspace, signIn } from "../helpers/seed";

// The Code module end to end (docs/internals/code-hosts.md), against the
// browser suite's stand-in for GitHub Enterprise Server
// (scripts/e2e-fakes/code-hosts.ts, through the real GitHub adapter): an
// administrator connects the host and gets the webhook secret once, links a
// repository to the project, a pull request naming PAY-1 is opened on the
// host and its webhook makes it appear on the item, its checks go green, and
// an engineer merges it from Lictory for the head they saw.

test.beforeEach(async ({ context }) => {
  await context.setExtraHTTPHeaders({ "x-forwarded-for": clientAddress() });
});

// The people working on GitHub (the fake's own side).
const github = async (path: string, body?: unknown) => {
  const response = await fetch(`${process.env.E2E_FAKE_GITHUB_URL}${path}`, {
    method: body === undefined ? "GET" : "POST",
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  expect(response.ok, await response.clone().text()).toBeTruthy();
  return response.status === 204 ? null : ((await response.json()) as unknown);
};

test("@smoke a pull request naming an item shows on it, goes green and is merged from Lictory", async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const seeded = await seedWorkspace({
    name: "Code loop",
    key: "PAY",
    users: ["Ada Owner", "Ben Engineer"],
    disciplines: { 1: "Engineering" },
  });
  await seedItem(seeded, { type: "Task", title: "Refunds over the API" });
  const repository = `acme/pay-${crypto.randomUUID().slice(0, 8)}`;
  await github("/__fake/repos", { fullName: repository });

  const ada = await newPerson(browser);
  const ben = await newPerson(browser);
  try {
    await signIn(ada.page, seeded.owner.email);
    await signIn(ben.page, seeded.users[1]!.email);

    // An administrator connects GitHub with a fine-grained token.
    await ada.page.goto(`/${seeded.slug}/settings/code`);
    await ada.page.getByRole("button", { name: "Connect a host" }).click();
    await ada.page.getByRole("radio", { name: "Fine-grained token" }).click();
    await ada.page.getByLabel("Host address").fill(FAKE_GITHUB_SITE);
    // A refused token is explained; another host starts a fresh form.
    await ada.page
      .getByLabel("Token", { exact: true })
      .fill("github_pat_wrong");
    await ada.page.getByRole("button", { name: "Verify and connect" }).click();
    const refused = ada.page.getByText("GitHub rejected this token");
    await expect(refused).toBeVisible();
    // The token field itself is marked and points at the explanation.
    const token = ada.page.getByLabel("Token", { exact: true });
    await expect(token).toHaveAttribute("aria-invalid", "true");
    await expect(token).toHaveAccessibleDescription(
      /GitHub rejected this token/,
    );
    await ada.page.getByRole("radio", { name: "GitLab" }).click();
    await expect(ada.page.getByLabel("Host address")).toHaveValue("");
    await expect(refused).toBeHidden();
    await ada.page.getByRole("radio", { name: "GitHub", exact: true }).click();
    await ada.page.getByRole("radio", { name: "Fine-grained token" }).click();
    await ada.page.getByLabel("Host address").fill(FAKE_GITHUB_SITE);
    await ada.page.getByLabel("Token", { exact: true }).fill(FAKE_GITHUB_TOKEN);
    await ada.page.getByRole("button", { name: "Verify and connect" }).click();
    // The webhook secret is shown once, to paste into the host.
    await expect(
      ada.page.getByText("the secret is shown only once"),
    ).toBeVisible();
    const details = ada.page.locator("code");
    const webhookUrl = (await details.nth(0).textContent())!;
    const secret = (await details.nth(1).textContent())!;
    expect(webhookUrl).toMatch(/\/api\/code\/webhooks\/[0-9a-f-]{36}$/);
    expect(secret).toMatch(/^[0-9a-f]{64}$/);
    // Next to them, the host's webhook settings as one block, event by
    // event, instead of ten events picked out of a sentence.
    const settings = ada.page.getByRole("group", {
      name: "GitHub webhook settings",
    });
    await expect(settings).toContainText("application/json");
    await expect(settings).toContainText("  Pull request review threads");
    await github("/__fake/hooks", { url: webhookUrl, secret });
    await expect(ada.page.getByText("as @lictory-bot")).toBeVisible();

    // The project administrator links the repository to the project.
    await ada.page.getByRole("button", { name: "Link a repository" }).click();
    await ada.page.getByLabel("Find a repository").fill(repository);
    await ada.page.getByRole("button", { name: "Search", exact: true }).click();
    await ada.page.getByRole("radio", { name: repository }).check();
    await ada.page.getByRole("button", { name: "Link to project" }).click();
    await expect(
      ada.page.getByRole("link", { name: repository }),
    ).toBeVisible();

    // Someone opens a pull request on GitHub naming PAY-1.
    await github(`/__fake/repos/${repository}/pulls`, {
      head: "pay-1-refunds",
      title: "PAY-1: refunds over the API",
      body: "Reuses the original transaction id.",
    });
    await github(`/__fake/repos/${repository}/pulls/1/checks`, {
      name: "ci",
      state: "pending",
    });

    // The engineer sees it on the item, live, with its checks running.
    await ben.page.goto(`${seeded.itemPath(1)}?tab=changes`);
    const change = ben.page.locator("[data-pull-request-header]");
    await expect(
      change.getByRole("heading", { name: "Pull request #1" }),
    ).toBeVisible({ timeout: 30_000 });
    await expect(change.getByText("pay-1-refunds")).toBeVisible();
    const box = ben.page.locator("[data-merge-box]");
    await expect(box.getByText(/^Checks are (still )?running/)).toBeVisible();

    // CI finishes on the host; the item follows without a reload.
    await github(`/__fake/repos/${repository}/pulls/1/checks`, {
      name: "ci",
      state: "success",
    });
    await expect(box.getByText("Checks passed.")).toBeVisible({
      timeout: 30_000,
    });
    // Its files are read from the host.
    await expect(
      ben.page.getByRole("button", { name: /src\/refunds\.ts \+3 −1/ }).first(),
    ).toBeVisible();

    // The pull request's address leads to the item it is about, where the
    // engineer merges it for the head they see.
    await ben.page.goto(`/${seeded.slug}/code`);
    const files = ben.page.waitForResponse("**/getCodePullRequestFiles");
    await ben.page
      .getByRole("link", { name: /PAY-1: refunds over the API/ })
      .first()
      .click();
    await expect(ben.page).toHaveURL(/\/items\/PAY-1\?tab=changes&change=/i);
    await expect(ben.page.getByText("Ready to merge")).toBeVisible();
    // Nothing blocks it, but nobody reviewed it: the summary says so.
    await expect(
      ben.page.getByText(
        "Nothing blocks merging into main, but nobody approved it.",
      ),
    ).toBeVisible();
    // Each check links to its run on the host.
    await expect(
      ben.page
        .locator("[data-merge-box]")
        .getByRole("link", { name: /^ci \(/ }),
    ).toBeVisible();
    // The engineer reviews the head in Lictory: recorded for that commit,
    // counted by the merge box, and shown on GitHub signed.
    const { headSha } = (await (await files).json()) as { headSha: string };
    expect(headSha).toBeTruthy();
    const review = ben.page.waitForRequest("**/reviewCodePullRequest");
    await box.getByRole("button", { name: "Approve" }).click();
    expect((await review).postDataJSON()).toMatchObject({
      expectedHeadSha: headSha,
    });
    await expect(box.getByText(/^Approved at [0-9a-f]{7}\.$/)).toBeVisible({
      timeout: 30_000,
    });
    await expect(box.getByText("By Ben Engineer.")).toBeVisible();
    await expect(
      ben.page.getByRole("region", { name: "Reviews", exact: true }),
    ).toContainText("Ben Engineer");
    // The backlog row shows the pull request waiting to merge (board cards
    // carry the same chip).
    await ada.page.goto(seeded.projectPath("/backlog"));
    await expect(
      ada.page
        .locator("[data-pull-request-chip]")
        .filter({ hasText: "#1" })
        .first(),
    ).toHaveAttribute("title", "Pull request #1, checks passed, approved");
    await ben.page.getByRole("button", { name: "Merge", exact: true }).click();
    const merge = ben.page.waitForRequest("**/mergeCodePullRequest");
    await ben.page.getByRole("button", { name: /^Merge [0-9a-f]{7}$/ }).click();
    expect((await merge).postDataJSON()).toMatchObject({
      expectedHeadSha: headSha,
    });
    await expect(ben.page.locator("[data-work-state]")).toContainText(
      "Merged",
      { timeout: 30_000 },
    );
    // It names who merged it.
    await expect(
      ben.page.getByRole("region", { name: "Merged" }),
    ).toContainText(/by\s*Ben Engineer/);
    const pulls = (await github(`/__fake/repos/${repository}/pulls`)) as {
      state: string;
    }[];
    expect(pulls[0]?.state).toBe("merged");

    // Back on the item, it reads as merged. A tab one asked for stays open,
    // also when the next change arrives right away.
    await ben.page.goto(`${seeded.itemPath(1)}?tab=overview`);
    await expect(ben.page.locator("[data-work-state]")).toContainText("Merged");

    // A repository without checks: nothing says it works, and a person may
    // still merge, saying so.
    await github(`/__fake/repos/${repository}/pulls`, {
      head: "pay-1-docs",
      title: "PAY-1: document refunds",
      body: "",
    });
    await expect(ben.page.locator("[data-work-state]")).toContainText(
      "Ready for your review",
      { timeout: 30_000 },
    );
    await ben.page.getByRole("button", { name: "Review changes" }).click();
    await expect(box.getByText("No checks ran.")).toBeVisible();
    await expect(box).toHaveAttribute("data-merge-box", "unproven");
    await box.getByRole("button", { name: "Merge without checks" }).click();
    await box.getByRole("button", { name: /^Merge [0-9a-f]{7}$/ }).click();
    await expect(ben.page.getByRole("region", { name: "Merged" })).toBeVisible({
      timeout: 30_000,
    });
  } finally {
    await ada.context.close();
    await ben.context.close();
  }
});
