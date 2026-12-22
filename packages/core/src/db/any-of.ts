import { is, Placeholder, sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";

// `column in (…)` for a list of text values, sent as one array parameter.
// Drizzle's `inArray` writes one placeholder per value, so the statement's
// text changes with the length of its list and every length is prepared and
// planned by itself (`prepared-statements.ts`). With an array the text stays
// the same whatever the list holds; an empty list matches nothing.
// A compiled read (`compiled-reads.ts`) passes the placeholder of its list.
export const anyOf = (
  column: AnyPgColumn,
  values: readonly string[] | Placeholder,
): SQL =>
  is(values, Placeholder)
    ? sql`${column} = any(${values})`
    : sql`${column} = any(${sql.param([...(values as readonly string[])])})`;
