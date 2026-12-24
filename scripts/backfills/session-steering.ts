// After activation, fill sessions written by older APIs in short, resumable
// transactions. Merge decisions already read their history.
import "dotenv/config";
import { and, asc, eq, gt, isNull, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as s from "@lictory/core/db/schema";
import { resolveMigrationConnection } from "@lictory/core/db/migration-safety";
import {
  factoryWrite,
  projectSession,
  recoverSteering,
} from "@lictory/core/factory/store";

const client = postgres(resolveMigrationConnection(process.env).url, {
  max: 1,
});
const db = drizzle(client, { schema: s });
try {
  const t = s.agentSession;
  for (const { id } of await db
    .select({ id: s.organization.id })
    .from(s.organization)) {
    let after = "";
    for (;;) {
      const rows = await factoryWrite(db, id, async (tx) => {
        const batch = await tx
          .select()
          .from(t)
          .where(
            and(eq(t.organizationId, id), gt(t.id, after), isNull(t.steeredBy)),
          )
          .orderBy(asc(t.id))
          .limit(50)
          .for("update");
        for (const row of batch) {
          const steeredBy = await recoverSteering(tx, id, row);
          await tx
            .update(t)
            .set({ steeredBy })
            .where(and(eq(t.organizationId, id), eq(t.id, row.id)));
          // The overview orders sessions by the projection's updatedAt.
          // Adding this field must not bring old sessions to the front.
          const [updated] = await tx
            .update(s.factoryEntity)
            .set({
              data: sql`jsonb_set(${s.factoryEntity.data}, '{steeredBy}', ${JSON.stringify(steeredBy)}::jsonb)`,
            })
            .where(
              and(
                eq(s.factoryEntity.organizationId, id),
                eq(s.factoryEntity.key, `session:${row.id}`),
              ),
            )
            .returning({ key: s.factoryEntity.key });
          if (!updated) await projectSession(tx, { ...row, steeredBy });
        }
        return batch;
      });
      if (!rows.length) break;
      after = rows.at(-1)!.id;
    }
  }
} finally {
  await client.end();
}
