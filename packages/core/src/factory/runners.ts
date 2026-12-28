import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { and, asc, eq, gt, inArray, isNull, sql } from "drizzle-orm";
import { organization } from "@lictory/core/db/auth-schema";
import * as s from "@lictory/core/db/schema";
import { sessionHarness } from "@lictory/core/factory/chosen-model";
import { recordAuditEvent } from "@lictory/core/domain/audit";
import { DomainError, partOffError } from "@lictory/core/domain/errors";
import {
  authorize,
  isAdmin,
  lock,
  type Database,
  type Tx,
} from "@lictory/core/domain/service";
import { runnerEntity } from "@lictory/core/factory/entities";
import {
  LEASE_SECONDS,
  REGISTRATION_TOKEN_PREFIX,
  harnessIds,
} from "@lictory/core/factory/protocol";
import { sessionLeasesRenewed } from "@lictory/core/factory/ports";
import { inService } from "@lictory/core/factory/retired";
import {
  factoryWrite,
  retryableWrite,
  projectRunner,
} from "@lictory/core/factory/store";
import {
  HOSTED_RUNNER_NAME,
  hostedConfig,
} from "@lictory/core/factory/hosted/config";
import { tr } from "@lictory/core/i18n/text";

// Runners: machines that execute agent sessions
// (docs/internals/factory.md#machines). A registration token is created by a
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
        tr(
          "Only an organization administrator can connect an organization machine. Connect a personal machine to run your own agents.",
        ),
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
    "This server issued no such registration token. Check that you copied all of it, or create a new one in Machines.",
  expired: "This registration token expired. Create a new one in Machines.",
  used: "This registration token was already used to connect a machine. Create a new one in Machines.",
  creator:
    "The person who created this registration token can no longer connect this machine. Create a new one in Machines.",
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

// Exchanges a registration token for a credential, once, and creates the
// runner that has it.
export async function exchangeToken(
  db: Database,
  token: string,
  protocol: number,
  prefix: string,
  values: Pick<typeof s.runner.$inferInsert, "name"> &
    Partial<typeof s.runner.$inferInsert>,
  now = new Date(),
) {
  const registration = await registrationOf(db, token);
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
    const credential = secretFor(prefix);
    const [row] = await tx
      .insert(s.runner)
      .values({
        ...values,
        // The connecting browser can recognize its own machine in Zero, even
        // when several people enroll one at once. The id grants no access.
        id: claimed.id,
        organizationId: claimed.organizationId,
        ownerId: claimed.ownerId,
        protocol,
        credentialHash: hash(credential),
        credentialPrefix: credential.slice(0, prefix.length + 6),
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
      row: row!,
      credential,
      organizationName: await organizationName(tx, row!.organizationId),
    };
  });
}

// The runner a credential belongs to, while it is not revoked. A personal
// runner stops working when its owner leaves the organization.
export async function authenticateRunner(
  db: Database,
  secret: string,
  prefix: string,
) {
  if (!secret.startsWith(prefix) || secret.length > 200) return null;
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

const activeStatuses = ["assigned", "running", "waiting"] as const;

// Only hosted work leases the session itself. A machine leases an attempt.
export async function renewHostedLease(
  db: Database,
  runner: RunnerRow,
  sessionId: string,
  leaseToken: string,
) {
  if (!runner.hosted) return false;
  const now = new Date();
  const [held] = await db
    .update(s.agentSession)
    .set({ leaseExpiresAt: new Date(now.getTime() + LEASE_SECONDS * 1000) })
    .where(
      and(
        eq(s.agentSession.organizationId, runner.organizationId),
        eq(s.agentSession.id, sessionId),
        eq(s.agentSession.runnerId, runner.id),
        eq(s.agentSession.leaseToken, leaseToken),
        gt(s.agentSession.leaseExpiresAt, now),
        inArray(s.agentSession.status, [...activeStatuses]),
      ),
    )
    .returning({ id: s.agentSession.id });
  if (held) await sessionLeasesRenewed(runner.organizationId, [held.id]);
  return !!held;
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
  return retryableWrite(db, organizationId, async (tx) => {
    const membership = await authorize(tx, userId, organizationId);
    await lockRunnerAttempts(tx, organizationId, runnerId);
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
      throw new DomainError("not_found", tr("This machine does not exist."));
    if (current.hosted)
      throw new DomainError(
        "validation",
        tr(
          "{machine} is Lictory itself: it runs hosted agents and cannot be revoked. Archive a hosted agent to stop it.",
          { machine: current.name },
        ),
      );
    const allowed = current.ownerId
      ? current.ownerId === userId || isAdmin(membership)
      : isAdmin(membership);
    if (!allowed)
      throw new DomainError(
        "forbidden",
        current.ownerId
          ? tr(
              "Only the machine's owner or an organization administrator can revoke it.",
            )
          : tr(
              "Only an organization administrator can revoke an organization machine.",
            ),
      );
    return runnerEntity(await endRunner(tx, current, userId, now));
  });
}

// Keep a new claim or readoption from slipping in between locking the live
// attempts and locking the machine. Heartbeats only renew existing leases.
export const lockAssignments = (tx: Tx, runnerId: string) =>
  lock(tx, `machine-assignments:${runnerId}`);

const runnerAttempts = (organizationId: string, id: string) =>
  and(
    eq(s.sessionAttempt.organizationId, organizationId),
    eq(s.sessionAttempt.runnerId, id),
    inArray(s.sessionAttempt.state, [...activeStatuses]),
  );

export async function lockRunnerAttempts(
  tx: Tx,
  organizationId: string,
  id: string,
) {
  await lockAssignments(tx, id);
  await tx
    .select({ id: s.sessionAttempt.id })
    .from(s.sessionAttempt)
    .where(runnerAttempts(organizationId, id))
    .orderBy(asc(s.sessionAttempt.sessionId))
    .for("update");
}

// Ends the leases of a machine's attempts. What it still sends counts for
// nothing, and recovery gives their sessions to another.
export const endLeases = (
  tx: Tx,
  { organizationId, id }: Pick<RunnerRow, "organizationId" | "id">,
) =>
  tx
    .update(s.sessionAttempt)
    .set({ leaseExpiresAt: sql`now() - interval '1 second'` })
    .where(runnerAttempts(organizationId, id));

async function endRunner(tx: Tx, current: RunnerRow, byId: string, now: Date) {
  if (current.revokedAt) return current;
  const { organizationId, id } = current;
  const [row] = await tx
    .update(s.runner)
    .set({ revokedAt: now, revokedById: byId })
    .where(
      and(eq(s.runner.organizationId, organizationId), eq(s.runner.id, id)),
    )
    .returning();
  await endLeases(tx, row!);
  await projectRunner(tx, row!);
  await recordAuditEvent(tx, {
    organizationId,
    actor: { id: byId },
    action: "runner.revoked",
    target: runnerTarget(row!),
    detail: {
      personal: Boolean(row!.ownerId),
      prefix: row!.credentialPrefix,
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
        inService,
      ),
    )
    .orderBy(s.runner.name);
  return rows.map(runnerEntity);
}

// The organization's hosted runner (docs/internals/factory.md#hosted-sessions):
// Lictory's own worker, which runs hosted agents' sessions in-process
// with a lease on the session. Created the first time it is needed.
// Its capacity follows the configured limit.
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

// For a query over `agent_session` and `agent`.
export function runs(runner: RunnerRow) {
  const known = harnessIds.filter((id) =>
    runner.harnesses.some((h) => h.id === id),
  );
  return sql`(${sessionHarness} = any(${sql.param(known)}::text[]))`;
}
