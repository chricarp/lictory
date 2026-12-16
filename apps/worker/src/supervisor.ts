import type { WorkKind } from "@lictory/core/jobs/signal";
import { describeError, type Log } from "@lictory/worker/log";

// Runs each background job in its own loop: at most one run in flight per
// job, immediate re-runs while a job reports more work, coalesced wake-ups
// from work signals and exponential backoff after failures. Loops never wait
// on each other, so one failing job cannot stall the rest. Correctness
// across several worker processes comes from the jobs themselves (leases,
// SKIP LOCKED, organization locks), not from here.
//
// An idle worker does not poll every queue on a clock. One planning job
// (`plans`) answers, in one statement, when each job's work is next due
// (jobs/due.ts); a job with a `due` key then sleeps until that time, or
// until its signal, and otherwise only runs after `fallbackMs`. The planner
// runs after other jobs' runs and every `intervalMs` of its own, which bounds
// how late work is found when its signal was lost. While the planner fails,
// every job polls at its `intervalMs` again.

export type JobContext = {
  // Aborts as soon as shutdown starts: stop before the next unit of work.
  stopping: AbortSignal;
  // Aborts when the shutdown budget is nearly spent: cancel external calls.
  cancel: AbortSignal;
};

export type JobResult = {
  // Run again right away (a full batch was processed).
  more?: boolean;
  counts?: Record<string, number>;
  // Whether the run did any work; by default, whether any count is above
  // zero. When a run the planner started did none, the plan was wrong for
  // this job: it waits its interval before the planner may start it again.
  worked?: boolean;
  // From the planning job: milliseconds until each `due` key's work is due
  // (zero or less: now), or null when none is waiting.
  due?: Record<string, number | null>;
};

export type Job = {
  name: string;
  // Work signal that wakes this job early.
  kind?: WorkKind;
  // How often the job polls. For a job with a `due` key: how long it waits
  // after a planned run that found nothing, so a due time that is early (or
  // a planner that is wrong) never makes it spin, and its polling period
  // while the planner fails. For the planner: how often it runs.
  intervalMs: number;
  // Its key in the planner's answer, and how long it may sleep when the
  // planner sees nothing due: the bound for work the planner cannot see.
  due?: { key: string; fallbackMs: number };
  // The planning job.
  plans?: boolean;
  // How long one run may take before the process reports itself stuck, when
  // it legitimately runs longer than the supervisor's default.
  stuckMs?: number;
  run(context: JobContext): Promise<JobResult>;
};

export type JobStatus = {
  name: string;
  running: boolean;
  runningSinceMs: number | null;
  lastSuccessAt: string | null;
  lastFailureAt: string | null;
  lastErrorCategory: string | null;
  consecutiveFailures: number;
  nextRunAt: string | null;
  runs: number;
};

type Loop = {
  job: Job;
  running: Promise<void> | null;
  startedAt: number | null;
  pending: boolean;
  timer: ReturnType<typeof setTimeout> | undefined;
  nextRunAt: number | null;
  // Whether the run in flight was started by a plan.
  planned: boolean;
  failures: number;
  runs: number;
  // When the last run ended, and when the last planned run that found
  // nothing did (cleared by a run that worked).
  endedAt: number | null;
  missedAt: number | null;
  lastSuccessAt: number | null;
  lastFailureAt: number | null;
  lastErrorCategory: string | null;
};

