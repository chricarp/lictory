import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import * as s from "@lictory/core/db/schema";
import { recordAuditEvent } from "@lictory/core/domain/audit";
import { DomainError } from "@lictory/core/domain/errors";
import type { Database, Tx } from "@lictory/core/domain/service";
import { assertPerson } from "@lictory/core/factory/authority";
import type { SessionActor } from "@lictory/core/factory/sessions";
import { lockFactory, type SessionRow } from "@lictory/core/factory/store";
import { tr } from "@lictory/core/i18n/text";

export const LEAST_SECONDS = 5 * 60;
export const taskLimits = z.object({
  total: z.int().min(0).max(100),
  parallel: z.int().min(1).max(50),
  depth: z.int().min(0).max(5),
  wakes: z.int().min(0).max(200),
  workMinutes: z.int().min(5).max(10080),
});
export type TaskLimits = z.infer<typeof taskLimits>;
export const defaults: TaskLimits = {
  total: 20,
  parallel: 10,
  depth: 2,
  wakes: 30,
  workMinutes: 1440,
};

export async function limitsOf(tx: Tx | Database, organizationId: string) {
  const [row] = await tx
    .select({ limits: s.organizationParts.taskLimits })
    .from(s.organizationParts)
    .where(eq(s.organizationParts.organizationId, organizationId));
  return row?.limits ?? defaults;
}

export async function configureTasks(
  db: Database,
  actor: SessionActor,
  organizationId: string,
  limits?: TaskLimits,
) {
  assertPerson(actor.agent, "managing task limits");
  return db.transaction(async (tx) => {
    await lockFactory(
      tx,
      actor.userId,
      organizationId,
      tr("Only an organization administrator can manage task limits."),
    );
    if (!limits) return { limits: await limitsOf(tx, organizationId) };
    await tx
      .insert(s.organizationParts)
      .values({ organizationId, work: true, factory: true, taskLimits: limits })
      .onConflictDoUpdate({
        target: s.organizationParts.organizationId,
        set: { taskLimits: limits },
      });
    await recordAuditEvent(tx, {
      organizationId,
      actor: { id: actor.userId },
      action: "factory.task_limits_changed",
      target: { type: "organization", id: organizationId },
      detail: limits,
    });
    return { limits };
  });
}

export const limitReached = (message: string) =>
  new DomainError("conflict", message, undefined, "task_limit");

export const workLimitReached = (minutes: number) =>
  limitReached(
    tr(
      "This task has reached its limit of {count} minutes of work. Finish with the work you have.",
      { count: minutes },
    ),
  );

// Reserve an attempt's entire allowance before dispatch. Ended attempts return
// unused seconds, including pauses. A retry never resets this ledger.
export async function treeTime(
  tx: Tx,
  rootId: string,
  organizationId: string,
  limits: TaskLimits,
  returning?: string,
) {
  const a = s.sessionAttempt,
    q = s.agentSession;
  const worked = sql`greatest(0,${a.allocatedSeconds} - greatest(0,floor(extract(epoch from ${a.deadline} - coalesce(${a.clockStoppedAt},${a.endedAt},clock_timestamp())))))`;
  const [used] = await tx
    .select({
      seconds: sql<number>`coalesce(sum(${worked}),0)::int`,
      committed: sql<number>`coalesce(sum(case when ${a.endedAt} is null or ${a.id} = ${returning ?? null} then ${a.allocatedSeconds} else ${worked} end),0)::int`,
      reserved: sql<number>`count(*) filter (where ${a.endedAt} is null)::int`,
    })
    .from(a)
    .innerJoin(
      q,
      and(eq(q.organizationId, organizationId), eq(q.id, a.sessionId)),
    )
    .where(
      and(eq(a.organizationId, organizationId), eq(q.rootSessionId, rootId)),
    );
  return {
    left: limits.workMinutes * 60 - used!.seconds,
    free: limits.workMinutes * 60 - used!.committed,
    reserved: used!.reserved,
  };
}

// A lost attempt may come back with its old deadline. Reserve the unused
// portion again before restoring its lease, under the same lock as claims.
export async function availableTime(
  tx: Tx,
  session: SessionRow,
  returning?: string,
) {
  const { organizationId, rootSessionId } = session;
  if (!rootSessionId || (!session.startedBySessionId && !session.taskLimits))
    return null;
  const [root] = await tx
    .select({ limits: s.agentSession.taskLimits })
    .from(s.agentSession)
    .where(
      and(
        eq(s.agentSession.organizationId, organizationId),
        eq(s.agentSession.id, rootSessionId),
      ),
    );
  if (!root?.limits) return null;
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${"task-time:" + rootSessionId},0))`,
  );
  const time = await treeTime(
    tx,
    rootSessionId,
    organizationId,
    root.limits,
    returning,
  );
  // A lead needs another turn after its children finish. Protect that turn
  // even between the last child finishing and the worker waking the lead.
  const q = s.agentSession;
  const [others] = await tx
    .select({
      leads: sql<number>`count(*) filter (where ${q.openTaskCount} > 0 or ${q.taskWait} is not null or (${q.status} = 'queued' and ${q.nextReason} = 'tasks'))::int`,
      queued: sql<number>`count(*) filter (where ${q.status} = 'queued')::int`,
    })
    .from(q)
    .where(
      and(
        eq(q.organizationId, organizationId),
        eq(q.rootSessionId, rootSessionId),
        sql`${q.id} <> ${session.id} and ${q.status} not in ('completed','failed','canceled')`,
      ),
    );
  return {
    ...time,
    free: time.free - others!.leads * LEAST_SECONDS,
    queued: others!.queued,
  };
}

export async function allowance(
  tx: Tx,
  session: SessionRow,
  requested: number,
) {
  const available = await availableTime(tx, session);
  if (!available) return requested;
  const { left, free, reserved, queued } = available;
  if (left < LEAST_SECONDS) return null;
  if (free < LEAST_SECONDS) return reserved ? 0 : null;
  return Math.min(
    requested,
    Math.max(LEAST_SECONDS, Math.floor(free / (queued + 1))),
  );
}
