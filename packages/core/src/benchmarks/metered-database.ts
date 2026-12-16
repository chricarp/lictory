import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "@lictory/core/db/schema";
import { preparedStatements } from "@lictory/core/db/prepared-statements";
import type { Database } from "@lictory/core/domain/service";

// A database handle built like the production one (`db/index.ts`: the same
// postgres.js options and the same prepared-statement wrapper) that counts
// what crosses the wire. Benchmarks and the write-path budget test use it, so
// both measure the path the API runs.

export type StatementCounts = {
  // Everything sent to PostgreSQL, `begin` and `commit` included.
  statements: number;
  // SELECT and WITH statements.
  reads: number;
  // Rows returned to the application.
  rows: number;
  // Statements whose text and parameters were already sent in the same
  // transaction.
  repeats: number;
  // With `sizes`: the largest result of one statement, in characters of
  // JSON (what a read holds in memory at once).
  largestResult: number;
};

type Sql = postgres.Sql | postgres.TransactionSql;

export function meteredDatabase(
  url: string,
  options: { max?: number; sizes?: boolean } = {},
) {
  const counts: StatementCounts = {
    statements: 0,
    reads: 0,
    rows: 0,
    repeats: 0,
    largestResult: 0,
  };
  // Distinct statement texts since the last reset: a text that changes with
  // its parameters (an `IN` list) is planned again every time.
  const texts = new Set<string>();
  const inTransaction = new Set<string>();
  const client = postgres(url, {
    max: options.max ?? 10,
    onnotice: () => undefined,
    debug: (_connection, query, parameters) => {
      counts.statements++;
      const text = query
        .trim()
        .toLowerCase()
        .replace(/^\/\*.*?\*\/\s*/, "");
      if (text === "begin") inTransaction.clear();
      if (text.startsWith("select") || text.startsWith("with")) counts.reads++;
      texts.add(query);
      const key = `${query}\u0000${JSON.stringify(parameters)}`;
      if (inTransaction.has(key)) counts.repeats++;
      else inTransaction.add(key);
    },
  });
  // Rows are counted where Drizzle receives them. A postgres.js query is a
  // lazy thenable, so the count hooks its settlement instead of awaiting it.
  const countRows = <T extends Sql>(sql: T): T =>
    new Proxy(sql, {
      get(target, property, receiver) {
        if (property === "unsafe")
          return (...args: Parameters<Sql["unsafe"]>) => {
            const query = target.unsafe(...args);
            const then = query.then.bind(query);
            let counted = false;
            query.then = ((
              resolve?: (rows: unknown) => unknown,
              reject?: (error: unknown) => unknown,
            ) =>
              then((rows: unknown) => {
                // A statement of several compiled reads returns one row
                // per row read as well (`compiled-reads.ts`).
                if (!counted && Array.isArray(rows)) {
                  counts.rows += rows.length;
                  if (options.sizes)
                    counts.largestResult = Math.max(
                      counts.largestResult,
                      JSON.stringify(rows).length,
                    );
                }
                counted = true;
                return resolve ? resolve(rows) : rows;
              }, reject)) as typeof query.then;
            return query;
          };
        if (property === "begin" || property === "savepoint")
          return (...args: unknown[]) => {
            const scope = args.pop() as (
              sql: postgres.TransactionSql,
            ) => unknown;
            return (
              Reflect.get(target, property, target) as (
                ...args: unknown[]
              ) => unknown
            )(...args, (sql: postgres.TransactionSql) => scope(countRows(sql)));
          };
        return Reflect.get(target, property, receiver) as unknown;
      },
    });
  const db = drizzle(preparedStatements(countRows(client)), {
    schema,
  }) as unknown as Database;
  return {
    db,
    client,
    read: (): StatementCounts & { texts: number } => ({
      ...counts,
      texts: texts.size,
    }),
    reset() {
      counts.statements = counts.reads = counts.rows = counts.repeats = 0;
      counts.largestResult = 0;
      texts.clear();
      inTransaction.clear();
    },
  };
}
