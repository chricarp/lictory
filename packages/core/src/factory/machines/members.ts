import { and, eq, sql } from "drizzle-orm";
import * as s from "@lictory/core/db/schema";
import { DomainError } from "@lictory/core/domain/errors";
import type { Tx } from "@lictory/core/domain/service";
import { memberEntity } from "@lictory/core/factory/entities";
import { upsertEntity, type SessionRow } from "@lictory/core/factory/store";
import type { SessionAgent } from "@lictory/machine-protocol/events";
import { tr } from "@lictory/core/i18n/text";

const table = s.sessionMember;
const current = (session: SessionRow) =>
  and(
    eq(table.organizationId, session.organizationId),
    eq(table.sessionId, session.id),
    eq(table.generation, session.generation),
  );
export async function targetMember(
  tx: Tx,
  session: SessionRow,
  id: string | undefined,
  action: "message" | "interrupt",
) {
  if (!id) return;
  const [row] = await tx
    .select()
    .from(table)
    .where(and(current(session), eq(table.memberId, id)));
  if (!row)
    throw new DomainError(
      "not_found",
      tr("This agent is no longer in the session. Choose a current agent."),
    );
  const member = row.data;
  if (action === "message" && member.kind === "subagent")
    throw new DomainError(
      "validation",
      tr(
        "The coding tool controls this subagent. Send your message to its parent instead.",
      ),
    );
  if (!(action === "message" ? member.canMessage : member.canStop))
    throw new DomainError(
      "conflict",
      action === "message"
        ? tr("This agent cannot receive a message now.")
        : tr("This agent cannot be stopped separately now."),
    );
  return member;
}

async function project(tx: Tx, row: typeof table.$inferSelect) {
  await upsertEntity(
    tx,
    row.organizationId,
    "sessionMember",
    `${row.sessionId}:${row.generation}:${row.memberId}`,
    memberEntity(row),
    { sessionId: row.sessionId },
  );
}

export async function trackMembers(
  tx: Tx,
  session: SessionRow,
  updates: SessionAgent[],
) {
  const latest = new Map(updates.map((m) => [m.id, m]));
  const rows = await tx
    .insert(table)
    .values(
      [...latest.values()].map((data) => ({
        organizationId: session.organizationId,
        sessionId: session.id,
        generation: session.generation,
        memberId: data.id,
        data,
      })),
    )
    .onConflictDoUpdate({
      target: [
        table.organizationId,
        table.sessionId,
        table.generation,
        table.memberId,
      ],
      set: { data: sql`excluded.data` },
    })
    .returning();
  for (const row of rows) await project(tx, row);
  return memberCounts(tx, session);
}

async function memberCounts(tx: Tx, session: SessionRow) {
  const [counts] = await tx
    .select({
      agentCount: sql<number>`count(*)::int`,
      workingCount: sql<number>`count(*) filter (where ${table.data}->>'status'='working')::int`,
    })
    .from(table)
    .where(current(session));
  return counts!;
}

export async function stopMembers(
  tx: Tx,
  session: SessionRow,
  attemptId: string,
  lost = false,
) {
  // Interrupted turns can end before the tool reports its tokens. The gateway still counted them.
  const u = s.usageRecord;
  const tokens = sql`(select sum(${u.inputTokens}+${u.outputTokens}) from ${u}
    where ${u.organizationId}=${session.organizationId} and ${u.attemptId}=${attemptId}
    and ${u.participantId} is not distinct from (${table.data}->>'participantId')
    and ${u.source}='gateway')`;
  // Show stopped members immediately. Only the same attempt may restore
  // the exact state and controls its machine last reported.
  const snapshot = lost
    ? sql`jsonb_build_object('beforeLoss', jsonb_build_object(
    'status',${table.data}->'status','endedAt',${table.data}->'endedAt',
    'canMessage',${table.data}->'canMessage','canStop',${table.data}->'canStop'))`
    : sql`'{}'::jsonb`;
  const rows = await tx
    .update(table)
    .set({
      data: sql`${table.data} || ${snapshot} || jsonb_build_object('canStop',false,'canMessage',false)
        || case when ${table.data}->>'status' in ('working','waiting')
          then jsonb_build_object('endedAt',${new Date().toISOString()}::text,'status','stopped') else '{}'::jsonb end
        || case when ${table.data}->>'kind'<>'subagent' and coalesce((${table.data}->>'tokens')::bigint,0)=0
          then jsonb_strip_nulls(jsonb_build_object('tokens',${tokens})) else '{}'::jsonb end`,
    })
    .where(
      and(
        current(session),
        sql`(${table.data}->>'status' in ('working','waiting') or ${table.data}->>'canMessage'='true' or ${table.data}->>'canStop'='true')`,
      ),
    )
    .returning();
  for (const row of rows) await project(tx, row);
}

export const membersOf = (tx: Tx, session: SessionRow) =>
  tx.select().from(table).where(current(session));

export async function restoreMembers(tx: Tx, session: SessionRow) {
  if (!session.agentCount) return {};
  const rows = await tx
    .update(table)
    .set({
      data: sql`(${table.data} - 'beforeLoss') || (${table.data}->'beforeLoss')`,
    })
    .where(and(current(session), sql`${table.data} ? 'beforeLoss'`))
    .returning();
  for (const row of rows) await project(tx, row);
  return memberCounts(tx, session);
}
