import { and, asc, eq, gt, inArray, isNull, not, or, sql } from "drizzle-orm";
import { agentSession } from "@lictory/core/contracts/state-machines";
import * as s from "@lictory/core/db/schema";
import { requireStep } from "@lictory/core/domain/errors";
import type { Database, Tx } from "@lictory/core/domain/service";
import {
  clockRuns,
  liveOf,
  words,
  type Attempt,
} from "@lictory/core/factory/machines/base";
import { stopMembers, membersOf } from "@lictory/core/factory/machines/members";
import type { SessionUsage } from "@lictory/core/factory/protocol";
import { signalFactory } from "@lictory/core/factory/signals";
import {
  expireApprovals,
  revokeSessionTokens,
  updateSession,
  type SessionRow,
} from "@lictory/core/factory/store";
import { endProbe } from "@lictory/core/gateway/breaker";
import { revokeModelAccess } from "@lictory/core/gateway/grant";
import { attemptUsage, recordReportedUsage } from "@lictory/core/gateway/usage";
import type { Cause } from "@lictory/machine-protocol/causes";
import type { Usage } from "@lictory/machine-protocol/events";

// What a session on a machine shares with every other session: its attempt
// ends, and people's words wait for their turn. Only the parts that
// `factory/sessions.ts` needs itself, so this imports nothing of it.

type Session = Pick<SessionRow, "id" | "organizationId">;

// A machine ran it, so its saved work and its log are read by machines only.
export const onMachine = (session: Pick<SessionRow, "generation">) =>
  session.generation > 0;

const approvalsOf = (session: Session) =>
  and(
    eq(s.agentApproval.organizationId, session.organizationId),
    eq(s.agentApproval.sessionId, session.id),
  );
const inputsOf = (session: Session) =>
  and(
    eq(s.agentSessionInput.organizationId, session.organizationId),
    eq(s.agentSessionInput.sessionId, session.id),
  );
// It waits behind an answer: some agents drop their question for a message.
export const isHeld = sql`${s.agentSessionInput.data} ? 'held'`;

// Whether the agent still waits on a person's decision.
export async function pendingApprovals(
  tx: Tx,
  session: Session,
  target?: string | null,
) {
  const [pending] = await tx
    .select({ id: s.agentApproval.id })
    .from(s.agentApproval)
    .where(
      and(
        approvalsOf(session),
        eq(s.agentApproval.status, "pending"),
        target === undefined
          ? undefined
          : target === null
            ? sql`${s.agentApproval.detail}->'agent' is null`
            : sql`${s.agentApproval.detail}->>'memberId'=${target}`,
      ),
    )
    .limit(1);
  return !!pending;
}

export type Said = {
  memberId?: string;
  seq: number;
  text: string;
  from: string;
};

// The answer to a question the agent asked with `askPerson`. No harness
// waits for it, so it reaches the agent as words.
export const answerText = (
  title: string,
  answer: { decision?: unknown; note?: unknown; byName?: unknown },
) =>
  `You asked: ${title}\n${typeof answer.byName === "string" ? answer.byName : "A person"} ${
    answer.decision === "deny" ? "did not answer it" : "answered"
  }${typeof answer.note === "string" ? `: ${answer.note}` : "."}`;

// People's words to a session, the oldest first, after a sequence.
export async function messagesAfter(
  tx: Tx | Database,
  session: Session,
  after: number,
  deliveredTo?: string,
): Promise<Said[]> {
  const rows = await tx
    .select({
      seq: s.agentSessionInput.sequence,
      kind: s.agentSessionInput.kind,
      data: s.agentSessionInput.data,
    })
    .from(s.agentSessionInput)
    .leftJoin(
      s.agentApproval,
      and(
        approvalsOf(session),
        sql`${s.agentSessionInput.data}->>'approvalId' = ${s.agentApproval.id}`,
      ),
    )
    .where(
      and(
        inputsOf(session),
        gt(s.agentSessionInput.sequence, after),
        deliveredTo
          ? sql`${s.agentSessionInput.data}->>'workspaceAttempt' is distinct from ${deliveredTo}`
          : undefined,
        not(isHeld),
        or(
          eq(s.agentSessionInput.kind, "message"),
          and(
            eq(s.agentSessionInput.kind, "approval_answer"),
            isNull(s.agentApproval.generation),
          ),
        ),
      ),
    )
    .orderBy(asc(s.agentSessionInput.sequence));
  return rows.map(({ seq, kind, data }) =>
    kind === "message"
      ? {
          seq,
          text: words(data.text),
          ...(typeof data.memberId === "string" && { memberId: data.memberId }),
          from: words(data.authorName, "A person"),
        }
      : {
          seq,
          text: answerText(words(data.title), data),
          ...(typeof data.memberId === "string" && { memberId: data.memberId }),
          from: words(data.byName, "A person"),
        },
  );
}

