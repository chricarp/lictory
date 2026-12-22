"use client";
import { memo, type CSSProperties } from "react";
import { hideUntilFound } from "@lictory/ui/row-window";

// Rows of a long list far from the viewport (a closed block of
// `useRowWindow`), drawn as one element of their height that assistive
// technology skips. Each row keeps its text for find-in-page in its own
// element, hidden until found and carrying the row's index, so a match
// draws that row; while hidden, the block's contents cost no style or
// layout.
export const RowBlock = memo(
  function RowBlock({
    as: Element = "li",
    start,
    height,
    heights,
    texts,
    className,
  }: {
    as?: "li" | "div";
    // Index of the block's first row in the list.
    start: number;
    // The block's height, gaps between its rows included.
    height: number;
    heights: readonly number[];
    texts: readonly string[];
    className?: string;
  }) {
    return (
      <Element
        aria-hidden
        data-row-block={start}
        style={{ height }}
        className={className}
      >
        <div ref={hideUntilFound}>
          {texts.map((text, i) => (
            <div
              key={start + i}
              ref={hideUntilFound}
              data-row-placeholder={start + i}
              style={rowStyle(heights[i] ?? 0)}
            >
              {text}
            </div>
          ))}
        </div>
      </Element>
    );
  },
  (a, b) =>
    a.as === b.as &&
    a.start === b.start &&
    a.height === b.height &&
    a.className === b.className &&
    same(a.heights, b.heights) &&
    same(a.texts, b.texts),
);

const rowStyle = (height: number): CSSProperties => ({
  height,
  overflow: "hidden",
});

function same<T>(a: readonly T[], b: readonly T[]) {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}
