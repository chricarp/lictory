import { and, eq, inArray, isNull, lt, ne, sql } from "drizzle-orm";
import * as s from "@lictory/core/db/schema";
import { removeCheckpoints } from "@lictory/core/code/checkpoints";
import { resolveSessionWorkspace } from "@lictory/core/factory/ports";
import { factoryWrite } from "@lictory/core/factory/store";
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

// What people attached and never sent.
const expireUnsent = (tx: Tx, organizationId: string) =>
  tx
    .delete(s.sessionFile)
    .where(
      and(
        eq(s.sessionFile.organizationId, organizationId),
        isNull(s.sessionFile.sessionId),
        lt(s.sessionFile.createdAt, sql`now() - interval '1 day'`),
      ),
    );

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
  const publishable = sql`(select t.publication = 'kept' and t.state = 'completed' from ${a} t
          where t.organization_id = ${organizationId} and t.session_id = ${q.id} and t.publication is not null
          order by t.generation desc limit 1) is not true`;
  // Detach the expired generations before contacting the host. A retry or
  // continuation after this commit cannot acquire a ref being collected.
  const expiredRefs = tx
    .select({ id: q.id })
    .from(q)
    .where(
      and(
        done,
        publishable,
        lt(q.refsExpiredThrough, q.generation),
        sql`not exists(select 1 from ${q} other where other.organization_id=${organizationId} and other.id<>${q.id}
      and (other.completed_at is null or other.completed_at>=${old} or other.pending_publication is not null or
        (select t.publication = 'kept' and t.state = 'completed' from ${a} t
          where t.organization_id = ${organizationId} and t.session_id = other.id and t.publication is not null
          order by t.generation desc limit 1))
      and (starts_with(other.checkpoint_ref,'refs/lictory/'||${q.id}||'/') or exists(
        select 1 from ${s.memberWork} mw where mw.organization_id=${organizationId} and mw.session_id=other.id
        and starts_with(mw.ref,'refs/lictory/'||${q.id}||'/'))))`,
      ),
    )
    .limit(batch);
  const refs = await tx
    .update(q)
    .set({
      refsExpiredThrough: q.generation,
      checkpointRef: null,
      checkpointSha: sql`case when ${q.checkpointRef} is null then ${q.checkpointSha} end`,
    })
    .where(
      and(eq(q.organizationId, organizationId), inArray(q.id, expiredRefs)),
    )
    .returning({ id: q.id });
  const expired = (
    table:
      typeof s.sessionConversation | typeof s.sessionWork | typeof s.memberWork,
  ) =>
    and(
      eq(table.organizationId, organizationId),
      "createdAt" in table ? lt(table.createdAt, old) : undefined,
      inArray(
        table.sessionId,
        tx
          .select({ id: q.id })
          .from(q)
          .where(
            and(
              done,
              // A completed session can still be waiting for Publish again.
              table === s.sessionConversation ? undefined : publishable,
              sql`exists (select 1 from ${table} saved where saved.organization_id = ${organizationId}
          and saved.session_id = ${q.id} ${"createdAt" in table ? sql`and saved.created_at < ${old}` : sql``})`,
            ),
          )
          .limit(batch),
      ),
    );
  // A local candidate may have no remote ref. Its age is the session's.
  const members = await tx
    .delete(s.memberWork)
    .where(expired(s.memberWork))
    .returning({ id: s.memberWork.sessionId });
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
  return {
    conversations: conversations.length,
    work: work.length,
    members: members.length,
    refs: refs.length,
  };
}

async function collectRefs(db: Database, organizationId: string) {
  const rows = await db
    .select({ session: q, ownerId: s.agent.ownerId })
    .from(q)
    .innerJoin(s.agent, own(s.agent, organizationId, q.agentId))
    .where(
      and(
        eq(q.organizationId, organizationId),
        lt(q.refsRemovedThrough, q.refsExpiredThrough),
        sql`not exists(select 1 from code_repository r where r.organization_id=${organizationId} and r.id=${q.repositoryId} and r.connection_id is null)`,
        sql`${q.repositoryId} is not null`,
      ),
    );
  for (const { session, ownerId } of rows) {
    const through = session.refsExpiredThrough;
    try {
      const workspace = await resolveSessionWorkspace({ ...session, ownerId });
      if (!workspace?.auth) continue;
      await removeCheckpoints(workspace, session.id, through);
      await factoryWrite(db, organizationId, (tx) =>
        tx
          .update(q)
          .set({ refsRemovedThrough: through })
          .where(
            and(
              own(q, organizationId, session.id),
              lt(q.refsRemovedThrough, through),
            ),
          ),
      );
    } catch {
      console.warn(
        JSON.stringify({
          event: "machine.checkpoint_cleanup_deferred",
          organizationId,
          sessionId: session.id,
        }),
      );
    }
  }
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
        await expireUnsent(tx, id);
        return {
          leases: await expireKeys(tx, id),
          ...(await expireArchives(tx, id)),
        };
      });
      counts.leases += removed.leases;
      counts.work += removed.work + removed.members;
      counts.conversations += removed.conversations;
      if (Object.values(removed).every((n) => n < batch)) break;
    }
    await collectRefs(db, id);
  }
  return counts;
}
