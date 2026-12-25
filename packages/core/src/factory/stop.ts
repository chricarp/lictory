import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { agentSession } from "@lictory/core/contracts/state-machines";
import * as s from "@lictory/core/db/schema";
import { recordAuditEvent } from "@lictory/core/domain/audit";
import { requireStep } from "@lictory/core/domain/errors";
import { writeDirectoryProjection } from "@lictory/core/domain/projections";
import type { Database, Tx } from "@lictory/core/domain/service";
import { assertPerson } from "@lictory/core/factory/authority";
import {
  onMachine,
  stopAttempt,
} from "@lictory/core/factory/machines/attempts";
import { liveOf } from "@lictory/core/factory/machines/base";
import { publishSessionEvent } from "@lictory/core/factory/ports";
import {
  addInput,
  memberName,
  threadEvent,
  type SessionActor,
} from "@lictory/core/factory/sessions";
import { signalFactory } from "@lictory/core/factory/signals";
import {
  appendEvents,
  expireApprovals,
  lockFactory,
  lockSession,
  projectSession,
  revokeSessionTokens,
  updateSession,
  type SessionRow,
} from "@lictory/core/factory/store";

// The emergency stop (docs/internals/factory.md#emergency-stop): nothing an
// agent does goes on, nothing new begins, and nothing is lost. What begins
// asks `agentsMayWork`.

async function everything<T>(
  db: Database,
  actor: SessionActor,
  organizationId: string,
  what: string,
  run: (tx: Tx, stopped: boolean, changed: SessionRow[]) => Promise<T>,
) {
  const changed: SessionRow[] = [];
  const result = await db.transaction(async (tx) => {
    assertPerson(actor.agent, what);
    await lockFactory(
      tx,
      actor.userId,
      organizationId,
      "Only organization administrators stop all agents and let them work again.",
    );
    const [row] = await tx
      .select({ at: s.organizationParts.agentsStoppedAt })
      .from(s.organizationParts)
      .where(eq(s.organizationParts.organizationId, organizationId));
    return run(tx, Boolean(row?.at), changed);
  });
  for (const row of changed)
    await publishSessionEvent(threadEvent(row, "status"));
  return result;
}

// A session that waits for a person keeps its question, and one that works
// goes back to the queue with what it saved. Neither counts as an attempt.
async function stop(tx: Tx, session: SessionRow, text: string, byId: string) {
  requireStep(agentSession, session.status, "requeue");
  const waiting = session.status === "waiting" && !session.taskWait;
  const event = {
    type: "status" as const,
    data: {
      phase: waiting ? "parked" : "requeued",
      status: waiting ? "waiting" : "queued",
      message: text,
      byId,
    },
  };
  const waitingFor: SessionRow["waitingFor"] = {
    on: "held",
    text,
    until: null,
    runnerId: session.runnerId ?? "",
    at: new Date().toISOString(),
  };
  const back = {
    status: "queued",
    taskWait: null,
    parkedAt: null,
    runnerId: null,
    waitingFor,
    notBefore: null,
  } as const;
  await revokeSessionTokens(tx, session.id);
  if (session.parkedAt && session.taskWait)
    return updateSession(tx, session, {
      ...back,
      nextReason: "tasks",
      handoff:
        "An emergency stop ended your wait. Check the status of your tasks before continuing.",
      eventSequence: await appendEvents(tx, session, [event]),
    });
  if (onMachine(session)) {
    const [held] = await tx
      .select()
      .from(s.sessionAttempt)
      .where(liveOf(session));
    // Its machine ends the agent, saves the work and gives the session back.
    const inputSequence = await addInput(tx, session, "cancel", {}, byId);
    await stopAttempt(tx, session);
    if (!waiting) await expireApprovals(tx, session.id);
    return updateSession(tx, session, {
      eventSequence: await appendEvents(tx, session, [event]),
      inputSequence,
      ...(waiting
        ? { parkedAt: new Date(), runnerId: null }
        : {
            ...back,
            nextReason:
              held && (held.state === "assigned" || held.reason === "publish")
                ? held.reason
                : "recovery",
          }),
    });
  }
  // A hosted worker stops when it loses its session lease.
  await expireApprovals(tx, session.id);
  return updateSession(tx, session, {
    ...back,
    eventSequence: await appendEvents(tx, session, [
      {
        ...event,
        data: { ...event.data, phase: "requeued", status: "queued" },
      },
    ]),
    attempts: Math.max(0, session.attempts - 1),
    leaseToken: null,
    leaseExpiresAt: null,
    runnerSequence: 0,
    assignedAt: null,
    startedAt: null,
  });
}

