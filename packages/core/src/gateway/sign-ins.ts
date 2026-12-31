import { isDeepStrictEqual } from "node:util";
import { and, asc, eq, inArray, isNull, ne, or, sql } from "drizzle-orm";
import * as s from "@lictory/core/db/schema";
import { recordAuditEvent } from "@lictory/core/domain/audit";
import type { Database, Tx } from "@lictory/core/domain/service";
import { signalFactory } from "@lictory/core/factory/signals";
import type { Wait } from "@lictory/machine-protocol/causes";
import type { CodingTool } from "@lictory/machine-protocol/profiles";
import type { SignInReport } from "@lictory/machine-protocol/sign-ins";
import { tr } from "@lictory/core/i18n/text";

// Where plans are signed in. A login is made by the vendor's own program on
// a machine and stays there. Lictory keeps what the machine says came of it.

type Runner = Pick<
  typeof s.runner.$inferSelect,
  "id" | "organizationId" | "name" | "ownerId" | "report"
>;
type Row = typeof s.machineSignIn.$inferSelect;

const livePlans = (organizationId: string) =>
  and(
    eq(s.modelConnection.organizationId, organizationId),
    eq(s.modelConnection.provider, "plan"),
    isNull(s.modelConnection.removedAt),
  );
const signInsOf = (
  organizationId: string,
  connectionId: string,
  runnerId?: string,
) =>
  and(
    eq(s.machineSignIn.organizationId, organizationId),
    eq(s.machineSignIn.connectionId, connectionId),
    runnerId ? eq(s.machineSignIn.runnerId, runnerId) : undefined,
  );

// The sign-in of a plan on one machine, for one attempt at a time.
export async function takeSignIn(
  tx: Tx,
  input: {
    organizationId: string;
    runnerId: string;
    attemptId: string;
    connection: { id: string; name: string };
  },
): Promise<{ serial: string } | { wait: Wait }> {
  const { organizationId, runnerId, attemptId, connection } = input;
  // The lock keeps two claims from finding it free.
  const [row] = await tx
    .select()
    .from(s.machineSignIn)
    .where(signInsOf(organizationId, connection.id, runnerId))
    .for("update");
  const wait = (on: Wait["on"], text: string) => ({
    wait: { on, text, connectionId: connection.id },
  });
  if (!row || row.leaving)
    return wait(
      "sign_in",
      tr("Nobody is signed in to {connection} on this machine.", {
        connection: connection.name,
      }),
    );
  if (row.state === "checking")
    return wait(
      "sign_in",
      row.problem ??
        tr("The machine is checking the sign-in to {connection}.", {
          connection: connection.name,
        }),
    );
  if (row.state === "ended" || (row.until && row.until <= new Date()))
    return wait(
      "sign_in",
      tr("The sign-in to {connection} ended. Sign in again.", {
        connection: connection.name,
      }),
    );
  const [busy] = await tx
    .select({ id: s.sessionAttempt.id })
    .from(s.sessionAttempt)
    .where(
      and(
        eq(s.sessionAttempt.organizationId, organizationId),
        eq(s.sessionAttempt.runnerId, runnerId),
        ne(s.sessionAttempt.id, attemptId),
        inArray(s.sessionAttempt.state, ["assigned", "running", "waiting"]),
        sql`${connection.id} = any(${s.sessionAttempt.plans})`,
      ),
    )
    .limit(1);
  if (busy)
    return wait(
      "slot",
      tr(
        "Another session uses {connection} on this machine. A plan does one at a time.",
        { connection: connection.name },
      ),
    );
  await tx
    .update(s.sessionAttempt)
    .set({
      plans: sql`array_append(array_remove(${s.sessionAttempt.plans},${connection.id}), ${connection.id})`,
    })
    .where(
      and(
        eq(s.sessionAttempt.id, attemptId),
        eq(s.sessionAttempt.organizationId, organizationId),
      ),
    );
  return { serial: row.serial };
}

