import { sql } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import type { Sql } from "postgres";
import type { Database } from "@lictory/core/domain/service";
import { AI_RUN_LEASE_MS } from "@lictory/core/ai/runner";
import { REFRESH_EVERY_MS } from "@lictory/core/connectors/connectors";
import { partOn } from "@lictory/core/domain/part-filter";
import { agentEventSubscription } from "@lictory/core/contracts/state-machines";
import { RUNNER_ONLINE_MS } from "@lictory/core/factory/entities";

// When each kind of background work is next due, in one statement, so an
// idle worker sleeps until then instead of polling every queue on a clock.
// Queued rows wake the worker with their `lictory_work` signal; this covers
// what becomes due by the clock alone (retries, leases that expire,
// schedules, cycles) and signals lost while the worker was not listening.
//
// Each answer is the delay in milliseconds until the job would claim
// something (zero or less: now), or null when nothing is waiting. Every
// branch states the claim condition of its job (named beside it); a branch
// may answer earlier than the job would claim (the worker then finds
// nothing and waits at least the job's interval before trying again), never
// later. Timestamps without a time zone are compared the way their job
// compares them: with `now()` in SQL (the session's time, `localtimestamp`)
// or with the process clock in UTC (`utc`). No branch uses infinite
// timestamps: PostgreSQL before 17 cannot subtract them.
//
// Retention deletions some jobs make on the side (failed notification
// events after a week, handled webhook deliveries after two weeks) are not
// planned: they run with the job's next run, at the latest its 15-minute
// fallback.

export const dueKeys = [
  "chat",
  "hosted-agents",
  "ai",
  "notification",
  "email",
  "export",
  "organization-deletion",
  "code",
  "code-reconcile",
  "factory",
  "agent-events",
  "responsibilities",
  "factory-leases",
  "machines",
  "coding-agents",
  "slack",
  "connectors",
  "schedules",
] as const;
export type DueKey = (typeof dueKeys)[number];
export type Due = Record<DueKey, number | null>;

const utc = sql.raw(`(now() at time zone 'utc')`);
const local = sql.raw(`localtimestamp`);
const ms = (value: number) => sql`make_interval(secs => ${value / 1000})`;
// Milliseconds from now until a timestamp (with time zone).
const until = (at: ReturnType<typeof sql>) =>
  sql`extract(epoch from (${at}) - now()) * 1000`;
// The same for a timestamp without time zone, against its job's clock.
const untilLocal = (at: ReturnType<typeof sql>) =>
  sql`extract(epoch from (${at}) - ${local}) * 1000`;
const untilUtc = (at: ReturnType<typeof sql>) =>
  sql`extract(epoch from (${at}) - ${utc}) * 1000`;
const now0 = (exists: ReturnType<typeof sql>) =>
  sql`case when exists (${exists}) then 0 end`;

