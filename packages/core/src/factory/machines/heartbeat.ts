import { isDeepStrictEqual } from "node:util";
import { and, asc, eq, gt, inArray, isNull, lt, or, sql } from "drizzle-orm";
import type { z } from "zod";
import { machine } from "@lictory/core/contracts/state-machines";
import * as s from "@lictory/core/db/schema";
import type { Database, Tx } from "@lictory/core/domain/service";
import {
  hash,
  leaseEnd,
  live,
  MachineError,
  own,
  timing,
  type Machine,
} from "@lictory/core/factory/machines/base";
import { waitingWork } from "@lictory/core/factory/machines/claim";
import { offerUpdate } from "@lictory/core/factory/machines/releases";
import { reconcile } from "@lictory/core/factory/machines/recovery";
import { orderFor, settle } from "@lictory/core/factory/machines/versions";
import { sessionLeasesRenewed } from "@lictory/core/factory/ports";
import { retryableWrite, projectRunner } from "@lictory/core/factory/store";
import { reportSignIns } from "@lictory/core/gateway/sign-ins";
import {
  ONLINE_SECONDS,
  type heartbeatRequest,
  type heartbeatResponse,
  type MachineReport,
} from "@lictory/machine-protocol/protocol";

// Every 15 seconds a machine says what it has and which attempts it works
// on, and learns which of them are still its own.

// At its deadline a machine stops the agent and saves the work. Its lease
// lasts that much longer.
const GRACE = sql`interval '2 minutes'`;
// Browsers hear about a machine when what they show of it changed, and often
// enough to tell that it is there: with the first report of every period.
const period = (at: Date) => Math.floor(at.getTime() / 40_000);

// The columns every runner has, from a machine's own report.
export const columnsOf = (report: MachineReport) => ({
  os: report.os,
  arch: report.arch,
  version: report.version,
  hostname: report.hostname,
  maxSessions: report.slots,
  isolation:
    report.isolation === "container"
      ? ("container" as const)
      : ("host" as const),
});

export async function heartbeat(
  db: Database,
  by: Machine,
  input: z.output<typeof heartbeatRequest>,
): Promise<z.input<typeof heartbeatResponse>> {
  const report = await retryableWrite(db, by.organizationId, async (tx) => {
    const held = new Map<string, string>();
    let yields = new Set<string>();
    const a = s.sessionAttempt;
    const owned = input.attempts.length
      ? and(
          eq(a.organizationId, by.organizationId),
          eq(a.runnerId, by.id),
          live,
          or(
            ...input.attempts.map((x) =>
              and(eq(a.id, x.attemptId), eq(a.leaseHash, hash(x.leaseToken))),
            ),
          ),
        )
      : undefined;
    // A lease write already holds its attempt when it needs the runner
    // (including foreign-key checks). Lock in that same order here.
    const locked = owned
      ? await tx
          .select({ id: a.id })
          .from(a)
          .where(owned)
          .orderBy(asc(a.sessionId))
          .for("update")
      : [];
    const mine = and(
      own(s.runner, by.organizationId, by.id),
      isNull(s.runner.revokedAt),
    );
    const [before] = (await tx
      .select()
      .from(s.runner)
      .where(mine)
      // A lease writer can need FOR KEY SHARE here for its foreign key.
      // Serialize reports without blocking that check.
      .for("no key update")) as Machine[];
    if (!before)
      throw new MachineError("unauthorized", "This machine was removed.");
    const [row] = (await tx
      .update(s.runner)
      .set({
        ...columnsOf(input.machine),
        ...(await settle(tx, { ...before, report: input.machine })),
        refusing: input.refusing ?? false,
        lastError: input.lastError?.message ?? null,
        lastErrorAt: input.lastError ? new Date(input.lastError.at) : null,
        lastSeenAt: sql`now()`,
      })
      .where(mine)
      .returning()) as Machine[];
    // An attempt is this machine's until somebody declared it lost, however
    // long Lictory or the machine was away. The leases of a machine taken out
    // of service were ended on purpose.
    if (locked.length && machine.allows(row!.state, "quarantine")) {
      const rows = await tx
        .update(a)
        .set({ leaseExpiresAt: leaseEnd() })
        .where(
          and(
            eq(a.organizationId, by.organizationId),
            inArray(
              a.id,
              locked.map((row) => row.id),
            ),
            sql`(${a.clockStoppedAt} is not null or ${a.deadline} > clock_timestamp() - ${GRACE})`,
          ),
        )
        .returning({ id: a.id, sessionId: a.sessionId, state: a.state });
      for (const { id, sessionId } of rows) held.set(id, sessionId);
      const waiting = rows
        .filter((r) => r.state === "waiting")
        .map((r) => r.id);
      if (waiting.length)
        yields = await yielding(tx, by.organizationId, waiting);
    }
    const signedOut = input.signIns
      ? await reportSignIns(tx, row!, input.signIns)
      : [];
    const shown = (m: Machine) => [
      m.refusing,
      m.lastError,
      m.agents,
      m.harnesses,
      m.report.agents,
      columnsOf(m.report),
      m.report.engineVersion,
    ];
    if (
      !before.lastSeenAt ||
      period(before.lastSeenAt) !== period(row!.lastSeenAt!) ||
      !isDeepStrictEqual(shown(before), shown(row!))
    )
      await projectRunner(tx, row!);
    return {
      held,
      yields,
      acceptsWork: machine.allows(row!.state, "drain"),
      leaseSeconds: timing.lease,
      agents: await orderFor(tx, row!),
      update: await offerUpdate(tx, row!),
      ...(signedOut.length && { signedOut }),
    };
  });
  const { held, yields, ...answer } = report;
  const again = await reconcile(db, by, input.attempts, new Set(held.keys()));
  // After the commit: the claims these sessions work under stay held.
  await sessionLeasesRenewed(by.organizationId, [
    ...held.values(),
    ...again.map((x) => x.sessionId),
  ]);
  const holds = new Set([...held.keys(), ...again.map((x) => x.attemptId)]);
  return {
    ...answer,
    attempts: input.attempts.map(({ attemptId }) => ({
      attemptId,
      held: holds.has(attemptId),
      ...(yields.has(attemptId) && { park: true }),
    })),
  };
}

