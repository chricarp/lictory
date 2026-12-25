import { and, eq, sql } from "drizzle-orm";
import * as s from "@lictory/core/db/schema";
import type { Database, Tx } from "@lictory/core/domain/service";
import { signalFactory } from "@lictory/core/factory/signals";
import { factoryWrite } from "@lictory/core/factory/store";
import { wakeWaiting } from "@lictory/core/gateway/budgets";
import type { Cause, Wait } from "@lictory/machine-protocol/causes";

// A model connection or code host that keeps failing is left alone. Sessions
// that need it wait in the queue instead of failing one by one, one of them
// tries it again from time to time, and the first success lets all of them
// go on. The state is in the database, so every process knows the same.

type Row = typeof s.breaker.$inferSelect;
export type Service = Pick<Row, "organizationId" | "kind" | "key">;
export type Failure = {
  cause: Cause;
  text: string;
  // When the service itself says it will answer again.
  until?: Date;
  // Trying again soon is pointless: a refused key, a spent account.
  sure?: boolean;
};

// Failures in a row before it counts as down. A code host's calls already
// tried several times.
const LIMIT = { model: 3, host: 1 };
const LONGEST_MS = 5 * 60_000;
const backoffMs = (tries: number) =>
  Math.min(15_000 * 2 ** Math.min(tries, 10), LONGEST_MS);
// A pause a provider asks for that is longer than this is not worth waiting
// out inside a session.
const SHORT_PAUSE_MS = 30_000;

const log = (event: string, detail: object) =>
  console.warn(JSON.stringify({ event, ...detail }));
const where = (service: Service) =>
  and(
    eq(s.breaker.organizationId, service.organizationId),
    eq(s.breaker.kind, service.kind),
    eq(s.breaker.key, service.key),
  );

export async function reportFailure(
  tx: Tx,
  service: Service,
  failure: Failure,
): Promise<void> {
  const { cause, text } = failure;
  await tx
    .insert(s.breaker)
    .values({ ...service, cause, text, since: sql`now()`, failures: 0 })
    .onConflictDoNothing();
  const [row] = await tx
    .select()
    .from(s.breaker)
    .where(where(service))
    .for("update");
  // Calls begun before it was known to be down say nothing new.
  if (!row || (row.until && row.until > new Date())) return;
  const failures = row.failures + 1;
  const asked = (failure.until?.getTime() ?? 0) - Date.now();
  const down =
    row.until !== null ||
    failures >= LIMIT[service.kind] ||
    failure.sure === true ||
    asked > SHORT_PAUSE_MS;
  const pause = Math.max(
    asked,
    backoffMs(Math.max(0, failures - LIMIT[service.kind])),
  );
  await tx
    .update(s.breaker)
    .set({
      failures,
      cause,
      text,
      until: down ? new Date(Date.now() + pause) : null,
      probeSessionId: null,
      probeUntil: null,
    })
    .where(where(service));
  if (!down) return;
  if (!row.until) log("factory.connection_down", { ...service, cause });
  await signalFactory(tx, { organizationId: service.organizationId });
}

// It works. Whoever waited for it goes on.
export async function closeBreaker(tx: Tx, service: Service): Promise<void> {
  const [closed] = await tx
    .delete(s.breaker)
    .where(where(service))
    .returning({ until: s.breaker.until });
  if (!closed?.until) return;
  log("factory.connection_back", service);
  // Nothing says which queued sessions need a code host, so all look again.
  await wakeWaiting(
    tx,
    service.organizationId,
    service.kind === "model" ? service.key : undefined,
  );
}

