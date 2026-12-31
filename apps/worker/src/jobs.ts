import type { Database } from "@lictory/core/domain/service";
import {
  advanceSchedules,
  dispatchNotificationEmails,
  processAiRuns,
  processDataExports,
  processDueOrganizationDeletions,
  processNotificationEvents,
  recoverExpiredSessions,
  leaveRetiredMachines,
  processCodeWork,
  reconcileCodeRepositories,
} from "@lictory/core/jobs";
import type { Analyzer } from "@lictory/core/ai/analyzer";
import { processChatRuns } from "@lictory/core/intelligence/chat/runner";
import { processHostedSessions } from "@lictory/core/factory/hosted/work";
import { hostedConfig } from "@lictory/core/factory/hosted/config";
import { runDispatcher } from "@lictory/core/claims/dispatcher";
import { pruneSlackEvents } from "@lictory/core/channels/slack/inbound";
import { slackChatProvider } from "@lictory/core/channels/slack/provider";
import { processAgentEventDeliveries } from "@lictory/core/agent-events/delivery";
import { purgeAgentEvents } from "@lictory/core/agent-events/feed";
import { processResponsibilities } from "@lictory/core/factory/responsibilities";
import {
  keepParkedClaims,
  recoverLostAttempts,
} from "@lictory/core/factory/machines/recovery";
import { wakeTaskLeads } from "@lictory/core/factory/task-tree";
import { expireMachineData } from "@lictory/core/factory/machines/retention";
import { lookForVersions } from "@lictory/core/factory/machines/versions";
import { refreshDueConnectors } from "@lictory/core/connectors/connectors";
import { recoverCalls } from "@lictory/core/gateway/open-calls";
import { refreshDueConnections } from "@lictory/core/gateway/checks";
import { forgetFormerMembers } from "@lictory/core/gateway/connections";
import { dueWork, type DueKey } from "@lictory/core/jobs/due";
import type { Job } from "@lictory/worker/supervisor";

export type WorkerConfig = ReturnType<typeof workerConfig>;

function milliseconds(
  env: Record<string, string | undefined>,
  name: string,
  fallback: number,
  minimum = 1,
) {
  const raw = env[name]?.trim();
  if (!raw) return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < minimum)
    throw new Error(`${name} must be an integer of at least ${minimum}.`);
  return value;
}

export function workerConfig(env: Record<string, string | undefined>) {
  const shutdownTimeoutMs = milliseconds(
    env,
    "WORKER_SHUTDOWN_TIMEOUT_MS",
    25_000,
  );
  return {
    aiIntervalMs: milliseconds(env, "WORKER_AI_INTERVAL_MS", 30_000),
    emailIntervalMs: milliseconds(env, "WORKER_EMAIL_INTERVAL_MS", 30_000),
    schedulesIntervalMs: milliseconds(
      env,
      "WORKER_SCHEDULES_INTERVAL_MS",
      5 * 60_000,
    ),
    factoryIntervalMs: milliseconds(env, "WORKER_FACTORY_INTERVAL_MS", 60_000),
    shutdownTimeoutMs,
    // External calls in flight are cancelled with this much budget left, so
    // interrupted work can still be handed back before the process exits.
    cancelAfterMs: Math.max(0, shutdownTimeoutMs - 5_000),
    stuckMs: milliseconds(env, "WORKER_STUCK_MS", 30 * 60_000),
    healthPort: milliseconds(env, "WORKER_HEALTH_PORT", 3003, 0),
    healthHost: env.WORKER_HEALTH_HOST?.trim()
      ? env.WORKER_HEALTH_HOST.trim()
      : "127.0.0.1",
    poolMax: milliseconds(env, "WORKER_DB_POOL_MAX", 4),
  };
}

