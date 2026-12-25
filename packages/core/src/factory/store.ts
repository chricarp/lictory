import {
  and,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  sql,
  type SQL,
} from "drizzle-orm";
import { DomainError } from "@lictory/core/domain/errors";
import { agentSession } from "@lictory/core/contracts/state-machines";
import * as s from "@lictory/core/db/schema";
import {
  authorize,
  isAdmin,
  lock,
  type Database,
  type Tx,
} from "@lictory/core/domain/service";
import {
  agentEntity,
  responsibilityEntity,
  runnerEntity,
  sessionEntity,
  SLOT_STATUSES,
  takesSlot,
} from "@lictory/core/factory/entities";
import {
  boundEvent,
  type SessionEventType,
} from "@lictory/core/factory/protocol";

// The Factory's write path (docs/internals/factory.md#writes). Factory
// writes are frequent (event batches, heartbeats) and touch only Factory
// tables, so like the conversation and live draft writers they take the
// organization lock in shared mode (organization deletion and other
// organization-wide writers still exclude them) and lock the rows they
// change. They maintain `factory_entity` in the same transaction and never
// write `sync_entity`.

export type SessionRow = typeof s.agentSession.$inferSelect;

// Whether publishing again could bring the code host something it does not
// have. A failed capture may leave only an older checkpoint: that goes back
// to the agent.
export async function mayPublish(tx: Tx | Database, session: SessionRow) {
  if (await continuationOf(tx, session)) return false;
  const [latest] = await tx
    .select({
      publication: s.sessionAttempt.publication,
      state: s.sessionAttempt.state,
    })
    .from(s.sessionAttempt)
    .where(
      and(
        eq(s.sessionAttempt.organizationId, session.organizationId),
        eq(s.sessionAttempt.sessionId, session.id),
        isNotNull(s.sessionAttempt.publication),
      ),
    )
    .orderBy(desc(s.sessionAttempt.generation))
    .limit(1);
  return latest?.publication === "kept" && latest.state === "completed";
}

// Trimmed text, or null when blank.
export function present(value: string | null | undefined) {
  const trimmed = value?.trim();
  return trimmed?.length ? trimmed : null;
}

// Exclusive Factory commands can read organization data before their next
// domain check. Check again in case membership changed while waiting.
export async function lockFactory(
  tx: Tx,
  userId: string,
  organizationId: string,
  adminOnly?: string,
) {
  const check = async () => {
    const member = await authorize(tx, userId, organizationId, "factory");
    if (adminOnly && !isAdmin(member))
      throw new DomainError("forbidden", adminOnly);
  };
  await check();
  await lock(tx, organizationId);
  await check();
}

export async function sharedLock(tx: Tx, organizationId: string) {
  await tx.execute(
    sql`select pg_advisory_xact_lock_shared(hashtextextended(${organizationId}, 0))`,
  );
}

// Drizzle wraps PostgreSQL errors. Only retry failures that roll the
// transaction back, and only for writers with no effects outside it.
function aborted(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if ("code" in error && (error.code === "40P01" || error.code === "40001"))
    return true;
  return aborted(error.cause);
}

const writer =
  (retry: boolean) =>
  async <T>(
    db: Database,
    organizationId: string,
    write: (tx: Tx) => Promise<T>,
  ) => {
    for (let tries = 0; ; tries++) {
      try {
        return await db.transaction(async (tx) => {
          await sharedLock(tx, organizationId);
          return write(tx);
        });
      } catch (error) {
        if (!retry || tries >= 2 || !aborted(error)) throw error;
      }
    }
  };

export const factoryWrite = writer(false);
export const retryableWrite = writer(true);

export async function upsertEntity(
  tx: Tx,
  organizationId: string,
  type: string,
  id: string,
  data: Record<string, unknown>,
  workItemId: string | null = null,
  sessionId: string | null = null,
) {
  const now = new Date();
  await tx
    .insert(s.factoryEntity)
    .values({
      key: `${type}:${id}`,
      organizationId,
      type,
      workItemId,
      sessionId,
      data,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: s.factoryEntity.key,
      set: { data, workItemId, sessionId, updatedAt: now },
      // A projection never moves to another organization.
      setWhere: eq(s.factoryEntity.organizationId, organizationId),
    });
}

export async function projectAgent(tx: Tx, row: typeof s.agent.$inferSelect) {
  await upsertEntity(tx, row.organizationId, "agent", row.id, agentEntity(row));
}

