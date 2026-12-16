"use client";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { flushSync } from "react-dom";

// Long lists draw only the rows near the viewport. Every other row is a
// placeholder of the row's height, so the scroll height, the order of the
// list and the browser's find-in-page stay as they were: a placeholder
// holds the row's searchable text, hidden until found, and a match draws
// the row. Rows that hold focus, the keyboard cursor or
// an open menu stay drawn wherever they are (`keep`).

// Rows above and below the viewport drawn ahead of scrolling, in pixels.
const OVERSCAN_PX = 600;
// Lists this short are drawn whole.
const MIN_COUNT = 60;
// Before the viewport is known: enough rows for a tall window.
const FIRST_PASS_PX = 1600;
// Rows far from the viewport are drawn in blocks of this many, one element
// each (`RowBlock`): a page restyles and lays out a few hundred elements
// instead of one or two per row.
export const BLOCK_ROWS = 50;

export type RowRange = { start: number; end: number };

// Rows [start, end). An open block draws its rows one by one (`drawn`, or a
// placeholder); a closed one is a single `RowBlock` of `height` pixels.
export type RowBlockSpan = {
  start: number;
  end: number;
  open: boolean;
  height: number;
};

// The list in blocks of BLOCK_ROWS: open where they meet `range` or hold a
// kept row. `offsets` include the gap after every row; a block's height
// leaves out its last one, which the list puts between elements itself.
export function rowBlocks(
  offsets: Float64Array,
  range: RowRange,
  kept: ReadonlySet<number>,
  gap = 0,
): RowBlockSpan[] {
  const count = offsets.length - 1;
  const blocks: RowBlockSpan[] = [];
  for (let start = 0; start < count; start += BLOCK_ROWS) {
    const end = Math.min(count, start + BLOCK_ROWS);
    let open = start < range.end && end > range.start;
    if (!open)
      for (const index of kept)
        if (index >= start && index < end) {
          open = true;
          break;
        }
    blocks.push({
      start,
      end,
      open,
      height: offsets[end]! - offsets[start]! - gap,
    });
  }
  return blocks;
}

// Offsets of each row's top (prefix sums of the heights and the gaps
// between rows), length count + 1.
export function rowOffsets(heights: readonly number[], gap = 0) {
  const offsets = new Float64Array(heights.length + 1);
  for (let i = 0; i < heights.length; i++)
    offsets[i + 1] = offsets[i]! + heights[i]! + gap;
  return offsets;
}

// The first row whose bottom is below `y`.
function rowAt(offsets: Float64Array, y: number) {
  let low = 0;
  let high = offsets.length - 2;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (offsets[mid + 1]! <= y) low = mid + 1;
    else high = mid;
  }
  return Math.max(0, low);
}

// How many rows start above `y`.
function rowsAbove(offsets: Float64Array, y: number) {
  let low = 0;
  let high = offsets.length - 1;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (offsets[mid]! < y) low = mid + 1;
    else high = mid;
  }
  return low;
}

// Rows [start, end) that intersect [top, bottom] in list coordinates,
// widened by `overscan` on both sides.
export function visibleRange(
  offsets: Float64Array,
  top: number,
  bottom: number,
  overscan = OVERSCAN_PX,
): RowRange {
  const count = offsets.length - 1;
  if (count <= 0) return { start: 0, end: 0 };
  const from = Math.max(0, top - overscan);
  const to = bottom + overscan;
  if (to <= 0 || from >= offsets[count]!) return { start: 0, end: 0 };
  return { start: rowAt(offsets, from), end: rowsAbove(offsets, to) };
}

// The row that holds focus, or that focus is about to return to, stays drawn
// in whichever list shows it: one row per page, kept by its key.
let pinnedKey: string | null = null;
const pinListeners = new Set<() => void>();
const subscribePin = (listener: () => void) => {
  pinListeners.add(listener);
  return () => pinListeners.delete(listener);
};
const readPin = () => pinnedKey;

/** Keeps the row with this key drawn, wherever it moves, until another row is
 * pinned. Call it before moving focus to a row that may be off screen. */
