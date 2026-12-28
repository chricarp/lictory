import { and, eq, inArray, or, sql } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";
import {
  allParts,
  partIds,
  type OrganizationParts,
  type Part,
} from "@lictory/core/contracts/parts";
import * as s from "@lictory/core/db/schema";
import { recordAuditEvent } from "@lictory/core/domain/audit";
import { DomainError, partOffError } from "@lictory/core/domain/errors";
import { sessionReadable } from "@lictory/core/domain/project-access";
import { writeDirectoryProjection } from "@lictory/core/domain/projections";
import {
  authorize,
  isAdmin,
  lock,
  type Database,
  type Tx,
} from "@lictory/core/domain/service";
import { tr } from "@lictory/core/i18n/text";

// The parts of Lictory an organization uses (docs/internals/parts.md). No
// row means everything: an organization exists before anyone chose.
export async function organizationParts(
  db: Database | Tx,
  organizationId: string,
): Promise<OrganizationParts> {
  const [row] = await db
    .select({
      work: s.organizationParts.work,
      factory: s.organizationParts.factory,
    })
    .from(s.organizationParts)
    .where(eq(s.organizationParts.organizationId, organizationId));
  return row ?? allParts;
}

// Organizations of this person that have a part off. Only memberships are
// considered, so nothing is disclosed about others.
export async function organizationsWithPartOff(
  db: Database | Tx,
  userId: string,
) {
  return db
    .select({
      id: s.organizationParts.organizationId,
      work: s.organizationParts.work,
      factory: s.organizationParts.factory,
    })
    .from(s.member)
    .innerJoin(
      s.organizationParts,
      eq(s.organizationParts.organizationId, s.member.organizationId),
    )
    .where(
      and(
        eq(s.member.userId, userId),
        or(
          eq(s.organizationParts.work, false),
          eq(s.organizationParts.factory, false),
        ),
      ),
    );
}

// Whether Factory is on and nobody stopped all agents. Read
// under the organization's lock, by everything that lets one begin.
export const agentsMayWork = (organizationId: string | PgColumn) =>
  sql`not exists (select 1 from ${s.organizationParts} stopped
    where stopped.organization_id = ${organizationId} and (not stopped.factory or stopped.agents_stopped_at is not null))`;

export async function requireAgentsMayWork(tx: Tx, organizationId: string) {
  const [row] = await tx
    .select({
      factory: s.organizationParts.factory,
      stopped: s.organizationParts.agentsStoppedAt,
    })
    .from(s.organizationParts)
    .where(eq(s.organizationParts.organizationId, organizationId));
  if (row?.factory === false) throw partOffError("factory");
  if (row?.stopped)
    throw new DomainError(
      "conflict",
      tr(
        "An administrator stopped all agents. Ask an administrator to resume them before starting work.",
      ),
      undefined,
      "agents_stopped",
    );
}

export async function requirePart(
  db: Database | Tx,
  organizationId: string,
  part: Part,
) {
  if (!(await organizationParts(db, organizationId))[part])
    throw partOffError(part);
}

export async function setOrganizationParts(
  db: Database,
  userId: string,
  organizationId: string,
  parts: OrganizationParts,
  // Sends sessions back to the queue with their work saved
  // (`factory/stop.ts`).
  pause: (tx: Tx, sessionIds: string[]) => Promise<void>,
) {
  if (!partIds.some((part) => parts[part]))
    throw new DomainError("validation", tr("Keep at least one part on."));
  return db.transaction(async (tx) => {
    await lock(tx, organizationId);
    if (!isAdmin(await authorize(tx, userId, organizationId)))
      throw new DomainError(
        "forbidden",
        tr(
          "Only organization administrators choose what the organization uses.",
        ),
      );
    const previous = await organizationParts(tx, organizationId);
    const changed = partIds.some((part) => previous[part] !== parts[part]);
    if (previous.factory && !parts.factory) {
      const known = await sessionsInProgress(tx, userId, organizationId);
      const sessions = known.length;
      if (sessions)
        throw new DomainError(
          "conflict",
          sessions === 1
            ? tr(
                "One agent task is still queued, working or waiting. Let it finish or cancel it, then turn the Factory off.",
              )
            : tr(
                "{count} agent tasks are still queued, working or waiting. Let them finish or cancel them, then turn the Factory off.",
                { count: sessions },
              ),
          undefined,
          "factory_in_progress",
        );
      // Nobody can be asked to end what does not exist for them.
      const others = await sessionsInProgress(tx, null, organizationId);
      if (others.length) await pause(tx, others);
    }
    if (changed) {
      const values = { ...parts, updatedBy: userId, updatedAt: sql`now()` };
      await tx
        .insert(s.organizationParts)
        .values({ organizationId, ...values })
        .onConflictDoUpdate({
          target: s.organizationParts.organizationId,
          set: values,
        });
      await recordAuditEvent(tx, {
        organizationId,
        actor: { id: userId },
        action: "organization.parts_changed",
        detail: { ...parts, previous },
      });
      await writeDirectoryProjection(tx, organizationId);
    }
    return { parts, changed };
  });
}

// The sessions this person reads, or all of them.
async function sessionsInProgress(
  db: Database | Tx,
  userId: string | null,
  organizationId: string,
) {
  const rows = await db
    .select({ id: s.agentSession.id })
    .from(s.agentSession)
    .where(
      and(
        eq(s.agentSession.organizationId, organizationId),
        inArray(s.agentSession.status, [
          "queued",
          "assigned",
          "running",
          "waiting",
        ]),
        userId === null ? undefined : sessionReadable(userId),
      ),
    );
  return rows.map((row) => row.id);
}

export async function factoryWorkInProgress(
  db: Database,
  userId: string,
  organizationId: string,
) {
  await authorize(db, userId, organizationId);
  const known = await sessionsInProgress(db, userId, organizationId);
  return { sessions: known.length };
}