// Which waiting attempts give their place away: one for each queued session
// that can then start, and of all machines those that wait longest. A person
// gets a moment to answer an agent that is still there.
async function yielding(tx: Tx, organizationId: string, mine: string[]) {
  const a = s.sessionAttempt;
  const yields = new Set<string>();
  const waits = await tx
    .select({ id: a.id, runnerId: a.runnerId, plans: a.plans })
    .from(a)
    .innerJoin(s.runner, own(s.runner, organizationId, a.runnerId))
    .where(
      and(
        eq(a.organizationId, organizationId),
        eq(a.state, "waiting"),
        lt(
          a.clockStoppedAt,
          sql`now() - make_interval(secs => ${timing.lease / 3})`,
        ),
        gt(
          s.runner.lastSeenAt,
          sql`now() - make_interval(secs => ${ONLINE_SECONDS})`,
        ),
      ),
    )
    .orderBy(asc(a.clockStoppedAt), asc(a.id));
  if (!waits.some((w) => mine.includes(w.id))) return yields;
  const queue = await waitingWork(tx, organizationId);
  if (!queue.length) return yields;
  const machines = (
    await tx
      .select({
        id: s.runner.id,
        ownerId: s.runner.ownerId,
        state: s.runner.state,
        harnesses: s.runner.harnesses,
        slots: s.runner.maxSessions,
        busy: sql<number>`(select count(*)::int from ${a} b where b.organization_id = ${organizationId}
          and b.runner_id = ${s.runner.id} and b.state in ('assigned', 'running', 'waiting'))`,
      })
      .from(s.runner)
      .where(
        and(
          eq(s.runner.organizationId, organizationId),
          eq(s.runner.protocol, 2),
          isNull(s.runner.revokedAt),
          eq(s.runner.refusing, false),
          gt(
            s.runner.lastSeenAt,
            sql`now() - make_interval(secs => ${ONLINE_SECONDS})`,
          ),
        ),
      )
  )
    .filter((m) => machine.allows(m.state, "drain"))
    .map((m) => ({ ...m, room: m.slots - m.busy }));
  for (const next of queue) {
    const able = machines.filter(
      (m) =>
        m.harnesses.some((h) => h.id === next.harness) &&
        (!m.ownerId || m.ownerId === next.ownerId) &&
        (!next.requestedRunnerId || next.requestedRunnerId === m.id),
    );
    // It waits for a plan that serves one attempt at a time.
    const plan = next.waitingFor?.connectionId;
    const free = plan ? undefined : able.find((m) => m.room > 0);
    if (free) {
      free.room--;
      continue;
    }
    const at = waits.findIndex(
      (w) =>
        able.some((m) => m.id === w.runnerId) &&
        (!plan || w.plans.includes(plan)),
    );
    if (at >= 0) yields.add(waits.splice(at, 1)[0]!.id);
  }
  return yields;
}