export function pinRow(key: string | null) {
  if (pinnedKey === key) return;
  pinnedKey = key;
  for (const listener of pinListeners) listener();
}

// The nearest ancestor that scrolls vertically. One that scrolls only
// sideways also computes `overflow-y: auto`, so it must have more content
// than height too; without one, the window is the view.
function scrollParent(node: HTMLElement | null): HTMLElement | null {
  for (let el = node?.parentElement; el; el = el.parentElement) {
    const { overflowY } = getComputedStyle(el);
    if (
      (overflowY === "auto" || overflowY === "scroll") &&
      el.scrollHeight > el.clientHeight + 1
    )
      return el;
  }
  return null;
}

// Lists place their windows after a commit, before the browser paints, all
// together: a list reading the layout right after its own commit would force
// a layout between the other lists' changes, once per list on the page.
const placing = new Set<() => void>();
function placeAfterCommit(place: () => void) {
  if (!placing.size)
    queueMicrotask(() => {
      const lists = [...placing];
      placing.clear();
      flushSync(() => {
        for (const placeList of lists) placeList();
      });
    });
  placing.add(place);
}

export type RowWindow = {
  // Whether the list is long enough to be windowed.
  windowed: boolean;
  // Attach to the element that contains the rows (a `ul`).
  listRef: (node: HTMLElement | null) => void;
  // The rows in blocks: a closed block is one `RowBlock`; in an open one,
  // row `index` is drawn when `drawn(index)`, otherwise a placeholder of
  // `height(index)` that carries `data-row-placeholder={index}` and holds
  // the row's text in a child with `ref={hideUntilFound}`.
  blocks: readonly RowBlockSpan[];
  drawn: (index: number) => boolean;
  height: (index: number) => number;
  // Attach `measure(key)` to the drawn row with that key as its `ref`, to
  // measure its height.
  measure: (key: string) => Measure;
};

export type Measure = (node: HTMLElement | null) => void;

/**
 * Draws the rows of a long list near the viewport of its scrolling ancestor.
 * `estimate(index)` is a row's height before it was drawn; drawn rows are
 * measured. `keys` identify rows so measurements follow them across
 * reorderings. `keep` lists indexes that stay drawn.
 */
