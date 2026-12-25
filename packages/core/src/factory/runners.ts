import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { and, eq, gt, inArray, isNull, sql } from "drizzle-orm";
import type { z } from "zod";
import { organization } from "@lictory/core/db/auth-schema";
import * as s from "@lictory/core/db/schema";
import { recordAuditEvent } from "@lictory/core/domain/audit";
import { DomainError, partOffError } from "@lictory/core/domain/errors";
import {
  authorize,
  isAdmin,
  type Database,
  type Tx,
} from "@lictory/core/domain/service";
import { isFleet, runnerEntity } from "@lictory/core/factory/entities";
import {
  LEASE_SECONDS,
  REGISTRATION_TOKEN_PREFIX,
  harnessIds,
  RUNNER_CREDENTIAL_PREFIX,
  type heartbeatRequest,
  type registerRequest,
} from "@lictory/core/factory/protocol";
import { sessionLeasesRenewed } from "@lictory/core/factory/ports";
import { factoryWrite, projectRunner } from "@lictory/core/factory/store";
import {
  HOSTED_RUNNER_NAME,
  hostedConfig,
} from "@lictory/core/factory/hosted/config";

// Runners: machines that execute agent sessions
// (docs/internals/factory.md#runners). A registration token is created by a
// person in the browser and exchanged once, within an hour, for a runner
// credential. Only SHA-256 hashes of both are stored.

export type RunnerRow = typeof s.runner.$inferSelect;

const REGISTRATION_MS = 60 * 60_000;
const hash = (secret: string) =>
  createHash("sha256").update(secret).digest("hex");
const secretFor = (prefix: string) =>
  prefix + randomBytes(32).toString("base64url");

const runnerTarget = (row: RunnerRow) => ({
  type: "runner",
  id: row.id,
  label: row.name,
});

// An organization administrator creates a token for an organization runner;
// any member for a personal runner that only runs their own agents.
export async function createRunnerRegistration(
  db: Database,
  userId: string,
  organizationId: string,
  input: { personal: boolean },
  now = new Date(),
) {
  return factoryWrite(db, organizationId, async (tx) => {
    const membership = await authorize(tx, userId, organizationId);
    if (!input.personal && !isAdmin(membership))
      throw new DomainError(
        "forbidden",
        "Only an organization administrator can connect an organization machine. Connect a personal machine to run your own agents.",
      );
    const token = secretFor(REGISTRATION_TOKEN_PREFIX);
    const [row] = await tx
      .insert(s.runnerRegistration)
      .values({
        id: crypto.randomUUID(),
        organizationId,
        ownerId: input.personal ? userId : null,
        tokenHash: hash(token),
        prefix: token.slice(0, REGISTRATION_TOKEN_PREFIX.length + 6),
        createdById: userId,
        createdAt: now,
        expiresAt: new Date(now.getTime() + REGISTRATION_MS),
      })
      .returning();
    await recordAuditEvent(tx, {
      organizationId,
      actor: { id: userId },
      action: "runner.registration_created",
      target: { type: "runner_registration", id: row!.id, label: row!.prefix },
      detail: {
        personal: input.personal,
        expiresAt: row!.expiresAt.toISOString(),
      },
    });
    return {
      id: row!.id,
      token,
      personal: input.personal,
      expiresAt: row!.expiresAt.toISOString(),
    };
  });
}

// Whoever presents the token holds it, so saying which of these applies
// reveals nothing they could not try; it tells them whether to retype or
// create a new token.
const refusals = {
  unknown:
    "This server issued no such registration token. Check that you copied all of it, or create a new one in Factory → Machines.",
  expired:
    "This registration token expired. Create a new one in Factory → Machines.",
  used: "This registration token was already used to connect a machine. Create a new one in Factory → Machines.",
  creator:
    "The person who created this registration token can no longer connect this machine. Create a new one in Factory → Machines.",
};
const refused = (why: keyof typeof refusals) =>
  new DomainError("forbidden", refusals[why], undefined, "revoked");

async function registrationOf(db: Database, token: string) {
  if (!token.startsWith(REGISTRATION_TOKEN_PREFIX) || token.length > 200)
    throw refused("unknown");
  const digest = hash(token);
  const [registration] = await db
    .select()
    .from(s.runnerRegistration)
    .where(eq(s.runnerRegistration.tokenHash, digest));
  if (
    !registration ||
    !timingSafeEqual(Buffer.from(registration.tokenHash), Buffer.from(digest))
  )
    throw refused("unknown");
  return registration;
}

