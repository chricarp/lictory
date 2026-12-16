import assert from "node:assert/strict";
import { test } from "node:test";
import { BLOCK_ROWS, rowBlocks, rowOffsets, visibleRange } from "./row-window";

void test("offsets are the running sum of the row heights", () => {
  assert.deepEqual([...rowOffsets([40, 56, 40])], [0, 40, 96, 136]);
  assert.deepEqual([...rowOffsets([])], [0]);
});

void test("a gap between rows moves every later row down", () => {
  assert.deepEqual([...rowOffsets([40, 56, 40], 6)], [0, 46, 108, 154]);
  // Card 500 of a column with 98 px cards 6 px apart starts at 52,000 px:
  // without the gaps the window would sit 3,000 px further down.
  const offsets = rowOffsets(
    Array.from({ length: 1000 }, () => 98),
    6,
  );
  assert.deepEqual(visibleRange(offsets, 52_000, 52_100, 0), {
    start: 500,
    end: 501,
  });
});

void test("the window holds the rows that meet the viewport, widened by the overscan", () => {
  const offsets = rowOffsets(Array.from({ length: 1000 }, () => 40));
  // Rows 0–24 fill a 1,000 px viewport at the top.
  assert.deepEqual(visibleRange(offsets, 0, 1000, 0), { start: 0, end: 25 });
  // A row that only touches the bottom edge is outside.
  assert.deepEqual(visibleRange(offsets, 0, 999, 0), { start: 0, end: 25 });
  assert.deepEqual(visibleRange(offsets, 0, 1001, 0), { start: 0, end: 26 });
  // Scrolled to 4,000 px with 400 px drawn ahead on each side.
  assert.deepEqual(visibleRange(offsets, 4000, 5000, 400), {
    start: 90,
    end: 135,
  });
  // Near the end, the window stops at the last row.
  assert.deepEqual(visibleRange(offsets, 39_500, 40_500, 0), {
    start: 987,
    end: 1000,
  });
});

void test("a list away from the viewport draws nothing", () => {
  const offsets = rowOffsets(Array.from({ length: 100 }, () => 40));
  // The list starts 10,000 px below the viewport's top.
  assert.deepEqual(visibleRange(offsets, -10_000, -9000, 600), {
    start: 0,
    end: 0,
  });
  // Scrolled past its end.
  assert.deepEqual(visibleRange(offsets, 5000, 6000, 600), {
    start: 0,
    end: 0,
  });
  assert.deepEqual(visibleRange(rowOffsets([]), 0, 1000), {
    start: 0,
    end: 0,
  });
});

void test("rows of different heights are found by their offsets", () => {
  const offsets = rowOffsets([40, 120, 40, 40, 300, 40]);
  // 150–200 px falls in the second row (40–160) and the third (160–200).
  assert.deepEqual(visibleRange(offsets, 150, 200, 0), { start: 1, end: 3 });
  assert.deepEqual(visibleRange(offsets, 250, 260, 0), { start: 4, end: 5 });
});

void test("rows away from the window are drawn in closed blocks", () => {
  const offsets = rowOffsets(Array.from({ length: 230 }, () => 40));
  const blocks = rowBlocks(offsets, { start: 60, end: 90 }, new Set());
  assert.deepEqual(
    blocks.map((b) => [b.start, b.end, b.open, b.height]),
    [
      [0, BLOCK_ROWS, false, BLOCK_ROWS * 40],
      [50, 100, true, 2000],
      [100, 150, false, 2000],
      [150, 200, false, 2000],
      [200, 230, false, 1200],
    ],
  );
});

void test("a kept row opens its block, and a block leaves out its last gap", () => {
  const offsets = rowOffsets(
    Array.from({ length: 120 }, () => 98),
    6,
  );
  const blocks = rowBlocks(offsets, { start: 0, end: 10 }, new Set([110]), 6);
  assert.deepEqual(
    blocks.map((b) => b.open),
    [true, false, true],
  );
  // 50 cards and the 49 gaps between them.
  assert.equal(blocks[1]!.height, 50 * 98 + 49 * 6);
});
