import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, expect } from "@playwright/test";
import { eq } from "drizzle-orm";
import * as s from "@lictory/core/db/schema";
import { createAgent } from "@lictory/core/factory/agents";
import { createResponsibility } from "@lictory/core/factory/responsibilities";
import { createRunnerRegistration } from "@lictory/core/factory/runners";
import type { FakeScript } from "@lictory/runner/harness/fake";
import { seedWorkspace, signIn, withDb } from "../helpers/seed";

// An agent's responsibilities (docs/internals/agents-at-work.md): its owner
// gives it a standing task on a schedule, in place on the agent's page, and
// runs it by hand. The run is a session on the owner's runner, started by
// the responsibility (with who set it), and the agent's page and the
// Factory overview say when it runs next.

const cli = join(process.cwd(), "apps", "runner", "src", "cli.ts");
let runner: ChildProcess | undefined;
let home: string | undefined;
let output = "";

test.afterEach(async ({}, info) => {
  if (info.status !== info.expectedStatus)
    console.log(`[runner output]\n${output}`);
  const child = runner;
  if (child?.exitCode === null) {
    child.kill("SIGTERM");
    await new Promise((resolve) => child.once("exit", resolve));
  }
  runner = undefined;
  if (home) rmSync(home, { recursive: true, force: true });
  home = undefined;
  output = "";
});

const script: FakeScript = [
  { say: "Reading yesterday's merged pull requests." },
  { summary: "Posted the digest." },
];