// Nothing is asked any more: what people said meanwhile goes to the agent,
// behind their answer. Returns the session's last input.
export async function deliverHeld(
  tx: Tx,
  session: SessionRow,
  last = session.inputSequence,
): Promise<number> {
  const held = await tx
    .select({
      sequence: s.agentSessionInput.sequence,
      data: s.agentSessionInput.data,
    })
    .from(s.agentSessionInput)
    .where(and(inputsOf(session), isHeld))
    .orderBy(asc(s.agentSessionInput.sequence));
  if (!held.length) return last;
  const waiting = new Map<string | null, boolean>();
  for (const { sequence, data } of held) {
    const target = typeof data.memberId === "string" ? data.memberId : null;
    if (!waiting.has(target))
      waiting.set(target, await pendingApprovals(tx, session, target));
    if (waiting.get(target)) continue;
    const rest = { ...data };
    delete rest.held;
    await tx
      .update(s.agentSessionInput)
      .set({ sequence: ++last, data: rest })
      .where(
        and(inputsOf(session), eq(s.agentSessionInput.sequence, sequence)),
      );
  }
  await signalFactory(tx, {
    organizationId: session.organizationId,
    sessionId: session.id,
  });
  return last;
}

// A person spoke: a session without a machine goes back to the queue, ahead
// of new ones.
export const woken = {
  status: "queued",
  nextReason: "answer",
  taskWait: null,
  notBefore: null,
  parkedAt: null,
  runnerId: null,
} as const satisfies Partial<SessionRow>;

// What a new message changes on a session of a machine, besides its inputs.
// `asked`: the agent waits for an answer first.
export function spoken(
  session: SessionRow,
  asked: boolean,
): Partial<SessionRow> {
  if (!onMachine(session) || asked) return {};
  if (session.parkedAt) {
    requireStep(agentSession, session.status, "requeue");
    return woken;
  }
  // Only publishing was left. Now the agent has something to do.
  return session.status === "queued" && session.nextReason === "publish"
    ? { nextReason: "answer" }
    : {};
}

// A person decided, and nothing else is asked: the agent works again.
export async function answered(
  tx: Tx,
  session: SessionRow,
): Promise<Partial<SessionRow>> {
  if (session.parkedAt) return woken;
  await tx
    .update(s.sessionAttempt)
    .set({ state: "running", ...clockRuns })
    .where(and(liveOf(session), eq(s.sessionAttempt.state, "waiting")));
  return { status: "running" };
}

// Whether answers this attempt never got are for the next one.
export async function carry(
  tx: Tx,
  session: Session,
  { generation, inputAcked }: Pick<Attempt, "generation" | "inputAcked">,
  carried: boolean,
) {
  await tx
    .update(s.agentApproval)
    .set({ carried })
    .where(
      and(
        approvalsOf(session),
        eq(s.agentApproval.generation, generation),
        inArray(s.agentApproval.status, ["approved", "denied", "answered"]),
        sql`${s.agentApproval.id} in (select ${s.agentSessionInput.data}->>'approvalId' from ${s.agentSessionInput}
          where ${inputsOf(session)} and ${s.agentSessionInput.kind} = 'approval_answer'
            and ${s.agentSessionInput.sequence} > ${inputAcked})`,
      ),
    );
}

