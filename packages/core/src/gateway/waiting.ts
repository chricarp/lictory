import { and, eq, gt, isNotNull, sql } from "drizzle-orm";
import * as s from "@lictory/core/db/schema";
import type { Tx } from "@lictory/core/domain/service";
import { signalFactory } from "@lictory/core/factory/signals";

// Queued work that was told to come back later looks again now.
export async function wakeWaiting(
  tx: Tx,
  organizationId: string,
  connectionId?: string,
) {
  await tx
    .update(s.agentSession)
    .set({ notBefore: null })
    .where(
      and(
        eq(s.agentSession.organizationId, organizationId),
        eq(s.agentSession.status, "queued"),
        isNotNull(s.agentSession.waitingFor),
        gt(s.agentSession.notBefore, sql`now()`),
        connectionId
          ? sql`(${s.agentSession.waitingFor}->>'connectionId' = ${connectionId} or exists (select 1 from ${s.agent} where ${s.agent.id} = ${s.agentSession.agentId}
              and coalesce(${s.agentSession.chosenModel}->>'connectionId', ${s.agent.modelConnectionId}, ${connectionId}) = ${connectionId}))`
          : undefined,
      ),
    );
  await signalFactory(tx, { organizationId });
}
