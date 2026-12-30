import type { IterationMode } from "@lictory/core/contracts/protocol";
import { tr, activeLocale, listText } from "@lictory/core/i18n/text";

export type SelectionState = {
  ids: ReadonlySet<string>;
  anchorId: string | null;
};

export const emptySelection: SelectionState = {
  ids: new Set(),
  anchorId: null,
};

// Deduplicates display order (e.g. review queues can list one item under two
// responsibilities) while preserving first-seen order.
export function uniqueOrder(orderedIds: readonly string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const id of orderedIds) {
    if (seen.has(id)) continue;
    seen.add(id);
    result.push(id);
  }
  return result;
}

// Selection follows the current filtered order: hidden or removed items drop
// out instead of lingering unseen behind a filter.
export function pruneSelection(
  state: SelectionState,
  orderedIds: readonly string[],
): SelectionState {
  if (state.ids.size === 0 && state.anchorId === null) return state;
  const visible = new Set(orderedIds);
  let changed = false;
  const nextIds = new Set<string>();
  for (const id of state.ids) {
    if (visible.has(id)) nextIds.add(id);
    else changed = true;
  }
  const nextAnchor =
    state.anchorId && visible.has(state.anchorId) ? state.anchorId : null;
  if (!changed && nextAnchor === state.anchorId) return state;
  return { ids: nextIds, anchorId: nextAnchor };
}

export function selectedInOrder<T extends { id: string }>(
  items: readonly T[],
  ids: ReadonlySet<string>,
): T[] {
  if (ids.size === 0) return [];
  const seen = new Set<string>();
  const result: T[] = [];
  for (const item of items) {
    if (!ids.has(item.id) || seen.has(item.id)) continue;
    seen.add(item.id);
    result.push(item);
  }
  return result;
}

// Toggles one item, or applies the clicked item's target state across the
// contiguous visible range from `anchorId` when Shift is held.
export function toggleSelection(
  state: SelectionState,
  targetId: string,
  orderedIds: readonly string[],
  options: { shiftKey?: boolean } = {},
): SelectionState {
  const order = uniqueOrder(orderedIds);
  const targetIndex = order.indexOf(targetId);
  if (targetIndex === -1) return state;
  const next = new Set(state.ids);
  const select = !next.has(targetId);
  const anchorIndex =
    options.shiftKey && state.anchorId !== null
      ? order.indexOf(state.anchorId)
      : -1;
  if (options.shiftKey && anchorIndex !== -1) {
    const start = Math.min(anchorIndex, targetIndex);
    const end = Math.max(anchorIndex, targetIndex);
    for (let index = start; index <= end; index++) {
      const id = order[index]!;
      if (select) next.add(id);
      else next.delete(id);
    }
    return { ids: next, anchorId: state.anchorId };
  }
  if (select) next.add(targetId);
  else next.delete(targetId);
  return { ids: next, anchorId: targetId };
}

export type BulkActionKind =
  | { type: "status"; label: string }
  | { type: "priority"; label: string }
  | { type: "assignee"; label: string | null }
  | { type: "iteration"; label: string | null; mode: IterationMode }
  | { type: "archive" }
  | { type: "restore" };

export type BulkFailure = {
  id: string;
  key: string;
  reason: string;
};

export type BulkOutcomeReport = {
  tone: "success" | "error";
  title: string;
  description?: string;
  remainingIds: string[];
};

// What happened to `count` items: "3 moved to In Progress".
function doneTitle(action: BulkActionKind, count: number): string {
  switch (action.type) {
    case "status":
      return tr("{count} moved to {name}", { count, name: action.label });
    case "priority":
      return tr("{count} set to {priority} priority", {
        count,
        priority: action.label,
      });
    case "assignee":
      return action.label
        ? tr("{count} assigned to {name}", { count, name: action.label })
        : tr("{count} unassigned", { count });
    case "iteration":
      return action.label
        ? tr("{count} moved to {name}", { count, name: action.label })
        : action.mode === "automatic"
          ? tr("{count} removed from cycle", { count })
          : tr("{count} removed from sprint", { count });
    case "archive":
      return tr("{count} archived", { count });
    case "restore":
      return tr("{count} restored", { count });
  }
}

