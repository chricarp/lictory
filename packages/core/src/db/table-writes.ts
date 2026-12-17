import { sendStatement } from "@lictory/core/db/compiled-reads";

// Rows written to each table so far in the current transaction, whatever
// wrote them (the query builder, raw SQL, a trigger), from PostgreSQL's own
// transaction-local counters. Inserts, updates and deletes count when they
// run, also inside a savepoint rolled back later, so a count that did not move
// between two calls proves that nothing in the transaction changed the table
// in between. A table missing from the result was not counted: the server
// does not count (`track_counts` off) or the name does not resolve.
// Names resolve through the search path, like the queries that read them.
// One row: the counts by table name, as text (the driver leaves jsonb
// unparsed outside a typed column). Written once (`sendStatement`).
const countsStatement = `select coalesce(jsonb_object_agg(t.name,
    pg_stat_get_xact_tuples_inserted(t.oid)
      + pg_stat_get_xact_tuples_updated(t.oid)
      + pg_stat_get_xact_tuples_deleted(t.oid)), '{}')::text as writes
  from (
    select name, to_regclass(quote_ident(name)) as oid
    from unnest($1::text[]) as name
  ) t
  where t.oid is not null and current_setting('track_counts')::boolean`;

export async function tableWrites(
  db: unknown,
  tables: readonly string[],
): Promise<Map<string, number>> {
  if (!tables.length) return new Map();
  const [row] = await sendStatement<{ writes: string }>(db, countsStatement, [
    [...tables],
  ]);
  const counts = JSON.parse(row?.writes ?? "{}") as Record<string, number>;
  return new Map(
    Object.entries(counts).map(([name, writes]) => [name, Number(writes)]),
  );
}