// Takes over what a machine says about its sign-ins, and returns the serials
// of those it has to forget. A machine never adds one to a connection that is
// gone or another organization's.
export async function reportSignIns(
  tx: Tx,
  runner: Runner,
  reports: readonly SignInReport[],
): Promise<string[]> {
  const { organizationId } = runner;
  const before = await tx
    .select()
    .from(s.machineSignIn)
    .where(
      and(
        eq(s.machineSignIn.organizationId, organizationId),
        eq(s.machineSignIn.runnerId, runner.id),
      ),
    );
  if (!before.length && !reports.length) return [];
  const known = new Map(
    reports.length
      ? (
          await tx
            .select({ id: s.modelConnection.id, name: s.modelConnection.name })
            .from(s.modelConnection)
            .where(
              and(
                livePlans(organizationId),
                runner.ownerId
                  ? or(
                      isNull(s.modelConnection.ownerId),
                      eq(s.modelConnection.ownerId, runner.ownerId),
                    )
                  : undefined,
                inArray(
                  s.modelConnection.id,
                  reports.map((r) => r.connectionId),
                ),
              ),
            )
        ).map((r) => [r.id, r.name])
      : [],
  );
  const forget: string[] = [];
  let changed = false;
  const now = new Map(reports.map((r) => [r.connectionId, r]));
  for (const report of now.values()) {
    const { connectionId, serial } = report;
    const row = before.find((b) => b.connectionId === connectionId);
    const same = row?.serial === serial;
    if (!known.has(connectionId) || (same && row.leaving)) {
      forget.push(serial);
      continue;
    }
    // The vendor refused it in a session, and the machine may not know yet.
    if (same && row.state === "ended" && report.state !== "ended") continue;
    const next = {
      serial,
      state: report.state,
      account: report.account,
      until: report.until ? new Date(report.until) : null,
      problem: report.problem,
      checkedAt: report.checkedAt ? new Date(report.checkedAt) : null,
      limits: report.limits ?? null,
      leaving: false,
    };
    if (
      same &&
      Object.entries(next).every(([key, value]) =>
        isDeepStrictEqual(row[key as keyof Row], value),
      )
    )
      continue;
    await tx
      .insert(s.machineSignIn)
      .values({ organizationId, connectionId, runnerId: runner.id, ...next })
      .onConflictDoUpdate({
        target: [s.machineSignIn.connectionId, s.machineSignIn.runnerId],
        set: next,
      });
    changed ||= !same || row.state !== next.state;
    if (!same)
      await recordAuditEvent(tx, {
        organizationId,
        actor: null,
        action: "model_connection.signed_in",
        target: {
          type: "model_connection",
          id: connectionId,
          label: known.get(connectionId),
        },
        detail: { machine: runner.name },
      });
  }
  const gone = before.filter((b) => !now.has(b.connectionId));
  for (const { connectionId } of gone)
    await tx
      .delete(s.machineSignIn)
      .where(signInsOf(organizationId, connectionId, runner.id));
  // Sessions that waited for a sign-in look again.
  if (changed || gone.length) await signalFactory(tx, { organizationId });
  return forget;
}

// Its vendor refused it in a session. Only a person can sign in again.
export const endSignIn = (
  tx: Tx,
  organizationId: string,
  runnerId: string,
  connectionId: string,
  problem: string,
) =>
  tx
    .update(s.machineSignIn)
    .set({
      state: "ended",
      problem: problem.slice(0, 300),
      checkedAt: new Date(),
    })
    .where(
      and(
        signInsOf(organizationId, connectionId, runnerId),
        ne(s.machineSignIn.state, "ended"),
      ),
    );

// The plans somebody at the machine itself can sign in to.
export async function plansFor(
  db: Database | Tx,
  runner: Runner,
): Promise<{ id: string; name: string; tool: CodingTool }[]> {
  const rows = await db
    .select({
      id: s.modelConnection.id,
      name: s.modelConnection.name,
      tool: s.modelConnection.codingTool,
    })
    .from(s.modelConnection)
    .where(
      and(
        livePlans(runner.organizationId),
        eq(s.modelConnection.enabled, true),
        or(
          isNull(s.modelConnection.ownerId),
          runner.ownerId
            ? eq(s.modelConnection.ownerId, runner.ownerId)
            : undefined,
        ),
        inArray(
          s.modelConnection.codingTool,
          runner.report?.harnesses.map((h) => h.id) ?? [],
        ),
      ),
    )
    .orderBy(asc(s.modelConnection.name));
  return rows.map((row) => ({ ...row, tool: row.tool! }));
}

// Ends a plan's sign-in on one machine, or on all. A machine forgets it as
// soon as it hears of it. Returns how many there were.
export async function signOut(
  tx: Tx,
  organizationId: string,
  connectionId: string,
  runnerId?: string,
) {
  const left = await tx
    .update(s.machineSignIn)
    .set({ leaving: true })
    .where(
      and(
        signInsOf(organizationId, connectionId, runnerId),
        eq(s.machineSignIn.leaving, false),
      ),
    )
    .returning({ runnerId: s.machineSignIn.runnerId });
  if (left.length) await signalFactory(tx, { organizationId });
  return left.length;
}
