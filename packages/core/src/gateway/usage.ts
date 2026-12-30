import { and, eq, inArray, or, sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import * as s from "@lictory/core/db/schema";
import { DomainError } from "@lictory/core/domain/errors";
import {
  agentReadable,
  projectReadable,
  sessionReadable,
} from "@lictory/core/domain/project-access";
import {
  authorize,
  isAdmin,
  type Database,
  type Tx,
} from "@lictory/core/domain/service";
import { tokenCount, type SessionUsage } from "@lictory/core/factory/protocol";
import { tr } from "@lictory/core/i18n/text";

// What agents used. Every record is added to the day's sums in the same
// transaction, so budgets and reports never disagree with the records.

export type Spent = {
  // All input, with what was read from and written to a cache.
  inputTokens: number;
  cachedInputTokens: number;
  cacheWriteTokens: number;
  outputTokens: number;
  // Null: unknown.
  costMicroUsd: number | null;
};
export type SpentBy = Pick<
  typeof s.usageRecord.$inferSelect,
  | "organizationId"
  | "projectId"
  | "agentId"
  | "sessionId"
  | "attemptId"
  | "connectionId"
  | "requestedById"
  | "model"
> & { participantId?: string | null };

// Writes one record and its sums. False: this id is written down already.
export async function recordUsage(
  tx: Tx,
  record: SpentBy &
    Spent & {
      id: string;
      source: "gateway" | "harness" | "lictory";
      purpose?: typeof s.usageRecord.$inferSelect.purpose;
      estimated: boolean;
      // What budgets count for it when its cost is unknown.
      atMostMicroUsd: number;
      createdAt?: Date;
    },
): Promise<boolean> {
  const { atMostMicroUsd, createdAt = new Date(), ...values } = record;
  const unpriced = record.costMicroUsd === null;
  const unpricedMicroUsd = unpriced ? atMostMicroUsd : 0;
  const [added] = await tx
    .insert(s.usageRecord)
    .values({ ...values, unpricedMicroUsd, createdAt })
    .onConflictDoNothing()
    .returning({ id: s.usageRecord.id });
  if (!added && record.source !== "harness") return false;
  const sums = {
    inputTokens: record.inputTokens,
    cachedInputTokens: record.cachedInputTokens,
    cacheWriteTokens: record.cacheWriteTokens,
    outputTokens: record.outputTokens,
    costMicroUsd: record.costMicroUsd ?? 0,
    unpricedMicroUsd,
    calls: 1,
    unpriced: Number(unpriced),
    estimated: Number(record.estimated),
  };
  // A lost attempt may return. Reports are cumulative, and a delayed report
  // must never roll back a newer one. Keep the original day and dimensions.
  let bucket = { ...values, createdAt };
  if (!added) {
    const u = s.usageRecord;
    const match = and(
      eq(u.organizationId, record.organizationId),
      eq(u.id, record.id),
      eq(u.source, "harness"),
    );
    const [before] = await tx.select().from(u).where(match).for("update");
    if (!before) return false;
    bucket = before;
    // Before the crew reports, the lead's provisional share can include a
    // helper. Move that share to the helper once its own numbers arrive.
    const delta = (next: number, prior: number) =>
      before.estimated ? next - prior : Math.max(0, next - prior);
    sums.inputTokens = delta(record.inputTokens, before.inputTokens);
    sums.outputTokens = delta(record.outputTokens, before.outputTokens);
    sums.estimated = Number(record.estimated) - Number(before.estimated);
    sums.costMicroUsd = Math.max(
      0,
      sums.costMicroUsd - (before.costMicroUsd ?? 0),
    );
    sums.calls = 0;
    sums.unpriced = before.costMicroUsd === null && !unpriced ? -1 : 0;
    if (
      !sums.inputTokens &&
      !sums.outputTokens &&
      !sums.costMicroUsd &&
      !sums.unpriced &&
      !sums.estimated
    )
      return false;
    await tx
      .update(u)
      .set({
        estimated: record.estimated,
        inputTokens: before.inputTokens + sums.inputTokens,
        outputTokens: before.outputTokens + sums.outputTokens,
        costMicroUsd: unpriced
          ? before.costMicroUsd
          : (before.costMicroUsd ?? 0) + sums.costMicroUsd,
      })
      .where(match);
  }
  await tx
    .insert(s.usageTotal)
    .values({
      organizationId: record.organizationId,
      purpose: bucket.purpose,
      day: bucket.createdAt.toISOString().slice(0, 10),
      projectId: bucket.projectId,
      agentId: bucket.agentId,
      requestedById: bucket.requestedById,
      model: bucket.model,
      ...sums,
    })
    .onConflictDoUpdate({
      target: [
        s.usageTotal.organizationId,
        s.usageTotal.day,
        s.usageTotal.purpose,
        s.usageTotal.projectId,
        s.usageTotal.agentId,
        s.usageTotal.requestedById,
        s.usageTotal.model,
      ],
      set: Object.fromEntries(
        Object.entries(sums).map(([name, value]) => [
          name,
          sql`${s.usageTotal[name as keyof typeof sums]} + ${value}`,
        ]),
      ),
    });
  return true;
}

// ----------------------------------------------------------- for sessions

// What the gateway counted for one attempt, in the shape sessions keep. Null:
// no call passed it. The cost is left out when a part of it is unknown.
export async function attemptUsage(
  tx: Database | Tx,
  organizationId: string,
  attemptId: string,
  scope: "gateway" | "members" | "all" = "gateway",
): Promise<SessionUsage | null> {
  const [row] = await tx
    .select({
      calls: sql<number>`count(*)::int`,
      reported: sql<boolean>`bool_or(${s.usageRecord.source}='harness')`,
      input: sql`coalesce(sum(${s.usageRecord.inputTokens}), 0)`.mapWith(
        Number,
      ),
      output: sql`coalesce(sum(${s.usageRecord.outputTokens}), 0)`.mapWith(
        Number,
      ),
      cost: sql<
        string | null
      >`case when bool_and(${s.usageRecord.costMicroUsd} is not null) then sum(${s.usageRecord.costMicroUsd}) end`,
      models: sql<string[]>`array_agg(distinct ${s.usageRecord.model})`,
    })
    .from(s.usageRecord)
    .where(
      and(
        eq(s.usageRecord.organizationId, organizationId),
        eq(s.usageRecord.attemptId, attemptId),
        scope === "gateway"
          ? eq(s.usageRecord.source, "gateway")
          : scope === "members"
            ? and(
                eq(s.usageRecord.source, "harness"),
                sql`${s.usageRecord.id} <> ${"reported:" + attemptId}`,
              )
            : undefined,
      ),
    );
  if (!row?.calls) return null;
  return {
    inputTokens: row.input,
    outputTokens: row.output,
    turns: row.reported ? 0 : row.calls,
    ...(row.models.length === 1 && row.models[0] && { model: row.models[0] }),
    ...(row.cost !== null && { costUsd: Number(row.cost) / 1e6 }),
  };
}

// What a coding tool says it used itself, for an attempt on a plan: no call
// of it passed the gateway. Only the vendor can say what a plan's use cost.
export async function recordReportedUsage(
  tx: Tx,
  by: Omit<SpentBy, "attemptId" | "model"> & { attemptId: string },
  usage: SessionUsage & { estimated?: boolean },
  memberId?: string | null,
): Promise<void> {
  if (
    memberId === undefined &&
    (await attemptUsage(tx, by.organizationId, by.attemptId))
  )
    return;
  const [inputTokens, outputTokens] = [
    tokenCount(usage.inputTokens),
    tokenCount(usage.outputTokens),
  ];
  if (!inputTokens && !outputTokens && !usage.costUsd) {
    if (!usage.estimated) return;
    const [prior] = await tx
      .select({ id: s.usageRecord.id })
      .from(s.usageRecord)
      .where(
        and(
          eq(s.usageRecord.organizationId, by.organizationId),
          eq(s.usageRecord.id, `reported:${by.attemptId}`),
          eq(s.usageRecord.estimated, true),
        ),
      );
    if (!prior) return;
  }
  await recordUsage(tx, {
    ...by,
    id: `reported:${by.attemptId}` + (memberId ? `:${memberId}` : ""),
    model: usage.model ?? null,
    source: "harness",
    inputTokens,
    cachedInputTokens: 0,
    cacheWriteTokens: 0,
    outputTokens,
    costMicroUsd:
      usage.costUsd === undefined ? null : Math.round(usage.costUsd * 1e6),
    atMostMicroUsd: 0,
    estimated: usage.estimated ?? false,
  });
}

// ------------------------------------------------------------- for people

export const spendGroups = [
  "purpose",
  "day",
  "project",
  "agent",
  "person",
  "model",
  "session",
  "task",
] as const;
export type SpendGroup = (typeof spendGroups)[number];
export type SpendSums = {
  inputTokens: number;
  cachedInputTokens: number;
  cacheWriteTokens: number;
  outputTokens: number;
  // What is known. Null: nothing is. `unpriced` counts the calls it leaves out.
  costUsd: number | null;
  calls: number;
  unpriced: number;
  // Calls that broke off before the provider said what they used.
  estimated: number;
};
export type SpendRow = SpendSums & { key: string | null; label: string | null };
export type Spend = {
  from: string;
  to: string;
  group: SpendGroup;
  // False: the reader's own work and agents only.
  everyone: boolean;
  rows: SpendRow[];
  total: SpendSums;
};

const DAY = 86_400_000;
const day = (at: number) => new Date(at).toISOString().slice(0, 10);
const MAX_ROWS = 200;

// Administrators read everyone's; others what they asked for themselves and
// what the agents they own used.
export async function getSpend(
  db: Database,
  userId: string,
  query: {
    organizationId: string;
    group: SpendGroup;
    from?: string;
    to?: string;
    projectId?: string;
    agentId?: string;
    sessionId?: string;
    // With what continues that session and every task they started.
    tasks?: boolean;
  },
): Promise<Spend> {
  const { organizationId, group } = query;
  const everyone = isAdmin(await authorize(db, userId, organizationId));
  const to = query.to ?? day(Date.now());
  const from = query.from ?? day(Date.parse(to) - 29 * DAY);
  if (from > to || Date.parse(to) - Date.parse(from) > 366 * DAY)
    throw new DomainError(
      "validation",
      tr("Choose a range of at most a year that ends after it starts."),
    );
  // Only the records know the session; the sums are enough for the rest.
  const bySession =
    group === "session" || group === "task" || query.sessionId !== undefined;
  const t = bySession ? s.usageRecord : s.usageTotal;
  // What a project hidden from this person used counts in every sum, as work
  // of no project (docs/internals/project-access.md#administration). What a
  // removed project used keeps its own row.
  const shown = (row: AnyPgColumn, reads: SQL, id: SQL | AnyPgColumn) =>
    sql<string | null>`case when ${row} is null or ${reads} then ${id} end`;
  const ofSession = (id: SQL | AnyPgColumn) =>
    shown(s.agentSession.id, sessionReadable(userId), id);
  const keys: Record<SpendGroup, SQL<string | null>> = {
    purpose: sql`${t.purpose}`,
    day: bySession
      ? sql`(${s.usageRecord.createdAt} at time zone 'utc')::date::text`
      : sql`${s.usageTotal.day}::text`,
    project: shown(
      s.project.id,
      projectReadable(userId, organizationId, t.projectId),
      t.projectId,
    ),
    agent: shown(s.agent.id, agentReadable(userId), t.agentId),
    person: sql`${t.requestedById}`,
    model: sql`${t.model}`,
    session: ofSession(s.usageRecord.sessionId),
    // Every session of a work item is one task.
    task: ofSession(
      sql`coalesce(${s.agentSession.workItemId}, ${s.usageRecord.sessionId})`,
    ),
  };
  // Usage outlives its project. Keep the sample identifiable without
  // keeping its sessions, private agents or code.
  const removedSample = sql`case when max(${t.projectId}) in (
    select ${s.auditEvent.targetId} from ${s.auditEvent}
      where ${s.auditEvent.organizationId}=${organizationId} and ${s.auditEvent.action}='sample.removed'
  ) then 'Daylight · Removed sample' end`;
  const labels: Record<SpendGroup, SQL<string | null>> = {
    purpose: sql`null::text`,
    day: sql`null::text`,
    project: sql`coalesce(max(${shown(s.project.id, projectReadable(userId, organizationId, t.projectId), s.project.name)}), ${removedSample})`,
    agent: sql`coalesce(max(${shown(s.agent.id, agentReadable(userId), s.agent.name)}), ${removedSample})`,
    person: sql`max(${s.user.name})`,
    model: sql`max(${t.model})`,
    session: sql`coalesce(max(${ofSession(s.agentSession.title)}), ${removedSample})`,
    task: sql`coalesce(max(${ofSession(s.workItem.title)}), max(${ofSession(s.agentSession.title)}), ${removedSample})`,
  };
  const sum = (column: AnyPgColumn) =>
    sql`coalesce(sum(${column}), 0)`.mapWith(Number);
  const count = (condition: SQL) =>
    sql`count(*) filter (where ${condition})`.mapWith(Number);
  const counts = bySession
    ? {
        calls: sql`count(*)`.mapWith(Number),
        unpriced: count(sql`${s.usageRecord.costMicroUsd} is null`),
        estimated: count(sql`${s.usageRecord.estimated}`),
      }
    : {
        calls: sum(s.usageTotal.calls),
        unpriced: sum(s.usageTotal.unpriced),
        estimated: sum(s.usageTotal.estimated),
      };
  const mine = db
    .select({ id: s.agent.id })
    .from(s.agent)
    .where(
      and(
        eq(s.agent.organizationId, organizationId),
        eq(s.agent.ownerId, userId),
      ),
    );
  const rows = await db
    .select({
      key: keys[group],
      label: labels[group],
      inputTokens: sum(t.inputTokens),
      cachedInputTokens: sum(t.cachedInputTokens),
      cacheWriteTokens: sum(t.cacheWriteTokens),
      outputTokens: sum(t.outputTokens),
      cost: sum(t.costMicroUsd),
      ...counts,
    })
    .from(t)
    .leftJoin(
      s.project,
      and(
        eq(s.project.id, t.projectId),
        eq(s.project.organizationId, organizationId),
      ),
    )
    .leftJoin(
      s.agent,
      and(
        eq(s.agent.id, t.agentId),
        eq(s.agent.organizationId, organizationId),
      ),
    )
    .leftJoin(s.user, eq(s.user.id, t.requestedById))
    .leftJoin(
      s.agentSession,
      bySession
        ? and(
            eq(s.agentSession.id, s.usageRecord.sessionId),
            eq(s.agentSession.organizationId, organizationId),
          )
        : sql`false`,
    )
    .leftJoin(
      s.workItem,
      and(
        eq(s.workItem.id, s.agentSession.workItemId),
        eq(s.workItem.organizationId, organizationId),
      ),
    )
    .where(
      and(
        eq(t.organizationId, organizationId),
        bySession
          ? sql`${s.usageRecord.createdAt} >= ${from}::date::timestamp at time zone 'utc'
              and ${s.usageRecord.createdAt} < (${to}::date + 1)::timestamp at time zone 'utc'`
          : sql`${s.usageTotal.day} between ${from}::date and ${to}::date`,
        everyone
          ? undefined
          : or(eq(t.requestedById, userId), inArray(t.agentId, mine)),
        query.projectId ? eq(t.projectId, query.projectId) : undefined,
        query.agentId ? eq(t.agentId, query.agentId) : undefined,
        query.sessionId && query.tasks
          ? sql`${s.usageRecord.sessionId} in (with recursive part as (
              select ${query.sessionId}::text as id
              union select q.id from agent_session q join part
                on q.parent_session_id = part.id or q.started_by_session_id = part.id
                where q.organization_id = ${organizationId}
            ) select id from part)`
          : query.sessionId
            ? eq(s.usageRecord.sessionId, query.sessionId)
            : undefined,
      ),
    )
    .groupBy(sql`1`)
    .orderBy(group === "day" ? sql`1` : sql`7 desc, 6 desc`)
    .limit(
      (group === "session" || group === "task") && !query.sessionId
        ? MAX_ROWS
        : 5000,
    );
  const shaped = rows.map(({ cost, ...row }): SpendRow => ({
    ...row,
    costUsd: row.calls > row.unpriced ? cost / 1e6 : null,
  }));
  const total = (key: Exclude<keyof SpendSums, "costUsd">) =>
    shaped.reduce((n, row) => n + row[key], 0);
  return {
    from,
    to,
    group,
    everyone,
    rows: shaped,
    total: {
      inputTokens: total("inputTokens"),
      cachedInputTokens: total("cachedInputTokens"),
      cacheWriteTokens: total("cacheWriteTokens"),
      outputTokens: total("outputTokens"),
      calls: total("calls"),
      unpriced: total("unpriced"),
      estimated: total("estimated"),
      costUsd: rows.some((r) => r.calls > r.unpriced)
        ? rows.reduce((n, r) => n + r.cost, 0) / 1e6
        : null,
    },
  };
}
