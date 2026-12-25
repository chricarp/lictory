import { and, eq, isNull, or } from "drizzle-orm";
import * as s from "@lictory/core/db/schema";
import type { Database } from "@lictory/core/domain/service";
import {
  factoryWrite,
  lockSession,
  projectAgent,
  projectSession,
  updateSession,
} from "@lictory/core/factory/store";
import { NODE_PROTOCOL } from "@lictory/machine-protocol/protocol";

// The computers of the program before machines. Their rows stay for a
// rollback to the release that ran them
// (docs/operations/migrations.md#next-contract), but none can work here:
// nothing lists them, and nothing may wait for one.

export const inService = or(
  eq(s.runner.hosted, true),
  eq(s.runner.protocol, NODE_PROTOCOL),
);
const retired = and(
  eq(s.runner.hosted, false),
  eq(s.runner.protocol, NODE_PROTOCOL - 1),
);

// Agents and queued sessions tied to one of them may use any machine.
export async function leaveRetiredMachines(db: Database, limit = 50) {
  const sessions = await db
    .select({
      id: s.agentSession.id,
      organizationId: s.agentSession.organizationId,
    })
    .from(s.agentSession)
    .innerJoin(
      s.runner,
      and(
        eq(s.runner.organizationId, s.agentSession.organizationId),
        eq(s.runner.id, s.agentSession.requestedRunnerId),
      ),
    )
    .where(and(retired, eq(s.agentSession.status, "queued")))
    .limit(limit);
  for (const { id, organizationId } of sessions)
    await factoryWrite(db, organizationId, async (tx) => {
      const session = await lockSession(tx, organizationId, id);
      if (session?.status === "queued")
        await projectSession(
          tx,
          await updateSession(tx, session, { requestedRunnerId: null }),
        );
    });
  const agents = await db
    .select({
      id: s.agent.id,
      organizationId: s.agent.organizationId,
      runnerId: s.runner.id,
    })
    .from(s.agent)
    .innerJoin(
      s.runner,
      and(
        eq(s.runner.organizationId, s.agent.organizationId),
        eq(s.runner.id, s.agent.defaultRunnerId),
      ),
    )
    .where(and(retired, isNull(s.agent.archivedAt)))
    .limit(limit);
  for (const { id, organizationId, runnerId } of agents)
    await factoryWrite(db, organizationId, async (tx) => {
      const [agent] = await tx
        .update(s.agent)
        .set({ defaultRunnerId: null })
        .where(
          and(
            eq(s.agent.organizationId, organizationId),
            eq(s.agent.id, id),
            eq(s.agent.defaultRunnerId, runnerId),
          ),
        )
        .returning();
      if (agent) await projectAgent(tx, agent);
    });
  return { left: sessions.length + agents.length };
}
