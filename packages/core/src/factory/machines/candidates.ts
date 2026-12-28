import { and, desc, eq, isNull, or, sql } from "drizzle-orm";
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
import { continuationOf } from "@lictory/core/factory/store";
import { tr } from "@lictory/core/i18n/text";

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
    c = s.sessionChange,
    m = s.sessionMember;
  const [found] = await db
    .select({ member: m })
    .from(m)
    .where(
      and(
        eq(m.organizationId, organizationId),
        eq(m.sessionId, sessionId),
        eq(m.generation, generation),
        eq(m.memberId, memberId),
      ),
    );
  const member = found && memberEntity(found.member);
  // The lead works on the session's branch, so its solution is the session's
  // own change.
  const lead = member?.kind === "lead" && generation === session.generation;
  const [row] = !member
    ? []
    : lead
      ? await db
          .select({
            branch: sql<string>`${session.branch ?? ""}`,
            head: c.head,
            base: c.base,
            ref: sql<null>`null`,
            files: c.files,
            truncated: c.truncated,
            patch: c.patch,
          })
          .from(c)
          .where(
            and(
              eq(c.organizationId, organizationId),
              eq(c.sessionId, sessionId),
            ),
          )
      : await db
          .select({
            branch: t.branch,
            head: t.head,
            base: t.base,
            ref: t.ref,
            files: t.files,
            truncated: t.truncated,
            patch: t.patch,
          })
          .from(t)
          .where(
            and(
              eq(t.organizationId, organizationId),
              eq(t.sessionId, sessionId),
              eq(t.generation, generation),
              eq(t.memberId, memberId),
            ),
          );
  if (!row || !member)
    throw new DomainError(
      "not_found",
      tr("This agent has no saved change for this attempt."),
    );
  return { session, change: { ...row, member } };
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
  const lead = change.member.kind === "lead";
  const { participantId } = change.member;
  const [usage] =
    lead || participantId
      ? await db
          .select({
            costMicroUsd: sql<
              string | null
            >`case when bool_and(${u.costMicroUsd} is not null) then sum(${u.costMicroUsd}) end`,
            tokens: sql`sum(${u.inputTokens}+${u.outputTokens})`.mapWith(
              Number,
            ),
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
              lead
                ? isNull(u.participantId)
                : eq(u.participantId, participantId!),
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
        lead
          ? or(eq(e.memberId, memberId), isNull(e.memberId))
          : eq(e.memberId, memberId),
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
    session: from,
    change: { head, ref, branch, member },
  } = await candidate(db, actor, input);
  const { organizationId } = input;
  const what =
    member.kind === "lead"
      ? `your own solution, saved at ${head} on the session branch`
      : `${member.name}, saved at ${head} (${ref ?? branch})`;
  const text = `Use ${what}. Bring it into the session branch in place of the solution there now and run the project's checks. Explain any changes you make.`;
  // An earlier choice continued the session. The newest one takes the next.
  let session = from;
  for (let next = await continuationOf(db, from); next;) {
    session = await readable(db, actor, organizationId, next);
    next = await continuationOf(db, session);
  }
  const sessionId = session.id;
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
