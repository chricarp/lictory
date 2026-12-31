import assert from "node:assert/strict";
import { test } from "node:test";
import type { UsageBucket } from "@lictory/core/contracts/usage";
import {
  priceUnknown,
  ranked,
  summarize,
} from "@lictory/platform/components/usage/derive";
import { pace } from "@lictory/platform/components/usage/limit-pace";
import { curve, scaleTo } from "@lictory/platform/components/usage/usage-chart";

const bucket = (over: Partial<UsageBucket>): UsageBucket => ({
  at: "2026-12-30",
  tool: "claude",
  plan: false,
  model: "big",
  inputTokens: 100,
  cachedInputTokens: 60,
  cacheWriteTokens: 10,
  outputTokens: 20,
  costUsd: 1,
  cacheReadUsd: 0.1,
  cacheWriteUsd: 0.2,
  outputUsd: 0.4,
  cacheSavedUsd: 0.5,
  calls: 1,
  unpriced: 0,
  estimated: 0,
  ...over,
});
const unknown = {
  costUsd: null,
  cacheReadUsd: 0,
  cacheWriteUsd: 0,
  outputUsd: 0,
  cacheSavedUsd: 0,
  unpriced: 1,
};
const report = (buckets: UsageBucket[]) =>
  summarize({
    periods: ["2026-12-29", "2026-12-30", "2026-12-31"],
    buckets,
    sessions: { total: 3, byTool: [{ tool: "claude", count: 3 }] },
  });

void test("usage adds up by tool, model and period", () => {
  const s = report([
    bucket({}),
    bucket({ plan: true, at: "2026-12-31", costUsd: 3 }),
    bucket({ tool: null, model: "small", costUsd: 0.5, cacheReadUsd: 0 }),
  ]);
  assert.equal(s.total.cost, 4.5);
  assert.equal(s.total.tokens, 360);
  assert.equal(s.keys.cost, 1.5);
  assert.equal(s.plans.cost, 3);
  assert.deepEqual(
    s.series.map((r) => [r.tool, r.figures.cost, r.sessions]),
    [
      ["claude", 4, 3],
      ["lictory", 0.5, 0],
    ],
  );
  assert.deepEqual(
    s.periods.map((p) => [p.at, p.figures.cost, p.byTool.get("claude")?.cost]),
    [
      ["2026-12-29", 0, undefined],
      ["2026-12-30", 1.5, 1],
      ["2026-12-31", 3, 3],
    ],
  );
  assert.deepEqual(
    ranked(s.models, "cost").map((m) => [m.key, m.figures.calls]),
    [
      ["claude:big", 2],
      ["lictory:small", 1],
    ],
  );
});

void test("the parts of a cost make up the cost, also where nobody reported them", () => {
  const { total } = report([
    bucket({}),
    bucket({ costUsd: 2, cacheReadUsd: 0, cacheWriteUsd: 0, outputUsd: 0 }),
  ]);
  assert.equal(total.otherCost, 2);
  assert.ok(Math.abs(total.inputCost - 0.3) < 1e-9);
  const { inputCost, readCost, writeCost, outputCost, otherCost } = total;
  assert.ok(
    Math.abs(
      inputCost + readCost + writeCost + outputCost + otherCost - total.cost,
    ) < 1e-9,
  );
});

void test("an unknown price is not zero", () => {
  const none = report([bucket(unknown)]);
  assert.equal(priceUnknown(none.total), true);
  const some = report([bucket(unknown), bucket({})]);
  assert.equal(priceUnknown(some.total), false);
  assert.equal(some.total.unpriced, 1);
  assert.equal(priceUnknown(report([]).total), false);
});

void test("the scale ends on a round step above the peak", () => {
  assert.deepEqual(scaleTo(7.2, 0.01).ticks, [0, 2, 4, 6, 8]);
  assert.deepEqual(scaleTo(0, 1), { max: 0, ticks: [0] });
  assert.equal(scaleTo(2, 1).max, 2);
  // No step finer than the labels.
  assert.deepEqual(scaleTo(0.02, 0.01).ticks, [0, 0.01, 0.02]);
});

void test("a line never leaves the range of the values it joins", () => {
  const path = curve([
    { x: 0, y: 100 },
    { x: 10, y: 0 },
    { x: 20, y: 0 },
    { x: 30, y: 100 },
  ]);
  const ys = [...path.matchAll(/,(-?[\d.]+)/g)].map((m) => Number(m[1]));
  assert.equal(ys.length, 10);
  assert.ok(ys.every((y) => y >= 0 && y <= 100));
});

void test("a limit's mark is where even use would be, until the limit resets", () => {
  const at = "2026-12-31T10:00:00.000Z";
  const now = Date.parse(at);
  const window = { minutes: 300, resetsAt: "2026-12-31T11:00:00.000Z" };
  assert.deepEqual(pace(window, at, now), { reset: false, elapsed: 80 });
  assert.deepEqual(pace(window, at, now + 3_600_000), {
    reset: true,
    elapsed: null,
  });
  assert.equal(pace({ ...window, minutes: null }, at, now).elapsed, null);
  // A reset further away than the window is long says nothing about pace.
  assert.equal(pace({ ...window, minutes: 30 }, at, now).elapsed, null);
});
