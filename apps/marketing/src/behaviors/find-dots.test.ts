import { test } from "node:test";
import assert from "node:assert/strict";
import { findDots, radius, side } from "./find-dots";

/** A drawing from text: # is ink, anything else is not. */
function drawing(...rows: string[]) {
  const width = rows[0]!.length;
  const pixels = new Uint8ClampedArray(width * rows.length * 4);
  [...rows.join("")].forEach((pixel, i) => {
    pixels[i * 4 + 3] = pixel === "#" ? 255 : 0;
  });
  return { pixels, width, height: rows.length };
}

/** The drawing again, from each dot's own pixels, counting how often. */
function redraw(
  { owners, homes, count }: ReturnType<typeof findDots>,
  width: number,
  height: number,
) {
  const drawn = Array<number>(width * height).fill(0);
  for (let dot = 0; dot < count; dot++)
    for (let cell = 0; cell < side * side; cell++) {
      const x = homes[dot * 2]! + (cell % side) - radius;
      const y = homes[dot * 2 + 1]! + Math.floor(cell / side) - radius;
      if (x < 0 || y < 0 || x >= width || y >= height) continue;
      if (owners[y * width + x] === cell) drawn[y * width + x]!++;
    }
  return drawn;
}

void test("a dot that stands alone is one dot, held at its center", () => {
  const { pixels, width, height } = drawing(
    ".......",
    "..###..",
    "..###..",
    "..###..",
    ".......",
  );
  const { homes, count } = findDots(pixels, width, height);
  assert.equal(count, 1);
  assert.deepEqual([...homes], [3, 2]);
});

void test("dots that touch, also at the edges, draw every pixel of ink once", () => {
  const { pixels, width, height } = drawing(
    "####..####.#",
    "############",
    "#.####..####",
    "########.###",
    "..##########",
    "#..#.#######",
  );
  const drawn = redraw(findDots(pixels, width, height), width, height);
  assert.deepEqual(
    drawn,
    drawn.map((_, i) => (pixels[i * 4 + 3] ? 1 : 0)),
  );
});