const refusal = (
  registration: typeof s.runnerRegistration.$inferSelect,
  now: Date,
) =>
  refused(
    !registration.usedAt && registration.expiresAt <= now ? "expired" : "used",
  );

// The person who created the token must still be a member (and an
// administrator, for an organization runner).
async function requireCreator(
  tx: Database | Tx,
  registration: typeof s.runnerRegistration.$inferSelect,
) {
  const { createdById, organizationId, ownerId } = registration;
  const membership = await authorize(tx, createdById, organizationId).catch(
    () => null,
  );
  if (!membership || (!ownerId && !isAdmin(membership)))
    throw refused("creator");
  if (!membership.parts.factory) throw partOffError("factory");
}

const organizationName = async (tx: Database | Tx, organizationId: string) =>
  (
    await tx
      .select({ name: organization.name })
      .from(organization)
      .where(eq(organization.id, organizationId))
  )[0]!.name;

// Whose token it is. It stays good for one registration.
export async function describeRegistration(
  db: Database,
  token: string,
  now = new Date(),
) {
  const registration = await registrationOf(db, token);
  if (registration.usedAt || registration.expiresAt <= now)
    throw refusal(registration, now);
  await requireCreator(db, registration);
  const { organizationId } = registration;
  return {
    organizationId,
    organizationName: await organizationName(db, organizationId),
    personal: registration.ownerId !== null,
  };
}

// Exchanges a registration token for a runner credential, once.
export async function registerRunner(
  db: Database,
  request: z.infer<typeof registerRequest>,
  now = new Date(),
) {
  const registration = await registrationOf(db, request.token);
  return factoryWrite(db, registration.organizationId, async (tx) => {
    // Single use under concurrency: only one exchange claims the token.
    const [claimed] = await tx
      .update(s.runnerRegistration)
      .set({ usedAt: now })
      .where(
        and(
          eq(s.runnerRegistration.id, registration.id),
          isNull(s.runnerRegistration.usedAt),
          gt(s.runnerRegistration.expiresAt, now),
        ),
      )
      .returning();
    if (!claimed) throw refusal(registration, now);
    await requireCreator(tx, claimed);
    const credential = secretFor(RUNNER_CREDENTIAL_PREFIX);
    const [row] = await tx
      .insert(s.runner)
      .values({
        id: crypto.randomUUID(),
        organizationId: claimed.organizationId,
        ownerId: claimed.ownerId,
        name: request.name,
        credentialHash: hash(credential),
        credentialPrefix: credential.slice(
          0,
          RUNNER_CREDENTIAL_PREFIX.length + 6,
        ),
        os: request.os,
        arch: request.arch,
        version: request.version,
        hostname: request.hostname ?? "",
        harnesses: request.harnesses,
        labels: request.labels ?? [],
        maxSessions: request.maxSessions,
        isolation: request.isolation,
        lastSeenAt: now,
        createdById: claimed.createdById,
        registeredAt: now,
      })
      .returning();
    await tx
      .update(s.runnerRegistration)
      .set({ runnerId: row!.id })
      .where(eq(s.runnerRegistration.id, claimed.id));
    await projectRunner(tx, row!);
    await recordAuditEvent(tx, {
      organizationId: claimed.organizationId,
      actor: { id: claimed.createdById },
      action: "runner.registered",
      target: runnerTarget(row!),
      detail: {
        personal: Boolean(row!.ownerId),
        os: row!.os,
        arch: row!.arch,
        isolation: row!.isolation,
        prefix: row!.credentialPrefix,
      },
    });
    return {
      runnerId: row!.id,
      organizationId: row!.organizationId,
      organizationName: await organizationName(tx, row!.organizationId),
      name: row!.name,
      personal: Boolean(row!.ownerId),
      credential,
    };
  });
}

// The runner a credential belongs to, while it is not revoked. A personal
// runner stops working when its owner leaves the organization.
export async function authenticateRunner(db: Database, secret: string) {
  if (!secret.startsWith(RUNNER_CREDENTIAL_PREFIX) || secret.length > 200)
    return null;
  const digest = hash(secret);
  const [row] = await db
    .select()
    .from(s.runner)
    .where(eq(s.runner.credentialHash, digest));
  if (
    !row?.credentialHash ||
    row.hosted ||
    row.revokedAt ||
    !timingSafeEqual(Buffer.from(row.credentialHash), Buffer.from(digest))
  )
    return null;
  if (row.ownerId) {
    const membership = await authorize(
      db,
      row.ownerId,
      row.organizationId,
    ).catch(() => null);
    if (!membership) return null;
  }
  return row;
}

