import { eq, inArray, sql } from "drizzle-orm";
import * as s from "@lictory/core/db/schema";
import type { Database, Tx } from "@lictory/core/domain/service";
import { recordUsage } from "@lictory/core/gateway/usage";

// The model calls in flight, in the database: when a server dies during a
// call, the worker writes down what is known of it.

const OPEN_SECONDS = 120;
const expiry = sql`now() + ${sql.raw(`interval '${OPEN_SECONDS} seconds'`)}`;
export type OpenCall = Omit<
  typeof s.modelCall.$inferInsert,
  "expiresAt" | "createdAt"
>;

export const openCall = (tx: Database | Tx, call: OpenCall) =>
  tx.insert(s.modelCall).values({ ...call, expiresAt: expiry });
export async function renewCalls(db: Database, ids: string[]) {
  if (ids.length)
    await db
      .update(s.modelCall)
      .set({ expiresAt: expiry })
      .where(inArray(s.modelCall.id, ids));
}
export const closeCall = (tx: Database | Tx, id: string) =>
  tx.delete(s.modelCall).where(eq(s.modelCall.id, id));

export function recoverCalls(db: Database, options: { limit: number }) {
  return db.transaction(async (tx) => {
    const due = tx
      .select({ id: s.modelCall.id })
      .from(s.modelCall)
      .where(sql`${s.modelCall.expiresAt} < now()`)
      .orderBy(s.modelCall.expiresAt)
      .limit(options.limit)
      .for("update", { skipLocked: true });
    const lost = await tx
      .delete(s.modelCall)
      .where(inArray(s.modelCall.id, due))
      .returning();
    for (const { costMicroUsd, ...call } of lost)
      await recordUsage(tx, {
        ...call,
        source: call.purpose === "machine" ? "gateway" : "lictory",
        cachedInputTokens: 0,
        cacheWriteTokens: 0,
        outputTokens: 0,
        cost: costMicroUsd === null ? null : { costMicroUsd },
        estimated: true,
      });
    return lost.length;
  });
}
