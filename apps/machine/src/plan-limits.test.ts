import assert from "node:assert/strict";
import { test } from "node:test";
import { planLimits } from "@lictory/machine-protocol/sign-ins";
import { claudeWindows, codexWindows } from "@lictory/machine/plan-limits";

const claude = (rate_limits: unknown) =>
  claudeWindows({ response: { response: { rate_limits } } });
const codex = (rateLimits: unknown, rateLimitsByLimitId?: unknown) =>
  codexWindows({ result: { rateLimits, rateLimitsByLimitId } });
const valid = (windows: unknown) =>
  planLimits.parse({ checkedAt: new Date().toISOString(), windows });

void test("Claude's session, week, model and extra usage are read", () => {
  const windows = claude({
    five_hour: { utilization: 42.5, resets_at: "2026-12-31T15:00:00+00:00" },
    seven_day: { utilization: 130, resets_at: null },
    seven_day_opus: { utilization: 3, resets_at: null },
    model_scoped: [
      { display_name: "Opus\n" + "x".repeat(90), utilization: 7 },
      { display_name: "Sonnet", utilization: null },
    ],
    extra_usage: { is_enabled: true, utilization: 12 },
  });
  assert.deepEqual(
    windows.map((w) => [w.kind, w.usedPercent, w.minutes, w.resetsAt]),
    [
      ["session", 42.5, 300, "2026-12-31T15:00:00.000Z"],
      ["weekly", 100, 10_080, null],
      ["weekly", 7, 10_080, null],
      ["credit", 12, null, null],
    ],
  );
  assert.match(windows[2]!.model!, /^Opus x+$/);
  // Lictory refuses a machine's whole report for one bad line.
  valid(windows);
});

void test("Codex's windows are named by their length, and another model's limit is left out", () => {
  const limits = {
    primary: { usedPercent: 10, resetsAt: 1_798_700_000 },
    secondary: { usedPercent: 20, windowDurationMins: 43_200 },
    individualLimit: { remainingPercent: 25, resetsAt: 1_798_700_000 },
  };
  const windows = codex(limits);
  assert.deepEqual(
    windows.map((w) => [w.kind, w.usedPercent]),
    [
      ["session", 10],
      ["monthly", 20],
      ["credit", 75],
    ],
  );
  valid(windows);
  assert.equal(codex({ ...limits, planType: "free" })[0]!.kind, "monthly");
  assert.deepEqual(codex({ ...limits, limitId: "other" }), []);
  assert.equal(
    codex({ limitId: "other" }, { codex: limits })[0]!.usedPercent,
    10,
  );
});

void test("an answer that looks different is no answer", () => {
  for (const said of [null, {}, { error: { code: 1 } }, "text"]) {
    assert.deepEqual(claudeWindows(said), []);
    assert.deepEqual(codexWindows(said), []);
  }
  assert.deepEqual(claude(null), []);
  assert.deepEqual(
    claude({ five_hour: "soon", seven_day: { utilization: 5 } }).map(
      (w) => w.kind,
    ),
    ["weekly"],
  );
});
