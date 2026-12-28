import { restoreMembers } from "@lictory/core/factory/machines/members";
import { availableTime } from "@lictory/core/factory/task-limits";
import { wakeIfReady, unfinishedTasks } from "@lictory/core/factory/task-tree";
import {
  and,
  asc,
  eq,
  gt,
  inArray,
  isNull,
  lt,
  not,
  or,
  sql,
} from "drizzle-orm";
import { agentSession, machine } from "@lictory/core/contracts/state-machines";
import * as s from "@lictory/core/db/schema";
import { requireStep } from "@lictory/core/domain/errors";
import { agentsMayWork } from "@lictory/core/domain/parts";
import type { Database, Tx } from "@lictory/core/domain/service";
import {
  carry,
  endAttempt,
  isHeld,
  pendingApprovals,
  stopped,
  woken,
} from "@lictory/core/factory/machines/attempts";
import {
  backoffMs,
  clockRuns,
  hash,
  leaseEnd,
  live,
  logMachine,
  own,
  sameHash,
  saveAttempt,
  timing,
  type Attempt,
  type Machine,
} from "@lictory/core/factory/machines/base";
import {
  sessionLeasesRenewed,
  sessionRepositoryAddress,
  type SessionThreadEvent,
} from "@lictory/core/factory/ports";
import { lockAssignments } from "@lictory/core/factory/runners";
import { repositoryName } from "@lictory/core/factory/protocol";
import {
  notifyFinished,
  threadEvent,
  retryAndPublish as write,
} from "@lictory/core/factory/sessions";
import { signalFactory } from "@lictory/core/factory/signals";
import {
  appendEvents,
  expireApprovals,
  lockSession,
  projectSession,
  updateSession,
  type SessionRow,
} from "@lictory/core/factory/store";
import { reportFailure } from "@lictory/core/gateway/breaker";
import {
  passes,
  type Cause,
  type Wait,
} from "@lictory/machine-protocol/causes";
import { ONLINE_SECONDS } from "@lictory/machine-protocol/protocol";
import { tr } from "@lictory/core/i18n/text";

// What becomes of a session whose attempt ended before its work was done.

export type Publish = (event: SessionThreadEvent) => void;

// Attempts a session may lose in a row, for no known reason and without
// saving anything new, before a person looks.
export const MAX_RECOVERIES = 3;

export type GivenBack = {
  state: "lost" | "released";
  text: string;
  // Null: nobody knows.
  cause: Cause | null;
  until?: string;
  connectionId?: string;
  // The agent was. Only publishing is left.
  done?: boolean;
  // Somewhere else it can go on at once.
  elsewhere?: boolean;
};

// What its last model call failed with, as a reason to wait.
export const because = ({ on, text, until, connectionId }: Wait) => ({
  // Another machine may be signed in.
  ...(on === "sign_in"
    ? { cause: "provider" as const, elsewhere: true }
    : { cause: on as Cause }),
  text,
  ...(until && { until }),
  ...(connectionId && { connectionId }),
});

// Saves a session after a step of its state, says so in its log and tells
// whoever watches. `values` carries whatever else the step changes.
export async function moveSession(
  tx: Tx,
  session: SessionRow,
  values: Partial<SessionRow> & { status: SessionRow["status"] },
  said: { phase: string; message?: string },
  publish: Publish,
) {
  if (values.status === "failed") {
    const warning = await unfinishedTasks(tx, session);
    if (warning) {
      const error = [warning, values.error].filter(Boolean).join("\n\n");
      values = { ...values, error };
      said = { ...said, message: error };
    }
  }
  const eventSequence = await appendEvents(tx, session, [
    { type: "status", data: { ...said, status: values.status } },
  ]);
  const row = await updateSession(tx, session, { ...values, eventSequence });
  await projectSession(tx, row);
  if (values.status === "queued")
    await signalFactory(tx, { organizationId: row.organizationId });
  publish(threadEvent(row, "status"));
  return row;
}

