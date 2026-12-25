import { createHash } from "node:crypto";
import { test, expect, type APIRequestContext } from "@playwright/test";
import { and, eq, inArray } from "drizzle-orm";
import * as s from "@lictory/core/db/schema";
import { setAutonomyPolicy } from "@lictory/core/claims/service";
import { defaultAutonomyPolicy } from "@lictory/core/claims/contracts";
import { installFactoryLoop } from "@lictory/core/factory/loop";
import {
  createRunnerRegistration,
  registerRunner,
} from "@lictory/core/factory/runners";
import {
  currentRevision,
  seedItem,
  seedWorkspace,
  signIn,
  withDb,
} from "../helpers/seed";
import { clientAddress } from "../helpers/client-address";
import { createAgent } from "@lictory/core/factory/agents";

// The factory loop as a team meets it (docs/internals/claims.md): an
// approved specification's accepted scope makes its children claimable, an
// external agent claims one through MCP with its access token, the claim
// shows on the board and the item, the Definition of Done explains what
// finishing needs, and a person releases the claim.

test.beforeEach(async ({ context }) => {
  await context.setExtraHTTPHeaders({ "x-forwarded-for": clientAddress() });
});

function mcp(request: APIRequestContext, token: string) {
  let id = 0;
  return async (name: string, args: Record<string, unknown>) => {
    const response = await request.post("/api/mcp", {
      headers: { Authorization: `Bearer ${token}` },
      data: {
        jsonrpc: "2.0",
        id: ++id,
        method: "tools/call",
        params: { name, arguments: args },
      },
    });
    expect(response.status()).toBe(200);
    const body = (await response.json()) as {
      result: {
        isError?: boolean;
        content?: { text: string }[];
      };
    };
    expect(body.result.isError, JSON.stringify(body)).toBeFalsy();
    return JSON.parse(body.result.content![0]!.text) as Record<string, unknown>;
  };
}

test("an agreed specification's work is claimed by an MCP agent and shows on the board @smoke", async ({
  page,
  playwright,
  baseURL,
}) => {
  const seeded = await seedWorkspace({
    name: "Forge Works",
    key: "FRG",
    users: ["Ada Forge", "Bo Review"],
    disciplines: { 1: "Engineering" },
  });
  const [ada, bo] = seeded.users as [
    (typeof seeded.users)[number],
    (typeof seeded.users)[number],
  ];
  const epicId = await seedItem(seeded, {
    type: "Epic",
    title: "Refunds over the API",
    description:
      "## Behavior\n\nRefunds reuse the original transaction ID.\n\n## Acceptance criteria\n\n- A retry never charges twice.",
  });
  const taskIds: string[] = [];
  for (const title of ["Refund endpoint", "Refund idempotency keys"]) {
    const workItemId = crypto.randomUUID();
    await seeded.command({
      type: "createWorkItem",
      projectId: seeded.projectId,
      workItemId,
      typeId: seeded.typeId("Task"),
      parentId: epicId,
      title,
      description: "",
    });
    taskIds.push(workItemId);
  }
  // Engineering approves the specification: it becomes Ready.
  const revision = await currentRevision(epicId);
  const reviewId = crypto.randomUUID();
  await seeded.command({
    type: "requestReview",
    workItemId: epicId,
    baseRevisionId: revision.id,
    reviewId,
    disciplineId: seeded.roster.disciplines.find(
      (d) => d.projectId === seeded.projectId && d.name === "Engineering",
    )!.id,
    userId: bo.id,
    required: true,
  });
  await seeded.command(
    {
      type: "decideReview",
      workItemId: epicId,
      baseRevisionId: revision.id,
      reviewId,
      decision: "approve",
    },
    bo.id,
  );

  await signIn(page, ada.email);
  // Ready is not a commitment: before Ada accepts the scope, nothing is
  // claimable.
  await page.goto(seeded.projectPath("/queue"));
  const claimable = page.getByRole("region", { name: "Claimable now" });
  const waiting = page.getByRole("region", { name: "Waiting on people" });
  await expect(waiting.getByText("Refunds over the API")).toBeVisible();
  await expect(claimable.getByText("Refund endpoint")).toHaveCount(0);

  // Ada accepts revision 1 for delivery on the specification.
  await page.goto(seeded.itemPath(1));
  await page
    .getByRole("button", { name: "Accept revision 1 for delivery" })
    .click();
  await page.goto(seeded.projectPath("/queue"));
  await expect(claimable.getByText("Refund endpoint")).toBeVisible();
  await expect(claimable.getByText("Refund idempotency keys")).toBeVisible();

  // Forge, an external agent with Ada's access token, claims a task.
  const secret = `lct_${crypto.randomUUID().replaceAll("-", "")}`;
  await withDb((db) =>
    db.insert(s.accessToken).values({
      userId: ada.id,
      name: "Forge",
      scope: "write",
      prefix: secret.slice(0, 10),
      tokenHash: createHash("sha256").update(secret).digest("hex"),
    }),
  );
  const request = await playwright.request.newContext({ baseURL });
  const tool = mcp(request, secret);
  const listed = (await tool("listClaimableItems", {
    organizationId: seeded.slug,
    projectId: seeded.projectId,
  })) as { items: { workItemId: string; key: string }[] };
  expect(listed.items.map((i) => i.key)).toEqual(
    expect.arrayContaining(["FRG-2", "FRG-3"]),
  );
  const claimed = (await tool("claimItem", {
    organizationId: seeded.slug,
    workItemId: taskIds[0],
  })) as { claimId: string; status: string };
  expect(claimed.status).toBe("In Progress");
  await tool("reportProgress", {
    organizationId: seeded.slug,
    claimId: claimed.claimId,
    note: "Endpoint drafted; opening the pull request next.",
  });

  // The claim shows on the board card (all work: no sprint is active).
  await page.goto(seeded.projectPath("/board?iteration=all"));
  const card = page.locator(`[data-card="${taskIds[0]}"]`);
  await expect(card.locator("[data-work-line]")).toHaveText("Forge is working");

  // The item says who holds it and what Done needs.
  await page.goto(seeded.itemPath(2));
  const factory = page.getByRole("region", { name: "Agent claim" });
  // One owner line: the agent and the person it acts for (by first name,
  // the full name on hover), in the shared state vocabulary.
  await expect(factory.locator("[data-claim-owner]")).toHaveText(
    /Forge via Ada$/,
  );
  await expect(factory.getByText("Running", { exact: true })).toBeVisible();
  await expect(
    factory.getByText("Endpoint drafted; opening the pull request next."),
  ).toBeVisible();
  const done = page.getByRole("region", { name: "Definition of Done" });
  await expect(
    done.getByText(
      "A linked code pull request is merged and none is still open",
    ),
  ).toBeVisible();
  await expect(
    done.getByText(/No code host is connected/).first(),
  ).toBeVisible();

  // Ada releases the claim; the task returns to the queue.
  await factory.getByRole("button", { name: "Release claim…" }).click();
  const dialog = page.getByRole("dialog", { name: "Release this claim?" });
  await dialog.getByLabel("Note (optional)").fill("Taking this one myself.");
  await dialog.getByRole("button", { name: "Release claim" }).click();
  await expect(factory.getByText("Agents can claim this now.")).toBeVisible();
  await expect(
    page.getByText("Taking this one myself.", { exact: false }),
  ).toBeVisible();
  await request.dispose();
});

