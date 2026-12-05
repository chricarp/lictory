import { sql, type SQL } from "drizzle-orm";

// Rows written to each table so far in the current transaction, whatever
// wrote them (the query builder, raw SQL, a trigger), from PostgreSQL's own
// transaction-local counters. Inserts, updates and deletes count when they
// run, also inside a savepoint rolled back later, so a count that did not move
// between two calls proves that nothing in the transaction changed the table
// in between. A table missing from the result was not counted: the server
// does not count (`track_counts` off) or the name does not resolve.
export async function tableWrites(
  tx: { execute: (query: SQL) => PromiseLike<unknown> },
  tables: readonly string[],
): Promise<Map<string, number>> {
  if (!tables.length) return new Map();
  // Names resolve through the search path, like the queries that read them.
  // One row: the counts by table name, as text (the driver leaves jsonb
  // unparsed outside a typed column).
  const [row] = (await tx.execute(sql`
    select coalesce(jsonb_object_agg(t.name,
      pg_stat_get_xact_tuples_inserted(t.oid)
        + pg_stat_get_xact_tuples_updated(t.oid)
        + pg_stat_get_xact_tuples_deleted(t.oid)), '{}')::text as writes
    from (
      select name, to_regclass(quote_ident(name)) as oid
      from unnest(${sql.param([...tables])}::text[]) as name
    ) t
    where t.oid is not null and current_setting('track_counts')::boolean
  `)) as { writes: string }[];
  const counts = JSON.parse(row?.writes ?? "{}") as Record<string, number>;
  return new Map(
    Object.entries(counts).map(([name, writes]) => [name, Number(writes)]),
  );
}