const branches: Record<DueKey, ReturnType<typeof sql>> = {
  // intelligence/chat/runs.ts claimChatRun: queued, or running with an
  // expired lease (lease_until against now()).
  chat: untilLocal(sql`(
    select min(case when status = 'queued' then ${local} else lease_until end)
    from intelligence_chat_run where status in ('queued', 'running'))`),
  // factory/hosted/work.ts parkedWork and queuedOrganizations.
  "hosted-agents": sql`case when exists (
      select 1 from agent_session s
      join runner r on r.id = s.runner_id
        and r.organization_id = s.organization_id and r.hosted
      where s.lease_expires_at is null and s.lease_token is not null
        and s.status in ('assigned', 'running', 'waiting')
        and (s.status <> 'waiting' or (
          not exists (
            select 1 from agent_approval a
            where a.session_id = s.id and a.status = 'pending')
          and exists (
            select 1 from agent_session_event e
            where e.session_id = s.id and e.type = 'user_message'
              and e.sequence > coalesce((
                select max(w.sequence) from agent_session_event w
                where w.session_id = s.id and w.type = 'status'
                  and w.data->>'phase' = 'awaiting_message'), 0)))))
    or exists (
      select 1 from agent_session s join agent a on a.id = s.agent_id
      where s.status = 'queued' and a.kind = 'hosted'
        and a.archived_at is null)
    then 0 end`,
  // ai/runner.ts claim: queued, or running longer than the lease (process
  // clock).
  ai: untilUtc(sql`(
    select min(case when status = 'queued' then ${utc}
      else started_at + ${ms(AI_RUN_LEASE_MS)} end)
    from ai_run where status in ('queued', 'running')
      and ${partOn(sql`ai_run.organization_id`, "work")})`),
  // notifications/events.ts processNotificationEvents (now()).
  notification: untilLocal(sql`(
    select min(next_attempt_at) from notification_event
    where failed_at is null)`),
  // notifications/email.ts dispatchNotificationEmails (process clock).
  email: untilUtc(sql`(
    select min(greatest(next_attempt_at, lease_until))
    from notification_email where status = 'pending')`),
  // export/service.ts: queued or running with an expired lease, ready
  // archives that expire, and chunks of expired or failed exports.
  export: sql`least(
    ${untilUtc(sql`(
      select min(case
        when status = 'queued' then ${utc}
        when status = 'running' then coalesce(lease_until, ${utc})
        else expires_at end)
      from organization_export
      where status in ('queued', 'running')
        or (status = 'ready' and expires_at is not null))`)},
    ${now0(sql`select 1 from organization_export e
      where e.status in ('expired', 'failed') and exists (
        select 1 from organization_export_chunk c where c.export_id = e.id)`)})`,
  // domain/organization-deletion.ts processOrganizationDeletions.
  "organization-deletion": untilUtc(sql`(
    select min(case when status = 'scheduled' or lease_until is null
      then delete_after else greatest(delete_after, lease_until) end)
    from organization_deletion)`),
  // Code webhooks, completed sessions awaiting publication and outbox writes.
  code: sql`least(
    ${until(sql`(select min(publication_due_at) from agent_session)`)},
    ${untilLocal(sql`(
      select min(coalesce(lease_until, ${local}))
      from code_webhook_delivery where status = 'pending')`)},
    ${untilLocal(sql`(
      select min(case when status = 'queued'
        then next_attempt_at - interval '1 second' else lease_until end)
      from code_write where status in ('queued', 'sending'))`)})`,
  // code/reconcile.ts processDue (now()).
  "code-reconcile": untilLocal(sql`(
    select min(greatest(r.sync_due_at - interval '1 second', r.sync_lease_until))
    from code_repository r
    join code_connection c
      on c.organization_id = r.organization_id and c.id = r.connection_id
    where c.archived_at is null and c.status = 'active'
      and r.sync_due_at is not null
      and exists (
        select 1 from code_repository_project p
        where p.organization_id = r.organization_id
          and p.repository_id = r.id))`),
  // claims/dispatcher.ts activeOrganizations: live claims, or a Build or
  // Autopilot project with an online runner. The dispatcher also follows
  // events nothing signals (a check passing, an item becoming ready), so
  // while there is one it runs every interval, as before.
  factory: sql`case when exists (
      select 1 from work_item_claim
      where state in ('starting', 'active', 'waiting'))
    or exists (
      select 1 from autonomy_policy p join runner r
        on r.organization_id = p.organization_id
      where p.level <> 'assist'
        and ${partOn(sql`p.organization_id`, "factory")} and not r.hosted and r.revoked_at is null
        and r.last_seen_at > now() - ${ms(RUNNER_ONLINE_MS + 60_000)})
    then 0 end`,
  // agent-events/delivery.ts processAgentEventDeliveries and
  // agent-events/subscriptions.ts expireSubscriptions (process clock).
  "agent-events": untilUtc(sql`least(
    (select min(greatest(sub.next_attempt_at, sub.lease_until))
      from agent_event_subscription sub
      where sub.status = 'active' and exists (
        select 1 from agent_event e
        where e.user_id = sub.user_id
          and (sub.organization_id is null
            or e.organization_id = sub.organization_id)
          and e.seq > sub.cursor_seq)),
    (select min(refresh_before) from agent_event_subscription
      where kind = 'mcp' and status in (${sql.join(
        agentEventSubscription.steps.expire.from.map((s) => sql`${s}`),
        sql`, `,
      )})),
    (select min(case when t.revoked_at is not null then ${utc}
        else t.expires_at end)
      from agent_event_subscription sub
      join access_token t on t.id = sub.access_token_id
      where sub.status <> 'expired'
        and (t.revoked_at is not null or t.expires_at is not null)),
    (select min(coalesce(refresh_before + interval '7 days', ${utc}))
      from agent_event_subscription
      where kind = 'mcp' and status = 'expired'))`),
  // factory/responsibilities.ts fireDueSchedules, matchEvents, startPending.
  responsibilities: sql`least(
    ${until(sql`(
      select min(next_run_at) from agent_responsibility
      where state = 'active' and archived_at is null
        and ${partOn(sql`agent_responsibility.organization_id`, "factory")})`)},
    ${now0(sql`select 1 from agent_trigger_event where processed_at is null`)},
    ${until(sql`(
      select min(lease_until) from agent_responsibility_firing
      where status = 'pending'
        and ${partOn(sql`agent_responsibility_firing.organization_id`, "factory")})`)})`,
  // factory/sessions.ts recoverExpiredSessions and stopOvertimeSessions.
  "factory-leases": sql`least(
    ${until(sql`(
      select min(lease_expires_at) from agent_session
      where status in ('assigned', 'running', 'waiting'))`)},
    ${until(sql`(
      select min(coalesce(s.working_since, s.updated_at)
        + make_interval(secs => a.max_work_minutes * 60 - s.worked_seconds))
      from agent_session s join agent a on a.id = s.agent_id
      where s.status in ('assigned', 'running') and s.waiting_for is null
        and s.generation = 0 and a.kind = 'runner' and a.fleet_agent_id is null)`)})`,
  // factory/machines/recovery.ts recoverLostAttempts and keepParkedClaims:
  // while a session waits without a machine, its claim is renewed every
  // interval.
  machines: sql`least(
    ${until(sql`(
      select min(lease_expires_at) from session_attempt
      where state in ('assigned', 'running', 'waiting'))`)},
    ${now0(sql`select 1 from agent_session
      where status = 'waiting' and parked_at is not null`)})`,
  // factory/machines/versions.ts lookForVersions.
  "coding-agents": sql`least(
    ${until(sql`(
      select min(v.next_check_at) from coding_agent_version v
      where v.mode <> 'off' and exists (
        select 1 from runner r
        where r.organization_id = v.organization_id
          and r.protocol = 2 and r.revoked_at is null))`)},
    ${now0(sql`select 1 from runner r
      where r.protocol = 2 and r.revoked_at is null and not exists (
        select 1 from coding_agent_version v
        where v.organization_id = r.organization_id)`)})`,
  // channels/slack: inbound claimEvents and processSlackBackfills,
  // outbound claim (now()).
  slack: sql`least(
    ${untilLocal(sql`(
      select min(greatest(due_at, leased_until)) from slack_event
      where processed_at is null and failed_at is null
        and due_at is not null)`)},
    ${now0(sql`select 1 from channel_external_link
      where source = 'slack' and unlinked_at is null
        and backfilled_at is null and backfill_limit > 0
        and ${partOn(sql`channel_external_link.organization_id`, "work")}`)},
    ${untilLocal(sql`(
      select min(greatest(due_at, leased_until)) from channel_mirror
      where due_at is not null and failed_at is null
        and ${partOn(sql`channel_mirror.organization_id`, "work")})`)})`,
  // connectors/connectors.ts refreshDueConnectors (process clock).
  connectors: until(sql`(
    select min(greatest(
      coalesce(last_checked_at + ${ms(REFRESH_EVERY_MS)}, now()),
      coalesce(refresh_lease_until, now())))
    from connector where enabled)`),
  // domain/delivery.ts advanceProjectSchedule, for every automatic
  // project: now when it lacks an open or enough planned cycles, else when
  // the active cycle ends or, without one, the next planned one starts.
  // One pass over the open cycles, not three lookups per project.
  schedules: untilUtc(sql`(
    select min(case
      when cycles.project_id is null or cycles.planned < p.upcoming_iterations
      then ${utc}
      else coalesce(cycles.active_ends, cycles.planned_starts) end)
    from project p
    left join (
      select organization_id, project_id,
        count(*) filter (where state = 'planned') as planned,
        min(ends_at) filter (where state = 'active') as active_ends,
        min(starts_at) filter (where state = 'planned') as planned_starts
      from iteration where state <> 'completed'
      group by organization_id, project_id
    ) cycles on cycles.organization_id = p.organization_id
      and cycles.project_id = p.id
    where p.iteration_mode = 'automatic' and p.archived_at is null)`),
};

