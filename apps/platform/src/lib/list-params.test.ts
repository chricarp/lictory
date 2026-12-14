import assert from "node:assert/strict";
import { test } from "node:test";
import {
  readChoice,
  readListState,
  writeListState,
  writeParams,
} from "@lictory/platform/lib/list-params";

const states = ["open", "merged", "closed"] as const;

void test("a choice reads from the URL, and anything else reads as the default", () => {
  const read = (query: string) =>
    readChoice(new URLSearchParams(query), "state", states);
  assert.equal(read("state=merged"), "merged");
  assert.equal(read(""), "open");
  assert.equal(read("state=deleted"), "open");
  assert.equal(read("state="), "open");
});

void test("writing parameters sets values, drops defaults and keeps the rest", () => {
  const next = writeParams(
    new URLSearchParams("repository=r1&tab=issues&who=mine"),
    { state: "closed", who: undefined, project: null, repository: "" },
  );
  assert.equal(next.toString(), "tab=issues&state=closed");
});

void test("writing parameters leaves the current ones untouched", () => {
  const current = new URLSearchParams("status=failed");
  writeParams(current, { status: undefined });
  assert.equal(current.toString(), "status=failed");
});

void test("a filtered list's state survives a round trip through the URL", () => {
  const state = readListState(
    new URLSearchParams("status=started&assignee=u1,u2&sort=priority&q=refund"),
    true,
  );
  const written = writeListState(new URLSearchParams(), state, true);
  assert.equal(
    written.toString(),
    "status=started&assignee=u1%2Cu2&q=refund&sort=priority",
  );
  assert.deepEqual(readListState(written, true), state);
  // The defaults stay out of the URL.
  assert.equal(
    writeListState(
      new URLSearchParams(),
      readListState(new URLSearchParams(), true),
      true,
    ).toString(),
    "",
  );
});