test("a person starts an agent from an item, told what it works from and that the readiness policy holds it back", async ({
  page,
}) => {
  const seeded = await seedWorkspace({
    name: "Start Works",
    key: "STW",
    users: ["Ada Start"],
  });
  await withDb((db) =>
    createAgent(db, seeded.owner.id, seeded.organizationId, {
      name: "Forge",
      handle: `forge${crypto.randomUUID().slice(0, 6)}`,
      kind: "runner",
      harness: "claude-code",
      access: "write",
    }),
  );
  await seedItem(seeded, {
    title: "Partial refunds",
    description: "## Behavior\n\nRefund part of a charge.",
  });
  await signIn(page, seeded.owner.email);
  await page.goto(seeded.itemPath(1));
  // The header leads to the specification's own next step; its Activity
  // offers the agents all the same.
  await page.getByRole("tab", { name: "Activity" }).click();
  await page.getByRole("button", { name: /Forge.*Start/ }).click();

  // The dialog has the item filled in, prefills an editable task and says what
  // the agent reads: a draft, which agents would not take on their own.
  const start = page.getByRole("dialog", { name: "Start an agent session" });
  const worksFrom = start.locator("[data-works-from]");
  await expect(worksFrom).toContainText(
    "Forge works from revision 1 of STW-1, still draft",
  );
  await expect(worksFrom).toContainText(
    "Agents would not take it on their own",
  );
  const taskField = start.getByLabel("What should it do?");
  await expect(taskField).toHaveValue("Work on STW-1: Partial refunds.");
  await expect(
    start.getByRole("button", { name: "Start session" }),
  ).toBeEnabled();
  await taskField.fill("Sketch the endpoint.");
  await start.getByRole("button", { name: "Start session" }).click();
  // The session opens in the item's Activity.
  await expect(page).toHaveURL(/\/stw\/items\/STW-1\?tab=activity&session=/i);
  await expect(page.getByText("Sketch the endpoint.").first()).toBeVisible();
});

