import assert from "node:assert/strict";
import { test } from "node:test";
import { recentFirst } from "@lictory/platform/components/shell/palette-match";

const entry = (id: number, updatedAt: string) => ({ id, item: { updatedAt } });

void test("the palette keeps the most recent matches in a stable sort's order", () => {
  let seed = 7;
  const rand = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff);
  // Few distinct times, so ties are common.
  const entries = Array.from({ length: 2000 }, (_, id) =>
    entry(
      id,
      `2026-12-${String(10 + (rand() % 5)).padStart(2, "0")}T0${rand() % 3}:00:00.000Z`,
    ),
  );
  for (const limit of [1, 12, 50]) {
    const matches = (e: { id: number }) => e.id % 3 !== 0;
    const expected = entries
      .filter(matches)
      .sort((a, b) => b.item.updatedAt.localeCompare(a.item.updatedAt))
      .slice(0, limit);
    assert.deepEqual(recentFirst(entries, matches, limit), expected);
  }
  assert.deepEqual(
    recentFirst(entries, () => false, 12),
    [],
  );
});