// Jobs that claim against the process clock (`utc` above, and the
// connectors' refresh). The planner measures their delays on the database's
// clock; a process clock behind it would wake them before they claim
// anything, and they would then wait a full interval.
const processClock = new Set<DueKey>([
  "ai",
  "email",
  "export",
  "organization-deletion",
  "agent-events",
  "connectors",
  "schedules",
]);
// Differences below this are latency, not clock skew.
const SKEW_MS = 1_000;

const statement = new PgDialect().sqlToQuery(
  sql`select ${sql.join(
    dueKeys.map(
      (key) => sql`(${branches[key]})::float8 as ${sql.identifier(key)}`,
    ),
    sql`, `,
  )}, (extract(epoch from now()) * 1000)::float8 as database_now`,
);

// The statement reads about 25 tables. Waiting for a lock on one of them (a
// migration's ACCESS EXCLUSIVE) must not keep every planned job asleep on
// the last plan: after this long the statement is cancelled and the run
// fails, so jobs poll at their intervals until the planner answers again.
export const PLAN_TIMEOUT_MS = 5_000;

export async function dueWork(
  db: Database,
  timeoutMs = PLAN_TIMEOUT_MS,
): Promise<Due> {
  const sent = Date.now();
  // The driver's query, not Drizzle's: only it can be cancelled.
  const { $client: client } = db as Database & { $client: Sql };
  const query = client.unsafe<Record<string, number | string | null>[]>(
    statement.sql,
    statement.params as never[],
  );
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    void query.cancel();
  }, timeoutMs);
  let rows;
  try {
    rows = await query;
  } catch (error) {
    if (!timedOut) throw error;
    throw Object.assign(
      new Error(
        `Planning background work did not answer within ${timeoutMs / 1000} s ` +
          "(a table it reads is locked, for example by a migration). " +
          "Jobs poll at their own intervals until it answers again.",
      ),
      { code: "PLAN_TIMEOUT" },
    );
  } finally {
    clearTimeout(timer);
  }
  const [row] = rows;
  const received = Date.now();
  // Database clock minus process clock, at the statement's middle.
  const skew = Number(row?.database_now ?? 0) - (sent + received) / 2;
  return Object.fromEntries(
    dueKeys.map((key) => {
      const value = row?.[key];
      if (value === null || value === undefined) return [key, null];
      const due = Number(value);
      // Exactly zero is work claimable now on any clock (queued rows: every
      // "now" in the statement is the same instant); other times are moved
      // onto the process clock when the two clocks disagree.
      return [
        key,
        processClock.has(key) && due !== 0 && Math.abs(skew) >= SKEW_MS
          ? due + skew
          : due,
      ];
    }),
  ) as Due;
}
