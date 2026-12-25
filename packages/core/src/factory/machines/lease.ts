import { and, eq, sql } from "drizzle-orm";
import * as s from "@lictory/core/db/schema";
import type { Database, Tx } from "@lictory/core/domain/service";
import {
  hash,
  isLive,
  leaseLost,
  MachineError,
  own,
  sameHash,
  type Attempt,
  type Machine,
} from "@lictory/core/factory/machines/base";
import type { Publish } from "@lictory/core/factory/machines/recovery";
import { writeAndPublish } from "@lictory/core/factory/sessions";
import { lockSession, type SessionRow } from "@lictory/core/factory/store";

export type Lease = { attemptId: string; leaseToken: string };
export type Held = {
  tx: Tx;
  session: SessionRow;
  held: Attempt;
  publish: Publish;
};

// Runs a machine's write with its session and attempt locked, and only while
// its lease holds. `ended` answers a machine that repeats a request whose
// answer it never got.
export function withLease<T>(
  db: Database,
  by: Machine,
  lease: Lease,
  run: (held: Held) => Promise<T>,
  ended?: (held: Attempt) => boolean,
): Promise<T | undefined> {
  const { organizationId } = by;
  return writeAndPublish(db, organizationId, async (tx, publish) => {
    const a = s.sessionAttempt;
    const mine = and(
      own(a, organizationId, lease.attemptId),
      eq(a.runnerId, by.id),
    );
    const [found] = await tx.select().from(a).where(mine);
    if (!found || !sameHash(found.leaseHash, hash(lease.leaseToken)))
      throw leaseLost();
    const session = await lockSession(tx, organizationId, found.sessionId);
    const [held] = await tx.select().from(a).where(mine).for("update");
    if (!session || !held) throw leaseLost();
    if (!isLive(held)) {
      if (ended?.(held)) return undefined;
      throw leaseLost();
    }
    // The database's clock, after both locks. Recovery may not have swept an
    // expired lease yet: then the attempt is still this machine's, and its
    // next heartbeat holds it again.
    const [clock] = await tx.execute<{ holds: boolean }>(
      sql`select ${held.leaseExpiresAt.toISOString()}::timestamptz > clock_timestamp() as holds`,
    );
    if (!clock!.holds)
      throw new MachineError(
        "unavailable",
        "Lictory has not heard from this machine for too long. Send a heartbeat first.",
      );
    return run({ tx, session, held, publish });
  });
}
