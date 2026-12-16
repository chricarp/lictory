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