export const attemptsOf = (session: SessionRow) =>
  and(
    eq(s.sessionAttempt.organizationId, session.organizationId),
    eq(s.sessionAttempt.sessionId, session.id),
  );

// The code host a session's work goes to, as the breaker knows it.
export async function hostService(tx: Tx, session: SessionRow) {
  const url = await sessionRepositoryAddress(tx, session).catch(() => null);
  return url
    ? {
        organizationId: session.organizationId,
        kind: "host" as const,
        key: repositoryName(url),
      }
    : null;
}

// Ends a live attempt whose work is not done and decides how the session goes
// on. One that waits for a person keeps waiting, without a machine. What
// passes by itself is waited for and never counts against the session. Only
// losses nobody can explain do, and they start over whenever the session
// saves something new.
export async function giveBack(
  tx: Tx,
  session: SessionRow,
  held: Attempt,
  how: GivenBack,
  publish: Publish,
): Promise<void> {
  if (held.stopping || !agentSession.allows(session.status, "requeue"))
    return void (await stopped(tx, session, held));
  requireStep(agentSession, session.status, "requeue");
  const waiting = session.status === "waiting" || !!session.taskWait;
  const kept = await endAttempt(tx, session, held, how.state, how.text, {
    cause: how.cause,
    keepRequests: waiting || how.state === "lost",
  });
  if (waiting) return park(tx, { ...session, ...kept }, held, kept, publish);

  // An attempt that never got to the agent leaves the next one with the same
  // thing to do.
  const nextReason = how.done
    ? "publish"
    : held.state === "assigned" || held.reason === "publish"
      ? held.reason
      : "recovery";
  const { cause } = how;
  const wait = (more: Partial<Wait>): SessionRow["waitingFor"] => ({
    text: how.text.slice(0, 400),
    until: more.until ?? null,
    runnerId: held.runnerId,
    at: new Date().toISOString(),
    on: cause ?? "node",
    ...(more.since && { since: more.since }),
    ...(how.connectionId && { connectionId: how.connectionId }),
  });
  const back = {
    ...kept,
    status: "queued",
    runnerId: null,
    nextReason,
  } as const;
  if (cause && passes(cause)) {
    if (cause === "host") {
      how = { ...how, text: tr("Cannot reach the repository.") };
      const service = await hostService(tx, session);
      if (service) await reportFailure(tx, service, { cause, text: how.text });
    }
    const [before] = await tx
      .select({
        n: sql<number>`count(*)::int`,
        since: sql<string | null>`min(${s.sessionAttempt.endedAt})`,
      })
      .from(s.sessionAttempt)
      .where(
        and(
          attemptsOf(session),
          eq(s.sessionAttempt.cause, cause),
          gt(s.sessionAttempt.endedAt, sql`now() - interval '1 hour'`),
        ),
      );
    // Another machine takes over at once, and the queue itself knows when a
    // budget has room again.
    const pause = !how.elsewhere && !["node", "hub", "budget"].includes(cause);
    const until =
      how.until ??
      (pause
        ? new Date(Date.now() + backoffMs(before!.n - 1)).toISOString()
        : undefined);
    await moveSession(
      tx,
      session,
      {
        ...back,
        notBefore: pause && until ? new Date(until) : null,
        waitingFor: wait({
          since: new Date(before!.since ?? Date.now()).toISOString(),
          ...(until && { until }),
        }),
      },
      { phase: "requeued", message: how.text },
      publish,
    );
    return;
  }

  const recoveries = session.recoveries + 1;
  // New work starts the count over, but not for a session that takes one
  // machine after another down.
  const [lost] = await tx
    .select({
      times: sql<number>`count(*)::int`,
      machines: sql<number>`count(distinct ${s.sessionAttempt.runnerId})::int`,
    })
    .from(s.sessionAttempt)
    .where(
      and(
        attemptsOf(session),
        eq(s.sessionAttempt.state, "lost"),
        isNull(s.sessionAttempt.cause),
        gt(s.sessionAttempt.endedAt, sql`now() - interval '1 hour'`),
      ),
    );
  const { times, machines } = lost!;
  if (recoveries > MAX_RECOVERIES || machines > MAX_RECOVERIES) {
    const often =
      recoveries > MAX_RECOVERIES
        ? tr(
            "This was attempt {count} in a row to end that way, so Lictory stopped.",
            { count: recoveries },
          )
        : tr(
            "This session lost {count} machines within an hour, so Lictory stopped.",
            { count: machines },
          );
    const error = [how.text, often, tr("Retry when the cause is fixed.")].join(
      " ",
    );
    await expireApprovals(tx, session.id);
    const row = await moveSession(
      tx,
      session,
      {
        ...kept,
        status: "failed",
        recoveries,
        cause: cause ?? "node",
        error,
        completedAt: new Date(),
      },
      { phase: "failed", message: error },
      publish,
    );
    await notifyFinished(tx, row);
    return;
  }
  // A machine that went silent once says nothing about the next one.
  const before = Math.max(recoveries, times) - 1;
  const until =
    how.state === "lost" && !before
      ? null
      : new Date(Date.now() + backoffMs(before));
  await moveSession(
    tx,
    session,
    {
      ...back,
      recoveries,
      notBefore: until,
      waitingFor: wait(until ? { until: until.toISOString() } : {}),
    },
    { phase: "requeued", message: how.text },
    publish,
  );
}

