import { test, expect } from "@playwright/test";
import { eq } from "drizzle-orm";
import * as s from "@lictory/core/db/schema";
import { rememberNote } from "@lictory/core/factory/memory";
import { seedWorkspace, signIn, withDb } from "../helpers/seed";

// An agent's profile (docs/internals/agents-at-work.md): its owner gives it
// a role, a home and steering, changes the steering as versions and restores
// an earlier one, and reads and keeps its private memory on its page.

test("an owner steers an agent in versions and keeps its memory on its page", async ({
  page,
}) => {
  const seeded = await seedWorkspace({
    name: "Profile",
    key: "PRF",
    users: ["Ada", "Grace"],
  });
  await signIn(page, seeded.owner.email);

  // Create a runner agent with a role, a project home and its first
  // steering.
  await page.goto(`/${seeded.slug}/factory/agents`);
  await page.getByRole("button", { name: "New agent" }).first().click();
  const dialog = page.getByRole("dialog", { name: "New agent" });
  await dialog.getByRole("button", { name: "Start from scratch" }).click();
  await dialog.getByLabel("Name", { exact: true }).fill("Forge");
  await dialog.getByLabel(/^Role/).fill("Developer");
  await dialog.getByLabel("Home", { exact: true }).click();
  await page
    .getByRole("option", { name: "Profile project", exact: true })
    .click();
  await dialog.getByLabel(/^Steering/).fill("Run the tests first.");
  await dialog.getByRole("button", { name: "Create agent" }).click();
  await expect(dialog).toBeHidden();

  // It opens on its page, which names the role; the steering is version 1.
  await expect(page.getByRole("heading", { name: "Forge" })).toBeVisible();
  const about = page.getByRole("region", { name: "About" });
  await expect(about.getByText("Developer")).toBeVisible();
  const steering = page.getByRole("region", { name: "Steering" });
  await expect(steering.getByText("Run the tests first.")).toBeVisible();
  await expect(steering.getByText(/^Version 1 ·/)).toBeVisible();

  // A change is a new version; the history shows both and restores one.
  await steering.getByRole("button", { name: "Edit Forge's steering" }).click();
  await steering
    .getByLabel("Steering", { exact: true })
    .fill("Keep pull requests small.");
  await steering.getByRole("button", { name: "Save as new version" }).click();
  await expect(steering.getByText("Keep pull requests small.")).toBeVisible();
  await expect(steering.getByText(/^Version 2 ·/)).toBeVisible();
  await steering.getByRole("button", { name: "History" }).click();
  await steering
    .getByRole("button", { name: "Version 1", exact: true })
    .click();
  await expect(steering.getByText("Run the tests first.")).toBeVisible();
  await steering.getByRole("button", { name: "Restore version 1" }).click();
  await expect(steering.getByText(/^Version 3 ·/)).toBeVisible();
  await expect(
    steering.getByText("Run the tests first.").first(),
  ).toBeVisible();
  await expect(steering.getByText("restored version 1")).toBeVisible();

  // The agent keeps a note (as its token would); its owner sees it and
  // adds one of their own, then retires the agent's.
  const agent = await withDb(async (db) => {
    const [row] = await db
      .select()
      .from(s.agent)
      .where(eq(s.agent.organizationId, seeded.organizationId));
    return row!;
  });
  await withDb((db) =>
    rememberNote(
      db,
      {
        userId: seeded.owner.id,
        agent: {
          id: agent.id,
          organizationId: seeded.organizationId,
          name: agent.name,
          handle: agent.handle,
          access: "write",
          projectIds: null,
          sessionId: null,
        },
      },
      seeded.organizationId,
      { content: "The ledger tests need the local ledger running." },
    ),
  );
  await page.reload();
  const memory = page.getByRole("region", { name: /Memory/ });
  await expect(
    memory.getByText("The ledger tests need the local ledger running."),
  ).toBeVisible();
  await memory.getByRole("button", { name: "Add note" }).click();
  await memory
    .getByLabel("New note")
    .fill("Payments deploys freeze on Fridays.");
  await memory.getByRole("button", { name: "Add note" }).click();
  await expect(
    memory.getByText("Payments deploys freeze on Fridays."),
  ).toBeVisible();
  await expect(memory.getByText(/Added by Ada/)).toBeVisible();
  await memory
    .getByRole("button", { name: /^Retire note: The ledger tests/ })
    .click();
  await expect(
    memory.getByText("The ledger tests need the local ledger running."),
  ).toBeHidden();
  await memory.getByRole("button", { name: "Show retired" }).click();
  await expect(
    memory.getByText("The ledger tests need the local ledger running."),
  ).toBeVisible();

  // The project lists the agent at home there, beside its members.
  await page.goto(`/${seeded.slug}/prf/settings/members`);
  const members = page.locator("#members");
  await expect(members.getByRole("link", { name: "Forge" })).toBeVisible();

  // Another member reads the steering but not the memory.
  await page.context().clearCookies();
  await signIn(page, seeded.users[1]!.email);
  await page.goto(`/${seeded.slug}/factory/agents/${agent.id}`);
  await expect(
    page.getByRole("region", { name: "Steering" }).getByText(/^Version 3 ·/),
  ).toBeVisible();
  await expect(page.getByRole("region", { name: /Memory/ })).toHaveCount(0);
});
