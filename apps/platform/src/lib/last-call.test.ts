import assert from "node:assert/strict";
import { test } from "node:test";
import { lastCall } from "@lictory/platform/lib/last-call";

void test("the same arguments return the last result without computing", () => {
  let calls = 0;
  const items = [1, 2, 3];
  const sum = lastCall((list: number[], factor: number) => {
    calls++;
    return list.reduce((a, b) => a + b, 0) * factor;
  });
  assert.equal(sum(items, 2), 12);
  assert.equal(sum(items, 2), 12);
  assert.equal(calls, 1);
});

void test("a different argument computes again", () => {
  let calls = 0;
  const first = lastCall((list: number[]) => {
    calls++;
    return list.length;
  });
  const items = [1, 2];
  first(items);
  assert.equal(first([1, 2, 3]), 3);
  assert.equal(first(items), 2);
  assert.equal(calls, 3);
});
