import type postgres from "postgres";

type Sql = postgres.Sql | postgres.TransactionSql;

// Drizzle sends every query through `sql.unsafe` and asks for an unnamed
// statement (`prepare: false`) unless the query was named in code. An unnamed
// statement with parameters costs an extra round trip to describe it and stops
// postgres.js from pipelining queries issued together. Named (protocol-level)
// prepared statements are described once per connection, so this wrapper asks
// for them whatever Drizzle passed. A transaction pooler in front of
// DATABASE_URL must support them (PgBouncer does with
// `max_prepared_statements` enabled).
//
// A prepared statement stays on its connection until that connection is
// recycled, so a statement whose text changes from call to call must not be
// prepared: a statement with many parameters is nearly always a list or a
// bulk insert as long as its input. Lists on hot paths are sent as one array
// (`any-of.ts`), which keeps their text stable and lets them be prepared.
const MAX_PREPARED_PARAMETERS = 32;

export function preparedStatements<T extends Sql>(sql: T): T {
  return new Proxy(sql, {
    get(target, property, receiver) {
      if (property === "unsafe")
        return (
          query: string,
          args?: postgres.ParameterOrJSON<never>[],
          options?: postgres.UnsafeQueryOptions,
        ) =>
          Array.isArray(args)
            ? target.unsafe(query, args, {
                ...options,
                prepare: args.length <= MAX_PREPARED_PARAMETERS,
              })
            : target.unsafe(query, args, options);
      if (property === "begin" || property === "savepoint")
        return (...args: unknown[]) => {
          const scope = args.pop() as (sql: postgres.TransactionSql) => unknown;
          return (
            Reflect.get(target, property, target) as (
              ...args: unknown[]
            ) => unknown
          )(...args, (sql: postgres.TransactionSql) =>
            scope(preparedStatements(sql)),
          );
        };
      return Reflect.get(target, property, receiver) as unknown;
    },
  });
}
