import {
  and,
  asc,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import * as s from "@lictory/core/db/schema";
import { recordAuditEvent } from "@lictory/core/domain/audit";
import { DomainError } from "@lictory/core/domain/errors";
import {
  agentReadable,
  projectReadable,
  rowReadable,
} from "@lictory/core/domain/project-access";
import {
  authorize,
  isAdmin,
  type Database,
  type Tx,
} from "@lictory/core/domain/service";
import { signalFactory } from "@lictory/core/factory/signals";
import { factoryWrite } from "@lictory/core/factory/store";
import {
  agentChoices,
  type AgentRow,
  type ConnectionRow,
} from "@lictory/core/gateway/choice";
import { recordUsage } from "@lictory/core/gateway/usage";
import { priceOf } from "@lictory/machine-protocol/prices";
import { pastGateway } from "@lictory/machine-protocol/profiles";
import { tr } from "@lictory/core/i18n/text";

// Budgets hold before a call is made: a call begins only while what is spent
// and what calls in flight may still spend are below every limit that
// applies. So a budget is passed by at most the last call, however many
// arrive together.

type BudgetRow = typeof s.budget.$inferSelect;
type Spending = {
  budget: BudgetRow;
  tokens: number;
  microUsd: number;
  heldTokens: number;
  heldMicroUsd: number;
};
export type Scope = {
  organizationId: string;
  projectId: string | null;
  agentId: string | null;
};

const appliesTo = ({ organizationId, projectId, agentId }: Scope) =>
  and(
    eq(s.budget.organizationId, organizationId),
    or(
      isNull(s.budget.projectId),
      projectId ? eq(s.budget.projectId, projectId) : undefined,
    ),
    or(
      isNull(s.budget.agentId),
      agentId ? eq(s.budget.agentId, agentId) : undefined,
    ),
  );

// What each budget has used since its UTC day or month began, and what calls
// in flight still hold.
async function spending(
  tx: Database | Tx,
  where: SQL | undefined,
): Promise<Spending[]> {
  const inScope = (table: typeof s.usageTotal | typeof s.modelCall) =>
    sql`(${s.budget.projectId} is null or ${table.projectId} = ${s.budget.projectId})
      and (${s.budget.agentId} is null or ${table.agentId} = ${s.budget.agentId})`;
  const used = tx
    .select({
      tokens:
        sql`coalesce(sum(${s.usageTotal.inputTokens} + ${s.usageTotal.outputTokens}), 0)`.as(
          "used_tokens",
        ),
      microUsd:
        sql`coalesce(sum(${s.usageTotal.costMicroUsd} + ${s.usageTotal.unpricedMicroUsd}), 0)`.as(
          "used_micro_usd",
        ),
    })
    .from(s.usageTotal)
    .where(
      and(
        eq(s.usageTotal.organizationId, s.budget.organizationId),
        sql`${s.usageTotal.day} >= date_trunc(${s.budget.period}, now() at time zone 'utc')::date`,
        inScope(s.usageTotal),
      ),
    )
    .as("used");
  const held = tx
    .select({
      tokens: sql`coalesce(sum(${s.modelCall.tokens}), 0)`.as("held_tokens"),
      microUsd: sql`coalesce(sum(${s.modelCall.microUsd}), 0)`.as(
        "held_micro_usd",
      ),
    })
    .from(s.modelCall)
    .where(
      and(
        eq(s.modelCall.organizationId, s.budget.organizationId),
        gt(s.modelCall.expiresAt, sql`now()`),
        inScope(s.modelCall),
      ),
    )
    .as("held");
  const rows = await tx
    .select({
      budget: s.budget,
      tokens: used.tokens,
      microUsd: used.microUsd,
      heldTokens: held.tokens,
      heldMicroUsd: held.microUsd,
    })
    .from(s.budget)
    .innerJoinLateral(used, sql`true`)
    .innerJoinLateral(held, sql`true`)
    .where(where)
    .orderBy(asc(s.budget.createdAt), asc(s.budget.id));
  return rows.map((r) => ({
    budget: r.budget,
    tokens: Number(r.tokens),
    microUsd: Number(r.microUsd),
    heldTokens: Number(r.heldTokens),
    heldMicroUsd: Number(r.heldMicroUsd),
  }));
}
const reached = (u: Spending, held = false) =>
  (u.budget.limitTokens !== null &&
    u.tokens + (held ? u.heldTokens : 0) >= u.budget.limitTokens) ||
  (u.budget.limitMicroUsd !== null &&
    u.microUsd + (held ? u.heldMicroUsd : 0) >= u.budget.limitMicroUsd);

const dollars = (microUsd: number) =>
  `$${(microUsd / 1e6).toLocaleString("en-US", { maximumFractionDigits: 6 })}`;
function spentText({ budget: b, tokens }: Spending) {
  const limit =
    b.limitTokens !== null && tokens >= b.limitTokens
      ? `${b.limitTokens.toLocaleString("en-US")} tokens`
      : dollars(b.limitMicroUsd!);
  if (b.period === "day")
    return b.projectId
      ? tr(
          "The daily budget of {limit} for this project is spent. Work goes on at 00:00 UTC, or when an administrator raises it.",
          { limit },
        )
      : b.agentId
        ? tr(
            "The daily budget of {limit} for this agent is spent. Work goes on at 00:00 UTC, or when an administrator raises it.",
            { limit },
          )
        : tr(
            "The daily budget of {limit} for the organization is spent. Work goes on at 00:00 UTC, or when an administrator raises it.",
            { limit },
          );
  return b.projectId
    ? tr(
        "The monthly budget of {limit} for this project is spent. Work goes on on the first of the month (UTC), or when an administrator raises it.",
        { limit },
      )
    : b.agentId
      ? tr(
          "The monthly budget of {limit} for this agent is spent. Work goes on on the first of the month (UTC), or when an administrator raises it.",
          { limit },
        )
      : tr(
          "The monthly budget of {limit} for the organization is spent. Work goes on on the first of the month (UTC), or when an administrator raises it.",
          { limit },
        );
}
const costLimited = (problem: string) =>
  tr("A cost budget applies here. {problem}", { problem });

function resetsAt(period: BudgetRow["period"], now = new Date()) {
  const [year, month, date] = [
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate(),
  ];
  return new Date(
    period === "day"
      ? Date.UTC(year, month, date + 1)
      : Date.UTC(year, month + 1, 1),
  );
}
// Of several that are reached, the one that ends last.
const lastSpent = (all: Spending[]) =>
  all
    .filter((u) => reached(u))
    .toSorted(
      (a, b) =>
        resetsAt(b.budget.period).getTime() -
        resetsAt(a.budget.period).getTime(),
    )[0];

// Why nobody can say what this work costs, or null.
export function priceProblem(
  agent: Pick<AgentRow, "name">,
  connection: ConnectionRow,
  model: string | null,
): string | null {
  if (pastGateway(connection.provider))
    return tr("{agent} uses the plan {connection}, so its cost is unknown.", {
      agent: agent.name,
      connection: connection.name,
    });
  if (model === null)
    return tr("The price of its model is unknown. Set it on {connection}.", {
      connection: connection.name,
    });
  return priceOf(connection, model)
    ? null
    : tr("The price of {model} is unknown. Set it on {connection}.", {
        model,
        connection: connection.name,
      });
}

// Why an agent may not start under its budgets, or null. `until`: when it may.
export async function budgetWait(
  tx: Database | Tx,
  scope: Scope,
  unpriced: string | null,
): Promise<{ text: string; until?: Date } | null> {
  const all = await spending(tx, appliesTo(scope));
  if (unpriced && all.some((u) => u.budget.limitMicroUsd !== null))
    return { text: costLimited(unpriced) };
  const spent = lastSpent(all);
  return spent
    ? { text: spentText(spent), until: resetsAt(spent.budget.period) }
    : null;
}

// ------------------------------------------------------------------ holds

const HOLD_SECONDS = 120;
const holdExpiry = sql`now() + ${sql.raw(`interval '${HOLD_SECONDS} seconds'`)}`;
// The most a call can use, or `unknown`: why its cost cannot be known.
export type Estimate =
  { tokens: number; microUsd: number } | { tokens: number; unknown: string };
export type Reservation =
  { refused: string; until?: Date } | { wait: true } | { held: true };
type Call = Omit<
  typeof s.modelCall.$inferInsert,
  "tokens" | "microUsd" | "expiresAt" | "createdAt"
>;

// Asks every budget that applies whether one more call may begin, and holds
// the most it can use. Near the limit calls take turns: `wait` means there
// is room left, but calls in flight may use it. The hold is also the record
// of a call whose server dies, so it is made without any budget too.
export function reserve(
  db: Database,
  call: Call,
  most: Estimate,
  admit?: (tx: Tx) => Promise<void>,
): Promise<Reservation> {
  const scope = appliesTo({
    ...call,
    agentId: call.agentId ?? null,
    projectId: call.projectId ?? null,
  });
  return db.transaction(async (tx) => {
    // The lock comes first and alone: a statement that waited for it would
    // still see what was before.
    const locked = await tx
      .select({ id: s.budget.id })
      .from(s.budget)
      .where(scope)
      .orderBy(s.budget.id)
      .for("update");
    const all = locked.length ? await spending(tx, scope) : [];
    const spent = lastSpent(all);
    if (spent)
      return {
        refused: spentText(spent),
        until: resetsAt(spent.budget.period),
      };
    if ("unknown" in most && all.some((u) => u.budget.limitMicroUsd !== null))
      return { refused: costLimited(most.unknown) };
    if (all.some((u) => reached(u, true))) return { wait: true };
    await admit?.(tx);
    await tx.insert(s.modelCall).values({
      ...call,
      tokens: most.tokens,
      microUsd: "unknown" in most ? 0 : most.microUsd,
      expiresAt: holdExpiry,
    });
    return { held: true };
  });
}
export async function renewHolds(db: Database, ids: string[]) {
  if (ids.length)
    await db
      .update(s.modelCall)
      .set({ expiresAt: holdExpiry })
      .where(inArray(s.modelCall.id, ids));
}
export const releaseHold = (tx: Database | Tx, id: string) =>
  tx.delete(s.modelCall).where(eq(s.modelCall.id, id));

// Calls whose server died before the provider said what they used: what is
// known of them is written down once, with or without a budget.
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
    for (const call of lost)
      await recordUsage(tx, {
        id: call.id,
        organizationId: call.organizationId,
        projectId: call.projectId,
        agentId: call.agentId,
        participantId: call.participantId,
        sessionId: call.sessionId,
        attemptId: call.attemptId,
        connectionId: call.connectionId,
        requestedById: call.requestedById,
        model: call.model,
        purpose: call.purpose,
        source: call.purpose === "machine" ? "gateway" : "lictory",
        inputTokens: call.inputTokens,
        cachedInputTokens: 0,
        cacheWriteTokens: 0,
        outputTokens: 0,
        costMicroUsd: call.costMicroUsd,
        atMostMicroUsd: call.microUsd,
        estimated: true,
        createdAt: call.createdAt,
      });
    return lost.length;
  });
}

