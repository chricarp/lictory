import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test, expect, type Page } from "@playwright/test";
import { consentStatePath } from "../consent-setup";
import { clientAddress } from "../helpers/client-address";
import { seedAgent } from "../helpers/factory";
import { seedUsage } from "../helpers/model-settings";
import { createPage, createSpace, paragraph, text } from "../helpers/knowledge";
import { seedItem, seedWorkspace, signIn, type Seeded } from "../helpers/seed";

// `bun scripts/drive.ts <feature> --out <dir>`: seeds a workspace through the
// domain, signs its owner in, opens the feature's route from the feature map
// (docs/internals/feature-map.md) and records a screenshot, a Playwright
// trace and a video into <dir>. Not part of the browser suite: the project
// exists only when DRIVE_FEATURE is set (playwright.config.ts).

const feature = process.env.DRIVE_FEATURE!;
const route = process.env.DRIVE_ROUTE!;
const out = process.env.DRIVE_OUT!;

type Recipe = {
  // Extra data for the feature, after the workspace and its first item.
  seed?: (seeded: Seeded) => Promise<void>;
  // Shown once the feature's synced data has arrived.
  ready: (page: Page) => ReturnType<Page["getByText"]>;
};

// A feature without its own recipe opens on the seeded workspace.
const recipes: Record<string, Recipe> = {
  spaces: {
    seed: async (seeded) => {
      const handbook = await createSpace(seeded, "Payments handbook");
      await createPage(seeded, handbook, "Refund policy", [
        paragraph("refunds", text("Refunds are issued within five days.")),
      ]);
      await createPage(seeded, handbook, "Chargebacks", [
        paragraph("chargebacks", text("Disputes go to the payments team.")),
      ]);
      await createSpace(seeded, "Operations");
    },
    ready: (page) =>
      page.getByRole("main").getByText("Payments handbook").first(),
  },
  usage: {
    seed: async (seeded) =>
      seedUsage(seeded, [
        {
          id: (await seedAgent(seeded, "Forge")).id,
          model: "claude-opus-5-6",
          plan: true,
        },
        {
          id: (await seedAgent(seeded, "Scout", { harness: "codex" })).id,
          model: "gpt-6.3-astra",
        },
      ]),
    ready: (page) => page.getByRole("heading", { name: "Totals" }),
  },
};
const fallback: Recipe = {
  ready: (page) => page.getByRole("main"),
};

test(`drive ${feature}`, async ({ browser }, testInfo) => {
  test.setTimeout(180_000);
  const recipe = recipes[feature] ?? fallback;
  const seeded = await seedWorkspace({
    name: "Northwind",
    key: "NW",
    users: ["Ada Lovelace", "Grace Hopper"],
  });
  await seedItem(seeded, { title: "Draft the refund flow" });
  await recipe.seed?.(seeded);

  mkdirSync(out, { recursive: true });
  const context = await browser.newContext({
    baseURL: testInfo.project.use.baseURL,
    storageState: consentStatePath,
    viewport: { width: 1440, height: 900 },
    extraHTTPHeaders: { "x-forwarded-for": clientAddress() },
    recordVideo: { dir: out, size: { width: 1440, height: 900 } },
  });
  await context.tracing.start({
    screenshots: true,
    snapshots: true,
    sources: true,
  });
  const page = await context.newPage();
  const path = route.replace("$org", seeded.slug);
  let url = "";
  try {
    await signIn(page, seeded.owner.email);
    await page.goto(path);
    await expect(page).toHaveURL(
      (current) => current.pathname.replace(/\/$/, "") === path,
    );
    await expect(recipe.ready(page)).toBeVisible({ timeout: 30_000 });
    // Let images, fonts and late synced rows settle before the picture.
    await page.waitForLoadState("networkidle");
    url = page.url();
    await page.screenshot({ path: join(out, "screenshot.png") });
  } finally {
    await context.tracing.stop({ path: join(out, "trace.zip") });
    const video = page.video();
    await context.close();
    if (video) renameSync(await video.path(), join(out, "video.webm"));
  }
  writeFileSync(
    join(out, "drive.json"),
    `${JSON.stringify(
      {
        feature,
        route,
        url,
        organization: seeded.slug,
        signedInAs: seeded.owner.email,
        files: ["screenshot.png", "trace.zip", "video.webm"],
      },
      null,
      2,
    )}\n`,
  );
});
