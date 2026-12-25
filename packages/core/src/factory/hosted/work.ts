import {
  and,
  asc,
  eq,
  inArray,
  isNotNull,
  isNull,
  min,
  sql,
} from "drizzle-orm";
import * as s from "@lictory/core/db/schema";
import { agentsMayWork } from "@lictory/core/domain/parts";
import type { Database } from "@lictory/core/domain/service";
import {
  runHostedSession,
  type HostedOptions,
  type HostedWork,
} from "@lictory/core/factory/hosted/executor";
import { ensureHostedRunner } from "@lictory/core/factory/runners";
import {
  claimSession,
  takeHostedSession,
} from "@lictory/core/factory/sessions";

// The worker's `hosted-agents` job: one unit of hosted work per run (a
// parked session that has work again, else the oldest queued hosted session
// of the organization that waited longest), executed until it finishes,
// fails or parks (docs/internals/factory.md#hosted-sessions). The worker runs
// several of these loops; the hosted runner's capacity bounds each
// organization.

const CANDIDATES = 10;

// Parked sessions with work: one a worker left running (shutdown), one
// whose question a person answered, or one waiting for a message that came.
async function parkedWork(db: Database) {
  const lastAwait = sql`coalesce((
    select max(e.sequence) from ${s.agentSessionEvent} e
    where e.session_id = ${s.agentSession.id}
      and e.type = 'status' and e.data->>'phase' = 'awaiting_message'
  ), 0)`;
  return db
    .select({ id: s.agentSession.id, runner: s.runner })
    .from(s.agentSession)
    .innerJoin(
      s.runner,
      and(
        eq(s.runner.id, s.agentSession.runnerId),
        eq(s.runner.organizationId, s.agentSession.organizationId),
        eq(s.runner.hosted, true),
      ),
    )
    .where(
      and(
        isNull(s.agentSession.leaseExpiresAt),
        isNotNull(s.agentSession.leaseToken),
        inArray(s.agentSession.status, ["assigned", "running", "waiting"]),
        agentsMayWork(s.agentSession.organizationId),
        sql`(${s.agentSession.status} <> 'waiting' or (
          not exists (
            select 1 from ${s.agentApproval} a
            where a.session_id = ${s.agentSession.id} and a.status = 'pending'
          )
          and exists (
            select 1 from ${s.agentSessionEvent} e
            where e.session_id = ${s.agentSession.id}
              and e.type = 'user_message' and e.sequence > ${lastAwait}
          )
        ))`,
      ),
    )
    .orderBy(asc(s.agentSession.updatedAt))
    .limit(CANDIDATES);
}

// Organizations with queued hosted sessions, longest waiting first.
async function queuedOrganizations(db: Database) {
  const oldest = min(s.agentSession.createdAt);
  return db
    .select({ organizationId: s.agentSession.organizationId })
    .from(s.agentSession)
    .innerJoin(s.agent, eq(s.agent.id, s.agentSession.agentId))
    .where(
      and(
        eq(s.agentSession.status, "queued"),
        agentsMayWork(s.agentSession.organizationId),
        eq(s.agent.kind, "hosted"),
        isNull(s.agent.archivedAt),
      ),
    )
    .groupBy(s.agentSession.organizationId)
    .orderBy(asc(oldest))
    .limit(CANDIDATES);
}

export async function nextHostedWork(
  db: Database,
  now = new Date(),
): Promise<HostedWork | null> {
  for (const candidate of await parkedWork(db)) {
    const taken = await takeHostedSession(
      db,
      candidate.runner,
      candidate.id,
      now,
    );
    if (taken)
      return {
        runner: candidate.runner,
        session: taken.session,
        leaseToken: taken.leaseToken,
      };
  }
  for (const { organizationId } of await queuedOrganizations(db)) {
    const runner = await ensureHostedRunner(db, organizationId);
    const assignment = await claimSession(db, runner, now);
    if (!assignment) continue;
    const [session] = await db
      .select()
      .from(s.agentSession)
      .where(
        and(
          eq(s.agentSession.organizationId, organizationId),
          eq(s.agentSession.id, assignment.sessionId),
        ),
      );
    if (session?.leaseToken === assignment.leaseToken)
      return { runner, session, leaseToken: assignment.leaseToken };
  }
  return null;
}

export async function processHostedSessions(
  db: Database,
  options: HostedOptions = {},
) {
  if (options.stopping?.aborted) return { claimed: 0 };
  const work = await nextHostedWork(db);
  if (!work) return { claimed: 0 };
  const outcome = await runHostedSession(db, work, options);
  return { claimed: 1, [outcome]: 1 };
}