// The projection records heartbeats at most this often; readers treat a
// runner as online for a while longer (entities.ts, `runnerOnline`).
const PROJECT_HEARTBEAT_MS = 45_000;
const activeStatuses = ["assigned", "running", "waiting"] as const;

export async function heartbeat(
  db: Database,
  runner: RunnerRow,
  report: z.infer<typeof heartbeatRequest>,
  now = new Date(),
) {
  // Once a fleet has taken work, its rules still govern that work. A
  // heartbeat from an older client cannot turn it into a plain machine.
  if (isFleet(runner) && !report.fleet)
    throw new DomainError(
      "validation",
      "Every heartbeat from this machine must list the agents it offers. Update its lictory-runner.",
    );
  // An older runner sends no lastError: what it reported before stays.
  const lastError =
    report.lastError === undefined
      ? { message: runner.lastError, at: runner.lastErrorAt }
      : {
          message: report.lastError?.message.slice(0, 500) ?? null,
          at: report.lastError ? new Date(report.lastError.at) : null,
        };
  const changed =
    runner.lastError !== lastError.message ||
    runner.lastErrorAt?.getTime() !== lastError.at?.getTime() ||
    runner.os !== report.os ||
    runner.arch !== report.arch ||
    runner.version !== report.version ||
    runner.hostname !== (report.hostname ?? runner.hostname) ||
    runner.maxSessions !== report.maxSessions ||
    runner.isolation !== report.isolation ||
    JSON.stringify(runner.harnesses) !== JSON.stringify(report.harnesses) ||
    !isDeepStrictEqual(runner.fleet, report.fleet ?? null) ||
    (report.labels !== undefined &&
      JSON.stringify(runner.labels) !== JSON.stringify(report.labels));
  const stale =
    !runner.lastSeenAt ||
    now.getTime() - runner.lastSeenAt.getTime() > PROJECT_HEARTBEAT_MS;
  // An idle runner reporting nothing new: no row changes and no lease to
  // renew, so no transaction (one every 15 seconds per idle runner).
  if (!changed && !stale && !report.sessions.length)
    return { serverTime: now.toISOString(), leases: [] };
  const result = await factoryWrite(db, runner.organizationId, async (tx) => {
    if (changed || stale) {
      const [row] = await tx
        .update(s.runner)
        .set({
          os: report.os,
          arch: report.arch,
          version: report.version,
          hostname: report.hostname ?? runner.hostname,
          harnesses: report.harnesses,
          labels: report.labels ?? runner.labels,
          maxSessions: report.maxSessions,
          isolation: report.isolation,
          fleet: report.fleet,
          lastError: lastError.message,
          lastErrorAt: lastError.at,
          lastSeenAt: now,
        })
        .where(
          and(
            eq(s.runner.organizationId, runner.organizationId),
            eq(s.runner.id, runner.id),
            isNull(s.runner.revokedAt),
          ),
        )
        .returning();
      if (row) await projectRunner(tx, row);
    }
    const leases = await renewLeases(tx, runner, report.sessions, now);
    return { serverTime: now.toISOString(), leases };
  });
  // After commit: the claims these sessions work under stay held.
  await sessionLeasesRenewed(
    runner.organizationId,
    result.leases.filter((l) => l.held).map((l) => l.sessionId),
  );
  return result;
}

// Renews the leases a runner still holds and tells it which it lost.
async function renewLeases(
  tx: Tx,
  runner: RunnerRow,
  sessions: { sessionId: string; leaseToken: string }[],
  now: Date,
) {
  if (!sessions.length) return [];
  const expires = new Date(now.getTime() + LEASE_SECONDS * 1000);
  const rows = await tx
    .select({
      id: s.agentSession.id,
      status: s.agentSession.status,
      leaseToken: s.agentSession.leaseToken,
      runnerId: s.agentSession.runnerId,
    })
    .from(s.agentSession)
    .where(
      and(
        eq(s.agentSession.organizationId, runner.organizationId),
        inArray(
          s.agentSession.id,
          sessions.map((x) => x.sessionId),
        ),
      ),
    );
  const held = sessions.filter((x) => {
    const row = rows.find((r) => r.id === x.sessionId);
    return (
      row?.runnerId === runner.id &&
      row.leaseToken === x.leaseToken &&
      (activeStatuses as readonly string[]).includes(row.status)
    );
  });
  if (held.length)
    await tx
      .update(s.agentSession)
      .set({ leaseExpiresAt: expires })
      .where(
        and(
          inArray(
            s.agentSession.id,
            held.map((x) => x.sessionId),
          ),
          eq(s.agentSession.runnerId, runner.id),
          inArray(s.agentSession.status, [...activeStatuses]),
        ),
      );
  return sessions.map((x) => {
    const row = rows.find((r) => r.id === x.sessionId);
    const isHeld = held.includes(x);
    return {
      sessionId: x.sessionId,
      held: isHeld,
      status: row?.status ?? null,
      leaseExpiresAt: isHeld ? expires.toISOString() : null,
    };
  });
}