export async function projectRunner(tx: Tx, row: typeof s.runner.$inferSelect) {
  await upsertEntity(
    tx,
    row.organizationId,
    "runner",
    row.id,
    runnerEntity(row),
  );
}

export async function projectSession(tx: Tx, row: SessionRow) {
  const approvals = await tx
    .select()
    .from(s.agentApproval)
    .where(
      and(
        eq(s.agentApproval.organizationId, row.organizationId),
        eq(s.agentApproval.sessionId, row.id),
        eq(s.agentApproval.status, "pending"),
      ),
    );
  await upsertEntity(
    tx,
    row.organizationId,
    "session",
    row.id,
    sessionEntity(
      { ...row, steeredBy: await recoverSteering(tx, row.organizationId, row) },
      approvals,
      await continuationOf(tx, row),
      row.generation > 0 &&
        agentSession.allows(row.status, "publish") &&
        (await mayPublish(tx, row)),
    ),
    row.workItemId,
  );
  if (
    row.startedBySessionId &&
    ["queued", "completed", "failed", "canceled"].includes(row.status)
  ) {
    const parent = await lockSession(
      tx,
      row.organizationId,
      row.startedBySessionId,
    );
    if (parent) {
      const [counts] = await tx
        .select({
          taskCount: sql<number>`count(*)::int`,
          openTaskCount: sql<number>`count(*) filter(where ${s.agentSession.status} not in ('completed','failed','canceled'))::int`,
        })
        .from(s.agentSession)
        .where(
          and(
            eq(s.agentSession.organizationId, row.organizationId),
            eq(s.agentSession.startedBySessionId, parent.id),
          ),
        );
      if (
        counts!.taskCount !== parent.taskCount ||
        counts!.openTaskCount !== parent.openTaskCount
      )
        await projectSession(tx, await updateSession(tx, parent, counts!));
    }
  }
  // A continuation that starts, fails, is canceled or is retried changes
  // whether the session it continues can be continued again.
  if (
    row.parentSessionId &&
    (["queued", "failed", "canceled"] as const).some((x) => x === row.status)
  ) {
    const [parent] = await tx
      .select()
      .from(s.agentSession)
      .where(
        and(
          eq(s.agentSession.organizationId, row.organizationId),
          eq(s.agentSession.id, row.parentSessionId),
        ),
      );
    if (parent) await projectSession(tx, parent);
  }
}

// A continuation counts until it fails or is canceled: then the session it
// continued can be continued again.
const continuing = sql`${s.agentSession.status} not in ('failed', 'canceled')`;

// The session that continues this one, if any. Only a completed session
// can be continued, so only its projection looks.
export async function continuationOf(
  tx: Tx | Database,
  row: SessionRow,
): Promise<string | null> {
  if (row.status !== "completed") return null;
  return (
    (await continuationsOf(tx, row.organizationId, [row.id])).get(row.id) ??
    null
  );
}

// The sessions that continue these ones, by the session they continue.
export async function continuationsOf(
  tx: Tx | Database,
  organizationId: string,
  sessionIds: string[],
) {
  if (!sessionIds.length) return new Map<string, string>();
  const rows = await tx
    .select({ id: s.agentSession.id, parent: s.agentSession.parentSessionId })
    .from(s.agentSession)
    .where(
      and(
        eq(s.agentSession.organizationId, organizationId),
        inArray(s.agentSession.parentSessionId, sessionIds),
        continuing,
      ),
    );
  return new Map(rows.map((r) => [r.parent!, r.id]));
}

// The session that carries on this one's work: itself while it is live,
// else the live continuation (of a continuation…), locked. A claim names the
// session that took it; what it says reaches the session working now.
export async function workingSession(tx: Tx, session: SessionRow) {
  let current = session;
  for (let depth = 0; depth < 50 && current.status === "completed"; depth++) {
    const next = (
      await continuationsOf(tx, current.organizationId, [current.id])
    ).get(current.id);
    const child = next
      ? await lockSession(tx, current.organizationId, next)
      : undefined;
    if (!child) break;
    current = child;
  }
  return current;
}

// A responsibility with its latest firing.
export async function projectResponsibility(
  tx: Tx,
  row: typeof s.agentResponsibility.$inferSelect,
) {
  const [last] = await tx
    .select()
    .from(s.agentResponsibilityFiring)
    .where(eq(s.agentResponsibilityFiring.responsibilityId, row.id))
    .orderBy(desc(s.agentResponsibilityFiring.createdAt))
    .limit(1);
  await upsertEntity(
    tx,
    row.organizationId,
    "responsibility",
    row.id,
    responsibilityEntity(row, last ?? null),
  );
}