// Leaves a session that waits for a person without a machine, or lets it go
// on when they spoke meanwhile. Its attempt has ended.
export async function park(
  tx: Tx,
  session: SessionRow,
  held: Pick<Attempt, "inputAcked">,
  values: Partial<SessionRow>,
  publish: Publish,
): Promise<void> {
  const open = await pendingApprovals(tx, session);
  const [said] = open
    ? []
    : await tx
        .select({ sequence: s.agentSessionInput.sequence })
        .from(s.agentSessionInput)
        .where(
          and(
            eq(s.agentSessionInput.organizationId, session.organizationId),
            eq(s.agentSessionInput.sessionId, session.id),
            gt(s.agentSessionInput.sequence, held.inputAcked),
            inArray(s.agentSessionInput.kind, ["message", "approval_answer"]),
            not(isHeld),
          ),
        )
        .limit(1);
  if (said) {
    await moveSession(
      tx,
      session,
      { ...values, ...woken, taskWait: null },
      { phase: "requeued" },
      publish,
    );
    return;
  }
  if (session.taskWait) {
    requireStep(agentSession, session.status, "wait");
    const parked = await moveSession(
      tx,
      session,
      { ...values, status: "waiting", parkedAt: new Date(), runnerId: null },
      {
        phase: "parked",
        message: tr("Waiting for tasks. The machine is free."),
      },
      publish,
    );
    await wakeIfReady(tx, parked, publish);
    return;
  }
  const eventSequence = await appendEvents(tx, session, [
    {
      type: "status",
      data: {
        phase: "parked",
        status: "waiting",
        message: tr(
          "The machine is free. The agent goes on when somebody answers.",
        ),
      },
    },
  ]);
  await projectSession(
    tx,
    await updateSession(tx, session, {
      ...values,
      runnerId: null,
      parkedAt: new Date(),
      eventSequence,
    }),
  );
}

// ------------------------------------------------------- silent machines

// Whether Lictory was away so recently that a silent machine may only have
// been waiting for it.
export async function lictoryWasAway(db: Database): Promise<boolean> {
  const { lease } = timing;
  const p = s.machinePresence;
  const [row] = await db
    .select({
      away: sql<boolean>`coalesce(bool_or(
        (${p.id} = 'api' and ${p.at} < now() - make_interval(secs => ${lease / 3}))
        or (${p.id} = 'api-back' and ${p.at} > now() - make_interval(secs => ${lease}))), false)`,
    })
    .from(p);
  return row!.away;
}