// The planner (jobs/due.ts) answers when each job's work is next due, in one
// statement; jobs sleep until then or their signal. It also runs after other
// jobs' runs and every 30 seconds: that bounds work nothing signals (a
// runner coming online for the dispatcher, a resumed agent event
// subscription) and work whose signal was lost, at the polling period those
// had before (30 seconds; the dispatcher's minute is its own interval).
const PLAN_INTERVAL_MS = 30_000;
// A planned job runs at least this often even when the planner sees nothing
// due: the bound for work that becomes due in a way the planner does not
// know (a bug in it), at a few statements per job per quarter hour.
const FALLBACK_MS = 15 * 60_000;
const due = (key: DueKey) => ({ key, fallbackMs: FALLBACK_MS });

// The intervals below are each job's polling period while the planner
// fails, and the least time between two of its runs that find nothing.

// Notification events are woken by their signal; polling only picks up
// retries and signals lost while the connection was down.
const NOTIFICATION_INTERVAL_MS = 30_000;
const NOTIFICATION_BATCH = 50;
const EMAIL_BATCH = 20;
// Exports are rare and woken by their signal; polling only recovers leases.
const EXPORT_INTERVAL_MS = 60_000;
// Deletions fall due after a grace period of days; a few minutes' delay
// does not matter.
const DELETION_INTERVAL_MS = 5 * 60_000;
// Agent event webhooks are woken by their signal; polling picks up retries
// (30 seconds and up) and expiring MCP subscriptions.
const AGENT_EVENT_INTERVAL_MS = 30_000;
const AGENT_EVENT_BATCH = 20;
const AGENT_EVENT_PURGE_MS = 60 * 60_000;
// Leases last 90 seconds; checking twice a minute bounds the delay.
const FACTORY_LEASE_INTERVAL_MS = 30_000;
const FACTORY_LEASE_BATCH = 20;
// Machines' leases last 90 seconds.
const MACHINES_INTERVAL_MS = 15_000;
const MACHINES_BATCH = 50;
// A tool's versions are looked up every few hours; a new machine waits for
// the first answer.
const CODING_AGENTS_INTERVAL_MS = 60_000;
// Code host webhooks and writes are woken by their signal; polling picks up
// retries. Reconciliation runs often but only reads repositories that are
// due (every ten minutes each, at once after a link).
const CODE_INTERVAL_MS = 15_000;
const CODE_RECONCILE_INTERVAL_MS = 60_000;
// Slack: woken by stored events and queued messages; polling picks up
// retries whose backoff or Retry-After has passed.
const SLACK_INTERVAL_MS = 15_000;
const SLACK_BATCH = 25;
const SLACK_PRUNE_INTERVAL_MS = 60 * 60_000;
// Responsibilities: events are woken by their signal (written by the
// trigger outbox); polling fires schedules (to the quarter minute) and
// retries firings whose start was interrupted.
const RESPONSIBILITIES_INTERVAL_MS = 15_000;
// Connectors' tool lists are refreshed every few hours each; checking every
// ten minutes spreads them out.
const CONNECTOR_INTERVAL_MS = 10 * 60_000;
const CONNECTOR_BATCH = 5;
// Model connections are asked every six hours, or five minutes while one is
// broken. A call's hold ends two minutes after its server died.
const MODELS_INTERVAL_MS = 60_000;
const MODEL_CALL_BATCH = 100;
const MODEL_CONNECTION_BATCH = 5;