export const stopAllAgents = (
  db: Database,
  actor: SessionActor,
  organizationId: string,
) =>
  everything(
    db,
    actor,
    organizationId,
    "stopping all agents",
    async (tx, already, changed) => {
      if (already) return { stopped: true, sessions: 0 };
      const values = {
        agentsStoppedAt: sql`now()`,
        agentsStoppedBy: actor.userId,
      };
      await tx
        .insert(s.organizationParts)
        .values({ organizationId, work: true, factory: true, ...values })
        .onConflictDoUpdate({
          target: s.organizationParts.organizationId,
          set: values,
        });
      const text = `Stopped with everything else by ${await memberName(tx, actor.userId)}.`;
      const working = await tx
        .select({ id: s.agentSession.id })
        .from(s.agentSession)
        .where(
          and(
            eq(s.agentSession.organizationId, organizationId),
            inArray(s.agentSession.status, [
              ...agentSession.steps.requeue.from,
            ]),
            sql`(${s.agentSession.parkedAt} is null or ${s.agentSession.taskWait} is not null)`,
            sql`(${s.agentSession.generation} > 0 or ${s.agentSession.leaseExpiresAt} is not null)`,
          ),
        )
        .orderBy(asc(s.agentSession.id));
      for (const { id } of working) {
        const session = await lockSession(tx, organizationId, id);
        if (!session) continue;
        const row = await stop(tx, session, text, actor.userId);
        await projectSession(tx, row);
        changed.push(row);
      }
      await recordAuditEvent(tx, {
        organizationId,
        actor: { id: actor.userId },
        action: "organization.agents_stopped",
        detail: { sessions: working.length },
      });
      await writeDirectoryProjection(tx, organizationId);
      await signalFactory(tx, { organizationId });
      return { stopped: true, sessions: working.length };
    },
  );

export const resumeAgents = (
  db: Database,
  actor: SessionActor,
  organizationId: string,
) =>
  everything(
    db,
    actor,
    organizationId,
    "letting agents work again",
    async (tx, stopped) => {
      if (!stopped) return { stopped: false, sessions: 0 };
      await tx
        .update(s.organizationParts)
        .set({ agentsStoppedAt: null, agentsStoppedBy: null })
        .where(eq(s.organizationParts.organizationId, organizationId));
      const held = await tx
        .select({ id: s.agentSession.id })
        .from(s.agentSession)
        .where(
          and(
            eq(s.agentSession.organizationId, organizationId),
            eq(s.agentSession.status, "queued"),
            sql`${s.agentSession.waitingFor}->>'on' = 'held'`,
          ),
        )
        .orderBy(asc(s.agentSession.id));
      for (const { id } of held) {
        const session = await lockSession(tx, organizationId, id);
        if (session)
          await projectSession(
            tx,
            await updateSession(tx, session, { waitingFor: null }),
          );
      }
      await recordAuditEvent(tx, {
        organizationId,
        actor: { id: actor.userId },
        action: "organization.agents_resumed",
        detail: { sessions: held.length },
      });
      await writeDirectoryProjection(tx, organizationId);
      await signalFactory(tx, { organizationId });
      return { stopped: false, sessions: held.length };
    },
  );
