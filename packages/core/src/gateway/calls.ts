import { and, eq, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import * as s from "@lictory/core/db/schema";
import type { Database } from "@lictory/core/domain/service";
import { watchSignals } from "@lictory/core/factory/signals";
import {
  appendEvents,
  factoryWrite,
  lockSession,
  projectSession,
  updateSession,
} from "@lictory/core/factory/store";
import { releaseHold, renewHolds } from "@lictory/core/gateway/budgets";
import type { ConnectionRow } from "@lictory/core/gateway/choice";
import { installation, installationId } from "@lictory/core/gateway/models";
import { hashKey } from "@lictory/core/gateway/grant";
import { costOf, type Metered } from "@lictory/core/gateway/meter";
import { recordUsage } from "@lictory/core/gateway/usage";
import { tr } from "@lictory/core/i18n/text";

// The model calls this process has in flight, whose they are, and what they
// used.

export const gatewayTimes = {
  // How often calls in flight are checked against their attempts.
  checkMs: 5_000,
  // Without the database nobody knows whether a lease holds. After its
  // length it no longer counts.
  blindMs: 90_000,
  // How long a call waits for room in a budget that others may still use up.
  waitMs: 4 * 60_000,
};

export type Grant = {
  hash: string;
  organizationId: string;
  projectId: string | null;
  agentId: string;
  participantId: string | null;
  sessionId: string;
  requestedById: string;
  attemptId: string;
  models: string[];
  hostsLimited: boolean;
  connection: ConnectionRow;
};

export const logError = (event: string, error: unknown, detail: object = {}) =>
  console.error(
    JSON.stringify({
      event,
      ...detail,
      error: error instanceof Error ? error.message : String(error),
    }),
  );

// Those of these keys that work right now: the attempt lives, its lease and
// deadline hold, its machine is still ours and its connection is on.
async function working(db: Database, hashes: string[]): Promise<Grant[]> {
  const rows = await db
    .select({
      key: s.gatewayKey,
      projectId: s.agentSession.projectId,
      agentId: sql<string>`coalesce(${s.gatewayKey.agentId},${s.agentSession.agentId})`,
      participantId: s.gatewayKey.participantId,
      requestedById: s.agentSession.requestedById,
      connection: s.modelConnection,
    })
    .from(s.gatewayKey)
    .innerJoin(
      s.sessionAttempt,
      and(
        eq(s.sessionAttempt.id, s.gatewayKey.attemptId),
        eq(s.sessionAttempt.organizationId, s.gatewayKey.organizationId),
      ),
    )
    .innerJoin(
      s.agentSession,
      and(
        eq(s.agentSession.id, s.sessionAttempt.sessionId),
        eq(s.agentSession.organizationId, s.gatewayKey.organizationId),
      ),
    )
    .innerJoin(
      s.runner,
      and(
        eq(s.runner.id, s.sessionAttempt.runnerId),
        eq(s.runner.organizationId, s.gatewayKey.organizationId),
      ),
    )
    .leftJoin(
      s.modelConnection,
      and(
        eq(s.modelConnection.id, s.gatewayKey.connectionId),
        eq(s.modelConnection.organizationId, s.gatewayKey.organizationId),
      ),
    )
    .where(
      and(
        inArray(s.gatewayKey.hash, hashes),
        inArray(s.sessionAttempt.state, ["assigned", "running", "waiting"]),
        eq(s.sessionAttempt.stopping, false),
        sql`${s.sessionAttempt.leaseExpiresAt} > clock_timestamp()`,
        or(
          sql`${s.sessionAttempt.deadline} > clock_timestamp()`,
          isNotNull(s.sessionAttempt.clockStoppedAt),
        ),
        isNull(s.runner.revokedAt),
        or(
          eq(s.modelConnection.enabled, true),
          sql`${s.gatewayKey.connectionId} = 'installation:' || ${s.gatewayKey.organizationId} and exists (select 1 from ${s.instanceAiSetting} where ${s.instanceAiSetting.machines})`,
        ),
        isNull(s.modelConnection.removedAt),
        or(
          isNull(s.modelConnection.ownerId),
          sql`exists (select 1 from ${s.member} where ${s.member.organizationId} = ${s.gatewayKey.organizationId} and ${s.member.userId} = ${s.modelConnection.ownerId})`,
        ),
      ),
    );
  return rows.flatMap(({ key, connection: stored, ...row }): Grant[] => {
    const shared = key.connectionId === installationId(key.organizationId);
    const connection = shared ? installation(key.organizationId, true) : stored;
    if (
      !connection?.enabled ||
      (shared && !key.models.every((id) => id === connection.models[0]?.id))
    )
      return [];
    return [
      {
        connection,
        ...row,
        hash: key.hash,
        organizationId: key.organizationId,
        sessionId: key.sessionId,
        attemptId: key.attemptId,
        models: key.models,
        hostsLimited: key.hostsLimited,
      },
    ];
  });
}
export const grantOf = async (
  db: Database,
  key: string,
): Promise<Grant | null> => (await working(db, [hashKey(key)]))[0] ?? null;

export class AttemptEnded extends Error {
  constructor(
    message = "This attempt has ended, and its model access with it.",
  ) {
    super(message);
  }
}

// This process stops, and the next one answers.
export class Restarting extends AttemptEnded {
  constructor() {
    super("Lictory is restarting. Try again in a moment.");
  }
}

type Open = { grant: Grant; holdId: string | null; end: AbortController };

// While there are calls it looks every few seconds, and at once when the
// Factory says that something changed, which of their keys still work, and
// ends the calls of the others.
export class Calls {
  readonly #db: Database;
  readonly #open = new Set<Open>();
  readonly #settling = new Set<Promise<void>>();
  readonly #told = new Set<string>();
  #idle: AbortController | undefined;
  #closing: Promise<void> | undefined;

  constructor(db: Database) {
    this.#db = db;
  }
  count(attemptId: string): number {
    let n = 0;
    for (const { grant } of this.#open) if (grant.attemptId === attemptId) n++;
    return n;
  }
  // Lets a call begin, unless this process stops. Then it waits here for the
  // calls in flight, because coding tools try again for a few seconds only,
  // and is told to come back when the next process is about to take over.
  async admit(signal: AbortSignal): Promise<void> {
    if (!this.#closing) return;
    const gone = Promise.withResolvers<void>();
    const leave = () => gone.resolve();
    signal.addEventListener("abort", leave, { once: true });
    if (signal.aborted) leave();
    await Promise.race([this.#closing, gone.promise]);
    signal.removeEventListener("abort", leave);
    throw new Restarting();
  }
  // `end.signal` aborts when the attempt may no longer call. Close it when
  // the call is over.
  begin(grant: Grant): Open & { close(): void } {
    const call: Open = { grant, holdId: null, end: new AbortController() };
    this.#open.add(call);
    if (!this.#idle) {
      this.#idle = new AbortController();
      void this.#watch(this.#idle.signal);
    }
    return Object.assign(call, {
      close: () => {
        this.#open.delete(call);
        if (this.#open.size) return;
        this.#idle?.abort();
        this.#idle = undefined;
      },
    });
  }
  async #watch(idle: AbortSignal): Promise<void> {
    const watch = watchSignals(({ organizationId, sessionId }) =>
      [...this.#open].some(
        ({ grant }) =>
          grant.organizationId === organizationId &&
          (!sessionId || grant.sessionId === sessionId),
      ),
    );
    let checked = Date.now();
    let renewed = Date.now();
    try {
      for (;;) {
        await watch.wait(gatewayTimes.checkMs, idle);
        if (idle.aborted) return;
        const calls = [...this.#open];
        try {
          const alive = new Set(
            (
              await working(this.#db, [
                ...new Set(calls.map((c) => c.grant.hash)),
              ])
            ).map((g) => g.hash),
          );
          checked = Date.now();
          for (const call of calls)
            if (!alive.has(call.grant.hash)) call.end.abort(new AttemptEnded());
          if (Date.now() - renewed > 30_000) {
            renewed = Date.now();
            await renewHolds(
              this.#db,
              [...this.#open].flatMap((c) => c.holdId ?? []),
            );
          }
        } catch (error) {
          logError("gateway.check_failed", error);
          if (Date.now() - checked > gatewayTimes.blindMs)
            for (const call of this.#open) call.end.abort(new AttemptEnded());
        }
      }
    } finally {
      watch.close();
    }
  }

  // Says in the session what was refused, each rule once: an agent may try
  // for hours.
  async refused(grant: Grant, rule: string, message: string): Promise<void> {
    const { attemptId, organizationId, sessionId } = grant;
    const key = `${attemptId} ${grant.participantId ?? grant.agentId} ${rule}`;
    if (this.#told.has(key)) return;
    if (this.#told.size >= 10_000) this.#told.clear();
    this.#told.add(key);
    await factoryWrite(this.#db, organizationId, async (tx) => {
      const session = await lockSession(tx, organizationId, sessionId);
      if (!session) return;
      const eventSequence = await appendEvents(tx, session, [
        {
          type: "error",
          data: {
            agentId: grant.agentId,
            message: tr("Refused a request to the model. {problem}", {
              problem: message,
            }),
          },
        },
      ]);
      await projectSession(
        tx,
        await updateSession(tx, session, { eventSequence }),
      );
    }).catch((error: unknown) =>
      logError("gateway.refusal_not_logged", error, { sessionId }),
    );
  }

  // Writes down what a call used. Repeated until the database takes it,
  // because the money is spent.
  settle(
    call: { id: string; grant: Grant; model: string; atMost: number },
    used: Metered,
  ): Promise<void> {
    const done = (async () => {
      for (let attempt = 1; ; attempt++)
        try {
          return await record(this.#db, call, used);
        } catch (error) {
          logError("gateway.usage_not_recorded", error, {
            call: call.id,
            sessionId: call.grant.sessionId,
            final: attempt >= 5,
          });
          if (attempt >= 5) return;
          await new Promise((resolve) =>
            setTimeout(resolve, 200 * 3 ** attempt),
          );
        }
    })();
    this.#settling.add(done);
    return done.finally(() => this.#settling.delete(done));
  }
  // Begins no new call, and gives those in flight time to end.
  close(graceMs: number): Promise<void> {
    return (this.#closing ??= this.#close(graceMs).finally(() => {
      this.#closing = undefined;
    }));
  }
  async #close(graceMs: number): Promise<void> {
    const until = performance.now() + graceMs;
    while (this.#open.size && performance.now() < until)
      await new Promise((resolve) => setTimeout(resolve, 50));
    for (const call of this.#open) call.end.abort(new Restarting());
    // Ending a call begins its settlement in a later turn.
    await new Promise((resolve) => setImmediate(resolve));
    await Promise.all(this.#settling);
  }
}

async function record(
  db: Database,
  call: { id: string; grant: Grant; model: string; atMost: number },
  used: Metered,
): Promise<void> {
  const { id, grant, model, atMost } = call;
  const total = (key: "input" | "cached" | "written" | "output") =>
    used.parts.reduce((sum, p) => sum + p[key], 0);
  await db.transaction(async (tx) => {
    await releaseHold(tx, id);
    await recordUsage(tx, {
      id,
      organizationId: grant.organizationId,
      projectId: grant.projectId,
      agentId: grant.agentId,
      participantId: grant.participantId,
      sessionId: grant.sessionId,
      attemptId: grant.attemptId,
      connectionId: grant.connection.id,
      requestedById: grant.requestedById,
      model,
      source: "gateway",
      inputTokens: total("input"),
      cachedInputTokens: total("cached"),
      cacheWriteTokens: total("written"),
      outputTokens: total("output"),
      costMicroUsd: costOf(used, model, grant.connection),
      atMostMicroUsd: atMost,
      estimated: !used.complete,
    });
  });
}

const registries = new WeakMap<Database, Calls>();
export function callsOf(db: Database): Calls {
  let calls = registries.get(db);
  if (!calls) registries.set(db, (calls = new Calls(db)));
  return calls;
}
// Ends every call in flight and waits until what it used is written down.
// For a process that stops.
export const closeGateway = (db: Database, graceMs = 0): Promise<void> =>
  callsOf(db).close(graceMs);
