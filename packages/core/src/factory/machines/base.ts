import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";
import * as s from "@lictory/core/db/schema";
import type { Tx } from "@lictory/core/domain/service";
import type { HarnessId } from "@lictory/core/factory/protocol";
import type { CodingTool } from "@lictory/machine-protocol/profiles";
import {
  LEASE_SECONDS,
  PARK_SECONDS,
  type ProtocolErrorKind,
} from "@lictory/machine-protocol/protocol";

// What the server side of a machine shares
// (docs/internals/factory.md#machines).

export type Machine = typeof s.runner.$inferSelect & {
  report: NonNullable<(typeof s.runner.$inferSelect)["report"]>;
};
export type Attempt = typeof s.sessionAttempt.$inferSelect;

// The same program under its two names: a machine's and an agent's.
export const harnessOf = (tool: CodingTool): HarnessId =>
  tool === "claude" ? "claude-code" : tool;
const machineTools = ["claude", "codex", "copilot", "opencode", "pi"] as const;
export const toolOf = (harness: string | null): CodingTool | null =>
  machineTools.find((tool) => harnessOf(tool) === harness) ?? null;

// Refused, in the machine protocol's own kinds.
export class MachineError extends Error {
  constructor(
    readonly kind: ProtocolErrorKind,
    message: string,
    // With `sequence_gap`: the last event Lictory has.
    readonly acked?: number,
  ) {
    super(message);
  }
}
export const invalid = (message: string) =>
  new MachineError("invalid", message);
export const leaseLost = () =>
  new MachineError(
    "lease_lost",
    "This attempt is no longer yours. Stop it and publish nothing.",
  );

const seconds = (raw: string | undefined, fallback: number, least: number) => {
  const value = Number(raw);
  return Number.isInteger(value) && value >= least ? value : fallback;
};
// Shorter in drills, so that a lost machine is noticed within seconds.
export const timing = {
  get lease() {
    return seconds(process.env.MACHINE_LEASE_SECONDS, LEASE_SECONDS, 3);
  },
  get park() {
    return seconds(process.env.MACHINE_PARK_SECONDS, PARK_SECONDS, 1);
  },
  // How long a finished agent stays for a person in its workspace.
  keepOpen: 3600,
};
// From a sixth of a lease (15 seconds), doubled each time, to 5 minutes.
export const backoffMs = (tries: number) =>
  Math.min(
    ((timing.lease * 1000) / 6) * 2 ** Math.max(0, Math.min(tries, 10)),
    timing.lease * 3334,
  );

export const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex");
export const sameHash = (a: string, b: string) =>
  a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
// A field of a log or input, whose JSON may hold anything.
export const words = (value: unknown, otherwise = "") =>
  typeof value === "string" ? value : otherwise;
export const newSecret = (prefix: string) =>
  prefix + randomBytes(32).toString("base64url");

// One row of an organization, or the join to it: an id alone never finds
// another organization's.
export const own = (
  table: { id: PgColumn; organizationId: PgColumn },
  organizationId: string | PgColumn,
  id: string | PgColumn,
) => and(eq(table.organizationId, organizationId), eq(table.id, id));

export const liveStates = ["assigned", "running", "waiting"] as const;
export const isLive = (attempt: Pick<Attempt, "state">) =>
  (liveStates as readonly string[]).includes(attempt.state);
export const live = inArray(s.sessionAttempt.state, [...liveStates]);
export const liveOf = (session: { id: string; organizationId: string }) =>
  and(
    eq(s.sessionAttempt.organizationId, session.organizationId),
    eq(s.sessionAttempt.sessionId, session.id),
    live,
  );

// By the database's clock: leases must not depend on how well the clocks of
// several servers agree.
export const leaseEnd = () =>
  sql`clock_timestamp() + make_interval(secs => ${timing.lease})`;

export async function saveAttempt(
  tx: Tx,
  held: Pick<Attempt, "id" | "organizationId">,
  set: {
    [K in keyof Attempt]?: Attempt[K] | ReturnType<typeof sql>;
  },
) {
  await tx
    .update(s.sessionAttempt)
    .set(set)
    .where(own(s.sessionAttempt, held.organizationId, held.id));
}

// The time limit counts work, not waiting. What it stood still is added to
// the end.
export const clockRuns = {
  deadline: sql`${s.sessionAttempt.deadline} + (clock_timestamp() - coalesce(${s.sessionAttempt.clockStoppedAt}, clock_timestamp()))`,
  clockStoppedAt: null,
};
export const clockStops = {
  clockStoppedAt: sql`coalesce(${s.sessionAttempt.clockStoppedAt}, clock_timestamp())`,
};

// One line for whoever runs Lictory: ids and fixed words, no text of a
// session, no credential.
export const logMachine = (
  event: string,
  facts: Record<string, unknown>,
  level: "info" | "warn" | "error" = "warn",
) => console[level](JSON.stringify({ event: `machine.${event}`, ...facts }));