export function workerJobs(
  db: Database,
  config: WorkerConfig,
  options: {
    analyzer?: Analyzer;
    /**
     * Resolves once the AI provider settings are loaded. The AI and chat jobs
     * claim nothing before it does: a run claimed without its provider would
     * fail. A rejection fails the run, so the job backs off and tries again.
     */
    aiSettings?: () => Promise<void>;
  } = {},
): Job[] {
  const hosted = hostedConfig();
  return [
    {
      name: "planner",
      plans: true,
      intervalMs: PLAN_INTERVAL_MS,
      async run() {
        return { due: await dueWork(db) };
      },
    },
    ...Array.from({ length: 4 }, (_, index): Job => ({
      name: `chat-${index + 1}`,
      kind: "chat",
      due: due("chat"),
      intervalMs: 5_000,
      async run({ cancel }) {
        await options.aiSettings?.();
        const counts = await processChatRuns(db, { signal: cancel });
        return { more: counts.claimed > 0 && !cancel.aborted, counts };
      },
    })),
    // Hosted agents' sessions (docs/internals/factory.md#hosted-sessions):
    // each loop executes one session until it finishes, fails or waits on
    // a person (parked, holding no loop). Woken when a session is queued
    // or steered.
    ...Array.from({ length: hosted.perWorker }, (_, index): Job => ({
      name: `hosted-agents-${index + 1}`,
      kind: "hosted-agents",
      due: due("hosted-agents"),
      intervalMs: 5_000,
      // A session may work this long before it fails itself.
      stuckMs: hosted.maxWorkMs + 10 * 60_000,
      async run({ stopping, cancel }) {
        await options.aiSettings?.();
        const { claimed, ...counts } = await processHostedSessions(db, {
          stopping,
          cancel,
          config: hosted,
        });
        return {
          more: claimed > 0 && !stopping.aborted,
          counts: { claimed, ...counts },
        };
      },
    })),
    {
      name: "ai",
      kind: "ai",
      due: due("ai"),
      intervalMs: config.aiIntervalMs,
      // One run at a time: model calls are long, and the loop keeps going
      // while runs are queued.
      async run({ cancel }) {
        await options.aiSettings?.();
        const r = await processAiRuns(db, {
          analyzer: options.analyzer,
          limit: 1,
          signal: cancel,
        });
        return {
          more: r.completed + r.failed + r.superseded > 0 && !r.interrupted,
          counts: r,
        };
      },
    },
    {
      name: "notification",
      kind: "notification",
      due: due("notification"),
      intervalMs: NOTIFICATION_INTERVAL_MS,
      // Database work only: a batch commits or rolls back as a whole.
      async run() {
        const { claimed, ...counts } = await processNotificationEvents(db, {
          limit: NOTIFICATION_BATCH,
        });
        return {
          more: claimed === NOTIFICATION_BATCH,
          // An event with no recipients writes nothing but was handled.
          worked: claimed > 0,
          counts,
        };
      },
    },
    {
      name: "email",
      kind: "email",
      due: due("email"),
      intervalMs: config.emailIntervalMs,
      async run({ stopping }) {
        const { claimed, ...counts } = await dispatchNotificationEmails(db, {
          limit: EMAIL_BATCH,
          signal: stopping,
        });
        return { more: claimed === EMAIL_BATCH, counts };
      },
    },
    {
      name: "export",
      kind: "export",
      due: due("export"),
      intervalMs: EXPORT_INTERVAL_MS,
      // A large organization's export can take a while; it renews its lease.
      stuckMs: 6 * 60 * 60_000,
      // One export at a time; a long export renews its lease as it goes.
      async run({ stopping }) {
        const { claimed, ...counts } = await processDataExports(db, {
          signal: stopping,
        });
        return { more: claimed > 0 && !stopping.aborted, counts };
      },
    },
    {
      name: "organization-deletion",
      due: due("organization-deletion"),
      intervalMs: DELETION_INTERVAL_MS,
      // One large organization's deletion is one long transaction.
      stuckMs: 6 * 60 * 60_000,
      async run({ stopping }) {
        const { claimed, ...counts } = await processDueOrganizationDeletions(
          db,
          { signal: stopping },
        );
        return { more: claimed > 0 && !stopping.aborted, counts };
      },
    },
    {
      name: "code",
      kind: "code",
      due: due("code"),
      intervalMs: CODE_INTERVAL_MS,
      async run({ stopping }) {
        const { more, webhooks, writes } = await processCodeWork(db, {
          signal: stopping,
        });
        return {
          more: more && !stopping.aborted,
          counts: {
            webhooks: webhooks.processed,
            webhookFailures: webhooks.failed,
            writes: writes.succeeded,
            writeFailures: writes.failed,
          },
        };
      },
    },
    {
      name: "code-reconcile",
      // A reconciliation is woken with the code signal too, so a newly
      // linked repository is backfilled right away.
      kind: "code",
      due: due("code-reconcile"),
      intervalMs: CODE_RECONCILE_INTERVAL_MS,
      async run({ stopping }) {
        const counts = await reconcileCodeRepositories(db, {
          signal: stopping,
        });
        return { more: counts.due === 5 && !stopping.aborted, counts };
      },
    },
    {
      // The factory dispatcher (docs/internals/claims.md): expires claims,
      // completes work by its Definition of Done and starts claimable work
      // in Build and Autopilot projects. Woken by policy and claim changes.
      name: "factory",
      kind: "factory",
      due: due("factory"),
      intervalMs: config.factoryIntervalMs,
      async run({ stopping }) {
        const { failedOrganizations, ...counts } = await runDispatcher(db, {
          signal: stopping,
        });
        // Visiting an organization is not work: with live claims the
        // planner keeps the dispatcher due, and it runs every interval.
        const { organizations, ...done } = counts;
        if (failedOrganizations)
          throw Object.assign(
            new Error(
              `${failedOrganizations} organizations could not be dispatched.`,
            ),
            { name: "DispatchError" },
          );
        return {
          counts: { organizations, ...done },
          worked: Object.values(done).some((n) => n > 0),
        };
      },
    },
    {
      // Agent event deliveries to webhooks and MCP Events subscriptions
      // (docs/internals/agent-events.md), and the feed's retention.
      name: "agent-events",
      kind: "agent-events",
      due: due("agent-events"),
      intervalMs: AGENT_EVENT_INTERVAL_MS,
      async run({ stopping }) {
        const counts = await processAgentEventDeliveries(db, {
          limit: AGENT_EVENT_BATCH,
          signal: stopping,
        });
        return {
          more: counts.claimed === AGENT_EVENT_BATCH && !stopping.aborted,
          counts,
        };
      },
    },
    {
      // The agent event feed's retention.
      name: "agent-events-purge",
      intervalMs: AGENT_EVENT_PURGE_MS,
      async run() {
        return { counts: { purged: await purgeAgentEvents(db) } };
      },
    },
    {
      // Agents' responsibilities (docs/internals/agents-at-work.md): due
      // schedule slots and queued trigger events become firings, and each
      // firing's session starts as the agent's owner.
      name: "responsibilities",
      kind: "responsibilities",
      due: due("responsibilities"),
      intervalMs: RESPONSIBILITIES_INTERVAL_MS,
      async run({ stopping }) {
        const { more, counts } = await processResponsibilities(db, {
          signal: stopping,
        });
        return { more: more && !stopping.aborted, counts };
      },
    },
    {
      // Agent sessions whose runner stopped renewing its lease return to the
      // queue or fail after their attempts (claims also recover them).
      name: "factory-leases",
      due: due("factory-leases"),
      intervalMs: FACTORY_LEASE_INTERVAL_MS,
      async run() {
        const counts = await recoverExpiredSessions(db, {
          limit: FACTORY_LEASE_BATCH,
        });
        const { left } = await leaveRetiredMachines(db, FACTORY_LEASE_BATCH);
        return {
          more:
            Math.max(counts.requeued + counts.failed, left) >=
            FACTORY_LEASE_BATCH,
          counts: { ...counts, left },
        };
      },
    },
    {
      // Machines (docs/internals/factory.md#machines): sessions whose machine
      // went silent go back to the queue, and sessions that wait for a person
      // without a machine keep their claim.
      name: "machines",
      due: due("machines"),
      intervalMs: MACHINES_INTERVAL_MS,
      async run() {
        const recovered = await recoverLostAttempts(db, MACHINES_BATCH);
        await keepParkedClaims(db);
        await wakeTaskLeads(db);
        return { more: recovered === MACHINES_BATCH, counts: { recovered } };
      },
    },
    {
      name: "machine-retention",
      intervalMs: 60 * 60_000,
      async run() {
        return { counts: await expireMachineData(db) };
      },
    },
    {
      // The versions of the coding agents machines run, asked from their
      // registry.
      name: "coding-agents",
      due: due("coding-agents"),
      intervalMs: CODING_AGENTS_INTERVAL_MS,
      async run() {
        return { counts: { checked: await lookForVersions(db) } };
      },
    },
    {
      // Slack sync (docs/internals/channels.md#slack): stored Events API
      // deliveries in, queued Lictory messages out, then bounded imports.
      name: "slack",
      kind: "slack",
      due: due("slack"),
      intervalMs: SLACK_INTERVAL_MS,
      async run({ stopping }) {
        const inbound = await slackChatProvider.processInbound(db, {
          limit: SLACK_BATCH,
          signal: stopping,
        });
        const outbound = await slackChatProvider.processOutbound(db, {
          limit: SLACK_BATCH,
          signal: stopping,
        });
        return {
          more:
            (inbound.claimed === SLACK_BATCH ||
              outbound.claimed === SLACK_BATCH) &&
            !stopping.aborted,
          counts: {
            events: inbound.processed ?? 0,
            eventRetries: inbound.retried ?? 0,
            eventFailures: inbound.failed ?? 0,
            imported: inbound.imported ?? 0,
            sent: outbound.sent ?? 0,
            sendRetries: outbound.retried ?? 0,
            sendFailures: outbound.failed ?? 0,
          },
        };
      },
    },
    {
      name: "slack-prune",
      intervalMs: SLACK_PRUNE_INTERVAL_MS,
      async run() {
        return { counts: { removed: await pruneSlackEvents(db) } };
      },
    },
    {
      // Connectors (docs/internals/agents-at-work.md#connectors): their
      // servers' tool lists, refreshed so disappeared and changed tools are
      // disabled without waiting for an administrator to test.
      name: "connectors",
      due: due("connectors"),
      intervalMs: CONNECTOR_INTERVAL_MS,
      async run({ stopping }) {
        const counts = await refreshDueConnectors(db, {
          limit: CONNECTOR_BATCH,
        });
        return {
          more: counts.claimed === CONNECTOR_BATCH && !stopping.aborted,
          counts,
        };
      },
    },
    {
      // Models (docs/internals/models-and-money.md): calls whose server died
      // are written down, old answers of providers are asked for again, and
      // the keys of people who left are forgotten.
      name: "models",
      intervalMs: MODELS_INTERVAL_MS,
      async run({ stopping }) {
        const recovered = await recoverCalls(db, { limit: MODEL_CALL_BATCH });
        const forgotten = await forgetFormerMembers(db, {
          limit: MODEL_CONNECTION_BATCH,
        });
        const checked = stopping.aborted
          ? { claimed: 0, failed: 0 }
          : await refreshDueConnections(db, { limit: MODEL_CONNECTION_BATCH });
        return {
          more:
            (recovered === MODEL_CALL_BATCH ||
              forgotten === MODEL_CONNECTION_BATCH ||
              checked.claimed === MODEL_CONNECTION_BATCH) &&
            !stopping.aborted,
          counts: {
            recovered,
            forgotten,
            checked: checked.claimed,
            checkFailures: checked.failed,
          },
        };
      },
    },
    {
      name: "schedules",
      due: due("schedules"),
      intervalMs: config.schedulesIntervalMs,
      async run() {
        const { changedOrganizations, failedOrganizations } =
          await advanceSchedules(db);
        if (failedOrganizations)
          throw Object.assign(
            new Error(
              `${failedOrganizations} organization schedules could not be advanced.`,
            ),
            { name: "ScheduleError" },
          );
        return { counts: { changedOrganizations } };
      },
    },
  ];
}
