import {
  categoryOrder,
  priorityOrder,
  refinementOrder,
  type Filters,
} from "@lictory/core/lib/work-items";
import {
  readListState,
  writeListState,
} from "@lictory/platform/lib/list-params";

// Values a stored list query may still name: ids that exist now (with the
// filters' own "none" / "unassigned"). A filter left out is not checked.
export type KnownListValues = Partial<
  Record<
    "type" | "team" | "assignee" | "parent" | "label" | "milestone",
    ReadonlySet<string>
  >
>;

// A list query as the list itself writes it, for saved views: read by the
// URL's own reader (lib/list-params.ts), so unknown parameters, values the
// list no longer accepts and ids that no longer exist are dropped, never
// interpreted as anything else.
export function canonicalListQuery(
  query: string,
  defaultGroup: boolean,
  known: KnownListValues = {},
): string {
  const state = readListState(new URLSearchParams(query), defaultGroup);
  const f = state.filters;
  const filters: Filters = {
    ...f,
    status: only(f.status, categoryOrder),
    refinement: only(f.refinement, refinementOrder),
    priority: only(f.priority, priorityOrder),
    type: only(f.type, known.type),
    team: only(f.team, known.team),
    assignee: only(f.assignee, known.assignee),
    parent: only(f.parent, known.parent),
    label: only(f.label, known.label),
    milestone: only(f.milestone, known.milestone),
  };
  return writeListState(
    new URLSearchParams(),
    { ...state, filters },
    defaultGroup,
  ).toString();
}

function only<T extends string>(
  values: T[] | undefined,
  allowed: ReadonlySet<string> | readonly string[] | undefined,
) {
  if (!values || !allowed) return values;
  const set: ReadonlySet<string> =
    allowed instanceof Set ? allowed : new Set(allowed);
  const kept = values.filter((v) => set.has(v));
  return kept.length ? kept : undefined;
}