// Appends server-written events to the session's log. The session row must
// be locked by the caller; returns the new last sequence.
export async function appendEvents(
  tx: Tx,
  session: Pick<SessionRow, "id" | "organizationId" | "eventSequence">,
  events: {
    type: SessionEventType;
    data: unknown;
    at?: Date;
    memberId?: string;
  }[],
) {
  if (!events.length) return session.eventSequence;
  let sequence = session.eventSequence;
  await tx.insert(s.agentSessionEvent).values(
    events.map((event) => ({
      organizationId: session.organizationId,
      sessionId: session.id,
      sequence: ++sequence,
      type: event.type,
      memberId: event.memberId,
      data: boundEvent(event.data),
      createdAt: event.at ?? new Date(),
    })),
  );
  return sequence;
}

// Locks and reads one session of the organization.
export async function lockSession(
  tx: Tx,
  organizationId: string,
  sessionId: string,
) {
  const [row] = await tx
    .select()
    .from(s.agentSession)
    .where(
      and(
        eq(s.agentSession.organizationId, organizationId),
        eq(s.agentSession.id, sessionId),
      ),
    )
    .for("update");
  if (row?.steeredBy === null)
    row.steeredBy = await recoverSteering(tx, organizationId, row);
  return row;
}

// A status change also keeps the session's working time: a stretch begins
// when it starts taking a slot (assigned, running) and is added to
// `worked_seconds` when it stops (waiting, held by its runner, queued again,
// or ended). A status ends what the session waited for on its runner unless
// the same write says what it waits for (`waitingFor`). `now` is
// when the change happened. A write that sets the working time itself (a
// retry starts over) is taken as given.
export async function updateSession(
  tx: Tx,
  session: Pick<SessionRow, "id" | "organizationId">,
  values: Partial<typeof s.agentSession.$inferInsert>,
  now = new Date(),
) {
  if (values.status !== undefined && values.waitingFor === undefined)
    values = { ...values, waitingFor: null };
  const working = and(
    inArray(s.agentSession.status, [...SLOT_STATUSES]),
    isNull(s.agentSession.waitingFor),
  );
  const at = sql`${now.toISOString()}::timestamptz`;
  const clock =
    values.status === undefined ||
    values.workedSeconds !== undefined ||
    values.workingSince !== undefined
      ? {}
      : takesSlot(values.status) && !values.waitingFor
        ? {
            workingSince: sql`case when ${working} then coalesce(${s.agentSession.workingSince}, ${at}) else ${at} end`,
          }
        : {
            workedSeconds: sql`${s.agentSession.workedSeconds} + case when ${working} and ${s.agentSession.workingSince} is not null then greatest(0, floor(extract(epoch from (${at} - ${s.agentSession.workingSince}))))::int else 0 end`,
            workingSince: null,
          };
  const [row] = await tx
    .update(s.agentSession)
    .set({ ...values, ...clock, updatedAt: new Date() })
    .where(
      and(
        eq(s.agentSession.organizationId, session.organizationId),
        eq(s.agentSession.id, session.id),
      ),
    )
    .returning();
  if (!row)
    throw new Error(
      `No agent session ${session.id} in organization ${session.organizationId}.`,
    );
  return row;
}

// A retry can clear a hold before the claim starts, or send an active
// claim back to its branch. Exclude retries spent on an earlier claim.
export function dispatchRetries(
  organizationId: string,
  itemId: SQL | string,
  claimId: SQL | string,
  at = sql`now()`,
) {
  return sql`
    select distinct h.actor_id as person from activity h
    where h.organization_id = ${organizationId} and h.work_item_id = ${itemId}
      and h.action = 'dispatch_retried' and h.created_at <= ${at}
      and not exists (
        select 1 from activity prev
        where prev.organization_id = h.organization_id and prev.work_item_id = h.work_item_id
          and prev.action = 'claimed' and prev.detail->>'claimId' is distinct from ${claimId}
          and prev.created_at between h.created_at and ${at}
      )`;
}

