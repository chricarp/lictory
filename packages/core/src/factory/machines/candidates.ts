import { and, desc, eq, sql } from "drizzle-orm";
import * as s from "@lictory/core/db/schema";
import { agentSession } from "@lictory/core/contracts/state-machines";
import { DomainError } from "@lictory/core/domain/errors";
import type { Database } from "@lictory/core/domain/service";
import { memberEntity } from "@lictory/core/factory/entities";
import {
  readable,
  continueSession,
  sendSessionMessage,
} from "@lictory/core/factory/sessions";

type Actor = Parameters<typeof readable>[1];
type Candidate = {
  organizationId: string;
  sessionId: string;
  generation: number;
  memberId: string;
};

async function candidate(db: Database, actor: Actor, input: Candidate) {
  const { organizationId, sessionId, generation, memberId } = input;
  const session = await readable(db, actor, organizationId, sessionId);
  const t = s.memberWork,
    m = s.sessionMember;
  const [row] = await db
    .select({
      member: m,
      branch: t.branch,
      head: t.head,
      base: t.base,
      ref: t.ref,
      files: t.files,
      truncated: t.truncated,
      patch: t.patch,
    })
    .from(t)
    .innerJoin(
      m,
      and(
        eq(m.organizationId, t.organizationId),
        eq(m.sessionId, t.sessionId),
        eq(m.generation, t.generation),
        eq(m.memberId, t.memberId),
      ),
    )
    .where(
      and(
        eq(t.organizationId, organizationId),
        eq(t.sessionId, sessionId),
        eq(t.generation, generation),
        eq(t.memberId, memberId),
      ),
    );
  if (!row)
    throw new DomainError(
      "not_found",
      "This agent has no saved change for this attempt.",
    );
  return { session, change: { ...row, member: memberEntity(row.member) } };
}

export async function memberChange(
  db: Database,
  actor: Actor,
  input: Candidate,
) {
  const { change } = await candidate(db, actor, input);
  const { organizationId, sessionId, generation, memberId } = input;
  const a = s.sessionAttempt,
    u = s.usageRecord,
    e = s.agentSessionEvent;
  const [usage] = change.member.participantId
    ? await db
        .select({
          costMicroUsd: sql<
            string | null
          >`case when bool_and(${u.costMicroUsd} is not null) then sum(${u.costMicroUsd}) end`,
          tokens: sql`sum(${u.inputTokens}+${u.outputTokens})`.mapWith(Number),
        })
        .from(u)
        .innerJoin(
          a,
          and(
            eq(u.attemptId, a.id),
            eq(a.organizationId, u.organizationId),
            eq(a.sessionId, u.sessionId),
          ),
        )
        .where(
          and(
            eq(u.organizationId, organizationId),
            eq(u.sessionId, sessionId),
            eq(a.generation, generation),
            eq(u.participantId, change.member.participantId),
          ),
        )
    : [];
  const checks = await db
    .select({
      command: sql<string>`${e.data}->>'command'`,
      exitCode: sql<number | null>`(${e.data}->>'exitCode')::int`,
    })
    .from(e)
    .where(
      and(
        eq(e.organizationId, organizationId),
        eq(e.sessionId, sessionId),
        eq(e.memberId, memberId),
        eq(e.type, "command"),
        sql`${e.data}->>'check'='true' and ${e.data}->>'callId' like ${generation + ":%"}`,
      ),
    )
    .orderBy(desc(e.sequence))
    .limit(100);
  return {
    ...change,
    checks: checks.reverse(),
    costMicroUsd:
      usage?.costMicroUsd == null ? null : Number(usage.costMicroUsd),
    tokens: usage?.tokens ?? change.member.tokens,
  };
}

export async function selectMemberChange(
  db: Database,
  actor: Actor,
  input: Candidate,
) {
  const {
    session,
    change: { head, ref, branch },
  } = await candidate(db, actor, input);
  const { organizationId, sessionId } = input;
  const text = `Use the solution saved at ${head} (${ref ?? branch}). Integrate it into the session branch and run the project's checks there. Explain any changes you make.`;
  if (agentSession.allows(session.status, "continue")) {
    const next = await continueSession(db, actor, {
      organizationId,
      sessionId,
      text,
    });
    return { sessionId: next.id };
  }
  return sendSessionMessage(db, actor, { organizationId, sessionId, text });
}
