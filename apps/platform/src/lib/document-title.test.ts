import assert from "node:assert/strict";
import { test } from "node:test";
import { workspaceTitle } from "@lictory/platform/lib/document-title";
import type { Project } from "@lictory/core/lib/work-items";

const organization = { name: "Northstar" };
const project = { key: "PAY", name: "Payments" } as Project;
const title = (
  pathname: string,
  extra: Partial<Parameters<typeof workspaceTitle>[1]> = {},
) =>
  workspaceTitle(pathname, {
    organization,
    project: undefined,
    item: undefined,
    ...extra,
  });

void test("organization surfaces name the organization", () => {
  assert.equal(title("/northstar"), "Home · Northstar · Lictory");
  assert.equal(title("/northstar/channels"), "Channels · Northstar · Lictory");
  assert.equal(
    title("/northstar/factory/machines"),
    "Machines · Northstar · Lictory",
  );
  assert.equal(title("/northstar/code"), "Code changes · Northstar · Lictory");
  assert.equal(title("/northstar/inbox"), "Inbox · Northstar · Lictory");
  assert.equal(title("/northstar/settings"), "Settings · Northstar · Lictory");
  assert.equal(title("/northstar/account"), "Account · Lictory");
});

void test("project surfaces name the project", () => {
  assert.equal(title("/northstar/pay", { project }), "Payments · Lictory");
  assert.equal(
    title("/northstar/pay/items", {
      project,
      organization: { ...organization, parts: { work: false } },
    }),
    "Tasks · Payments · Lictory",
  );
  assert.equal(
    title("/northstar/pay/epics", { project }),
    "All items · Payments · Lictory",
  );
  assert.equal(
    title("/northstar/pay/stories?status=draft".split("?")[0]!, {
      project,
    }),
    "All items · Payments · Lictory",
  );
  assert.equal(
    title("/northstar/pay/reviews", { project }),
    "Needs my review · Payments · Lictory",
  );
  assert.equal(
    title("/northstar/pay/views/blocked", { project }),
    "Blocked · Payments · Lictory",
  );
});

void test("item pages lead with the identifier and title", () => {
  assert.equal(
    title("/northstar/pay/epics/PAY-12", {
      project,
      item: { number: 12, title: "Partial cancellation" },
    }),
    "PAY-12 Partial cancellation · Payments · Lictory",
  );
  // Before the store has the item, the identifier from the URL is enough.
  assert.equal(
    title("/northstar/pay/stories/pay-3", { project }),
    "PAY-3 · Payments · Lictory",
  );
  // A UUID right after creation adds nothing useful.
  assert.equal(
    title("/northstar/pay/stories/3f1a8e1e-9d1c-4d34-9a3e-0f1e2d3c4b5a", {
      project,
    }),
    "Payments · Lictory",
  );
  assert.equal(title("/northstar/items/pay-7"), "PAY-7 · Lictory");
});

void test("Spaces name the space and the page", () => {
  assert.equal(title("/northstar/spaces"), "Spaces · Northstar · Lictory");
  const space = { name: "Handbook" };
  assert.equal(
    title("/northstar/spaces/handbook", { space }),
    "Handbook · Northstar · Lictory",
  );
  assert.equal(
    title("/northstar/spaces/handbook/pages/p1", {
      space,
      page: { title: "Refunds" },
    }),
    "Refunds · Handbook · Lictory",
  );
  assert.equal(
    title("/northstar/spaces/handbook/settings", { space }),
    "Settings · Handbook · Lictory",
  );
});
