import assert from "node:assert/strict";
import { test } from "node:test";
import { canonicalListQuery } from "@lictory/platform/lib/saved-view-query";

void test("a stored query keeps what the list's URL reader understands, in its order", () => {
  assert.equal(
    canonicalListQuery(
      "sort=priority&status=started,unstarted&q=+login+",
      true,
    ),
    "status=started%2Cunstarted&q=login&sort=priority",
  );
  assert.equal(canonicalListQuery("", true), "");
});

void test("unknown parameters and values the list no longer accepts are dropped", () => {
  assert.equal(
    canonicalListQuery(
      "redirect=https://example.test&status=started,shipped&priority=urgent,whenever&sort=chaos&view=abc",
      true,
    ),
    "status=started&priority=urgent",
  );
  // Nothing valid left in a filter removes the filter, not the list.
  assert.equal(canonicalListQuery("refinement=sideways", true), "");
});

void test("ids that no longer exist are dropped where the list knows its ids", () => {
  const known = {
    label: new Set(["l1"]),
    team: new Set(["t1", "none"]),
    assignee: new Set(["u1", "unassigned"]),
  };
  assert.equal(
    canonicalListQuery(
      "label=l1,gone&team=none,old&assignee=unassigned&type=x",
      true,
      known,
    ),
    // `type` is not checked here, so it stays as written.
    "type=x&team=none&assignee=unassigned&label=l1",
  );
});

void test("grouping is stored only when it differs from the list's default", () => {
  assert.equal(canonicalListQuery("group=1", true), "");
  assert.equal(canonicalListQuery("group=0", true), "group=0");
});
