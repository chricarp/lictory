import { drizzleAdapter } from "@better-auth/drizzle-adapter";
import { db } from "@lictory/core/db";
import * as schema from "@lictory/core/db/auth-schema";

const adapter = drizzleAdapter(db, { provider: "pg", schema });

// Better Auth's view of the database. A deleted account keeps its row, because
// history refers to it (docs/internals/account-deletion.md), but it no longer
// exists for signing in: Better Auth looks the person up again after deleting
// them and reports a failure if it still finds them.
export const authDatabase = (
  options: Parameters<typeof adapter>[0],
): ReturnType<typeof adapter> => {
  const database = adapter(options);
  return {
    ...database,
    findOne: async <T>(query: Parameters<typeof database.findOne>[0]) => {
      const row = await database.findOne<T & { deletedAt?: Date | null }>(
        query,
      );
      return query.model === "user" && row?.deletedAt ? null : row;
    },
  };
};