export function createSupervisor(
  jobs: Job[],
  options: {
    log: Log;
    // First retry delay after a failure; doubles up to `maxBackoffMs`.
    backoffMs?: number;
    maxBackoffMs?: number;
    // A run in flight longer than this makes the worker unhealthy.
    stuckMs?: number;
  },
) {
  const { log } = options;
  const backoffMs = options.backoffMs ?? 5_000;
  const maxBackoffMs = options.maxBackoffMs ?? 5 * 60_000;
  const stuckMs = options.stuckMs ?? 30 * 60_000;
  const stopping = new AbortController();
  const cancel = new AbortController();
  const context = { stopping: stopping.signal, cancel: cancel.signal };
  const loops: Loop[] = jobs.map((job) => ({
    job,
    running: null,
    startedAt: null,
    pending: false,
    timer: undefined,
    nextRunAt: null,
    planned: false,
    failures: 0,
    runs: 0,
    endedAt: null,
    missedAt: null,
    lastSuccessAt: null,
    lastFailureAt: null,
    lastErrorCategory: null,
  }));

  const planner = loops.find((loop) => loop.job.plans);
  // The planner's answers can be trusted: it ran and has not failed since.
  const planning = () =>
    planner?.failures === 0 && planner.lastSuccessAt !== null;

  // The next run of a planned job: when its work is due, but not sooner
  // than its interval after a planned run that found nothing, nor than a
  // second (or its interval, if shorter) after any run.
  const plannedAt = (loop: Loop, dueInMs: number) => {
    const { intervalMs } = loop.job;
    return Math.max(
      Date.now() + Math.max(0, dueInMs),
      loop.missedAt === null ? 0 : loop.missedAt + intervalMs,
      loop.endedAt === null ? 0 : loop.endedAt + Math.min(intervalMs, 1_000),
    );
  };

  const applyPlan = (due: Record<string, number | null>) => {
    for (const loop of loops) {
      const key = loop.job.due?.key;
      if (!key || loop.running || loop.failures > 0 || stopping.signal.aborted)
        continue;
      const dueInMs = due[key];
      if (dueInMs === null || dueInMs === undefined) continue;
      const at = plannedAt(loop, dueInMs);
      if (loop.nextRunAt === null || at < loop.nextRunAt)
        schedule(loop, at - Date.now(), true);
    }
  };

  // Without trustworthy plans, planned jobs poll at their interval again.
  const pollWithoutPlans = () => {
    for (const loop of loops) {
      if (!loop.job.due || loop.running || loop.failures > 0) continue;
      const at = (loop.endedAt ?? Date.now()) + loop.job.intervalMs;
      if (loop.nextRunAt === null || at < loop.nextRunAt)
        schedule(loop, Math.max(0, at - Date.now()));
    }
  };

  // Plans again soon after other runs (they change what is due): a burst
  // of runs is answered by one plan, and a busy worker plans at most once
  // a second.
  const PLAN_AFTER_MS = 200;
  const PLAN_GAP_MS = 1_000;
  const replan = () => {
    if (!planner || stopping.signal.aborted) return;
    if (planner.running) {
      planner.pending = true;
      return;
    }
    const at = Math.max(
      Date.now() + PLAN_AFTER_MS,
      (planner.endedAt ?? 0) + PLAN_GAP_MS,
    );
    if (planner.nextRunAt === null || planner.nextRunAt > at)
      schedule(planner, at - Date.now());
  };

  const schedule = (loop: Loop, delayMs: number, planned = false) => {
    clearTimeout(loop.timer);
    loop.nextRunAt = Date.now() + delayMs;
    loop.timer = setTimeout(() => tick(loop, planned), delayMs);
  };

  const tick = (loop: Loop, planned = false) => {
    if (stopping.signal.aborted) return;
    if (loop.running) {
      loop.pending = true;
      return;
    }
    clearTimeout(loop.timer);
    loop.timer = undefined;
    loop.nextRunAt = null;
    loop.planned = planned;
    loop.pending = false;
    loop.startedAt = Date.now();
    loop.running = run(loop);
  };

  const run = async (loop: Loop) => {
    const started = loop.startedAt!;
    let delay = loop.job.intervalMs;
    let failed = false;
    try {
      const result = await loop.job.run(context);
      const durationMs = Date.now() - started;
      const recovered = loop.failures > 0;
      loop.failures = 0;
      loop.lastSuccessAt = Date.now();
      const counts = result.counts ?? {};
      const worked = result.worked ?? Object.values(counts).some((n) => n > 0);
      if (worked || result.more) loop.missedAt = null;
      else if (loop.planned) loop.missedAt = Date.now();
      // Planned jobs sleep until the planner wakes them or their fallback.
      if (loop.job.due && planning()) delay = loop.job.due.fallbackMs;
      if (result.due) applyPlan(result.due);
      // Idle polls are not logged; work done and recoveries are.
      if (recovered || Object.values(counts).some((n) => n > 0))
        log("info", "worker.job", {
          job: loop.job.name,
          durationMs,
          ...counts,
          ...(recovered ? { recovered: true } : {}),
        });
      if (result.more) delay = 0;
    } catch (error) {
      failed = true;
      loop.failures++;
      loop.lastFailureAt = Date.now();
      const described = describeError(error);
      loop.lastErrorCategory = described.errorCategory;
      delay = Math.min(
        backoffMs * 2 ** (loop.failures - 1),
        Math.max(maxBackoffMs, loop.job.intervalMs),
      );
      if (loop === planner) pollWithoutPlans();
      log("error", "worker.job_failed", {
        job: loop.job.name,
        durationMs: Date.now() - started,
        consecutiveFailures: loop.failures,
        retryInMs: delay,
        ...described,
      });
    } finally {
      loop.runs++;
      loop.endedAt = Date.now();
      loop.running = null;
      loop.startedAt = null;
      if (!stopping.signal.aborted) {
        // A signal that arrived mid-run may describe work this run missed;
        // after a failure the backoff still wins.
        if (loop.pending && !failed) delay = loop === planner ? PLAN_GAP_MS : 0;
        loop.pending = false;
        schedule(loop, delay);
        if (loop !== planner) replan();
      }
    }
  };

  return {
    // Runs every job now, then on its own cadence.
    start() {
      for (const loop of loops) tick(loop);
    },
    // A work signal: run the matching jobs now, or once more after the run in
    // flight. Jobs backing off after a failure keep their backoff.
    signal(kind: WorkKind) {
      for (const loop of loops)
        if (loop.job.kind === kind && loop.failures === 0) tick(loop);
    },
    // Signals may have been missed (the LISTEN connection was down).
    wakeAll() {
      for (const loop of loops) if (loop.failures === 0) tick(loop);
    },
    status(): JobStatus[] {
      const iso = (ms: number | null) =>
        ms === null ? null : new Date(ms).toISOString();
      return loops.map((loop) => ({
        name: loop.job.name,
        running: Boolean(loop.running),
        runningSinceMs: loop.startedAt ? Date.now() - loop.startedAt : null,
        lastSuccessAt: iso(loop.lastSuccessAt),
        lastFailureAt: iso(loop.lastFailureAt),
        lastErrorCategory: loop.lastErrorCategory,
        consecutiveFailures: loop.failures,
        nextRunAt: iso(loop.nextRunAt),
        runs: loop.runs,
      }));
    },
    // Alive means every loop is either waiting for its next run or running
    // for less than `stuckMs`. Failing jobs (an unreachable code host or database)
    // are reported but do not make the process unhealthy: a restart would not
    // fix them, and the loops keep retrying.
    healthy() {
      if (stopping.signal.aborted) return false;
      const now = Date.now();
      return loops.every((loop) =>
        loop.running
          ? now - loop.startedAt! < (loop.job.stuckMs ?? stuckMs)
          : loop.timer !== undefined,
      );
    },
    // Stops scheduling, lets runs in flight finish, cancels their external
    // calls after `cancelAfterMs`, and gives up after `timeoutMs`. Resolves
    // true when nothing is left running. Anything cut off is recovered by
    // its lease.
    async stop({
      timeoutMs,
      cancelAfterMs,
    }: {
      timeoutMs: number;
      cancelAfterMs: number;
    }) {
      stopping.abort();
      for (const loop of loops) {
        clearTimeout(loop.timer);
        loop.timer = undefined;
        loop.nextRunAt = null;
      }
      const inflight = loops.flatMap((l) => (l.running ? [l.running] : []));
      if (!inflight.length) return true;
      const cancelling = setTimeout(() => cancel.abort(), cancelAfterMs);
      let deadline: ReturnType<typeof setTimeout> | undefined;
      const finished = await Promise.race([
        Promise.allSettled(inflight).then(() => true),
        new Promise<boolean>((resolve) => {
          deadline = setTimeout(() => resolve(false), timeoutMs);
        }),
      ]);
      clearTimeout(cancelling);
      clearTimeout(deadline);
      return finished;
    },
  };
}

export type Supervisor = ReturnType<typeof createSupervisor>;
