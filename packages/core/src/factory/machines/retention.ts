import { and, eq, inArray, isNull, lt, ne, sql } from "drizzle-orm";
import * as s from "@lictory/core/db/schema";
import { lock, type Database, type Tx } from "@lictory/core/domain/service";
import { liveStates, own } from "@lictory/core/factory/machines/base";

// Expire credentials without deleting the attempt. Its connection still says
// whose conversation this is, and its result is part of the session history.
const batch = 200;
const a = s.sessionAttempt;
const q = s.agentSession;

async function expireKeys(tx: Tx, organizationId: string) {
  const rows = await tx
    .select({ id: a.id })
    .from(a)
    .innerJoin(q, own(q, organizationId, a.sessionId))
    .where(
      and(
        eq(a.organizationId, organizationId),
        ne(a.leaseHash, ""),
        lt(a.endedAt, sql`now() - interval '1 day'`),
        // A lost machine may come back for its parked question much later.
        sql`not (${a.state} = 'lost' and ${a.generation} = ${q.generation}
        and ${q.status} in ('queued','waiting')
        and (${a.clockStoppedAt} is not null or ${a.deadline} > now()))`,
      ),
    )
    .limit(batch);
  if (!rows.length) return 0;
  const ids = rows.map((r) => r.id);
  await tx
    .delete(s.gatewayKey)
    .where(
      and(
        eq(s.gatewayKey.organizationId, organizationId),
        inArray(s.gatewayKey.attemptId, ids),
      ),
    );
  await tx
    .update(a)
    .set({ leaseHash: "", secretIds: [] })
    .where(and(eq(a.organizationId, organizationId), inArray(a.id, ids)));
  return ids.length;
}

async function expireArchives(tx: Tx, organizationId: string) {
  const old = sql`now() - interval '180 days'`;
  const done = and(
    eq(q.organizationId, organizationId),
    inArray(q.status, ["completed", "failed", "canceled"]),
    lt(q.completedAt, old),
    isNull(q.pendingPublication),
    sql`not exists (select 1 from ${a} t where t.organization_id = ${organizationId}
      and t.session_id = ${q.id} and t.state in ${liveStates})`,
    sql`not exists (select 1 from ${q} child where child.organization_id = ${organizationId}
      and child.parent_session_id = ${q.id} and child.status in ('queued','assigned','running','waiting'))`,
  );
  const expired = (
    table: typeof s.sessionConversation | typeof s.sessionWork,
  ) =>
    and(
      eq(table.organizationId, organizationId),
      lt(table.createdAt, old),
      inArray(
        table.sessionId,
        tx
          .select({ id: q.id })
          .from(q)
          .where(
            and(
              done,
              // A completed session can still be waiting for Publish again.
              table === s.sessionWork
                ? sql`(select t.publication = 'kept' and t.state = 'completed' from ${a} t
          where t.organization_id = ${organizationId} and t.session_id = ${q.id} and t.publication is not null
          order by t.generation desc limit 1) is not true`
                : undefined,
              sql`exists (select 1 from ${table} saved where saved.organization_id = ${organizationId}
          and saved.session_id = ${q.id} and saved.created_at < ${old})`,
            ),
          )
          .limit(batch),
      ),
    );
  const conversations = await tx
    .delete(s.sessionConversation)
    .where(expired(s.sessionConversation))
    .returning({ id: s.sessionConversation.sessionId });
  const work = await tx
    .delete(s.sessionWork)
    .where(expired(s.sessionWork))
    .returning({ id: s.sessionWork.sessionId });
  // A local checkpoint has no remote ref to fetch after its bundle is gone.
  if (work.length)
    await tx
      .update(q)
      .set({ checkpointSha: null })
      .where(
        and(
          eq(q.organizationId, organizationId),
          isNull(q.checkpointRef),
          inArray(
            q.id,
            work.map((r) => r.id),
          ),
        ),
      );
  return { conversations: conversations.length, work: work.length };
}

export async function expireMachineData(db: Database) {
  const counts = { leases: 0, conversations: 0, work: 0 };
  const organizations = await db
    .select({ id: s.organization.id })
    .from(s.organization);
  for (const { id } of organizations) {
    for (;;) {
      const removed = await db.transaction(async (tx) => {
        // A continuation can start between selecting and deleting its parent's files.
        await lock(tx, id);
        return {
          leases: await expireKeys(tx, id),
          ...(await expireArchives(tx, id)),
        };
      });
      counts.leases += removed.leases;
      counts.work += removed.work;
      counts.conversations += removed.conversations;
      if (!Object.values(removed).includes(batch)) break;
    }
  }
  return counts;
}
