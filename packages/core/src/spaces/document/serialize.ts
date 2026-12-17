// Key-sorted JSON of page content, without the document schema: what
// comparisons of stored snapshots need (spaces/history-state.ts), loaded
// with the server, while the schema and engine load with their first use
// (spaces/engines.ts).
export function stableSerialize(value: unknown): string {
  return JSON.stringify(sortKeys(value));
}

export function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value)
        .filter(([, v]) => v !== undefined)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([k, v]) => [k, sortKeys(v)]),
    );
  return value;
}