// The same when only `count` of `total` items changed.
function partlyDoneTitle(
  action: BulkActionKind,
  count: number,
  total: number,
): string {
  switch (action.type) {
    case "status":
      return tr("{count} of {total} moved to {name}", {
        count,
        total,
        name: action.label,
      });
    case "priority":
      return tr("{count} of {total} set to {priority} priority", {
        count,
        total,
        priority: action.label,
      });
    case "assignee":
      return action.label
        ? tr("{count} of {total} assigned to {name}", {
            count,
            total,
            name: action.label,
          })
        : tr("{count} of {total} unassigned", { count, total });
    case "iteration":
      return action.label
        ? tr("{count} of {total} moved to {name}", {
            count,
            total,
            name: action.label,
          })
        : action.mode === "automatic"
          ? tr("{count} of {total} removed from cycle", { count, total })
          : tr("{count} of {total} removed from sprint", { count, total });
    case "archive":
      return tr("{count} of {total} archived", { count, total });
    case "restore":
      return tr("{count} of {total} restored", { count, total });
  }
}

function stripKeyPrefix(
  key: string,
  reason: string,
): {
  prefixed: boolean;
  text: string;
} {
  const trimmed = reason.trim();
  if (trimmed.startsWith(`${key} `)) {
    return { prefixed: true, text: trimmed.slice(key.length + 1) };
  }
  return { prefixed: false, text: trimmed };
}

function formatFailureGroup(
  keys: readonly string[],
  prefixed: boolean,
  text: string,
): string {
  const subject = listText(keys);
  // The reason is about one item ("PAY-1 is …"). Only English is made plural
  // here; other languages name the items before it.
  if (prefixed && (keys.length === 1 || activeLocale() === "en")) {
    const predicate =
      keys.length > 1 && text.startsWith("is ") ? `are ${text.slice(3)}` : text;
    return `${subject} ${predicate}`;
  }
  return `${subject}: ${text}`;
}

export function formatBulkFailures(failures: readonly BulkFailure[]): string {
  const groups: {
    keys: string[];
    prefixed: boolean;
    text: string;
  }[] = [];
  const bySignature = new Map<string, (typeof groups)[number]>();
  for (const failure of failures) {
    const { prefixed, text } = stripKeyPrefix(failure.key, failure.reason);
    const signature = `${prefixed ? "1" : "0"}:${text}`;
    const existing = bySignature.get(signature);
    if (existing) {
      existing.keys.push(failure.key);
    } else {
      const group = { keys: [failure.key], prefixed, text };
      bySignature.set(signature, group);
      groups.push(group);
    }
  }
  // Three reasons at most; every other failed item is still named.
  const shown = groups.slice(0, 3);
  const rest = groups.slice(3).flatMap((group) => group.keys);
  const parts = shown.map((group) =>
    formatFailureGroup(group.keys, group.prefixed, group.text),
  );
  if (rest.length > 0)
    parts.push(tr("{items} also failed.", { items: listText(rest) }));
  return parts.join(" ");
}

export function formatBulkOutcome(
  action: BulkActionKind,
  total: number,
  failures: readonly BulkFailure[],
): BulkOutcomeReport {
  const succeeded = total - failures.length;
  if (failures.length === 0) {
    return {
      tone: "success",
      title: doneTitle(action, total),
      remainingIds: [],
    };
  }
  const description = formatBulkFailures(failures);
  return {
    tone: "error",
    title:
      succeeded > 0 || total > 1
        ? partlyDoneTitle(action, succeeded, total)
        : tr("Change not applied"),
    description,
    remainingIds: failures.map((failure) => failure.id),
  };
}