// Revokes a runner's credential at once. Sessions it holds lose their lease
// and return to the queue (or fail after their attempts).
export async function revokeRunner(
  db: Database,
  userId: string,
  organizationId: string,
  runnerId: string,
  now = new Date(),
) {
  return factoryWrite(db, organizationId, async (tx) => {
    const membership = await authorize(tx, userId, organizationId);
    const [current] = await tx
      .select()
      .from(s.runner)
      .where(
        and(
          eq(s.runner.organizationId, organizationId),
          eq(s.runner.id, runnerId),
        ),
      )
      .for("update");
    if (!current)
      throw new DomainError("not_found", "This machine does not exist.");
    if (current.hosted)
      throw new DomainError(
        "validation",
        `${current.name} is Lictory itself: it runs hosted agents and cannot be revoked. Archive a hosted agent to stop it.`,
      );
    const allowed = current.ownerId
      ? current.ownerId === userId || isAdmin(membership)
      : isAdmin(membership);
    if (!allowed)
      throw new DomainError(
        "forbidden",
        current.ownerId
          ? "Only the machine's owner or an organization administrator can revoke it."
          : "Only an organization administrator can revoke an organization machine.",
      );
    return runnerEntity(await endRunner(tx, current, userId, now));
  });
}

// A fleet that disconnects ends its own runner: it says so with the
// credential that dies with it.
export const revokeSelf = (db: Database, runner: RunnerRow, now = new Date()) =>
  factoryWrite(db, runner.organizationId, async (tx) => {
    const [current] = await tx
      .select()
      .from(s.runner)
      .where(
        and(
          eq(s.runner.organizationId, runner.organizationId),
          eq(s.runner.id, runner.id),
        ),
      )
      .for("update");
    if (current) await endRunner(tx, current, null, now);
  });

async function endRunner(
  tx: Tx,
  current: RunnerRow,
  // Null: the runner itself.
  byId: string | null,
  now: Date,
) {
  if (current.revokedAt) return current;
  const { organizationId, id } = current;
  const [row] = await tx
    .update(s.runner)
    .set({ revokedAt: now, revokedById: byId })
    .where(
      and(eq(s.runner.organizationId, organizationId), eq(s.runner.id, id)),
    )
    .returning();
  // Leases end now; recovery requeues the sessions.
  await tx
    .update(s.agentSession)
    .set({ leaseExpiresAt: now })
    .where(
      and(
        eq(s.agentSession.organizationId, organizationId),
        eq(s.agentSession.runnerId, id),
        inArray(s.agentSession.status, [...activeStatuses]),
      ),
    );
  await projectRunner(tx, row!);
  await recordAuditEvent(tx, {
    organizationId,
    actor: byId ? { id: byId } : null,
    action: "runner.revoked",
    target: runnerTarget(row!),
    detail: {
      personal: Boolean(row!.ownerId),
      prefix: row!.credentialPrefix,
      ...(!byId && { disconnected: true }),
    },
  });
  return row!;
}

export async function listRunners(
  db: Database,
  userId: string,
  organizationId: string,
) {
  await authorize(db, userId, organizationId);
  const rows = await db
    .select()
    .from(s.runner)
    .where(
      and(
        eq(s.runner.organizationId, organizationId),
        isNull(s.runner.revokedAt),
      ),
    )
    .orderBy(s.runner.name);
  return rows.map(runnerEntity);
}

