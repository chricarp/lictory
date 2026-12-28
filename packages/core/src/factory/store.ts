import {
  and,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import { DomainError } from "@lictory/core/domain/errors";
import { agentSession } from "@lictory/core/contracts/state-machines";
import * as s from "@lictory/core/db/schema";
import {
  authorize,
  isAdmin,
  lock,
  type Database,
  type Tx,
} from "@lictory/core/domain/service";
import { isMembersOnly } from "@lictory/core/domain/project-access";
import {
  audienceKey,
  membersOnlyProjects,
  writeScopes,
} from "@lictory/core/domain/shared-scopes";
import {
  agentEntity,
  responsibilityEntity,
  runnerEntity,
  sessionEntity,
  SLOT_STATUSES,
  takesSlot,
} from "@lictory/core/factory/entities";
import {
  boundEvent,
  type SessionEventType,
} from "@lictory/core/factory/protocol";
import { tr } from "@lictory/core/i18n/text";

// The Factory's write path (docs/internals/factory.md#writes). Factory
// writes are frequent (event batches, heartbeats) and touch only Factory
// tables, so like the conversation and live draft writers they take the
// organization lock in shared mode (organization deletion and other
// organization-wide writers still exclude them) and lock the rows they
// change. They maintain `factory_entity` in the same transaction and never
// write `sync_entity`.

export type SessionRow = typeof s.agentSession.$inferSelect;

// Whether publishing again could bring the code host something it does not
// have. A failed capture may leave only an older checkpoint: that goes back
// to the agent.
export async function mayPublish(tx: Tx | Database, session: SessionRow) {
  if (await continuationOf(tx, session)) return false;
  const [latest] = await tx
    .select({
      publication: s.sessionAttempt.publication,
      state: s.sessionAttempt.state,
    })
    .from(s.sessionAttempt)
    .where(
      and(
        eq(s.sessionAttempt.organizationId, session.organizationId),
        eq(s.sessionAttempt.sessionId, session.id),
        isNotNull(s.sessionAttempt.publication),
      ),
    )
    .orderBy(desc(s.sessionAttempt.generation))
    .limit(1);
  return latest?.publication === "kept" && latest.state === "completed";
}

// Trimmed text, or null when blank.
export function present(value: string | null | undefined) {
  const trimmed = value?.trim();
  return trimmed?.length ? trimmed : null;
}

// Exclusive Factory commands can read organization data before their next
// domain check. Check again in case membership changed while waiting.
export async function lockFactory(
  tx: Tx,
  userId: string,
  organizationId: string,
  adminOnly?: string,
) {
  const check = async () => {
    const member = await authorize(tx, userId, organizationId, "factory");
    if (adminOnly && !isAdmin(member))
      throw new DomainError("forbidden", adminOnly);
  };
  await check();
  await lock(tx, organizationId);
  await check();
}

export async function sharedLock(tx: Tx, organizationId: string) {
  await tx.execute(
    sql`select pg_advisory_xact_lock_shared(hashtextextended(${organizationId}, 0))`,
  );
}

// Drizzle wraps PostgreSQL errors. Only retry failures that roll the
// transaction back, and only for writers with no effects outside it.
function aborted(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if ("code" in error && (error.code === "40P01" || error.code === "40001"))
    return true;
  return aborted(error.cause);
}

const writer =
  (retry: boolean) =>
  async <T>(
    db: Database,
    organizationId: string,
    write: (tx: Tx) => Promise<T>,
  ) => {
    for (let tries = 0; ; tries++) {
      try {
        return await db.transaction(async (tx) => {
          await sharedLock(tx, organizationId);
          return write(tx);
        });
      } catch (error) {
        if (!retry || tries >= 2 || !aborted(error)) throw error;
      }
    }
  };

export const factoryWrite = writer(false);
export const retryableWrite = writer(true);

export async function upsertEntity(
  tx: Tx,
  organizationId: string,
  type: string,
  id: string,
  data: Record<string, unknown>,
  scope: {
    workItemId?: string | null;
    sessionId?: string | null;
    projectId?: string | null;
    scopeKey?: string | null;
  } = {},
) {
  const now = new Date();
  const columns = {
    data,
    workItemId: scope.workItemId ?? null,
    sessionId: scope.sessionId ?? null,
    projectId: scope.projectId ?? null,
    scopeKey: scope.scopeKey ?? null,
    updatedAt: now,
  };
  await tx
    .insert(s.factoryEntity)
    .values({
      key: `${type}:${id}`,
      organizationId,
      type,
      ...columns,
    })
    .onConflictDoUpdate({
      target: s.factoryEntity.key,
      set: columns,
      // A projection never moves to another organization.
      setWhere: eq(s.factoryEntity.organizationId, organizationId),
    });
}

type AgentRow = typeof s.agent.$inferSelect;
const agentKey = (id: string) => `agent:${id}`;

// Who an agent is for (docs/internals/project-access.md#agents): one that
// works everywhere, or in a project open to the organization, is everyone's;
// one that works only in members-only projects is their readers'.
const agentProjects = (row: Pick<AgentRow, "projectIds" | "homeProjectId">) =>
  row.projectIds
    ? [
        ...new Set([
          ...row.projectIds,
          ...(row.homeProjectId ? [row.homeProjectId] : []),
        ]),
      ]
    : [];

// The agents of a crew that not everyone who knows its lead knows: ones for
// members-only projects alone, unless the lead is for those too.
async function crewApart(
  tx: Tx,
  lead: AgentRow,
  membersOnly: ReadonlySet<string>,
) {
  if (!lead.crew.length) return [];
  const crew = await tx
    .select()
    .from(s.agent)
    .where(
      and(
        eq(s.agent.organizationId, lead.organizationId),
        inArray(s.agent.id, lead.crew),
      ),
    );
  const forThem = agentAudience(lead, membersOnly).scopeKey
    ? agentProjects(lead)
    : [];
  return crew.filter((member) => {
    if (!agentAudience(member, membersOnly).scopeKey) return false;
    const projects = agentProjects(member);
    return !forThem.length || forThem.some((id) => !projects.includes(id));
  });
}

// For a crew somebody chooses now. One whose agents' projects change later
// loses those that no longer fit (`projectAgent`).
export async function requireKnownCrew(tx: Tx, lead: AgentRow) {
  const [apart] = await crewApart(
    tx,
    lead,
    await membersOnlyProjects(tx, lead.organizationId),
  );
  if (apart)
    throw new DomainError(
      "validation",
      tr(
        "{agent} works only in members-only projects, and {lead} is not for those alone. Choose another agent.",
        { agent: apart.name, lead: lead.name },
      ),
    );
}

function agentAudience(row: AgentRow, membersOnly: ReadonlySet<string>) {
  const projectIds = agentProjects(row);
  return {
    scopeKey: audienceKey(agentKey(row.id), projectIds, membersOnly),
    scopes: projectIds
      .filter((id) => membersOnly.has(id))
      .map((projectId) => ({
        projectId,
        data: {
          projectIds: row.projectIds!.filter((id) => id === projectId),
          ...(row.homeProjectId === projectId && {
            homeProjectId: row.homeProjectId,
            homeTeamId: row.homeTeamId,
          }),
        },
      })),
  };
}

export async function projectAgent(tx: Tx, agent: AgentRow) {
  let row = agent;
  const membersOnly = await membersOnlyProjects(tx, row.organizationId);
  const apart = await crewApart(tx, row, membersOnly);
  if (apart.length) {
    const crew = row.crew.filter((id) => !apart.some((a) => a.id === id));
    [row] = (await tx
      .update(s.agent)
      .set({ crew, ...(!crew.length && { way: "solo" as const }) })
      .where(
        and(
          eq(s.agent.organizationId, row.organizationId),
          eq(s.agent.id, row.id),
        ),
      )
      .returning()) as [AgentRow];
  }
  const { scopeKey, scopes } = agentAudience(row, membersOnly);
  const entity = agentEntity(row);
  const homeApart = !!row.homeProjectId && membersOnly.has(row.homeProjectId);
  await upsertEntity(
    tx,
    row.organizationId,
    "agent",
    row.id,
    {
      ...entity,
      projectIds:
        entity.projectIds?.filter((id) => !membersOnly.has(id)) ?? null,
      ...(homeApart && { homeProjectId: null, homeTeamId: null }),
    },
    { scopeKey },
  );
  await writeScopes(
    tx,
    row.organizationId,
    new Map([[agentKey(row.id), scopes]]),
  );
  if (scopeKey) {
    const leads = await tx
      .select()
      .from(s.agent)
      .where(
        and(
          eq(s.agent.organizationId, row.organizationId),
          sql`${s.agent.crew} @> ${JSON.stringify([row.id])}::jsonb`,
        ),
      );
    for (const lead of leads)
      if ((await crewApart(tx, lead, membersOnly)).length)
        await projectAgent(tx, lead);
  }
  // Its sessions and responsibilities in no project are for whom it is for.
  await tx
    .update(s.factoryEntity)
    .set({ scopeKey })
    .where(
      and(
        eq(s.factoryEntity.organizationId, row.organizationId),
        inArray(s.factoryEntity.type, ["session", "responsibility"]),
        isNull(s.factoryEntity.projectId),
        sql`${s.factoryEntity.data}->>'agentId' = ${row.id}`,
        sql`${s.factoryEntity.scopeKey} is distinct from ${scopeKey}`,
      ),
    );
}

// An agent at home in a members-only project works in the projects it names:
// without any, only at home.
export async function homeScope(
  tx: Tx | Database,
  organizationId: string,
  homeProjectId: string | null,
  projectIds: string[] | null,
) {
  if (projectIds || !homeProjectId) return projectIds;
  const membersOnly = await membersOnlyProjects(tx, organizationId);
  return membersOnly.has(homeProjectId) ? [homeProjectId] : null;
}

// A project became members-only: sessions and responsibilities that belonged
// to no project, but whose conversation or repository is its own, are its own
// too, and no other responsibility reports in its channels.
async function keepInProject(
  tx: Tx,
  organizationId: string,
  projectId: string,
) {
  const channels = sql`(select id from channel
    where organization_id = ${organizationId} and project_id = ${projectId})`;
  const repositories = sql`(select rp.repository_id
    from code_repository_project rp
    where rp.organization_id = ${organizationId}
      and rp.project_id = ${projectId}
      and not exists (
        select 1 from code_repository_project o
        join project p on p.organization_id = o.organization_id
          and p.id = o.project_id
        where o.organization_id = rp.organization_id
          and o.repository_id = rp.repository_id
          and p.visibility = 'organization'
      ))`;
  await tx.execute(sql`
    with own as (
      update agent_session set project_id = ${projectId}
      where organization_id = ${organizationId} and project_id is null
        and (channel_id in ${channels} or repository_id in ${repositories})
      returning id
    )
    update factory_entity f set project_id = ${projectId}, scope_key = null,
      data = f.data || jsonb_build_object('projectId', ${projectId}::text)
    from own where f.organization_id = ${organizationId}
      and f.key = 'session:' || own.id`);
  await tx.execute(sql`
    update agent_responsibility set project_id = ${projectId}
    where organization_id = ${organizationId} and project_id is null
      and (report_channel_id in ${channels}
        or trigger->>'channelId' in ${channels}
        or trigger->>'repositoryId' in ${repositories})`);
  await tx.execute(sql`
    update agent_responsibility set report_channel_id = null
    where organization_id = ${organizationId}
      and project_id is distinct from ${projectId}
      and report_channel_id in ${channels}`);
  const changed = await tx
    .select()
    .from(s.agentResponsibility)
    .where(
      and(
        eq(s.agentResponsibility.organizationId, organizationId),
        sql`exists (select 1 from ${s.factoryEntity}
          where ${s.factoryEntity.key} = 'responsibility:' || ${s.agentResponsibility.id}
            and (${s.factoryEntity.data}->>'projectId' is distinct from ${s.agentResponsibility.projectId}
              or ${s.factoryEntity.data}->>'reportChannelId' is distinct from ${s.agentResponsibility.reportChannelId}))`,
      ),
    );
  for (const row of changed) await projectResponsibility(tx, row);
}

// A project's visibility changed: the agents that concern it, and their work,
// are told again to whom they are now for.
export async function projectAgentsOf(
  tx: Tx,
  organizationId: string,
  projectId: string,
) {
  const agents = await tx
    .select()
    .from(s.agent)
    .where(
      and(
        eq(s.agent.organizationId, organizationId),
        or(
          eq(s.agent.homeProjectId, projectId),
          sql`${projectId} = any(${s.agent.projectIds})`,
        ),
      ),
    );
  for (const agent of agents) {
    const projectIds = await homeScope(
      tx,
      organizationId,
      agent.homeProjectId,
      agent.projectIds,
    );
    if (projectIds && !agent.projectIds)
      await tx
        .update(s.agent)
        .set({ projectIds })
        .where(
          and(
            eq(s.agent.organizationId, organizationId),
            eq(s.agent.id, agent.id),
          ),
        );
    await projectAgent(tx, { ...agent, projectIds });
  }
  if (await isMembersOnly(tx, organizationId, projectId))
    await keepInProject(tx, organizationId, projectId);
}

export async function projectRunner(tx: Tx, row: typeof s.runner.$inferSelect) {
  await upsertEntity(
    tx,
    row.organizationId,
    "runner",
    row.id,
    runnerEntity(row),
  );
}

// Whom a session or responsibility that belongs to no project is for: whom its agent is for.
async function agentScopeKey(
  tx: Tx,
  session: Pick<SessionRow, "organizationId" | "agentId">,
) {
  const [agent] = await tx
    .select({ scopeKey: s.factoryEntity.scopeKey })
    .from(s.factoryEntity)
    .where(
      and(
        eq(s.factoryEntity.organizationId, session.organizationId),
        eq(s.factoryEntity.key, agentKey(session.agentId)),
      ),
    );
  return agent?.scopeKey ?? null;
}

export async function projectSession(tx: Tx, row: SessionRow) {
  const approvals = await tx
    .select()
    .from(s.agentApproval)
    .where(
      and(
        eq(s.agentApproval.organizationId, row.organizationId),
        eq(s.agentApproval.sessionId, row.id),
        eq(s.agentApproval.status, "pending"),
      ),
    );
  await upsertEntity(
    tx,
    row.organizationId,
    "session",
    row.id,
    sessionEntity(
      { ...row, steeredBy: await recoverSteering(tx, row.organizationId, row) },
      approvals,
      await continuationOf(tx, row),
      row.generation > 0 &&
        agentSession.allows(row.status, "publish") &&
        (await mayPublish(tx, row)),
    ),
    {
      workItemId: row.workItemId,
      projectId: row.projectId,
      scopeKey: row.projectId ? null : await agentScopeKey(tx, row),
    },
  );
  if (
    row.startedBySessionId &&
    ["queued", "completed", "failed", "canceled"].includes(row.status)
  ) {
    const parent = await lockSession(
      tx,
      row.organizationId,
      row.startedBySessionId,
    );
    if (parent) {
      const [counts] = await tx
        .select({
          taskCount: sql<number>`count(*)::int`,
          openTaskCount: sql<number>`count(*) filter(where ${s.agentSession.status} not in ('completed','failed','canceled'))::int`,
        })
        .from(s.agentSession)
        .where(
          and(
            eq(s.agentSession.organizationId, row.organizationId),
            eq(s.agentSession.startedBySessionId, parent.id),
          ),
        );
      if (
        counts!.taskCount !== parent.taskCount ||
        counts!.openTaskCount !== parent.openTaskCount
      )
        await projectSession(tx, await updateSession(tx, parent, counts!));
    }
  }
  // A continuation that starts, fails, is canceled or is retried changes
  // whether the session it continues can be continued again.
  if (
    row.parentSessionId &&
    (["queued", "failed", "canceled"] as const).some((x) => x === row.status)
  ) {
    const [parent] = await tx
      .select()
      .from(s.agentSession)
      .where(
        and(
          eq(s.agentSession.organizationId, row.organizationId),
          eq(s.agentSession.id, row.parentSessionId),
        ),
      );
    if (parent) await projectSession(tx, parent);
  }
}

// A continuation counts until it fails or is canceled: then the session it
// continued can be continued again.
const continuing = sql`${s.agentSession.status} not in ('failed', 'canceled')`;

// The session that continues this one, if any. Only a completed session
// can be continued, so only its projection looks.
export async function continuationOf(
  tx: Tx | Database,
  row: SessionRow,
): Promise<string | null> {
  if (row.status !== "completed") return null;
  return (
    (await continuationsOf(tx, row.organizationId, [row.id])).get(row.id) ??
    null
  );
}

// The sessions that continue these ones, by the session they continue.
export async function continuationsOf(
  tx: Tx | Database,
  organizationId: string,
  sessionIds: string[],
) {
  if (!sessionIds.length) return new Map<string, string>();
  const rows = await tx
    .select({ id: s.agentSession.id, parent: s.agentSession.parentSessionId })
    .from(s.agentSession)
    .where(
      and(
        eq(s.agentSession.organizationId, organizationId),
        inArray(s.agentSession.parentSessionId, sessionIds),
        continuing,
      ),
    );
  return new Map(rows.map((r) => [r.parent!, r.id]));
}

// The session that carries on this one's work: itself while it is live,
// else the live continuation (of a continuation…), locked. A claim names the
// session that took it; what it says reaches the session working now.
export async function workingSession(tx: Tx, session: SessionRow) {
  let current = session;
  for (let depth = 0; depth < 50 && current.status === "completed"; depth++) {
    const next = (
      await continuationsOf(tx, current.organizationId, [current.id])
    ).get(current.id);
    const child = next
      ? await lockSession(tx, current.organizationId, next)
      : undefined;
    if (!child) break;
    current = child;
  }
  return current;
}

// A responsibility with its latest firing.
export async function projectResponsibility(
  tx: Tx,
  row: typeof s.agentResponsibility.$inferSelect,
) {
  const [last] = await tx
    .select()
    .from(s.agentResponsibilityFiring)
    .where(eq(s.agentResponsibilityFiring.responsibilityId, row.id))
    .orderBy(desc(s.agentResponsibilityFiring.createdAt))
    .limit(1);
  await upsertEntity(
    tx,
    row.organizationId,
    "responsibility",
    row.id,
    responsibilityEntity(row, last ?? null),
    {
      projectId: row.projectId,
      scopeKey: row.projectId ? null : await agentScopeKey(tx, row),
    },
  );
}

// Appends server-written events to the session's log. The session row must
// be locked by the caller; returns the new last sequence.
export async function appendEvents(
  tx: Tx,
  session: Pick<SessionRow, "id" | "organizationId" | "eventSequence">,
  events: {
    type: SessionEventType;
    data: unknown;
    at?: Date;
    memberId?: string;
  }[],
) {
  if (!events.length) return session.eventSequence;
  let sequence = session.eventSequence;
  await tx.insert(s.agentSessionEvent).values(
    events.map((event) => ({
      organizationId: session.organizationId,
      sessionId: session.id,
      sequence: ++sequence,
      type: event.type,
      memberId: event.memberId,
      data: boundEvent(event.data),
      createdAt: event.at ?? new Date(),
    })),
  );
  return sequence;
}

// Locks and reads one session of the organization.
export async function lockSession(
  tx: Tx,
  organizationId: string,
  sessionId: string,
) {
  const [row] = await tx
    .select()
    .from(s.agentSession)
    .where(
      and(
        eq(s.agentSession.organizationId, organizationId),
        eq(s.agentSession.id, sessionId),
      ),
    )
    .for("update");
  if (row?.steeredBy === null)
    row.steeredBy = await recoverSteering(tx, organizationId, row);
  return row;
}

// A status change also keeps the session's working time: a stretch begins
// when it starts taking a slot (assigned, running) and is added to
// `worked_seconds` when it stops (waiting, held by its runner, queued again,
// or ended). A status ends what the session waited for on its runner unless
// the same write says what it waits for (`waitingFor`). `now` is
// when the change happened. A write that sets the working time itself (a
// retry starts over) is taken as given.
export async function updateSession(
  tx: Tx,
  session: Pick<SessionRow, "id" | "organizationId">,
  values: Partial<typeof s.agentSession.$inferInsert>,
  now = new Date(),
) {
  if (values.status !== undefined && values.waitingFor === undefined)
    values = { ...values, waitingFor: null };
  const working = and(
    inArray(s.agentSession.status, [...SLOT_STATUSES]),
    isNull(s.agentSession.waitingFor),
  );
  const at = sql`${now.toISOString()}::timestamptz`;
  const clock =
    values.status === undefined ||
    values.workedSeconds !== undefined ||
    values.workingSince !== undefined
      ? {}
      : takesSlot(values.status) && !values.waitingFor
        ? {
            workingSince: sql`case when ${working} then coalesce(${s.agentSession.workingSince}, ${at}) else ${at} end`,
          }
        : {
            workedSeconds: sql`${s.agentSession.workedSeconds} + case when ${working} and ${s.agentSession.workingSince} is not null then greatest(0, floor(extract(epoch from (${at} - ${s.agentSession.workingSince}))))::int else 0 end`,
            workingSince: null,
          };
  const [row] = await tx
    .update(s.agentSession)
    .set({ ...values, ...clock, updatedAt: new Date() })
    .where(
      and(
        eq(s.agentSession.organizationId, session.organizationId),
        eq(s.agentSession.id, session.id),
      ),
    )
    .returning();
  if (!row)
    throw new Error(
      `No agent session ${session.id} in organization ${session.organizationId}.`,
    );
  return row;
}

// A retry can clear a hold before the claim starts, or send an active
// claim back to its branch. Exclude retries spent on an earlier claim.
export function dispatchRetries(
  organizationId: string,
  itemId: SQL | string,
  claimId: SQL | string,
  at = sql`now()`,
) {
  return sql`
    select distinct h.actor_id as person from activity h
    where h.organization_id = ${organizationId} and h.work_item_id = ${itemId}
      and h.action = 'dispatch_retried' and h.created_at <= ${at}
      and not exists (
        select 1 from activity prev
        where prev.organization_id = h.organization_id and prev.work_item_id = h.work_item_id
          and prev.action = 'claimed' and prev.detail->>'claimId' is distinct from ${claimId}
          and prev.created_at between h.created_at and ${at}
      )`;
}

// Until the optional backfill reaches a session written by an older API,
// recover the same evidence for decisions and for the first new input.
// Never infer an identity from the text of a message.
export async function recoverSteering(
  db: Database | Tx,
  organizationId: string,
  session: { id: string; steeredBy: string[] | null },
) {
  if (session.steeredBy !== null) return session.steeredBy;
  const rows = await db.execute<{ person: string }>(sql`
    with recursive lineage as (
      select id, parent_session_id, requested_by_id, steered_by from agent_session
      where organization_id = ${organizationId} and id = ${session.id}
      union
      select a.id, a.parent_session_id, a.requested_by_id, a.steered_by
      from agent_session a join lineage l on l.parent_session_id = a.id
      where a.organization_id = ${organizationId} and l.steered_by is null
    ), inputs as (
      select created_by_id, data, created_at from agent_session_input
      where organization_id = ${organizationId} and session_id in (select id from lineage)
        and kind <> 'cancel'
    ), statuses as (
      select data, sequence from agent_session_event
      where organization_id = ${organizationId} and session_id in (select id from lineage) and type = 'status'
    )
    select requested_by_id as person from lineage where id <> ${session.id}
    union
    select unnest(steered_by) from lineage
    union
    select created_by_id from inputs where created_by_id is not null
    union
    select decided_by_id from agent_approval
      where organization_id = ${organizationId} and session_id in (select id from lineage) and decided_by_id is not null
    union
    select data->>'byId' from statuses
      where data->>'phase' = 'queued' and sequence > 2 and data->>'byId' is not null
        and not (data ? 'policy' or data ? 'responsibility' or data ? 'continues')
    union
    select m.user_id from statuses e
      join "user" u on lower(u.name) = lower(e.data->>'by')
      join member m on m.user_id = u.id and m.organization_id = ${organizationId}
      where e.data->>'phase' = 'request_closed' and e.data->>'outcome' = 'answered'
    union
    select reply.author_id from inputs i cross join lateral (
      select author_id from thread_message
      where organization_id = ${organizationId} and i.data->>'key' like 'question:%' and thread_id = substr(i.data->>'key', 10)
        and created_at <= i.created_at
      order by created_at, id limit 29 offset 1
    ) reply where reply.author_id is not null
    union
    select retry.person from agent_session a
      cross join lateral (${dispatchRetries(organizationId, sql`a.work_item_id`, sql`a.started_by_policy->>'claimId'`, sql`a.created_at`)}) retry
      where a.organization_id = ${organizationId} and a.id in (select id from lineage)
        and a.started_by_policy is not null
  `);
  return rows.map((r) => r.person);
}

// Who directed the agent so far, with these people added. Asking for changes
// in a review is reviewing, not directing: that reviewer may approve the result.
export const steeredBy = (
  session: Pick<SessionRow, "steeredBy">,
  ...people: (string | null)[]
) => [
  ...new Set([
    ...(session.steeredBy ?? []),
    ...people.filter((id) => id !== null),
  ]),
];

// Expires every pending approval of a session that stopped.
export async function expireApprovals(tx: Tx, sessionId: string) {
  await tx
    .update(s.agentApproval)
    .set({ status: "expired", decidedAt: new Date() })
    .where(
      and(
        eq(s.agentApproval.sessionId, sessionId),
        eq(s.agentApproval.status, "pending"),
      ),
    );
}

// Revokes the session-scoped Lictory token (and any older one).
export async function revokeSessionTokens(tx: Tx, sessionId: string) {
  await tx
    .update(s.accessToken)
    .set({ revokedAt: new Date() })
    .where(
      and(
        eq(s.accessToken.agentSessionId, sessionId),
        sql`${s.accessToken.revokedAt} is null`,
      ),
    );
}

// The latest events of a session, oldest first (for agents reading a
// session through capabilities; browsers read the synchronized log).
export async function latestEvents(
  db: Database | Tx,
  session: Pick<SessionRow, "id" | "organizationId">,
  options: { limit: number; before?: number; memberId?: string },
) {
  const rows = await db
    .select()
    .from(s.agentSessionEvent)
    .where(
      and(
        eq(s.agentSessionEvent.sessionId, session.id),
        eq(s.agentSessionEvent.organizationId, session.organizationId),
        options.memberId
          ? eq(s.agentSessionEvent.memberId, options.memberId)
          : undefined,
        options.before !== undefined
          ? sql`${s.agentSessionEvent.sequence} < ${options.before}`
          : undefined,
      ),
    )
    .orderBy(desc(s.agentSessionEvent.sequence))
    .limit(options.limit);
  return rows.reverse();
}

export async function sessionsByIds(tx: Tx | Database, ids: string[]) {
  if (!ids.length) return [];
  return tx
    .select()
    .from(s.agentSession)
    .where(inArray(s.agentSession.id, ids));
}