test("an owner gives an agent a scheduled responsibility and runs it now", async ({
  page,
  baseURL,
}) => {
  const seeded = await seedWorkspace({
    name: "Duties",
    key: "DUT",
    users: ["Ada"],
  });
  const agent = await withDb((db) =>
    createAgent(db, seeded.owner.id, seeded.organizationId, {
      name: "Scribe",
      handle: `scribe${crypto.randomUUID().slice(0, 6)}`,
      kind: "runner",
      harness: "claude-code",
      access: "write",
    }),
  );
  const { token } = await withDb((db) =>
    createRunnerRegistration(db, seeded.owner.id, seeded.organizationId, {
      personal: false,
    }),
  );
  home = mkdtempSync(join(tmpdir(), "lictory-runner-e2e-"));
  const scriptPath = join(home, "script.json");
  writeFileSync(scriptPath, JSON.stringify(script));
  const env = { ...process.env, LICTORY_RUNNER_HOME: home };
  const registered = spawnSync(
    "bun",
    [cli, "register", "--url", baseURL!, "--token", token, "--name", "duty"],
    { env, encoding: "utf8" },
  );
  expect(registered.status, registered.stderr + registered.stdout).toBe(0);
  runner = spawn("bun", [cli, "start", "--test-harness", scriptPath], { env });
  runner.stdout?.on("data", (chunk: Buffer) => (output += chunk.toString()));
  runner.stderr?.on("data", (chunk: Buffer) => (output += chunk.toString()));

  await signIn(page, seeded.owner.email);
  await page.goto(`/${seeded.slug}/factory/agents/${agent.id}`);
  const section = page.locator("#responsibilities");
  await expect(section).toContainText("No responsibilities");

  // Add it in place: a name, the task and a schedule in its own zone.
  await section.getByRole("button", { name: "Add" }).click();
  const form = section.getByRole("form", { name: "New responsibility" });
  await form.getByLabel("Name").fill("Morning digest");
  await form
    .getByLabel("What should it do each time?")
    .fill("Summarize yesterday's merged pull requests.");
  await form.getByLabel("Repeats").click();
  await page.getByRole("option", { name: "Weekdays" }).click();
  await form.getByLabel("Time", { exact: true }).fill("09:00");
  await form.getByLabel("Time zone").fill("Europe/Rome");
  await form.getByRole("button", { name: "Add responsibility" }).click();
  await expect(form).toBeHidden();

  const row = section.locator("[data-responsibility]");
  await expect(row).toHaveCount(1);
  await expect(row.locator("[data-trigger]")).toHaveText(
    "Weekdays at 09:00 Europe/Rome",
  );
  await expect(row).toContainText("Not run yet");
  await expect(row.locator("[data-next-run]")).toBeVisible();

  // The overview lists it under "Coming up".
  await page.goto(`/${seeded.slug}/factory`);
  await expect(
    page.getByRole("link", { name: /Morning digest/ }),
  ).toBeVisible();
  await page.getByRole("link", { name: /Morning digest/ }).click();
  await expect(page).toHaveURL(/#responsibilities$/);

  // Run it now (once the runner has said which harnesses it has): a session
  // starts, started by the responsibility.
  await expect
    .poll(
      () =>
        withDb((db) =>
          db
            .select({ harnesses: s.runner.harnesses })
            .from(s.runner)
            .where(eq(s.runner.organizationId, seeded.organizationId))
            .then((rows) => rows[0]?.harnesses?.length ?? 0),
        ),
      { timeout: 15_000 },
    )
    .toBeGreaterThan(0);
  await row.getByRole("button", { name: "Run now" }).click();
  const last = row.locator("[data-last-run]");
  await expect(last).toContainText("Ran", { timeout: 15_000 });
  await last.getByRole("link", { name: "Session" }).click();
  await expect(page).toHaveURL(/\/factory\/sessions\//);
  const meta = page.locator("[data-session-meta]");
  await expect(meta.locator("[data-responsibility-actor]")).toContainText(
    "Morning digest",
  );
  await expect(meta).toContainText("set by Ada");
  await expect(page.getByText("Posted the digest.").first()).toBeVisible({
    timeout: 30_000,
  });

  // What it ran with: the task as its prompt, the report of what started
  // it as context, and who set it.
  const [session] = await withDb((db) =>
    db
      .select()
      .from(s.agentSession)
      .where(eq(s.agentSession.organizationId, seeded.organizationId)),
  );
  expect(session!.prompt).toBe("Summarize yesterday's merged pull requests.");
  expect(session!.startedByResponsibility).toMatchObject({
    title: "Morning digest",
    version: 1,
    setById: seeded.owner.id,
  });
});

test("an owner sees a responsibility's runs, removes it and restores it", async ({
  page,
}) => {
  const seeded = await seedWorkspace({
    name: "Restore",
    key: "RST",
    users: ["Ada"],
  });
  // No runner has Codex, so each run is refused with the reason.
  const agent = await withDb((db) =>
    createAgent(db, seeded.owner.id, seeded.organizationId, {
      name: "Sweeper",
      handle: `sweeper${crypto.randomUUID().slice(0, 6)}`,
      kind: "runner",
      harness: "codex",
      access: "write",
    }),
  );
  await withDb((db) =>
    createResponsibility(
      db,
      { userId: seeded.owner.id },
      {
        organizationId: seeded.organizationId,
        agentId: agent.id,
        title: "Nightly sweep",
        task: "Close stale branches.",
        trigger: {
          kind: "schedule",
          cadence: "daily",
          at: "02:00",
          timezone: "UTC",
        },
      },
    ),
  );

  await signIn(page, seeded.owner.email);
  await page.goto(`/${seeded.slug}/factory/agents/${agent.id}`);
  const section = page.locator("#responsibilities");
  const row = section.locator("[data-responsibility]");
  await expect(row).toHaveCount(1);

  // Two runs by hand; the list of runs follows the newest.
  await row.getByRole("button", { name: "Run now" }).click();
  await expect(row.locator("[data-last-run]")).toContainText("Couldn't start");
  await row.getByRole("button", { name: "Runs" }).click();
  await expect(row.getByRole("button", { name: "Runs" })).toHaveAttribute(
    "aria-expanded",
    "true",
  );
  const runs = row.getByRole("list", { name: "Runs of Nightly sweep" });
  await expect(runs.getByRole("listitem")).toHaveCount(1);
  await expect(runs).toContainText("No runner can run Codex");
  await row.getByRole("button", { name: "Run now" }).click();
  await expect(runs.getByRole("listitem")).toHaveCount(2);

  // Remove: it leaves the list and waits under Removed.
  await row
    .getByRole("button", { name: "More actions for Nightly sweep" })
    .click();
  await page.getByRole("menuitem", { name: "Remove" }).click();
  await expect(row).toHaveCount(0);
  const removed = section.getByRole("button", { name: "Removed (1)" });
  await removed.click();
  await expect(removed).toHaveAttribute("aria-expanded", "true");

  // Restore: it comes back paused, with its runs.
  await section
    .getByRole("button", { name: "Restore Nightly sweep" })
    .click();
  await expect(row).toHaveCount(1);
  await expect(row).toContainText("Paused");
  await expect(section.getByRole("button", { name: /^Removed/ })).toHaveCount(
    0,
  );
  await expect(row.locator("[data-last-run]")).toContainText("Couldn't start");
  await expect(row.getByRole("button", { name: "Resume" })).toHaveCount(0);
  await row
    .getByRole("button", { name: "More actions for Nightly sweep" })
    .click();
  await expect(page.getByRole("menuitem", { name: "Resume" })).toBeVisible();
});
