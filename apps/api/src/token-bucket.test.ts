import assert from "node:assert/strict";
import { test } from "node:test";
import { tokenBuckets } from "@lictory/api/token-bucket";

void test("a bucket allows a burst, refuses with a retry time, and recovers as it refills", () => {
  const limit = tokenBuckets({ capacity: 3, refillPerSecond: 2 });
  const now = 1_000_000;
  for (let i = 0; i < 3; i++)
    assert.deepEqual(limit.take("a", { now }), { ok: true });
  assert.deepEqual(limit.take("a", { now }), { ok: false, retryAfter: 1 });
  // A refusal takes nothing: half a second later one token is back.
  assert.deepEqual(limit.take("a", { now: now + 500 }), { ok: true });
  assert.equal(limit.take("a", { now: now + 500 }).ok, false);
  // Never more than the capacity, however long it rested.
  for (let i = 0; i < 3; i++)
    assert.equal(limit.take("a", { now: now + 60_000 }).ok, true);
  assert.equal(limit.take("a", { now: now + 60_000 }).ok, false);
});

void test("each key has its own bucket", () => {
  const limit = tokenBuckets({ capacity: 2, refillPerSecond: 1 });
  const now = 2_000_000;
  assert.equal(limit.take("token-a", { now, cost: 2 }).ok, true);
  assert.equal(limit.take("token-a", { now }).ok, false);
  assert.deepEqual(limit.take("token-b", { now }), { ok: true });
});

void test("a request costs what it carries, at most the capacity", () => {
  const limit = tokenBuckets({ capacity: 10, refillPerSecond: 5 });
  const now = 3_000_000;
  assert.equal(limit.take("a", { now, cost: 8 }).ok, true);
  // Eight more need six tokens back: 1.2 s at five a second.
  assert.deepEqual(limit.take("a", { now, cost: 8 }), {
    ok: false,
    retryAfter: 2,
  });
  // A batch larger than the bucket passes once it is full again.
  assert.equal(limit.take("b", { now, cost: 500 }).ok, true);
  assert.deepEqual(limit.take("b", { now, cost: 500 }), {
    ok: false,
    retryAfter: 2,
  });
  assert.equal(limit.take("b", { now: now + 2_000, cost: 500 }).ok, true);
});