export function useRowWindow({
  keys,
  estimate,
  keep = [],
  gap = 0,
  positions = false,
}: {
  keys: readonly string[];
  estimate: (index: number) => number;
  keep?: readonly (number | undefined | null)[];
  // Space between rows (the list's flex or grid gap), in pixels.
  gap?: number;
  // List items: drawn rows carry their place among all rows
  // (`aria-posinset`, `aria-setsize`), which assistive technology cannot
  // count from the rows drawn. Set on the measured element without a
  // render, so rows that only moved are not drawn again.
  positions?: boolean;
}): RowWindow {
  const count = keys.length;
  const windowed = count > MIN_COUNT;
  // Heights of the rows drawn so far, by key: `known` as the observer
  // reports them, `measured` as of the last render.
  const known = useRef(new Map<string, number>());
  const [measured, setMeasured] = useState<ReadonlyMap<string, number>>(
    () => new Map(),
  );
  const heights = useMemo(() => {
    const sizes = new Array<number>(count);
    for (let i = 0; i < count; i++)
      sizes[i] = measured.get(keys[i]!) ?? estimate(i);
    return sizes;
  }, [keys, count, measured, estimate]);
  const offsets = useMemo(() => rowOffsets(heights, gap), [heights, gap]);
  const offsetsRef = useRef(offsets);
  const [range, setRange] = useState<RowRange>(() =>
    visibleRange(offsets, 0, FIRST_PASS_PX, 0),
  );
  // Rows found by find-in-page stay drawn until the next scroll moves the
  // window past them.
  const [found, setFound] = useState<number | null>(null);
  const list = useRef<HTMLElement | null>(null);
  const scroller = useRef<HTMLElement | null>(null);
  const frame = useRef(0);

  const update = useCallback(() => {
    frame.current = 0;
    const node = list.current;
    const parent = scroller.current;
    if (!node) return;
    // What can be seen: the nearest scrolling ancestor, within the window
    // (an ancestor that only scrolls sideways, or does not limit its
    // height, shows what the window shows).
    const view = parent?.getBoundingClientRect();
    const viewTop = Math.max(view ? view.top : 0, 0);
    const viewBottom = Math.min(
      view ? view.bottom : window.innerHeight,
      window.innerHeight,
    );
    const listTop = node.getBoundingClientRect().top;
    const next = visibleRange(
      offsetsRef.current,
      viewTop - listTop,
      viewBottom - listTop,
    );
    setRange((current) =>
      current.start === next.start && current.end === next.end ? current : next,
    );
  }, []);
  const schedule = useCallback(() => {
    if (!frame.current) frame.current = requestAnimationFrame(update);
  }, [update]);

  const [listNode, setListNode] = useState<HTMLElement | null>(null);
  const listRef = useCallback((node: HTMLElement | null) => {
    list.current = node;
    setListNode(node);
  }, []);
  // The scroller's own size changes (a resized pane) move the window too.
  const scrollerSize = useRef<ResizeObserver | null>(null);
  const place = useCallback(() => {
    const node = list.current;
    if (!node) return;
    // Walking up reads computed styles: only while no scroller is known or
    // the known one stopped scrolling.
    const held = scroller.current;
    const next =
      held?.isConnected &&
      held.contains(node) &&
      held.scrollHeight > held.clientHeight + 1
        ? held
        : scrollParent(node);
    if (next !== held) {
      scroller.current = next;
      scrollerSize.current?.disconnect();
      if (next) scrollerSize.current?.observe(next);
    }
    update();
  }, [update]);
  useLayoutEffect(() => {
    offsetsRef.current = offsets;
    if (windowed && listNode) placeAfterCommit(place);
  }, [windowed, listNode, offsets, place]);
  useEffect(() => {
    if (!windowed || !listNode) return;
    // Any scroll can move the list: its own scroller's, or an outer one's.
    const onScroll = () => {
      setFound(null);
      schedule();
    };
    const scrolls = { capture: true, passive: true } as const;
    window.addEventListener("scroll", onScroll, scrolls);
    window.addEventListener("resize", schedule);
    scrollerSize.current = new ResizeObserver(schedule);
    if (scroller.current) scrollerSize.current.observe(scroller.current);
    // Find-in-page revealed a placeholder: draw its row.
    const onMatch = (event: Event) => {
      const placeholder =
        event.target instanceof Element
          ? event.target.closest<HTMLElement>("[data-row-placeholder]")
          : null;
      const index = placeholder?.dataset.rowPlaceholder;
      if (index !== undefined) setFound(Number(index));
    };
    listNode.addEventListener("beforematch", onMatch, true);
    // Focus inside a row pins it, so it stays drawn when it moves.
    const onFocus = (event: FocusEvent) => {
      for (
        let el = event.target as Element | null;
        el && el !== listNode;
        el = el.parentElement
      ) {
        const key = nodes.current.get(el);
        if (key !== undefined) return pinRow(key);
      }
    };
    listNode.addEventListener("focusin", onFocus);
    return () => {
      window.removeEventListener("scroll", onScroll, scrolls);
      window.removeEventListener("resize", schedule);
      scrollerSize.current?.disconnect();
      scrollerSize.current = null;
      listNode.removeEventListener("beforematch", onMatch, true);
      listNode.removeEventListener("focusin", onFocus);
      if (frame.current) cancelAnimationFrame(frame.current);
      frame.current = 0;
    };
  }, [windowed, listNode, schedule]);

  // Drawn rows report their height; a change re-lays the window.
  const observer = useRef<ResizeObserver | null>(null);
  const nodes = useRef(new Map<Element, string>());
  const pending = useRef(0);
  useEffect(() => {
    if (!windowed) return;
    const watched = nodes.current;
    observer.current = new ResizeObserver((entries) => {
      let changed = false;
      for (const entry of entries) {
        const key = watched.get(entry.target);
        if (key === undefined) continue;
        const height =
          entry.borderBoxSize?.[0]?.blockSize ??
          (entry.target as HTMLElement).offsetHeight;
        if (!height) continue;
        if (known.current.get(key) !== height) {
          known.current.set(key, height);
          changed = true;
        }
      }
      if (changed && !pending.current)
        pending.current = requestAnimationFrame(() => {
          pending.current = 0;
          setMeasured(new Map(known.current));
        });
    });
    for (const node of watched.keys()) observer.current.observe(node);
    return () => {
      observer.current?.disconnect();
      observer.current = null;
      if (pending.current) cancelAnimationFrame(pending.current);
      pending.current = 0;
    };
  }, [windowed]);
  // One measuring ref per key, kept while the key is in the list: a row
  // whose ref changed would render again. Components that merge refs detach
  // and attach the same element when they render themselves; its place
  // stays, and is removed only when the element left for good.
  const measures = useRef(new Map<string, Measure>());
  const measure = useCallback(
    (key: string) => {
      if (!windowed) return measureNothing;
      let ref = measures.current.get(key);
      if (!ref) {
        let current: HTMLElement | null = null;
        ref = (node: HTMLElement | null) => {
          if (node === current) return;
          const before = current;
          if (before) {
            observer.current?.unobserve(before);
            nodes.current.delete(before);
            queueMicrotask(() => {
              if (nodes.current.has(before)) return;
              before.removeAttribute("aria-posinset");
              before.removeAttribute("aria-setsize");
            });
          }
          current = node;
          if (node) {
            nodes.current.set(node, key);
            observer.current?.observe(node);
          }
        };
        measures.current.set(key, ref);
      }
      return ref;
    },
    [windowed],
  );
  useEffect(() => {
    const cached = measures.current;
    if (cached.size <= keys.length) return;
    const live = new Set(keys);
    for (const key of cached.keys()) if (!live.has(key)) cached.delete(key);
  }, [keys]);

  const pinned = useSyncExternalStore(subscribePin, readPin, readPin);
  const pinnedIndex = useMemo(
    () => (windowed && pinned !== null ? keys.indexOf(pinned) : -1),
    [windowed, keys, pinned],
  );
  const indexOf = useMemo(
    () =>
      positions && windowed ? new Map(keys.map((key, i) => [key, i])) : null,
    [positions, windowed, keys],
  );
  useLayoutEffect(() => {
    if (!indexOf) return;
    const size = String(indexOf.size);
    for (const [node, key] of nodes.current) {
      const index = indexOf.get(key);
      if (index === undefined) continue;
      const place = String(index + 1);
      if (node.getAttribute("aria-posinset") !== place)
        node.setAttribute("aria-posinset", place);
      if (node.getAttribute("aria-setsize") !== size)
        node.setAttribute("aria-setsize", size);
    }
  });

  const keepKey = [...keep, found, pinnedIndex].join(",");
  const kept = useMemo(
    () =>
      new Set(
        keepKey
          .split(",")
          .filter(Boolean)
          .map(Number)
          .filter((index) => Number.isInteger(index)),
      ),
    [keepKey],
  );
  const drawn = useCallback(
    (index: number) =>
      !windowed ||
      (index >= range.start && index < range.end) ||
      kept.has(index),
    [windowed, range, kept],
  );
  const height = useCallback((index: number) => heights[index] ?? 0, [heights]);
  const blocks = useMemo(
    () =>
      windowed
        ? rowBlocks(offsets, range, kept, gap)
        : [{ start: 0, end: count, open: true, height: 0 }],
    [windowed, offsets, range, kept, gap, count],
  );
  return { windowed, listRef, blocks, drawn, height, measure };
}

// A list drawn whole measures nothing.
const measureNothing: Measure = () => undefined;
// A placeholder's text is hidden until find-in-page matches it (React has
// no `hidden="until-found"`, so it is set on the element itself). Put it on a
// child of the placeholder: browsers without `until-found` hide the child
// entirely, and the placeholder keeps the row's height.
export function hideUntilFound(node: HTMLElement | null) {
  if (node && node.getAttribute("hidden") !== "until-found")
    node.setAttribute("hidden", "until-found");
}
