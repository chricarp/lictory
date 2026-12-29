// A synchronized row several projects share, with what each project I read
// is told of it besides (docs/internals/project-access.md#shared-rows).
export type ScopedRow = {
  readonly data: unknown;
  readonly scopes?: readonly { readonly data: unknown }[];
};

const identity = (value: unknown) =>
  typeof value === "string" ? value : JSON.stringify(value);

function union(own: readonly unknown[], added: readonly unknown[]) {
  const seen = new Set(own.map(identity));
  const missing = added.filter((value) => {
    const id = identity(value);
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
  return missing.length ? [...own, ...missing] : own;
}

// Puts the scopes back into the row: lists take what they lack, any other
// field takes the scope's value.
export function withScopes<T>(row: ScopedRow): T {
  if (!row.scopes?.length) return row.data as T;
  const merged = { ...(row.data as Record<string, unknown>) };
  for (const scope of row.scopes)
    for (const [field, value] of Object.entries(
      scope.data as Record<string, unknown>,
    )) {
      const own = merged[field];
      merged[field] =
        Array.isArray(own) && Array.isArray(value) ? union(own, value) : value;
    }
  return merged as T;
}