// Ends the live attempt of a locked session. Its machine learns at its next
// request and can change nothing more. Returns what the session keeps of it.
export async function endAttempt(
  tx: Tx,
  session: SessionRow,
  held: Attempt,
  state: "canceled" | "lost" | "released" | "completed" | "failed",
  error: string | null = null,
  {
    cause = null,
    keepRequests = false,
  }: { cause?: Cause | null; keepRequests?: boolean } = {},
): Promise<Pick<Partial<SessionRow>, "usage" | "workingCount">> {
  await stopMembers(tx, session, held.id);
  await tx
    .update(s.sessionAttempt)
    .set({ state, error, cause, endedAt: sql`now()` })
    .where(and(liveOf(session), eq(s.sessionAttempt.id, held.id)));
  // The gateway serves live attempts only. The keys of a lost one stay for a
  // machine that comes back with it.
  if (state !== "lost") await revokeModelAccess(tx, held.id);
  await revokeSessionTokens(tx, session.id);
  await endProbe(tx, session.organizationId, session.id);
  // An answer crossed a machine's loss or a park. Only the same request again
  // can use it.
  if (state === "lost" || state === "released")
    await carry(tx, session, held, true);
  if (!keepRequests) await expireApprovals(tx, session.id);
  // Its slot and its plans are free, and its long poll ends.
  await signalFactory(tx, {
    organizationId: session.organizationId,
    sessionId: session.id,
  });
  const by = {
    organizationId: session.organizationId,
    projectId: session.projectId,
    sessionId: session.id,
    agentId: session.agentId,
    requestedById: session.requestedById,
    attemptId: held.id,
    connectionId: held.connectionId,
  };
  if (held.plans.length) {
    let lead: (SessionUsage & { estimated?: boolean }) | undefined;
    for (const { data } of await membersOf(tx, session)) {
      const { usage, participantId } = data;
      const connectionId = participantId
        ? held.crewConnections[participantId]
        : held.connectionId;
      if (!usage || !connectionId || !held.plans.includes(connectionId))
        continue;
      const measured = {
        ...machineUsage(usage),
        ...(data.model && { model: data.model }),
      };
      if (data.kind === "lead") {
        lead = measured;
        continue;
      }
      await recordReportedUsage(
        tx,
        {
          ...by,
          participantId,
          connectionId,
          agentId:
            participantId && session.crew.includes(participantId)
              ? participantId
              : session.agentId,
        },
        measured,
        data.id,
      );
    }
    // The total includes all unmetered threads. A member snapshot can
    // arrive after that total, even on the next adoption of the lease.
    if (held.connectionId && held.plans.includes(held.connectionId)) {
      const all = held.reportedUsage;
      if (all) {
        const members = await attemptUsage(
          tx,
          session.organizationId,
          held.id,
          "members",
        );
        const inputTokens = all.inputTokens - (members?.inputTokens ?? 0);
        const outputTokens = all.outputTokens - (members?.outputTokens ?? 0);
        if (
          !lead ||
          inputTokens > lead.inputTokens ||
          outputTokens > lead.outputTokens
        )
          lead = {
            ...lead,
            inputTokens: Math.max(inputTokens, lead?.inputTokens ?? 0),
            outputTokens: Math.max(outputTokens, lead?.outputTokens ?? 0),
            turns: 0,
            estimated: true,
          };
      }
      if (lead) await recordReportedUsage(tx, by, lead, null);
    }
  } else if (held.reportedUsage) {
    await recordReportedUsage(tx, by, held.reportedUsage);
  }
  const total = await attemptUsage(tx, session.organizationId, held.id, "all");
  if (total)
    return { workingCount: 0, usage: { ...session.usage, [held.id]: total } };
  return { workingCount: 0 };
}

const machineUsage = (usage: Usage) => ({
  inputTokens: usage.inputTokens + usage.cachedInputTokens,
  outputTokens: usage.outputTokens,
  turns: 0,
});

export function reportedUsage(
  session: SessionRow,
  held: Attempt,
  usage: Usage,
) {
  const total = machineUsage(usage);
  held.reportedUsage = {
    ...total,
    inputTokens: Math.max(
      total.inputTokens,
      held.reportedUsage?.inputTokens ?? 0,
    ),
    outputTokens: Math.max(
      total.outputTokens,
      held.reportedUsage?.outputTokens ?? 0,
    ),
  };
  return { usage: { ...session.usage, [held.id]: held.reportedUsage } };
}

// Takes a session away from its agent. The agent stops at once and has no
// model any more; its machine has two minutes to save the work, so nothing a
// canceled session did is gone.
export async function stopAttempt(tx: Tx, session: SessionRow) {
  const [stopping] = await tx
    .update(s.sessionAttempt)
    .set({
      stopping: true,
      // Preserve time already worked before shortening the deadline.
      allocatedSeconds: sql`greatest(0, allocated_seconds - greatest(0, floor(extract(epoch from deadline - coalesce(clock_stopped_at, clock_timestamp())))))`,
      deadline: sql`clock_timestamp()`,
      clockStoppedAt: null,
    })
    .where(liveOf(session))
    .returning({ id: s.sessionAttempt.id });
  if (stopping) {
    await stopMembers(tx, session, stopping.id);
    await updateSession(tx, session, { workingCount: 0 });
    await revokeModelAccess(tx, stopping.id);
  }
}

// The attempt of a session that was taken away is over, and the session stays
// as people left it.
export async function stopped(tx: Tx, session: SessionRow, held: Attempt) {
  // Somebody may have retried it meanwhile: its questions are not this one's.
  const usage = await endAttempt(tx, session, held, "canceled", null, {
    keepRequests: true,
  });
  return updateSession(tx, session, usage);
}
