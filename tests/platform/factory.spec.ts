import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, expect } from "@playwright/test";
import { createAgent } from "@lictory/core/factory/agents";
import {
  authenticateRunner,
  createRunnerRegistration,
  heartbeat,
  registerRunner,
} from "@lictory/core/factory/runners";
import {
  appendRunnerEvents,
  claimSession,
  completeRun,
  startRun,
  startSession,
} from "@lictory/core/factory/sessions";
import { seedWorkspace, signIn, withDb } from "../helpers/seed";
import { fillMarkdown } from "../helpers/editor";

// The Factory end to end: a person registers a real `lictory-runner`
// process (running the scripted test harness), creates an agent, starts a
// session, watches it work live, steers it with a message, answers its
// approval request and sees it complete.

const cli = join(process.cwd(), "apps", "runner", "src", "cli.ts");
let runner: ChildProcess | undefined;
let home: string | undefined;
let output = "";

test.afterEach(async () => {
  const child = runner;
  if (child?.exitCode === null) {
    child.kill("SIGTERM");
    await new Promise((resolve) => child.once("exit", resolve));
  }
  runner = undefined;
  if (home) rmSync(home, { recursive: true, force: true });
  home = undefined;
});

test("a person runs an agent on their own runner, steers it and approves what it asks @smoke", async ({
  page,
  baseURL,
}) => {
  test.slow();
  const seeded = await seedWorkspace({
    name: "Factory",
    key: "FAC",
    users: ["Ada"],
  });
  // Inside the desktop app (its preload's bridge, recorded): an agent
  // waiting on the person raises the dock badge until it is answered.
  await page.addInitScript(() => {
    const badges: number[] = [];
    Object.assign(window, {
      desktopBadges: badges,
      lictoryDesktop: {
        platform: "linux",
        version: "0.0.0-test",
        notify: () => undefined,
        setBadge: (count: number) => badges.push(count),
        setOrganizationName: () => undefined,
        onNavigate: () => () => undefined,
      },
    });
  });
  const badge = () =>
    page.evaluate(
      () =>
        (
          window as typeof window & { desktopBadges: number[] }
        ).desktopBadges.at(-1) ?? 0,
    );
  await signIn(page, seeded.owner.email);

  // Add a runner: the dialog shows a one-time token in the commands.
  await page.goto(`/${seeded.slug}/factory/runners`);
  // The Factory's own tabs (the sidebar has the same destinations).
  const tabs = page.getByRole("navigation", { name: "Factory" });
  await expect(
    tabs.getByRole("link", { name: "Runners", exact: true }),
  ).toHaveAttribute("aria-current", "page");
  await page.getByRole("button", { name: "Add runner" }).first().click();
  const dialog = page.getByRole("dialog", { name: "Add a runner" });
  await dialog.getByRole("button", { name: /Organization runner/ }).click();
  await dialog
    .getByRole("button", { name: "Create registration token" })
    .click();
  const commands = await dialog
    .getByLabel("Install and register commands")
    .textContent();
  const token = /lrt_[\w-]+/.exec(commands ?? "")?.[0];
  expect(token, commands ?? "").toBeTruthy();
  // The one-time token is valid for an hour, and says so.
  await expect(dialog.getByText(/expires in 60 minutes/)).toBeVisible();
  await dialog.getByRole("button", { name: "Done" }).click();

  // Register and start the real runner with the scripted harness.
  home = mkdtempSync(join(tmpdir(), "lictory-runner-e2e-"));
  const env = { ...process.env, LICTORY_RUNNER_HOME: home };
  const registered = spawnSync(
    "bun",
    [
      cli,
      "register",
      "--url",
      baseURL!,
      "--token",
      token!,
      "--name",
      "e2e-runner",
    ],
    { env, encoding: "utf8" },
  );
  expect(registered.status, registered.stderr + registered.stdout).toBe(0);
  runner = spawn("bun", [cli, "start", "--test-harness", "default"], { env });
  runner.stdout?.on("data", (chunk: Buffer) => (output += chunk.toString()));
  runner.stderr?.on("data", (chunk: Buffer) => (output += chunk.toString()));
  await expect(page.getByText("e2e-runner")).toBeVisible();
  await expect(page.getByText("Online", { exact: true })).toBeVisible();
  // Its row opens what the runner reported: machine, version, isolation.
  const runnerRow = page.getByRole("button", {
    name: "e2e-runner",
    exact: true,
  });
  await runnerRow.click();
  await expect(runnerRow).toHaveAttribute("aria-expanded", "true");
  const detail = page.locator("[data-runner-detail]");
  await expect(detail.getByText("Isolation")).toBeVisible();
  await expect(detail.getByText(/in its own git worktree/)).toBeVisible();
  await expect(detail.getByText("No sessions on it yet.")).toBeVisible();
  await runnerRow.click();
  await expect(detail).toBeHidden();

  // Create an agent the person owns.
  await tabs.getByRole("link", { name: "Agents", exact: true }).click();
  await page.getByRole("button", { name: "New agent" }).first().click();
  const agentDialog = page.getByRole("dialog", { name: "New agent" });
  await agentDialog.getByRole("button", { name: "Start from scratch" }).click();
  // A new agent works in Lictory unless the person picks a runner.
  await agentDialog.getByText("On a runner", { exact: true }).click();
  await agentDialog.getByLabel("Name", { exact: true }).fill("Forge");
  await expect(agentDialog.getByLabel("Handle", { exact: true })).toHaveValue(
    "forge",
  );
  await agentDialog.getByRole("button", { name: "Create agent" }).click();
  await expect(agentDialog).toBeHidden();
  // It opens on its page.
  await expect(page.getByRole("heading", { name: "Forge" })).toBeVisible();
  await expect(page.getByText("@forge")).toBeVisible();
  const agentPage = page.url();
  await page.getByRole("link", { name: "Back to agents" }).click();

  // Start a session from the overview.
  await tabs.getByRole("link", { name: "Overview", exact: true }).click();
  await page.getByRole("button", { name: "Start session" }).click();
  const start = page.getByRole("dialog", { name: "Start an agent session" });
  await start
    .getByLabel("What should it do?")
    .fill("Add a changelog for refunds.");
  // No code host is connected: the dialog says, before it starts, that
  // what the agent changes will not be kept.
  await expect(
    start.getByText(
      "No repository: changed files are discarded when the session ends.",
    ),
  ).toBeVisible();
  await start.getByRole("button", { name: "Start session" }).click();
  await expect(page).toHaveURL(/\/factory\/sessions\//);

  // The transcript fills in live: the runner claims it and the agent works.
  const transcript = page.getByRole("list", { name: "Session transcript" });
  await expect(
    transcript.getByText("Add a changelog for refunds."),
  ).toBeVisible();
  await expect(
    transcript.getByText("e2e-runner claimed the session."),
  ).toBeVisible();
  await expect(
    transcript.getByText("Reading the task and the repository."),
  ).toBeVisible();
  await expect(transcript.getByText("$ npm test")).toBeVisible();
  await expect(
    transcript.getByText("Ready for your instructions."),
  ).toBeVisible();

  // Steer it with a message, in the shared rich composer.
  const steer = await fillMarkdown(
    page,
    "Message the agent",
    "Mention the v2 API.",
  );
  await steer.press("Enter");
  await expect(
    transcript.getByText("Got it: Mention the v2 API."),
  ).toBeVisible();

  // It asks for an approval; the session waits on the person.
  await expect(
    page.locator("[data-page-header]").getByText("Waiting on you"),
  ).toBeVisible();
  const session = page.url();
  // The sidebar counts it, and Home lists the question with everything else
  // waiting on me; it opens the session, where it is answered.
  await expect(
    page
      .getByRole("navigation", { name: "Workspace", exact: true })
      .getByRole("link", { name: "Factory", exact: true }),
  ).toHaveAccessibleDescription(/1 waiting on you, from an agent/);
  await expect.poll(badge).toBe(1);
  await page.goto(`/${seeded.slug}`);
  const asks = page.getByRole("region", { name: "Waiting on you" });
  await expect(asks).toBeVisible();
  // The session is listed once: it waits on me, so it is not also "at work".
  await expect(
    page.getByRole("region", { name: /^Agents (at work|waiting)/ }),
  ).toBeHidden();
  // A request is reviewed with its context before it can be approved.
  await expect(asks.getByText(/Run the database migration/)).toBeVisible();
  // The row names the exact action, not only the agent's title for it.
  await expect(asks.getByText("$ bun run db:migrate")).toBeVisible();
  await expect(asks.getByRole("button", { name: "Approve" })).toHaveCount(0);
  await asks.getByRole("button", { name: "Review" }).click();
  await expect(asks.getByRole("button", { name: "Approve" })).toBeVisible();
  // No repository: before approving a command, it says the work is
  // thrown away and what the command changes elsewhere stays changed.
  await expect(
    asks.getByText(/Changes elsewhere, such as a database, stay/),
  ).toBeVisible();
  await asks
    .getByRole("link", { name: "Add a changelog for refunds." })
    .click();
  await expect(page).toHaveURL(session);
  // The request waits above the composer, with its context.
  await page
    .getByRole("region", { name: "Waiting on you" })
    .getByRole("button", { name: "Approve" })
    .click();
  await expect(
    transcript.getByText(/approved “Run the database migration”/),
  ).toBeVisible();
  await expect(
    transcript.getByText("Approved: Run the database migration."),
  ).toBeVisible();
  await expect.poll(badge).toBe(0);

  // It completes with its summary; nothing is left to steer. With no
  // repository the file it wrote was discarded, so the outcome reads as
  // work not kept, and the summary as the agent's report.
  await expect(
    page
      .locator("[data-page-header]")
      .getByText("Work not kept", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("The agent reports it is done, but its work was not kept"),
  ).toBeVisible();
  await expect(
    page.getByText(/the file it changed was discarded/),
  ).toBeVisible();
  await expect(
    page.getByText("Added CHANGES.md describing refunds over the API.").first(),
  ).toBeVisible();
  await expect(page.getByText("CHANGES.md").first()).toBeVisible();
  // What the run used, as the harness reported it.
  await expect(
    page.getByText("41K tokens · 12 turns · $0.42", { exact: true }),
  ).toBeVisible();
  await expect(page.getByLabel("Message the agent")).toBeHidden();
  // Not a dead end: the same task starts again, with a repository to pick.
  await page
    .getByRole("button", { name: "Start again with a repository…" })
    .click();
  const again = page.getByRole("dialog", { name: "Start an agent session" });
  await expect(again.getByLabel("What should it do?")).toHaveValue(
    "Add a changelog for refunds.",
  );
  await again.getByRole("button", { name: "Cancel" }).click();
  await expect(again).toBeHidden();

  // The overview shows it among recent sessions, and so does the Sessions
  // list, narrowed by where sessions stand. (The workspace announcer's live
  // region also says "Forge finished …", so the session is found as a link.)
  await page.getByRole("link", { name: "Back to the Factory" }).click();
  await expect(
    page.getByRole("link", { name: "Add a changelog for refunds." }),
  ).toBeVisible();
  await tabs.getByRole("link", { name: "Sessions", exact: true }).click();
  await expect(page).toHaveURL(/\/factory\/sessions$/);
  await page.getByRole("radio", { name: "Completed" }).click();
  await expect(
    page.getByRole("link", { name: "Add a changelog for refunds." }),
  ).toBeVisible();
  // Every row says who ran it, who started it and for how long.
  const row = page
    .locator("[data-list-row]")
    .filter({ hasText: "Add a changelog for refunds." });
  await expect(row.getByText(/^ran \d+(s|m)/)).toBeVisible();
  await expect(row.getByText(/^Started /).last()).toBeVisible();
  // The filter is in the address, so Back from the session returns to it.
  await expect(page).toHaveURL(/\/factory\/sessions\?status=completed$/);
  await page
    .getByRole("link", { name: "Add a changelog for refunds." })
    .click();
  await expect(page).toHaveURL(/\/factory\/sessions\/[^/?]+$/);
  await page.goBack();
  await expect(page.getByRole("radio", { name: "Completed" })).toBeChecked();
  await expect(
    page.getByRole("link", { name: "Add a changelog for refunds." }),
  ).toBeVisible();
  await page.getByRole("radio", { name: "Failed" }).click();
  await expect(page.getByText("No failed sessions")).toBeVisible();
  // The runner's log says how the session ended, not only that it did.
  await expect
    .poll(() => output)
    .toMatch(
      /Session \S+ completed after .+ \(no repository linked: nothing pushed\)\./,
    );
  // The agent's page sums its sessions of the week.
  await page.goto(agentPage);
  await expect(
    page
      .getByRole("complementary", { name: "About Forge" })
      .getByText("41K tokens · 12 turns · $0.42", { exact: true }),
  ).toBeVisible();
});

test("a person continues a completed session in a new one on its branch, linked both ways", async ({
  page,
}) => {
  const seeded = await seedWorkspace({
    name: "Continue",
    key: "CON",
    users: ["Ada"],
  });
  const ownerId = seeded.owner.id;
  const organizationId = seeded.organizationId;
  // A session that completed on a runner, recorded as the runner would.
  const jobUrl = "https://shift.example.test/jobs/job_123";
  const parent = await withDb(async (db) => {
    const agent = await createAgent(db, ownerId, organizationId, {
      name: "Forge",
      handle: `forge${crypto.randomUUID().slice(0, 6)}`,
      kind: "runner",
      harness: "claude-code",
      access: "write",
    });
    const { token } = await createRunnerRegistration(
      db,
      ownerId,
      organizationId,
      { personal: false },
    );
    const { credential } = await registerRunner(db, {
      token,
      name: "build-1",
      os: "linux",
      arch: "x64",
      version: "0.1.0",
      hostname: "build-1",
      harnesses: [{ id: "claude-code", version: "2.1.0" }],
      maxSessions: 1,
      isolation: "host",
    });
    const machine = (await authenticateRunner(db, credential))!;
    const session = await startSession(
      db,
      { userId: ownerId },
      {
        organizationId,
        agentId: agent.id,
        prompt: "Add a changelog for refunds.",
        repositoryUrl: "https://git.example.test/acme/pay.git",
      },
    );
    const lease = (await claimSession(db, machine))!;
    await startRun(db, machine, session.id, lease.leaseToken);
    await appendRunnerEvents(
      db,
      machine,
      session.id,
      lease.leaseToken,
      [{ seq: 1, type: "message", data: { text: "Preparing the changelog." } }],
      undefined,
      undefined,
      jobUrl,
    );
    await completeRun(db, machine, session.id, {
      leaseToken: lease.leaseToken,
      outcome: "completed",
      summary: "Added CHANGES.md.",
      branch: session.branch!,
      lastSeq: 1,
    });
    return session;
  });
  await signIn(page, seeded.owner.email);
  await page.goto(`/${seeded.slug}/factory/sessions/${parent.id}`);
  const header = page.locator("[data-page-header]");
  const job = page.getByRole("link", { name: "Open in build-1" });
  await expect(job).toHaveAttribute("href", jobUrl);
  await job.focus();
  await expect(job).toHaveAccessibleDescription(/build-1/);
  await page
    .context()
    .route(jobUrl, (route) => route.fulfill({ body: "Shift job" }));
  const opened = page.waitForEvent("popup");
  await job.press("Enter");
  const shift = await opened;
  await expect(shift).toHaveURL(jobUrl);
  await shift.close();
  // A completed session is not messaged; it is continued.
  await expect(page.getByLabel("Message the agent")).toBeHidden();
  await header.getByRole("button", { name: "Continue…" }).click();
  const dialog = page.getByRole("dialog", { name: "Continue the session" });
  await expect(dialog.getByText(parent.branch!)).toBeVisible();
  const next = dialog.getByLabel("What should Forge do next?");
  await expect(next).toBeFocused();
  await next.fill("Also mention partial refunds.");
  await next.press("Control+Enter");
  await expect(dialog).toBeHidden();
  await expect(page).not.toHaveURL(new RegExp(parent.id));
  const continued = page.url();
  const transcript = page.getByRole("list", { name: "Session transcript" });
  await expect(
    transcript.getByText("Also mention partial refunds."),
  ).toBeVisible();
  const meta = page.locator("[data-session-meta]");
  await expect(meta).toContainText(parent.branch!);
  await expect(job).toHaveCount(0);

  // Both pages link to each other; the earlier one is continued once.
  await meta.getByRole("link", { name: "Continues earlier session" }).click();
  await expect(page).toHaveURL(new RegExp(parent.id));
  await expect(header.getByRole("button", { name: "Continue…" })).toBeHidden();
  await meta.getByRole("link", { name: "Continued in newer session" }).click();
  await expect(page).toHaveURL(continued);

  // The reverse: the new session is canceled like any other.
  await header.getByRole("button", { name: "Cancel…" }).click();
  await page
    .getByRole("alert")
    .getByRole("button", { name: "Cancel session" })
    .click();
  await expect(header.getByText("Canceled", { exact: true })).toBeVisible();
});

test("a fleet offers its agents but cannot be chosen as a harness machine", async ({
  page,
}) => {
  const seeded = await seedWorkspace({
    name: "Factory",
    key: "FAC",
    users: ["Ada"],
  });
  await signIn(page, seeded.owner.email);
  await page.goto(`/${seeded.slug}/factory/agents`);
  await page.getByRole("button", { name: "New agent" }).first().click();
  const dialog = page.getByRole("dialog", { name: "New agent" });
  await dialog.getByRole("button", { name: "Start from scratch" }).click();
  await dialog.getByText("On a runner", { exact: true }).click();
  await expect(dialog.getByLabel("Harness", { exact: true })).toContainText(
    "Claude Code",
  );
  // The fleet may arrive after the dialog opened.
  await withDb(async (db) => {
    const { token } = await createRunnerRegistration(
      db,
      seeded.owner.id,
      seeded.organizationId,
      { personal: false },
    );
    const machine = {
      os: "linux",
      arch: "x64",
      version: "1",
      harnesses: [],
      maxSessions: 2,
      isolation: "container" as const,
    };
    const { credential } = await registerRunner(db, {
      ...machine,
      token,
      name: "Shift",
    });
    await heartbeat(db, (await authenticateRunner(db, credential))!, {
      ...machine,
      sessions: [],
      fleet: {
        url: "https://shift.example.test",
        rules: {
          approval: false,
          fourEyes: false,
          checks: false,
          protectedPaths: false,
        },
        agents: [
          {
            id: "build",
            name: "Builder",
            harness: "Claude Code",
            model: null,
            minutes: 60,
            wait: null,
          },
        ],
        repositories: [{ url: null, waits: {} }],
      },
    });
  });
  const runs = dialog.getByLabel("Runs", { exact: true });
  await expect(runs).toContainText("Builder");
  await runs.click();
  await page.getByRole("option", { name: "Claude Code", exact: true }).click();
  await dialog.getByLabel("Runner", { exact: true }).click();
  await expect(
    page.getByRole("option", { name: "Any runner that can run it" }),
  ).toBeVisible();
  await expect(page.getByRole("option", { name: "Shift" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await runs.click();
  await page.getByRole("option", { name: /Builder/ }).click();
  await dialog.getByLabel("Name", { exact: true }).fill("Forge");
  await dialog.getByRole("button", { name: "Create agent" }).click();
  await expect(page.getByRole("heading", { name: "Forge" })).toBeVisible();
});
