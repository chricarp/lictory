import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import * as s from "@lictory/core/db/schema";
import type { Database, Tx } from "@lictory/core/domain/service";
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

// Trimmed text, or null when blank.
export function present(value: string | null | undefined) {
  const trimmed = value?.trim();
  return trimmed?.length ? trimmed : null;
}

export async function sharedLock(tx: Tx, organizationId: string) {
  await tx.execute(
    sql`select pg_advisory_xact_lock_shared(hashtextextended(${organizationId}, 0))`,
  );
}

// Runs `write` in a transaction under the shared organization lock.
export function factoryWrite<T>(
  db: Database,
  organizationId: string,
  write: (tx: Tx) => Promise<T>,
) {
  return db.transaction(async (tx) => {
    await sharedLock(tx, organizationId);
    return write(tx);
  });
}

async function upsertEntity(
  tx: Tx,
  organizationId: string,
  type: string,
  id: string,
  data: Record<string, unknown>,
) {
  const now = new Date();
  await tx
    .insert(s.factoryEntity)
    .values({
      key: `${type}:${id}`,
      organizationId,
      type,
      data,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: s.factoryEntity.key,
      set: { data, updatedAt: now },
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
        eq(s.agentApproval.sessionId, row.id),
        eq(s.agentApproval.status, "pending"),
      ),
    );
  await upsertEntity(
    tx,
    row.organizationId,
    "session",
    row.id,
    sessionEntity(row, approvals, await continuationOf(tx, row)),
  );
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
  events: { type: SessionEventType; data: unknown; at?: Date }[],
) {
  if (!events.length) return session.eventSequence;
  let sequence = session.eventSequence;
  await tx.insert(s.agentSessionEvent).values(
    events.map((event) => ({
      organizationId: session.organizationId,
      sessionId: session.id,
      sequence: ++sequence,
      type: event.type,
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

// Who directed the agent so far, with these people added.
export const steeredBy = (
  session: Pick<SessionRow, "steeredBy">,
  ...people: (string | null)[]
) => [
  ...new Set([...session.steeredBy, ...people.filter((id) => id !== null)]),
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
  sessionId: string,
  options: { limit: number; before?: number },
) {
  const rows = await db
    .select()
    .from(s.agentSessionEvent)
    .where(
      and(
        eq(s.agentSessionEvent.sessionId, sessionId),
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
