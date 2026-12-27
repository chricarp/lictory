import assert from "node:assert/strict";
import { test } from "node:test";
import { takesSlot } from "@lictory/core/factory/entities";
import { sessionUsage } from "@lictory/core/factory/protocol";

void test("a session waiting on a person takes no runner slot", () => {
  assert.equal(takesSlot("running"), true);
  assert.equal(takesSlot("assigned"), true);
  assert.equal(takesSlot("waiting"), false);
  assert.equal(takesSlot("failed"), false);
});

void test("a coding tool’s usage is validated at the protocol", () => {
  const usage = {
    inputTokens: 41_000,
    outputTokens: 900,
    turns: 12,
    model: "claude-test",
    costUsd: 0.42,
  };
  assert.deepEqual(sessionUsage.parse(usage), usage);
  for (const wrong of [
    { ...usage, inputTokens: -1 },
    { ...usage, outputTokens: 1.5 },
    { ...usage, costUsd: -0.01 },
    { inputTokens: 1, outputTokens: 1 },
  ])
    assert.equal(sessionUsage.safeParse(wrong).success, false);
});
