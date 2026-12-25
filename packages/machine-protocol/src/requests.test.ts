import assert from "node:assert/strict";
import { test } from "node:test";
import { requestedAction } from "./requests";

void test("an action reads as what it does, and nothing in it is left out", () => {
  assert.equal(
    requestedAction({ kind: "command", request: "npm test\ncwd /x" }),
    "npm test\ncwd /x",
  );
  assert.match(
    requestedAction({ command: "make", cwd: "/x" }) ?? "",
    /^make\n[^]*\/x$/,
  );
  assert.equal(requestedAction("make"), "make");
  assert.equal(requestedAction(null), null);
  const acts: Record<string, string>[] = [
    { kind: "command", request: "make", env: "production" },
    { command: "make", cwd: "/x", kind: "command" },
    { command: "make" },
  ];
  for (const more of acts)
    for (const value of Object.values(more))
      assert.ok(requestedAction(more)?.includes(value));
});
