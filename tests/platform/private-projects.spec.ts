import { test, expect, type Page } from "@playwright/test";
import { and, eq } from "drizzle-orm";
import * as s from "@lictory/core/db/schema";
import {
  newPerson,
  seedWorkspace,
  signIn,
  withDb,
  type Seeded,
} from "../helpers/seed";
import { useClientAddress } from "../helpers/client-address";

// A project only its members can see (docs/internals/project-access.md), as
// two people see it at the same time: Ada makes it, and for Olga, who owns
// the organization, it does not exist until she is in it.

let seeded: Seeded;

test.beforeAll(async () => {
  seeded = await seedWorkspace({
    name: "Private projects",
    key: "OPEN",
    users: ["Olga Owner", "Ada Admin"],
  });
  await withDb((db) =>
    db
      .update(s.member)
      .set({ role: "admin" })
      .where(
        and(
          eq(s.member.organizationId, seeded.organizationId),
          eq(s.member.userId, seeded.users[1]!.id),
        ),
      ),
  );
});

test.beforeEach(({ page }) => useClientAddress(page));

const sidebar = (page: Page) =>
  page.getByRole("navigation", { name: "Workspace", exact: true });
const settings = (section: string) =>
  `/${seeded.slug}/helio/settings/${section}`;

test("a members-only project does not exist for anyone else, and comes and goes with membership", async ({
  page: olga,
  browser,
}) => {
  await signIn(olga, seeded.owner.email);
  await expect(
    sidebar(olga).getByText("Private projects project"),
  ).toBeVisible();

  const { context, page: ada } = await newPerson(browser);
  await signIn(ada, seeded.users[1]!.email);
  await ada.goto(`/${seeded.slug}/settings/projects`);
  await ada.getByRole("button", { name: "New project" }).click();
  await ada.getByLabel("Project", { exact: true }).fill("Heliotrope");
  await ada.getByLabel("Key", { exact: true }).fill("HELIO");
  await expect(ada.getByRole("radio", { name: /^Members only/ })).toBeChecked();
  await ada.getByRole("button", { name: "Create project" }).click();
  await expect(ada).toHaveURL(/\/helio\/settings/);
  await expect(sidebar(ada).getByText("Heliotrope")).toBeVisible();

  // Olga owns the organization and learns nothing: not from the sidebar, the
  // list of projects, its address or search.
  await olga.goto(`/${seeded.slug}/settings/projects`);
  await expect(
    olga.getByRole("main").getByText("Private projects project"),
  ).toBeVisible();
  await expect(olga.getByText("Heliotrope")).toHaveCount(0);
  await olga.goto(settings("members"));
  await expect(olga.getByText("Project HELIO was not found")).toBeVisible();
  await olga.keyboard.press("ControlOrMeta+k");
  const palette = olga.getByRole("dialog", { name: "Command palette" });
  await palette.getByRole("combobox").fill("Heliotrope");
  await expect(
    palette.getByRole("option", { name: /^Heliotrope/ }),
  ).toHaveCount(0);
  await olga.keyboard.press("Escape");

  // Added, she has it at once, at the address that did not exist.
  await ada.goto(settings("members"));
  await ada.getByRole("button", { name: "Add people" }).click();
  await ada.getByRole("option", { name: /Olga Owner/ }).click();
  await expect(sidebar(olga).getByText("Heliotrope")).toBeVisible();
  await expect(
    olga.getByRole("heading", { name: "Members", level: 1 }),
  ).toBeVisible();

  // Removed, it goes from the page she has open and from what her browser
  // kept.
  await ada.getByRole("button", { name: /Remove Olga Owner/ }).click();
  await expect(olga.getByText("Project HELIO was not found")).toBeVisible();
  await expect(sidebar(olga).getByText("Heliotrope")).toHaveCount(0);
  await olga.reload();
  await expect(olga.getByText("Project HELIO was not found")).toBeVisible();

  // Opened to everyone, and closed again.
  await ada.getByRole("radio", { name: /^Everyone in/ }).click();
  await ada.getByRole("button", { name: "Open to everyone" }).click();
  await expect(sidebar(olga).getByText("Heliotrope")).toBeVisible();
  await ada.getByRole("radio", { name: /^Members only/ }).click();
  await ada.getByRole("button", { name: "Limit to members" }).click();
  await expect(sidebar(olga).getByText("Heliotrope")).toHaveCount(0);

  // Its administrators read what happened to it; the organization's log
  // tells the owner nothing.
  await ada.goto(settings("audit"));
  await expect(ada.getByTestId("audit-entry").first()).toBeVisible();
  await olga.goto(`/${seeded.slug}/settings/audit`);
  await expect(olga.getByRole("button", { name: "Export CSV" })).toBeVisible();
  await expect(olga.getByText("Loading…")).toHaveCount(0);
  await expect(olga.getByText("Heliotrope")).toHaveCount(0);
  await context.close();
});