// Every process that answers machines calls this every few seconds, so all
// know since when machines can be heard.
export async function keepPresence(db: Database): Promise<void> {
  // The subquery reads what was there before this statement.
  await db.execute(sql`with seen as (
      insert into machine_presence (id, at) values ('api', now())
      on conflict (id) do update set at = now()
      returning (select p.at from machine_presence p where p.id = 'api') as before)
    insert into machine_presence (id, at) select 'api-back', now() from seen
    where before is null or before < now() - make_interval(secs => ${timing.lease / 3})
    on conflict (id) do update set at = now()`);
}

// Takes back every attempt whose machine went silent. Safe to run in several
// processes at once.
export async function recoverLostAttempts(
  db: Database,
  limit = 50,
): Promise<number> {
  // Machines out of service are no longer waited for, whatever happened to
  // Lictory.
  const out = sql<boolean>`(${s.runner.revokedAt} is not null or ${s.runner.state} = 'quarantined')`;
  const away = await lictoryWasAway(db);
  const expired = and(live, lt(s.sessionAttempt.leaseExpiresAt, sql`now()`));
  const rows = await db
    .select({
      id: s.sessionAttempt.id,
      sessionId: s.sessionAttempt.sessionId,
      organizationId: s.sessionAttempt.organizationId,
      machine: s.runner.name,
      out,
      online: sql<boolean>`coalesce(${s.runner.lastSeenAt} > now() - make_interval(secs => ${ONLINE_SECONDS}), false)`,
    })
    .from(s.sessionAttempt)
    .innerJoin(
      s.runner,
      own(s.runner, s.sessionAttempt.organizationId, s.sessionAttempt.runnerId),
    )
    .where(and(expired, away ? out : undefined))
    .orderBy(asc(s.sessionAttempt.leaseExpiresAt))
    .limit(limit);
  let recovered = 0;
  for (const found of rows) {
    const { organizationId, sessionId } = found;
    const ended = await write(db, organizationId, async (tx, publish) => {
      const session = await lockSession(tx, organizationId, sessionId);
      const [still] = await tx
        .select()
        .from(s.sessionAttempt)
        .where(and(own(s.sessionAttempt, organizationId, found.id), expired))
        .for("update");
      if (!session || !still) return;
      await giveBack(
        tx,
        session,
        still,
        {
          state: "lost",
          text: found.out
            ? tr("{machine} was taken out of service.", {
                machine: found.machine,
              })
            : found.online
              ? tr("{machine} no longer has this session.", {
                  machine: found.machine,
                })
              : tr("{machine} stopped responding.", { machine: found.machine }),
          cause: found.out ? "node" : null,
        },
        publish,
      );
      return true;
    });
    if (ended) {
      recovered++;
      logMachine("session_lost", {
        organizationId,
        sessionId,
        attemptId: found.id,
      });
    }
  }
  return recovered;
}

// A session that waits for a person has no machine that renews the claim it
// works under, and waiting is no reason to lose it.
export async function keepParkedClaims(db: Database): Promise<void> {
  const rows = await db
    .select({
      organizationId: s.agentSession.organizationId,
      id: s.agentSession.id,
    })
    .from(s.agentSession)
    .where(
      and(
        eq(s.agentSession.status, "waiting"),
        sql`${s.agentSession.parkedAt} is not null`,
      ),
    );
  for (const [organizationId, its] of Map.groupBy(
    rows,
    (row) => row.organizationId,
  ))
    await sessionLeasesRenewed(
      organizationId,
      its.map((row) => row.id),
    );
}

type Listed = { attemptId: string; leaseToken: string }[];

