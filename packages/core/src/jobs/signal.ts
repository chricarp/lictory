import { sql } from "drizzle-orm";
import type { Tx } from "@lictory/core/domain/service";

// Background work is durable: the rows that describe it (queued AI runs,
// queued notification events, pending notification email, queued data
// exports) commit with the domain change, and this signal, delivered by
// PostgreSQL only on commit, wakes the worker. The worker also polls, so a lost signal only delays work.
export const WORK_CHANNEL = "lictory_work";
export const workKinds = [
  "ai",
  "notification",
  "email",
  "chat",
  "export",
  "factory",
  // Code host webhooks to process and writes to send (code/ingest.ts,
  // code/outbox.ts).
  "code",
  "slack",
  "agent-events",
  // Responsibility trigger events to match and firings to start
  // (factory/responsibilities.ts); queued by database triggers.
  "responsibilities",
  // Hosted agent sessions queued or steered (factory/signals.ts).
  "hosted-agents",
] as const;
export type WorkKind = (typeof workKinds)[number];

export async function signalWork(tx: Tx, kind: WorkKind) {
  await tx.execute(sql`select pg_notify(${WORK_CHANNEL}, ${kind})`);
}