// The dispatcher's claim and the item's Definition of Done are written in
// one transaction: an item opened the moment Build claims it shows both.
test("an item opened right after the dispatcher claims it shows the claim and its Definition of Done", async ({
  page,
}) => {
  const seeded = await seedWorkspace({
    name: "Dispatch Works",
    key: "DSP",
    users: ["Ada Dispatch", "Bo Review"],
    disciplines: { 1: "Engineering" },
  });
  const [ada, bo] = seeded.users as [
    (typeof seeded.users)[number],
    (typeof seeded.users)[number],
  ];
  const forge = await withDb((db) =>
    createAgent(db, ada.id, seeded.organizationId, {
      name: "Forge",
      handle: `forge${crypto.randomUUID().slice(0, 6)}`,
      kind: "runner",
      harness: "claude-code",
      access: "write",
    }),
  );
  const storyId = await seedItem(seeded, {
    title: "Refund retries",
    description:
      "## Behavior\n\nRefunds reuse the original transaction ID.\n\n## Acceptance criteria\n\n- A retry never charges twice.",
  });
  const revision = await currentRevision(storyId);
  const reviewId = crypto.randomUUID();
  await seeded.command({
    type: "requestReview",
    workItemId: storyId,
    baseRevisionId: revision.id,
    reviewId,
    disciplineId: seeded.roster.disciplines.find(
      (d) => d.projectId === seeded.projectId && d.name === "Engineering",
    )!.id,
    userId: bo.id,
    required: true,
  });
  await seeded.command(
    {
      type: "decideReview",
      workItemId: storyId,
      baseRevisionId: revision.id,
      reviewId,
      decision: "approve",
    },
    bo.id,
  );
  await seeded.command({
    type: "acceptDeliveryScope",
    workItemId: storyId,
    baseRevisionId: revision.id,
  });
  await signIn(page, ada.email);
  // The policy checks its agents through the Factory's directory.
  await withDb(async (db) => {
    installFactoryLoop(db);
    // An online runner that can run Forge: the dispatcher reserves work
    // only for agents a runner can take. This one never claims, so the
    // session waits in the queue.
    const { token } = await createRunnerRegistration(
      db,
      ada.id,
      seeded.organizationId,
      { personal: false },
    );
    await registerRunner(db, {
      os: "linux",
      arch: "x64",
      version: "0.1.0",
      hostname: "dispatch-1",
      harnesses: [{ id: "claude-code", version: "2.1.0" }],
      maxSessions: 1,
      isolation: "host",
      token,
      name: "dispatch-1",
    });
    await setAutonomyPolicy(
      db,
      { userId: ada.id },
      {
        organizationId: seeded.organizationId,
        projectId: seeded.projectId,
        policy: {
          ...defaultAutonomyPolicy,
          level: "build",
          implementerAgentIds: [forge.id],
        },
      },
    );
  });
  // The worker's dispatcher claims the story for Forge.
  await expect
    .poll(
      () =>
        withDb(
          async (db) =>
            (
              await db
                .select({ state: s.workItemClaim.state })
                .from(s.workItemClaim)
                .where(
                  and(
                    eq(s.workItemClaim.workItemId, storyId),
                    inArray(s.workItemClaim.state, ["starting", "active"]),
                  ),
                )
            ).length,
        ),
      { timeout: 60_000 },
    )
    .toBe(1);
  await page.goto(seeded.itemPath(1));
  // The item opens on the session the claim started.
  await expect(page.locator("[data-work-state]")).toContainText("Forge");
  await expect(page.locator("[data-session-meta]")).toContainText(
    /Forge\s*via Ada/,
  );
  await page.getByRole("tab", { name: "Overview" }).click();
  const done = page.getByRole("region", { name: "Definition of Done" });
  await expect(
    done.getByText(
      "A linked code pull request is merged and none is still open",
    ),
  ).toBeVisible();

  // The agent's page agrees with the item: the claim the dispatcher took
  // for Forge's session is Forge's, listed under Claimed work, and nothing
  // on the page says Forge has claimed nothing.
  await page.goto(`/${seeded.slug}/factory/agents/${forge.id}`);
  const held = page.getByRole("region", { name: /Claimed work/ });
  await expect(
    held.getByRole("link", { name: "Refund retries" }),
  ).toBeVisible();
  await expect(held).toContainText("DSP-1");
  await expect(page.getByText(/has not claimed/)).toHaveCount(0);
});

