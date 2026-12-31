import { and, eq, inArray, isNull, or, sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import {
  usageWindowDays,
  type Usage,
  type UsageGroup,
  type UsageReport,
  type UsageTool,
  type UsageWindow,
} from "@lictory/core/contracts/usage";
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
import {
  tokenCount,
  toolOf,
  type SessionUsage,
} from "@lictory/core/factory/protocol";
import { planCost, type Cost } from "@lictory/core/gateway/meter";
import { tr } from "@lictory/core/i18n/text";

// What agents used. Every record is added to the day's sums in the same
// transaction, so reports never disagree with the records. Nothing here
// holds work back.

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
export type Spent = {
  // All input, with what was read from and written to a cache.
  inputTokens: number;
  cachedInputTokens: number;
  cacheWriteTokens: number;
  outputTokens: number;
  // Null: unknown.
  cost: (Pick<Cost, "costMicroUsd"> & Partial<Cost>) | null;
};

const costParts = [
  "cacheReadMicroUsd",
  "cacheWriteMicroUsd",
  "outputMicroUsd",
  "cacheSavedMicroUsd",
] as const;
const counted = [
  "inputTokens",
  "cachedInputTokens",
  "cacheWriteTokens",
  "outputTokens",
  "costMicroUsd",
  ...costParts,
] as const;

// Writes one record and its sums. False: this id is written down already.
export async function recordUsage(
  tx: Tx,
  record: SpentBy &
    Spent & {
      id: string;
      source: s.UsageSource;
      purpose?: s.Purpose;
      estimated: boolean;
      createdAt?: Date;
    },
): Promise<boolean> {
  const { cost, createdAt = new Date(), ...values } = record;
  const purpose = record.purpose ?? "machine";
  const u = s.usageRecord;
  const [added] = await tx
    .insert(u)
    .values({
      ...values,
      ...cost,
      purpose,
      createdAt,
      tool: purpose === "machine" ? await toolFor(tx, record) : null,
      teamId: await teamFor(tx, record),
    })
    .onConflictDoNothing()
    .returning();
  let now = added;
  const change = Object.fromEntries(
    counted.map((name) => [name, added?.[name] ?? 0]),
  ) as Record<(typeof counted)[number], number>;
  let calls = 1;
  let unpriced = Number(cost === null);
  let estimated = Number(record.estimated);
  if (!now) {
    // A lost attempt may return. Reports are cumulative, and a delayed report
    // must never roll back a newer one. Keep the original day and dimensions.
    if (record.source !== "harness") return false;
    const match = and(
      eq(u.organizationId, record.organizationId),
      eq(u.id, record.id),
      eq(u.source, "harness"),
    );
    const [before] = await tx.select().from(u).where(match).for("update");
    if (!before) return false;
    const next = { ...values, ...cost };
    const after = Object.fromEntries(
      counted.map((name) => {
        const [old, reported] = [before[name] ?? 0, next[name]];
        // Before the crew reports, the lead's provisional share can include
        // a helper. Move that share to the helper once its own numbers
        // arrive.
        return [
          name,
          reported == null
            ? old
            : before.estimated
              ? reported
              : Math.max(old, reported),
        ];
      }),
    ) as typeof change;
    for (const name of counted)
      change[name] = after[name] - (before[name] ?? 0);
    calls = 0;
    unpriced = before.costMicroUsd === null && cost ? -1 : 0;
    estimated = Number(record.estimated) - Number(before.estimated);
    if (!unpriced && !estimated && !Object.values(change).some(Boolean))
      return false;
    [now] = await tx
      .update(u)
      .set({
        ...after,
        estimated: record.estimated,
        costMicroUsd:
          before.costMicroUsd === null && !cost ? null : after.costMicroUsd,
      })
      .where(match)
      .returning();
  }
  const sums = { ...change, calls, unpriced, estimated };
  const t = s.usageTotal;
  await tx
    .insert(t)
    .values({
      organizationId: now!.organizationId,
      day: now!.createdAt.toISOString().slice(0, 10),
      purpose: now!.purpose,
      projectId: now!.projectId,
      agentId: now!.agentId,
      requestedById: now!.requestedById,
      model: now!.model,
      source: now!.source,
      tool: now!.tool,
      teamId: now!.teamId,
      ...sums,
    })
    .onConflictDoUpdate({
      target: [
        t.organizationId,
        t.day,
        t.purpose,
        t.projectId,
        t.agentId,
        t.requestedById,
        t.model,
        t.source,
        t.tool,
        t.teamId,
      ],
      set: Object.fromEntries(
        Object.entries(sums).map(([name, value]) => [
          name,
          sql`${t[name as keyof typeof sums]} + ${value}`,
        ]),
      ),
    });
  return true;
}

async function toolFor(tx: Tx, { organizationId, agentId }: SpentBy) {
  if (!agentId) return null;
  const [agent] = await tx
    .select({ harness: s.agent.harness })
    .from(s.agent)
    .where(
      and(eq(s.agent.id, agentId), eq(s.agent.organizationId, organizationId)),
    );
  return toolOf(agent?.harness ?? null);
}
// The team that has the session's work item now. Usage stays with it when
// the item moves on.
async function teamFor(tx: Tx, { organizationId, sessionId }: SpentBy) {
  if (!sessionId) return null;
  const [item] = await tx
    .select({ teamId: s.workItem.teamId })
    .from(s.agentSession)
    .innerJoin(
      s.workItem,
      and(
        eq(s.workItem.id, s.agentSession.workItemId),
        eq(s.workItem.organizationId, organizationId),
      ),
    )
    .where(
      and(
        eq(s.agentSession.id, sessionId),
        eq(s.agentSession.organizationId, organizationId),
      ),
    );
  return item?.teamId ?? null;
}

// ----------------------------------------------------------- for sessions

// What was counted for one attempt, in the shape sessions keep. Null:
// nothing. The cost is left out when a part of it is unknown.
export async function attemptUsage(
  tx: Database | Tx,
  organizationId: string,
  attemptId: string,
  scope: "gateway" | "members" = "gateway",
): Promise<SessionUsage | null> {
  const u = s.usageRecord;
  const sum = (column: AnyPgColumn) =>
    sql`coalesce(sum(${column}), 0)`.mapWith(Number);
  const [row] = await tx
    .select({
      calls: sql<number>`count(*)::int`,
      inputTokens: sum(u.inputTokens),
      cachedInputTokens: sum(u.cachedInputTokens),
      cacheWriteTokens: sum(u.cacheWriteTokens),
      outputTokens: sum(u.outputTokens),
      cost: sql<
        string | null
      >`case when bool_and(${u.costMicroUsd} is not null) then sum(${u.costMicroUsd}) end`,
      models: sql<string[]>`array_agg(distinct ${u.model})`,
    })
    .from(u)
    .where(
      and(
        eq(u.organizationId, organizationId),
        eq(u.attemptId, attemptId),
        scope === "gateway"
          ? eq(u.source, "gateway")
          : and(
              eq(u.source, "harness"),
              sql`${u.id} <> ${"reported:" + attemptId}`,
            ),
      ),
    );
  if (!row?.calls) return null;
  const { calls, cost, models, ...tokens } = row;
  return {
    ...tokens,
    turns: scope === "gateway" ? calls : 0,
    ...(models.length === 1 && models[0] && { model: models[0] }),
    ...(cost !== null && { costUsd: Number(cost) / 1e6 }),
  };
}

// What a coding tool says it used itself, for an attempt on a plan: no call
// of it passed the gateway. A plan has no price per token, so its cost is
// what the vendor's API charges for the same tokens.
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
  const input = tokenCount(usage.inputTokens);
  const cached = Math.min(input, tokenCount(usage.cachedInputTokens));
  const written = Math.min(input - cached, tokenCount(usage.cacheWriteTokens));
  const output = tokenCount(usage.outputTokens);
  if (!input && !output && !usage.costUsd) {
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
  const model = usage.model ?? null;
  await recordUsage(tx, {
    ...by,
    id: `reported:${by.attemptId}` + (memberId ? `:${memberId}` : ""),
    model,
    source: "harness",
    inputTokens: input,
    cachedInputTokens: cached,
    cacheWriteTokens: written,
    outputTokens: output,
    cost: reportedCost(
      usage.costUsd,
      planCost({ input, cached, written, output }, model),
    ),
    estimated: usage.estimated ?? false,
  });
}

// The tool's own total wins. It says nothing of the parts, so they keep the
// proportions of the list price.
function reportedCost(costUsd: number | undefined, listed: Cost | null) {
  if (costUsd === undefined) return listed;
  const costMicroUsd = Math.round(costUsd * 1e6);
  if (!listed?.costMicroUsd) return { costMicroUsd };
  const share = costMicroUsd / listed.costMicroUsd;
  return {
    costMicroUsd,
    cacheReadMicroUsd: Math.round(listed.cacheReadMicroUsd * share),
    cacheWriteMicroUsd: Math.round(listed.cacheWriteMicroUsd * share),
    outputMicroUsd: Math.round(listed.outputMicroUsd * share),
    cacheSavedMicroUsd: Math.round(listed.cacheSavedMicroUsd * share),
  };
}

// ------------------------------------------------------------- for people

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const day = (at: number) => new Date(at).toISOString().slice(0, 10);
const MAX_ROWS = 200;

export type UsageScope = {
  organizationId: string;
  projectId?: string;
  teamId?: string;
  tool?: UsageTool;
};
type Range = { from: string; to: string } | { since: string };

// Administrators read everyone's. Others what they asked for themselves, what
// the agents they own used, and what their teams used.
const readableUsage = (
  db: Database,
  userId: string,
  organizationId: string,
  t: typeof s.usageRecord | typeof s.usageTotal,
) =>
  or(
    eq(t.requestedById, userId),
    inArray(
      t.agentId,
      db
        .select({ id: s.agent.id })
        .from(s.agent)
        .where(
          and(
            eq(s.agent.organizationId, organizationId),
            eq(s.agent.ownerId, userId),
          ),
        ),
    ),
    inArray(
      t.teamId,
      db
        .select({ id: s.team.id })
        .from(s.team)
        .innerJoin(
          s.teamMember,
          and(
            eq(s.teamMember.teamId, s.team.id),
            eq(s.teamMember.organizationId, organizationId),
            eq(s.teamMember.userId, userId),
          ),
        )
        .where(
          and(
            eq(s.team.organizationId, organizationId),
            projectReadable(userId, organizationId, s.team.projectId),
          ),
        ),
    ),
  );
const scoped = (
  db: Database,
  userId: string,
  everyone: boolean,
  t: typeof s.usageRecord | typeof s.usageTotal,
  { organizationId, projectId, teamId, tool }: UsageScope,
  range: Range,
) =>
  and(
    eq(t.organizationId, organizationId),
    "since" in range
      ? sql`${s.usageRecord.createdAt} >= ${range.since}::timestamptz`
      : t === s.usageRecord
        ? sql`${s.usageRecord.createdAt} >= ${range.from}::date::timestamp at time zone 'utc'
            and ${s.usageRecord.createdAt} < (${range.to}::date + 1)::timestamp at time zone 'utc'`
        : sql`${s.usageTotal.day} between ${range.from}::date and ${range.to}::date`,
    everyone ? undefined : readableUsage(db, userId, organizationId, t),
    projectId ? eq(t.projectId, projectId) : undefined,
    teamId ? eq(t.teamId, teamId) : undefined,
    tool && (tool === "lictory" ? isNull(t.tool) : eq(t.tool, tool)),
  );

// The last 24 hours come from the records, longer windows from the days' sums.
function windowOf(window: UsageWindow, now = Date.now()) {
  if (window === "24h") {
    const first = Math.floor(now / HOUR) * HOUR - 23 * HOUR;
    return {
      range: { since: new Date(first).toISOString() },
      periods: Array.from({ length: 24 }, (_, i) =>
        new Date(first + i * HOUR).toISOString(),
      ),
    };
  }
  const days = usageWindowDays[window];
  const periods = Array.from({ length: days }, (_, i) =>
    day(now - (days - 1 - i) * DAY),
  );
  return { range: { from: periods[0]!, to: periods.at(-1)! }, periods };
}

function sumsOf(t: typeof s.usageRecord | typeof s.usageTotal) {
  const sum = (column: AnyPgColumn) =>
    sql`coalesce(sum(${column}), 0)`.mapWith(Number);
  const count = (condition: SQL) =>
    sql`count(*) filter (where ${condition})`.mapWith(Number);
  const u = s.usageRecord;
  return {
    inputTokens: sum(t.inputTokens),
    cachedInputTokens: sum(t.cachedInputTokens),
    cacheWriteTokens: sum(t.cacheWriteTokens),
    outputTokens: sum(t.outputTokens),
    cost: sum(t.costMicroUsd),
    cacheRead: sum(t.cacheReadMicroUsd),
    cacheWrite: sum(t.cacheWriteMicroUsd),
    output: sum(t.outputMicroUsd),
    cacheSaved: sum(t.cacheSavedMicroUsd),
    ...(t === u
      ? {
          calls: sql`count(*)`.mapWith(Number),
          unpriced: count(sql`${u.costMicroUsd} is null`),
          estimated: count(sql`${u.estimated}`),
        }
      : {
          calls: sum(s.usageTotal.calls),
          unpriced: sum(s.usageTotal.unpriced),
          estimated: sum(s.usageTotal.estimated),
        }),
  };
}
type Summed = Record<keyof ReturnType<typeof sumsOf>, number>;
const shaped = <T extends Summed>({
  cost,
  cacheRead,
  cacheWrite,
  output,
  cacheSaved,
  ...row
}: T) => ({
  ...row,
  costUsd: row.calls > row.unpriced ? cost / 1e6 : null,
  cacheReadUsd: cacheRead / 1e6,
  cacheWriteUsd: cacheWrite / 1e6,
  outputUsd: output / 1e6,
  cacheSavedUsd: cacheSaved / 1e6,
});

// The Usage page: every tool and model, hour by hour or day by day. The page
// adds them up the way it shows them.
export async function getUsageReport(
  db: Database,
  userId: string,
  query: UsageScope & { window: UsageWindow },
): Promise<UsageReport> {
  const { organizationId, window } = query;
  const everyone = isAdmin(await authorize(db, userId, organizationId));
  const { range, periods } = windowOf(window);
  const u = s.usageRecord;
  const t = "since" in range ? u : s.usageTotal;
  const at =
    "since" in range
      ? sql<string>`to_char(date_trunc('hour', ${u.createdAt} at time zone 'utc'), 'YYYY-MM-DD"T"HH24:MI:SS".000Z"')`
      : sql<string>`${s.usageTotal.day}::text`;
  const plan = sql<boolean>`${t.source} = 'harness'`;
  const [rows, sessions] = await Promise.all([
    db
      .select({ at, tool: t.tool, plan, model: t.model, ...sumsOf(t) })
      .from(t)
      .where(scoped(db, userId, everyone, t, query, range))
      .groupBy(sql`1, 2, 3, 4`)
      .orderBy(sql`1`),
    db
      .select({
        tool: u.tool,
        all: sql<number>`grouping(${u.tool})`,
        count: sql<number>`count(distinct ${u.sessionId})::int`,
      })
      .from(u)
      .where(scoped(db, userId, everyone, u, query, range))
      .groupBy(sql`grouping sets ((${u.tool}), ())`),
  ]);
  return {
    window,
    periods,
    everyone,
    buckets: rows.map(shaped),
    sessions: {
      total: sessions.find((r) => r.all)?.count ?? 0,
      byTool: sessions
        .filter((r) => !r.all && r.count)
        .map(({ tool, count }) => ({ tool, count })),
    },
  };
}

export async function getUsage(
  db: Database,
  userId: string,
  query: UsageScope & {
    group: UsageGroup;
    // Instead of `from` and `to`.
    window?: UsageWindow;
    from?: string;
    to?: string;
    agentId?: string;
    sessionId?: string;
    // With what continues that session and every task they started.
    tasks?: boolean;
  },
): Promise<Usage> {
  const { organizationId, group } = query;
  const everyone = isAdmin(await authorize(db, userId, organizationId));
  const windowed = query.window && windowOf(query.window);
  const to = query.to ?? day(Date.now());
  const from = query.from ?? day(Date.parse(to) - 29 * DAY);
  if (from > to || Date.parse(to) - Date.parse(from) > 366 * DAY)
    throw new DomainError(
      "validation",
      tr("Choose a range of at most a year that ends after it starts."),
    );
  const range: Range = windowed ? windowed.range : { from, to };
  // Only the records know the session and the hour; the sums are enough for
  // the rest.
  const byRecord =
    group === "session" ||
    group === "task" ||
    query.sessionId !== undefined ||
    "since" in range;
  const t = byRecord ? s.usageRecord : s.usageTotal;
  // What a project hidden from this person used counts in every sum, as work
  // of no project (docs/internals/project-access.md#administration). What a
  // removed project used keeps its own row.
  const shown = (row: AnyPgColumn, reads: SQL, id: SQL | AnyPgColumn) =>
    sql<string | null>`case when ${row} is null or ${reads} then ${id} end`;
  const ofSession = (id: SQL | AnyPgColumn) =>
    shown(s.agentSession.id, sessionReadable(userId), id);
  const ofProject = (id: SQL | AnyPgColumn) =>
    shown(
      s.project.id,
      projectReadable(userId, organizationId, t.projectId),
      id,
    );
  // Teammates' work is a sum: only administrators see who asked for it.
  const ofPerson = (id: AnyPgColumn) =>
    everyone
      ? sql<string | null>`${id}`
      : sql<
          string | null
        >`case when ${t.requestedById} = ${userId} then ${id} end`;
  const keys: Record<UsageGroup, SQL<string | null>> = {
    purpose: sql`${t.purpose}`,
    day: byRecord
      ? sql`(${s.usageRecord.createdAt} at time zone 'utc')::date::text`
      : sql`${s.usageTotal.day}::text`,
    project: ofProject(t.projectId),
    team: ofProject(t.teamId),
    agent: shown(s.agent.id, agentReadable(userId), t.agentId),
    person: ofPerson(t.requestedById),
    tool: sql`${t.tool}`,
    model: sql`${t.model}`,
    source: sql`${t.source}`,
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
  const none = sql<string | null>`null::text`;
  const labels: Record<UsageGroup, SQL<string | null>> = {
    purpose: none,
    day: none,
    tool: none,
    source: none,
    project: sql`coalesce(max(${ofProject(s.project.name)}), ${removedSample})`,
    team: sql`max(${ofProject(s.team.name)})`,
    agent: sql`coalesce(max(${shown(s.agent.id, agentReadable(userId), s.agent.name)}), ${removedSample})`,
    person: sql`max(${ofPerson(s.user.name)})`,
    model: sql`max(${t.model})`,
    session: sql`coalesce(max(${ofSession(s.agentSession.title)}), ${removedSample})`,
    task: sql`coalesce(max(${ofSession(s.workItem.title)}), max(${ofSession(s.agentSession.title)}), ${removedSample})`,
  };
  const rows = await db
    .select({ key: keys[group], label: labels[group], ...sumsOf(t) })
    .from(t)
    .leftJoin(
      s.project,
      and(
        eq(s.project.id, t.projectId),
        eq(s.project.organizationId, organizationId),
      ),
    )
    .leftJoin(
      s.team,
      and(eq(s.team.id, t.teamId), eq(s.team.organizationId, organizationId)),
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
      byRecord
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
        scoped(db, userId, everyone, t, query, range),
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
    .orderBy(
      group === "day"
        ? sql`1`
        : sql`sum(${t.costMicroUsd}) desc nulls last, sum(${t.inputTokens} + ${t.outputTokens}) desc`,
    )
    .limit(
      (group === "session" || group === "task") && !query.sessionId
        ? MAX_ROWS
        : 5000,
    );
  const total = rows.reduce<Summed>(
    (all, row) => {
      for (const name of Object.keys(all) as (keyof Summed)[])
        all[name] += row[name];
      return all;
    },
    {
      inputTokens: 0,
      cachedInputTokens: 0,
      cacheWriteTokens: 0,
      outputTokens: 0,
      cost: 0,
      cacheRead: 0,
      cacheWrite: 0,
      output: 0,
      cacheSaved: 0,
      calls: 0,
      unpriced: 0,
      estimated: 0,
    },
  );
  return {
    from: windowed ? windowed.periods[0]! : from,
    to: windowed ? windowed.periods.at(-1)! : to,
    group,
    everyone,
    rows: rows.map(shaped),
    total: shaped(total),
  };
}