// What a heartbeat tells beyond the leases it renews. Returns the attempts
// the machine has again: declared lost while it was away, but nobody else has
// begun.
export async function reconcile(
  db: Database,
  by: Machine,
  listed: Listed,
  held: ReadonlySet<string>,
): Promise<{ attemptId: string; sessionId: string }[]> {
  if (!machine.allows(by.state, "quarantine")) return [];
  const a = s.sessionAttempt;
  const mine = and(
    eq(a.organizationId, by.organizationId),
    eq(a.runnerId, by.id),
  );
  const ids = listed.map((x) => x.attemptId);
  const rows = await db
    .select({ id: a.id, sessionId: a.sessionId, state: a.state })
    .from(a)
    .where(
      and(
        mine,
        or(
          // It never heard that it got this session.
          and(
            live,
            ids.length ? not(inArray(a.id, ids)) : undefined,
            lt(
              a.createdAt,
              sql`now() - make_interval(secs => ${timing.lease / 3})`,
            ),
            sql`${a.leaseExpiresAt} <= ${a.createdAt} + make_interval(secs => ${timing.lease + 1})`,
          ),
          ids.length ? and(eq(a.state, "lost"), inArray(a.id, ids)) : undefined,
        ),
      ),
    )
    .orderBy(asc(a.sessionId));
  const again: { attemptId: string; sessionId: string }[] = [];
  for (const found of rows) {
    if (held.has(found.id)) continue;
    const adopted = await write(db, by.organizationId, async (tx, publish) => {
      const session = await lockSession(tx, by.organizationId, found.sessionId);
      if (found.state === "lost") await lockAssignments(tx, by.id);
      const [now] = await tx
        .select()
        .from(a)
        .where(and(mine, eq(a.id, found.id), eq(a.state, found.state)))
        .for("update");
      if (!session || !now) return;
      const claimed = listed.find((x) => x.attemptId === now.id);
      if (!claimed)
        return giveBack(
          tx,
          session,
          now,
          {
            state: "lost",
            text: tr("{machine} never got this session.", { machine: by.name }),
            cause: "node",
          },
          publish,
        );
      if (
        !!session.taskWait ||
        !sameHash(now.leaseHash, hash(claimed.leaseToken)) ||
        now.generation !== session.generation ||
        !agentSession.allows(session.status, "readopt") ||
        // It is queued because somebody started it anew, not because this
        // machine was lost.
        (session.status === "queued" && !session.waitingFor) ||
        (now.clockStoppedAt === null && now.deadline <= new Date())
      )
        return;
      // It gets the work back once agents may work again.
      const [may] = await tx.execute<{ may: boolean }>(
        sql`select ${agentsMayWork(by.organizationId)} as may`,
      );
      if (!may!.may) return;
      requireStep(agentSession, session.status, "readopt");
      const state = session.parkedAt
        ? "waiting"
        : now.startedAt
          ? "running"
          : "assigned";
      // The heartbeat committed before reconciliation. Revocation or
      // quarantine may have crossed it.
      const [runner] = await tx
        .select({ state: s.runner.state })
        .from(s.runner)
        .where(
          and(
            own(s.runner, by.organizationId, by.id),
            isNull(s.runner.revokedAt),
          ),
        )
        .for("no key update");
      if (!runner || !machine.allows(runner.state, "quarantine")) return;
      if (((await availableTime(tx, session, now.id))?.free ?? 0) < 0) return;
      await saveAttempt(tx, now, {
        state,
        ...(state === "running" &&
          session.nextReason === "answer" &&
          now.clockStoppedAt &&
          clockRuns),
        endedAt: null,
        error: null,
        cause: null,
        leaseExpiresAt: leaseEnd(),
      });
      await carry(tx, session, now, false);
      // The same run goes on, with the token it was given.
      if (session.accessTokenId)
        await tx
          .update(s.accessToken)
          .set({ revokedAt: null })
          .where(
            and(
              eq(s.accessToken.id, session.accessTokenId),
              eq(s.accessToken.agentSessionId, session.id),
            ),
          );
      await moveSession(
        tx,
        session,
        {
          status: state,
          ...(await restoreMembers(tx, session)),
          runnerId: by.id,
          recoveries: Math.max(0, session.recoveries - 1),
          notBefore: null,
          parkedAt: null,
          waitingFor: null,
        },
        {
          phase: "readopted",
          message: tr("{name} is back with the work.", { name: by.name }),
        },
        publish,
      );
      return { attemptId: now.id, sessionId: session.id };
    });
    if (adopted) again.push(adopted);
  }
  return again;
}