test("a person starts an agent in place from the claim panel, palette, queue and board peek with a prefilled task", async ({
  page,
}) => {
  const seeded = await seedWorkspace({
    name: "In Place",
    key: "INP",
    users: ["Ada Place"],
  });
  const forge = await withDb((db) =>
    createAgent(db, seeded.owner.id, seeded.organizationId, {
      name: "Forge",
      handle: `forge${crypto.randomUUID().slice(0, 6)}`,
      kind: "runner",
      harness: "claude-code",
      access: "write",
    }),
  );
  // A plain task in Todo (unstarted) has no specification gate, so it is
  // claimable immediately.
  const todo = seeded.roster.statuses.find(
    (status) =>
      status.projectId === seeded.projectId && status.category === "unstarted",
  )!;
  const taskId = crypto.randomUUID();
  await seeded.command({
    type: "createWorkItem",
    projectId: seeded.projectId,
    workItemId: taskId,
    typeId: seeded.typeId("Task"),
    parentId: null,
    statusId: todo.id,
    title: "Add idempotency header",
    description: "",
  });

  await signIn(page, seeded.owner.email);
  const expectedTask = "Work on INP-1: Add idempotency header.";

  // 1. Item page claim panel: compact "Start agent" opens the dialog in place
  // with the task prefilled, and Cancel returns focus to the button.
  const itemUrl = seeded.itemPath(1);
  await page.goto(itemUrl);
  const claim = page.getByRole("region", { name: "Agent claim" });
  await expect(claim.getByText("Agents can claim this now.")).toBeVisible();
  const claimStart = claim.getByRole("button", { name: "Start agent" });
  await claimStart.click();
  const dialog = page.getByRole("dialog", { name: "Start an agent session" });
  await expect(dialog.getByLabel("What should it do?")).toHaveValue(
    expectedTask,
  );
  await expect(
    dialog.getByRole("button", { name: "Start session" }),
  ).toBeEnabled();
  await expect(page).toHaveURL(new RegExp(`${itemUrl}$`));
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(claimStart).toBeFocused();

  // 1b. The header's one next action opens the same dialog, and gets the
  // focus back on close.
  const give = page.getByRole("button", { name: "Give to an agent" });
  await give.click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(give).toBeFocused();

  // 2. Command palette: "Start agent on INP-1" opens the dialog in place
  // without navigating away from the item.
  await page.keyboard.press("ControlOrMeta+k");
  const palette = page.getByRole("dialog", { name: "Command palette" });
  await palette.getByRole("combobox", { name: "Search" }).fill("Start agent");
  await palette.getByRole("option", { name: "Start agent on INP-1" }).click();
  await expect(dialog.getByLabel("What should it do?")).toHaveValue(
    expectedTask,
  );
  await expect(page).toHaveURL(new RegExp(`${itemUrl}$`));
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toHaveCount(0);

  // 3. Command palette agent entry links to the agent's own page, not the list.
  await page.keyboard.press("ControlOrMeta+k");
  await palette.getByRole("combobox", { name: "Search" }).fill("Forge");
  await palette.getByRole("option", { name: /Forge/ }).first().click();
  await expect(page).toHaveURL(
    new RegExp(`/${seeded.slug}/factory/agents/${forge.id}$`),
  );

  // 4. The agent queue's "Claimable now" row starts an agent in place.
  const queueUrl = seeded.projectPath("/queue");
  await page.goto(queueUrl);
  const claimable = page.getByRole("region", { name: "Claimable now" });
  const row = claimable.locator("[data-list-row]", {
    hasText: "Add idempotency header",
  });
  await row.hover();
  const queueStart = row.getByRole("button", { name: "Start agent" });
  await queueStart.click();
  await expect(dialog.getByLabel("What should it do?")).toHaveValue(
    expectedTask,
  );
  await expect(page).toHaveURL(new RegExp(`${queueUrl}$`));
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(queueStart).toBeFocused();

  // 5. Board peek starts an agent in place; Escape and clicking inside the
  // dialog both keep the peek open behind it, and Start works immediately.
  await page.goto(seeded.projectPath("/board?iteration=all"));
  await page.locator(`[data-card="${taskId}"]`).click();
  const peek = page.getByRole("complementary", { name: "Preview of INP-1" });
  await expect(peek).toBeVisible();
  const peekStart = peek.getByRole("button", { name: "Start agent" });
  await peekStart.click();
  await expect(dialog.getByLabel("What should it do?")).toHaveValue(
    expectedTask,
  );
  // Escape closes only the dialog, leaving the peek open and restoring focus.
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(peek).toBeVisible();
  await expect(peekStart).toBeFocused();

  await peekStart.click();
  await expect(dialog).toBeVisible();
  // Clicking inside the dialog must not dismiss the peek underneath.
  await dialog.getByLabel("What should it do?").click();
  await expect(peek).toBeVisible();
  await dialog.getByRole("button", { name: "Start session" }).click();
  await expect(page).toHaveURL(/\/items\/INP-1\?tab=activity&session=/i);
  await expect(page.getByText(expectedTask).first()).toBeVisible();
});