// ------------------------------------------------------------- for people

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

export type BudgetView = {
  id: string;
  // Both null: the whole organization.
  project: { id: string; name: string } | null;
  agent: { id: string; name: string } | null;
  period: "day" | "month";
  limitUsd: number | null;
  limitTokens: number | null;
  // Since the period began (UTC). What calls of unknown cost may have cost at
  // most counts here too.
  spentUsd: number;
  spentTokens: number;
  reached: boolean;
  resetsAt: string;
  // Agents that wait under it, because nobody knows what their work costs.
  unpricedAgents: { id: string; name: string; reason: string }[];
};

async function viewsOf(
  db: Database | Tx,
  userId: string,
  organizationId: string,
  where?: SQL,
): Promise<BudgetView[]> {
  const all = await spending(
    db,
    and(
      eq(s.budget.organizationId, organizationId),
      rowReadable(userId, organizationId, s.budget.projectId),
      sql`(${s.budget.agentId} is null or exists (
        select 1 from ${s.agent}
        where ${s.agent.organizationId} = ${organizationId}
          and ${s.agent.id} = ${s.budget.agentId}
          and ${agentReadable(userId)}))`,
      where,
    ),
  );
  const [projects, agents] = await Promise.all([
    db
      .select({ id: s.project.id, name: s.project.name })
      .from(s.project)
      .where(eq(s.project.organizationId, organizationId)),
    db
      .select()
      .from(s.agent)
      .where(
        and(eq(s.agent.organizationId, organizationId), agentReadable(userId)),
      ),
  ]);
  const named = <T extends { id: string; name: string }>(
    list: T[],
    id: string | null,
  ) => {
    const found = list.find((x) => x.id === id);
    return found ? { id: found.id, name: found.name } : null;
  };
  const unpriced = all.some((u) => u.budget.limitMicroUsd !== null)
    ? (await agentChoices(db, organizationId, agents)).flatMap(
        ({ agent, choice }) => {
          const reason =
            "connection" in choice
              ? priceProblem(agent, choice.connection, choice.model)
              : null;
          return reason
            ? [
                {
                  id: agent.id,
                  name: agent.name,
                  reason,
                  projectIds: agent.projectIds,
                },
              ]
            : [];
        },
      )
    : [];
  return all.map((u) => {
    const { projectId, agentId, limitMicroUsd } = u.budget;
    return {
      id: u.budget.id,
      project: named(projects, projectId),
      agent: named(agents, agentId),
      period: u.budget.period,
      limitUsd: limitMicroUsd === null ? null : limitMicroUsd / 1e6,
      limitTokens: u.budget.limitTokens,
      spentUsd: u.microUsd / 1e6,
      spentTokens: u.tokens,
      reached: reached(u),
      resetsAt: resetsAt(u.budget.period).toISOString(),
      unpricedAgents:
        limitMicroUsd === null
          ? []
          : unpriced
              .filter(
                (a) =>
                  (!agentId || a.id === agentId) &&
                  (!projectId ||
                    !a.projectIds ||
                    a.projectIds.includes(projectId)),
              )
              .map(({ id, name, reason }) => ({ id, name, reason })),
    };
  });
}