// Until the optional backfill reaches a session written by an older API,
// recover the same evidence for decisions and for the first new input.
// Never infer an identity from the text of a message.
export async function recoverSteering(
  db: Database | Tx,
  organizationId: string,
  session: { id: string; steeredBy: string[] | null },
) {
  if (session.steeredBy !== null) return session.steeredBy;
  const rows = await db.execute<{ person: string }>(sql`
    with recursive lineage as (
      select id, parent_session_id, requested_by_id, steered_by from agent_session
      where organization_id = ${organizationId} and id = ${session.id}
      union
      select a.id, a.parent_session_id, a.requested_by_id, a.steered_by
      from agent_session a join lineage l on l.parent_session_id = a.id
      where a.organization_id = ${organizationId} and l.steered_by is null
    ), inputs as (
      select created_by_id, data, created_at from agent_session_input
      where organization_id = ${organizationId} and session_id in (select id from lineage)
        and kind <> 'cancel'
    ), statuses as (
      select data, sequence from agent_session_event
      where organization_id = ${organizationId} and session_id in (select id from lineage) and type = 'status'
    )
    select requested_by_id as person from lineage where id <> ${session.id}
    union
    select unnest(steered_by) from lineage
    union
    select created_by_id from inputs where created_by_id is not null
    union
    select decided_by_id from agent_approval
      where organization_id = ${organizationId} and session_id in (select id from lineage) and decided_by_id is not null
    union
    select data->>'byId' from statuses
      where data->>'phase' = 'queued' and sequence > 2 and data->>'byId' is not null
        and not (data ? 'policy' or data ? 'responsibility' or data ? 'continues')
    union
    select m.user_id from statuses e
      join "user" u on lower(u.name) = lower(e.data->>'by')
      join member m on m.user_id = u.id and m.organization_id = ${organizationId}
      where e.data->>'phase' = 'request_closed' and e.data->>'outcome' = 'answered'
    union
    select reply.author_id from inputs i cross join lateral (
      select author_id from thread_message
      where organization_id = ${organizationId} and i.data->>'key' like 'question:%' and thread_id = substr(i.data->>'key', 10)
        and created_at <= i.created_at
      order by created_at, id limit 29 offset 1
    ) reply where reply.author_id is not null
    union
    select retry.person from agent_session a
      cross join lateral (${dispatchRetries(organizationId, sql`a.work_item_id`, sql`a.started_by_policy->>'claimId'`, sql`a.created_at`)}) retry
      where a.organization_id = ${organizationId} and a.id in (select id from lineage)
        and a.started_by_policy is not null
  `);
  return rows.map((r) => r.person);
}

// Who directed the agent so far, with these people added. Asking for changes
// in a review is reviewing, not directing: that reviewer may approve the result.
export const steeredBy = (
  session: Pick<SessionRow, "steeredBy">,
  ...people: (string | null)[]
) => [
  ...new Set([
    ...(session.steeredBy ?? []),
    ...people.filter((id) => id !== null),
  ]),
];

// Expires every pending approval of a session that stopped.
export async function expireApprovals(tx: Tx, sessionId: string) {
  await tx
    .update(s.agentApproval)
    .set({ status: "expired", decidedAt: new Date() })
    .where(
      and(
        eq(s.agentApproval.sessionId, sessionId),
        eq(s.agentApproval.status, "pending"),
      ),
    );
}

// Revokes the session-scoped Lictory token (and any older one).
export async function revokeSessionTokens(tx: Tx, sessionId: string) {
  await tx
    .update(s.accessToken)
    .set({ revokedAt: new Date() })
    .where(
      and(
        eq(s.accessToken.agentSessionId, sessionId),
        sql`${s.accessToken.revokedAt} is null`,
      ),
    );
}

// The latest events of a session, oldest first (for agents reading a
// session through capabilities; browsers read the synchronized log).
export async function latestEvents(
  db: Database | Tx,
  session: Pick<SessionRow, "id" | "organizationId">,
  options: { limit: number; before?: number; memberId?: string },
) {
  const rows = await db
    .select()
    .from(s.agentSessionEvent)
    .where(
      and(
        eq(s.agentSessionEvent.sessionId, session.id),
        eq(s.agentSessionEvent.organizationId, session.organizationId),
        options.memberId
          ? eq(s.agentSessionEvent.memberId, options.memberId)
          : undefined,
        options.before !== undefined
          ? sql`${s.agentSessionEvent.sequence} < ${options.before}`
          : undefined,
      ),
    )
    .orderBy(desc(s.agentSessionEvent.sequence))
    .limit(options.limit);
  return rows.reverse();
}

export async function sessionsByIds(tx: Tx | Database, ids: string[]) {
  if (!ids.length) return [];
  return tx
    .select()
    .from(s.agentSession)
    .where(inArray(s.agentSession.id, ids));
}