// What a session that needs these services waits for. Null: it may use them,
// at once when they are up, or as the one that tries.
export async function takeProbe(
  tx: Tx,
  services: Service[],
  sessionId: string,
): Promise<Wait | null> {
  const mine: Row[] = [];
  for (const service of services) {
    const [row] = await tx
      .select()
      .from(s.breaker)
      .where(where(service))
      .for("update");
    if (!row?.until) continue;
    const now = new Date();
    const taken =
      row.probeUntil !== null &&
      row.probeUntil > now &&
      row.probeSessionId !== sessionId;
    if (row.until > now || taken)
      return {
        on: row.cause,
        text: row.text,
        since: row.since.toISOString(),
        until: (row.until > now ? row.until : row.probeUntil!).toISOString(),
        ...(row.kind === "model" && { connectionId: row.key }),
      };
    mine.push(row);
  }
  for (const row of mine)
    await tx
      .update(s.breaker)
      .set({
        probeSessionId: sessionId,
        probeUntil: new Date(Date.now() + LONGEST_MS),
      })
      .where(where(row));
  return null;
}
// The attempt that tried is over. The next session may.
export const endProbe = (tx: Tx, organizationId: string, sessionId: string) =>
  tx
    .update(s.breaker)
    .set({ probeSessionId: null, probeUntil: null })
    .where(
      and(
        eq(s.breaker.organizationId, organizationId),
        eq(s.breaker.probeSessionId, sessionId),
      ),
    );

// ------------------------------------------------------------ model calls

type Call = {
  participantId?: string | null;
  organizationId: string;
  attemptId: string;
  connection: { id: string; name: string };
};
// A model call failed for a reason that is not the session's. If the agent
// gives up now, this is why.
export const callFailed = (db: Database, call: Call, failure: Failure) =>
  factoryWrite(db, call.organizationId, async (tx) => {
    const trouble: Wait = {
      on: failure.cause,
      text: failure.text,
      since: new Date().toISOString(),
      ...(failure.until && { until: failure.until.toISOString() }),
      ...(failure.cause !== "budget" && { connectionId: call.connection.id }),
    };
    await tx
      .update(s.sessionAttempt)
      .set(
        call.participantId
          ? {
              crewTrouble: sql`${s.sessionAttempt.crewTrouble} || ${JSON.stringify({ [call.participantId]: trouble })}::jsonb`,
            }
          : { trouble },
      )
      .where(
        and(
          eq(s.sessionAttempt.id, call.attemptId),
          eq(s.sessionAttempt.organizationId, call.organizationId),
          call.participantId
            ? undefined
            : sql`${s.sessionAttempt.trouble} - 'since' is distinct from ${JSON.stringify(trouble)}::jsonb - 'since'`,
        ),
      );
    // A spent budget is ours, not the provider's.
    if (failure.cause !== "budget")
      await reportFailure(
        tx,
        {
          organizationId: call.organizationId,
          kind: "model",
          key: call.connection.id,
        },
        failure,
      );
  });

// A complete answer: whatever failed before is over, for this attempt and
// for the connection. Reads first: nearly every call finds nothing to do.
export async function callWorked(db: Database, call: Call): Promise<void> {
  const service: Service = {
    organizationId: call.organizationId,
    kind: "model",
    key: call.connection.id,
  };
  const attempt = and(
    eq(s.sessionAttempt.id, call.attemptId),
    eq(s.sessionAttempt.organizationId, call.organizationId),
  );
  const connection = and(
    eq(s.modelConnection.id, service.key),
    eq(s.modelConnection.organizationId, service.organizationId),
  );
  const [row] = await db
    .select({
      trouble: call.participantId
        ? sql<Wait | null>`${s.sessionAttempt.crewTrouble} -> ${call.participantId}::text`
        : s.sessionAttempt.trouble,
      breaker: s.breaker.key,
      problem: s.modelConnection.problem,
    })
    .from(s.sessionAttempt)
    .leftJoin(s.breaker, where(service))
    .leftJoin(s.modelConnection, connection)
    .where(attempt);
  if (!row?.trouble && !row?.breaker && !row?.problem) return;
  await factoryWrite(db, call.organizationId, async (tx) => {
    if (row.trouble)
      await tx
        .update(s.sessionAttempt)
        .set(
          call.participantId
            ? {
                crewTrouble: sql`${s.sessionAttempt.crewTrouble} - ${call.participantId}::text`,
              }
            : { trouble: null },
        )
        .where(attempt);
    // What the last check found is over as well.
    if (row.problem)
      await tx
        .update(s.modelConnection)
        .set({ problem: null })
        .where(connection);
    if (row.breaker) await closeBreaker(tx, service);
  });
}
