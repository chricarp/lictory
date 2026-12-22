import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import * as schema from "@lictory/core/db/schema";
import { preparedStatements } from "@lictory/core/db/prepared-statements";

const databaseUrl = process.env.DATABASE_URL;

if (!databaseUrl) {
  throw new Error("DATABASE_URL is required");
}

const globalForDb = globalThis as typeof globalThis & {
  sqlClient: ReturnType<typeof postgres> | undefined;
};

const sqlClient =
  globalForDb.sqlClient ??
  postgres(databaseUrl, {
    max: process.env.NODE_ENV === "production" ? 10 : 1,
    // A connection idle for a minute closes: each one holds a PostgreSQL
    // backend (its memory, catalog cache and prepared statements), and a
    // burst should not keep ten of them open for the rest of the day.
    idle_timeout: 60,
    // The pool's statements are prepared once per connection. PostgreSQL
    // would plan one that takes an array (`id = any($1)`) again on every
    // call, because a plan for its values always looks cheaper than the
    // generic one; the generic plan is as good and is planned once.
    connection: { plan_cache_mode: "force_generic_plan" },
    onnotice: () => undefined,
  });

if (process.env.NODE_ENV !== "production") {
  globalForDb.sqlClient = sqlClient;
}

export const db = drizzle(preparedStatements(sqlClient), { schema });

// Graceful shutdown: waits briefly for running queries, then closes the pool.
export async function closeDatabase(timeoutSeconds = 5) {
  await sqlClient.end({ timeout: timeoutSeconds });
}