// Administrators see every budget, others those of the agents they own.
export async function listBudgets(
  db: Database,
  userId: string,
  organizationId: string,
): Promise<BudgetView[]> {
  const admin = isAdmin(await authorize(db, userId, organizationId));
  return viewsOf(
    db,
    userId,
    organizationId,
    admin
      ? undefined
      : inArray(
          s.budget.agentId,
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
  );
}

async function requireAdmin(tx: Tx, userId: string, organizationId: string) {
  if (!isAdmin(await authorize(tx, userId, organizationId)))
    throw new DomainError(
      "forbidden",
      tr("Only organization administrators decide what agents may spend."),
    );
}
const target = (b: BudgetView) => ({
  type: "budget",
  id: b.id,
  label: b.project?.name ?? b.agent?.name ?? tr("The organization"),
});
const audited = (b: BudgetView) => ({
  period: b.period,
  limitUsd: b.limitUsd,
  limitTokens: b.limitTokens,
  projectId: b.project?.id ?? null,
  agentId: b.agent?.id ?? null,
});

// Each scope has one budget per period: setting it again changes it.
export async function setBudget(
  db: Database,
  userId: string,
  input: {
    organizationId: string;
    projectId?: string | null;
    agentId?: string | null;
    period: "day" | "month";
    limitUsd?: number | null;
    limitTokens?: number | null;
  },
): Promise<BudgetView> {
  const { organizationId, period } = input;
  const projectId = input.projectId ?? null;
  const agentId = input.agentId ?? null;
  const limitMicroUsd =
    input.limitUsd == null ? null : Math.round(input.limitUsd * 1e6);
  const limitTokens = input.limitTokens ?? null;
  if (limitMicroUsd === null && limitTokens === null)
    throw new DomainError(
      "validation",
      tr("Set a cost limit, a token limit or both."),
    );
  if ((limitMicroUsd ?? 1) < 1 || (limitTokens ?? 1) < 1)
    throw new DomainError(
      "validation",
      tr("A limit must be more than zero. To stop an agent, archive it."),
    );
  if (projectId && agentId)
    throw new DomainError(
      "validation",
      tr("A budget is for a project or for an agent, not for both."),
    );
  return factoryWrite(db, organizationId, async (tx) => {
    await requireAdmin(tx, userId, organizationId);
    for (const [table, id, gone] of [
      [s.project, projectId, tr("This project no longer exists.")],
      [s.agent, agentId, tr("This agent no longer exists.")],
    ] as const) {
      if (!id) continue;
      const readable =
        table === s.project
          ? projectReadable(userId, organizationId, s.project.id)
          : agentReadable(userId);
      const [found] = await tx
        .select({ id: table.id })
        .from(table)
        .where(
          and(
            eq(table.id, id),
            eq(table.organizationId, organizationId),
            readable,
          ),
        );
      if (!found) throw new DomainError("not_found", gone);
    }
    const [row] = await tx
      .insert(s.budget)
      .values({
        id: crypto.randomUUID(),
        organizationId,
        projectId,
        agentId,
        period,
        limitMicroUsd,
        limitTokens,
        createdById: userId,
      })
      .onConflictDoUpdate({
        target: [
          s.budget.organizationId,
          s.budget.projectId,
          s.budget.agentId,
          s.budget.period,
        ],
        set: { limitMicroUsd, limitTokens, updatedAt: new Date() },
      })
      .returning({ id: s.budget.id });
    const [view] = await viewsOf(
      tx,
      userId,
      organizationId,
      eq(s.budget.id, row!.id),
    );
    await recordAuditEvent(tx, {
      organizationId,
      actor: { id: userId },
      action: "budget.set",
      target: target(view!),
      detail: audited(view!),
    });
    await wakeWaiting(tx, organizationId);
    return view!;
  });
}

export function removeBudget(
  db: Database,
  userId: string,
  input: { organizationId: string; budgetId: string },
) {
  const { organizationId, budgetId } = input;
  return factoryWrite(db, organizationId, async (tx) => {
    await requireAdmin(tx, userId, organizationId);
    const [view] = await viewsOf(
      tx,
      userId,
      organizationId,
      eq(s.budget.id, budgetId),
    );
    if (!view)
      throw new DomainError("not_found", tr("This budget no longer exists."));
    await tx
      .delete(s.budget)
      .where(
        and(
          eq(s.budget.id, budgetId),
          eq(s.budget.organizationId, organizationId),
        ),
      );
    await recordAuditEvent(tx, {
      organizationId,
      actor: { id: userId },
      action: "budget.removed",
      target: target(view),
      detail: audited(view),
    });
    await wakeWaiting(tx, organizationId);
    return { removed: true as const };
  });
}