// The organization's hosted runner (docs/internals/factory.md#hosted-sessions):
// Lictory's own worker, which runs hosted agents' sessions in-process
// through the same claim, lease and event functions a runner calls. Created
// the first time it is needed; its capacity follows the configured limit.
export async function ensureHostedRunnerIn(tx: Tx, organizationId: string) {
  const capacity = hostedConfig().perOrganization;
  const [inserted] = await tx
    .insert(s.runner)
    .values({
      id: crypto.randomUUID(),
      organizationId,
      name: HOSTED_RUNNER_NAME,
      hosted: true,
      credentialHash: null,
      credentialPrefix: "",
      maxSessions: capacity,
      createdById: null,
    })
    .onConflictDoNothing({
      target: s.runner.organizationId,
      where: sql`${s.runner.hosted}`,
    })
    .returning();
  let row = inserted;
  if (!row) {
    [row] = await tx
      .select()
      .from(s.runner)
      .where(
        and(
          eq(s.runner.organizationId, organizationId),
          eq(s.runner.hosted, true),
        ),
      );
    if (row!.maxSessions === capacity) return row!;
    [row] = await tx
      .update(s.runner)
      .set({ maxSessions: capacity })
      .where(eq(s.runner.id, row!.id))
      .returning();
  }
  await projectRunner(tx, row!);
  return row!;
}

export async function ensureHostedRunner(db: Database, organizationId: string) {
  const [row] = await db
    .select()
    .from(s.runner)
    .where(
      and(
        eq(s.runner.organizationId, organizationId),
        eq(s.runner.hosted, true),
      ),
    );
  if (row?.maxSessions === hostedConfig().perOrganization) return row;
  return factoryWrite(db, organizationId, (tx) =>
    ensureHostedRunnerIn(tx, organizationId),
  );
}

// Which agents (the query's `agent` table, as `as`) a machine runs: those of a harness it
// reports, or, for a fleet, those that point at one of its own. A fleet also
// answers for an agent no fleet offers any more, so its sessions say so.
export function runs(runner: RunnerRow, as: "a" | "agent") {
  const id = sql.raw(`"${as}"."fleet_agent_id"`);
  if (!isFleet(runner)) {
    const known = harnessIds.filter((id) =>
      runner.harnesses.some((h) => h.id === id),
    );
    return sql`(${id} is null and ${sql.raw(`"${as}"."harness"`)} = any(${sql.param(known)}::text[]))`;
  }
  const offered = runner.fleet.agents.map((x) => x.id);
  return sql`(${id} = any(${sql.param(offered)}::text[]) or (
    ${id} is not null and not exists (
      select 1 from runner other
       where other.organization_id = ${runner.organizationId} and other.revoked_at is null
         and other.fleet->'agents' @> jsonb_build_array(jsonb_build_object('id', ${id})))))`;
}

// A harness agent cannot run on a fleet, even when it reports harnesses.
export function requireMachine(runner: Pick<RunnerRow, "fleet">) {
  if (isFleet(runner))
    throw new DomainError(
      "validation",
      "Choose a single machine for this harness or choose an agent its machines offer instead.",
    );
}

// What an idle claim long-poll asks between claims, in one statement:
// whether `claimSession` could do anything for this runner now, and if not,
// in how many milliseconds something becomes due by the clock alone (a
// lease of the organization expires, a session reaches its work limit).
// Queued sessions arrive with a Factory signal, so between signals and due
// times the poll only waits. Conservative: it answers yes whenever
// `claimSession` might claim, recover or stop something (a full runner or
// an agent at its limit still answers yes; the claim then finds nothing).
export async function claimProbe(db: Database, runner: RunnerRow) {
  const [row] = await db.execute<{ queued: boolean; due: number | null }>(
    sql`select
      exists (
        select 1 from ${s.agentSession} q
          join ${s.agent} a on a.id = q.agent_id
         where q.organization_id = ${runner.organizationId}
           and q.status = 'queued'
           and a.archived_at is null
           and (q.requested_runner_id is null or q.requested_runner_id = ${runner.id})
           and (${runner.ownerId}::text is null or a.owner_id = ${runner.ownerId})
           and (case when ${runner.hosted} then a.kind = 'hosted'
                     else a.kind = 'runner' and ${runs(runner, "a")} end)
      ) as queued,
      extract(epoch from least(
        (select min(l.lease_expires_at) from ${s.agentSession} l
          where l.organization_id = ${runner.organizationId}
            and l.status in ('assigned', 'running', 'waiting')),
        (select min(coalesce(w.working_since, w.updated_at)
                    + make_interval(secs => a.max_work_minutes * 60 - w.worked_seconds))
           from ${s.agentSession} w join ${s.agent} a on a.id = w.agent_id
          where w.organization_id = ${runner.organizationId}
            and w.status in ('assigned', 'running') and w.waiting_for is null
            and a.kind = 'runner' and a.fleet_agent_id is null)
      ) - now()) * 1000 as due`,
  );
  return {
    queued: Boolean(row?.queued),
    // Null: nothing becomes due by the clock.
    dueMs: row?.due === null || row?.due === undefined ? null : Number(row.due),
  };
}
