import assert from "node:assert/strict";
import { test } from "node:test";
import { changed } from "@lictory/machine/engine/upstream";

void test("a place that is gone or there twice stops the engine and is named", () => {
  const change = { name: "the briefing", file: "a-", find: "x", put: "y" };
  assert.equal(changed("axb", [change]), "ayb");
  assert.throws(() => changed("ab", [change]), /the briefing/);
  assert.throws(() => changed("xx", [change]), /the briefing/);
});
