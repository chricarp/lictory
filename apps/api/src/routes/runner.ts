import { jsonLog } from "@lictory/api/log";
import { Hono, type Context } from "hono";
import { z } from "zod";
import { CapabilityError, httpStatus } from "@lictory/core/capabilities/core";
import { toCapabilityError } from "@lictory/core/capabilities/errors";
import { linkedRepositories } from "@lictory/core/code/ports";
import { db } from "@lictory/core/db";
import { isFleet } from "@lictory/core/factory/entities";
import { DomainError } from "@lictory/core/domain/errors";
import { proxyModelStream } from "@lictory/core/factory/model-proxy";
import {
  MAX_POLL_SECONDS,
  claimRequest,
  completeRequest,
  eventsRequest,
  heartbeatRequest,
  limits,
  modelRequest,
  registerRequest,
  registrationRequest,
  releaseRequest,
  startRequest,
} from "@lictory/core/factory/protocol";
import {
  authenticateRunner,
  claimProbe,
  describeRegistration,
  heartbeat,
  registerRunner,
  revokeSelf,
  type RunnerRow,
} from "@lictory/core/factory/runners";
import {
  SequenceGap,
  appendRunnerEvents,
  claimSession,
  completeRun,
  modelAccess,
  readInputs,
  releaseRun,
  sessionStatusForRunner,
  sessionWorkspace,
  startRun,
} from "@lictory/core/factory/sessions";
import { RECHECK_MS, watchSignals } from "@lictory/core/factory/signals";
import { limit, noStore } from "@lictory/api/middleware";
import { tokenBuckets } from "@lictory/api/token-bucket";

// The runner protocol (docs/internals/factory.md#protocol): outbound HTTPS
// from `lictory-runner`, authenticated with its bearer runner credential.
// Thin adapters over factory/runners.ts and factory/sessions.ts, which own
// leases, fencing and every state change.

// Per-runner token buckets: bursts of event batches are fine, a runaway
// loop is not. In-process: each API replica limits independently.
const BUCKET = tokenBuckets({ capacity: 300, refillPerSecond: 20 });
// A fleet asks for all its machines and for the sessions that wait there.
const fleetRate = 80;
const FLEET = tokenBuckets({ capacity: 1200, refillPerSecond: fleetRate });
const REGISTER = tokenBuckets({ capacity: 10, refillPerSecond: 10 / 60 });

const rateLimited = () =>
  new CapabilityError(
    "validation",
    "Too many requests from this machine. Slow down and retry.",
    { status: 429, kind: "rate_limited", retryable: true },
  );

function failure(error: unknown) {
  if (error instanceof SequenceGap)
    return Response.json(
      {
        error: {
          category: "conflict",
          kind: "sequence_gap",
          message: error.message,
          acked: error.acked,
        },
      },
      { status: 409, headers: noStore },
    );
  const e = toCapabilityError(error);
  if (e.category === "server")
    jsonLog("error", "runner.error", {
      error: error instanceof Error ? error.message : String(error),
    });
  return Response.json(
    { error: e.toJSON() },
    {
      status: httpStatus(e),
      headers: {
        ...noStore,
        ...(e.details.kind === "rate_limited" ? { "Retry-After": "2" } : {}),
      },
    },
  );
}

const unauthorized = () =>
  new CapabilityError(
    "unauthorized",
    "This machine credential is invalid or revoked. Connect the machine again.",
    { kind: "revoked" },
  );

async function runnerOf(c: Context) {
  const secret = /^Bearer\s+(.+)$/i
    .exec(c.req.header("authorization") ?? "")?.[1]
    ?.trim();
  const runner = secret ? await authenticateRunner(db, secret) : null;
  if (!runner) throw unauthorized();
  if (!(isFleet(runner) ? FLEET : BUCKET).take(runner.id).ok)
    throw rateLimited();
  return runner;
}

async function body<T extends z.ZodType>(c: Context, schema: T) {
  const raw: unknown = await c.req.json().catch(() => {
    throw new CapabilityError("validation", "The request body is not JSON.");
  });
  return schema.parse(raw);
}

// Runs a handler for an authenticated runner and answers JSON.
function handle(run: (runner: RunnerRow, c: Context) => Promise<unknown>) {
  return async (c: Context) => {
    try {
      const runner = await runnerOf(c);
      const result = await run(runner, c);
      if (result instanceof Response) return result;
      return Response.json(result ?? { ok: true }, { headers: noStore });
    } catch (error) {
      return failure(error);
    }
  };
}

const sessionParam = (c: Context) => {
  const id = c.req.param("id");
  if (!id || id.length > 160)
    throw new DomainError("not_found", "This agent session does not exist.");
  return id;
};

const inputsRequest = startRequest.extend({
  after: z.number().int().nonnegative(),
  wait: z.number().int().min(0).max(MAX_POLL_SECONDS).default(MAX_POLL_SECONDS),
});

// Long-polls `check` until it yields or the wait ends. A watch on Factory
// signals matching `match` is set before each check, so what commits while
// the check runs wakes the wait; while the process's signal connection is
// up nothing else is read until a signal, `due` (milliseconds until the
// clock alone makes the check worth running, from the last check) or the
// deadline. A check that found nothing although `ready` said it might waits
// for a signal or a few seconds before trying again.
async function poll<T>(
  c: Context,
  seconds: number,
  check: () => Promise<
    { found: T } | { found: null; dueMs: number | null; ready?: boolean }
  >,
  match: Parameters<typeof watchSignals>[0],
) {
  const deadline = Date.now() + seconds * 1000;
  const abort = c.req.raw.signal;
  for (;;) {
    const watch = watchSignals(match);
    try {
      const result = await check();
      if (!("dueMs" in result)) return result.found;
      const left = deadline - Date.now();
      if (left <= 0 || abort.aborted) return null;
      const { dueMs, ready } = result;
      await watch.wait(
        Math.max(0, Math.min(left, ready ? RECHECK_MS : (dueMs ?? Infinity))),
        abort,
      );
    } finally {
      watch.close();
    }
  }
}

export function runnerRoutes() {
  const app = new Hono();

  // Answers a request that carries a registration token.
  const enrolling =
    (run: (c: Context) => Promise<unknown>) => async (c: Context) => {
      try {
        const address =
          c.req.header("x-forwarded-for")?.split(",")[0]?.trim() ?? "direct";
        if (!REGISTER.take(address).ok) throw rateLimited();
        return Response.json(await run(c), { headers: noStore });
      } catch (error) {
        return failure(error);
      }
    };

  // Whose registration token this is and what waits there, without spending
  // it: a fleet asks before it connects.
  app.post(
    "/api/runner/v1/registration",
    limit(8 * 1024),
    enrolling(async (c) => {
      const { token } = await body(c, registrationRequest);
      const registration = await describeRegistration(db, token);
      return {
        ...registration,
        repositories: registration.personal
          ? []
          : await linkedRepositories(db, registration.organizationId),
      };
    }),
  );

  // Exchanges a one-time registration token for a runner credential.
  app.post(
    "/api/runner/v1/register",
    limit(64 * 1024),
    enrolling(async (c) => registerRunner(db, await body(c, registerRequest))),
  );

  // A runner that leaves for good ends its own credential.
  app.post(
    "/api/runner/v1/revoke",
    limit(8 * 1024),
    handle((runner) => revokeSelf(db, runner)),
  );

  app.post(
    "/api/runner/v1/heartbeat",
    limit(256 * 1024),
    handle(async (runner, c) => {
      const report = await body(c, heartbeatRequest);
      const result = await heartbeat(db, runner, report);
      return report.fleet
        ? { ...result, requestsPerSecond: fleetRate }
        : result;
    }),
  );

  // Long-polls for an assignment; 204 when nothing was claimable in time.
  app.post(
    "/api/runner/v1/claim",
    limit(8 * 1024),
    handle(async (runner, c) => {
      const { wait } = await body(c, claimRequest);
      const assignment = await poll(
        c,
        wait,
        async () => {
          // One statement while idle; the claim's transaction only when a
          // session could be claimed or a lease or work limit ran out.
          const probe = await claimProbe(db, runner);
          const due = probe.dueMs !== null && probe.dueMs <= 0;
          if (!probe.queued && !due) return { found: null, dueMs: probe.dueMs };
          const found = await claimSession(db, runner);
          return found
            ? { found }
            : { found: null, dueMs: probe.dueMs, ready: true };
        },
        (signal) => signal.organizationId === runner.organizationId,
      );
      return (
        assignment ?? new Response(null, { status: 204, headers: noStore })
      );
    }),
  );

  app.post(
    "/api/runner/v1/sessions/:id/start",
    limit(8 * 1024),
    handle(async (runner, c) => {
      const { leaseToken } = await body(c, startRequest);
      return startRun(db, runner, sessionParam(c), leaseToken);
    }),
  );

  app.post(
    "/api/runner/v1/sessions/:id/events",
    limit(limits.batchBytes + 64 * 1024),
    handle(async (runner, c) => {
      const { leaseToken, events, usage, jobUrl } = await body(
        c,
        eventsRequest,
      );
      return appendRunnerEvents(
        db,
        runner,
        sessionParam(c),
        leaseToken,
        events,
        undefined,
        usage,
        jobUrl,
      );
    }),
  );

  // Long-polls the steering inbox after `after`.
  app.post(
    "/api/runner/v1/sessions/:id/inputs",
    limit(8 * 1024),
    handle(async (runner, c) => {
      const id = sessionParam(c);
      const { leaseToken, after, wait } = await body(c, inputsRequest);
      // The first read checks (and renews) the lease even when idle.
      const first = await readInputs(db, runner, id, leaseToken, after);
      if (first.inputs.length || wait === 0) return first;
      const found = await poll(
        c,
        wait,
        async () => {
          const current = await sessionStatusForRunner(db, runner, id);
          // Read again only when something new may be there. Checked every
          // few seconds even with signals: losing the session to a stop
          // or a revocation sends none.
          if (current && current.inputSequence <= after)
            return { found: null, dueMs: null, ready: true };
          const next = await readInputs(db, runner, id, leaseToken, after);
          return next.inputs.length
            ? { found: next }
            : { found: null, dueMs: null, ready: true };
        },
        (signal) => signal.sessionId === id,
      );
      return found ?? (await readInputs(db, runner, id, leaseToken, after));
    }),
  );

  app.post(
    "/api/runner/v1/sessions/:id/workspace",
    limit(8 * 1024),
    handle(async (runner, c) => {
      const { leaseToken } = await body(c, startRequest);
      return sessionWorkspace(db, runner, sessionParam(c), leaseToken);
    }),
  );

  app.post(
    "/api/runner/v1/sessions/:id/complete",
    limit(64 * 1024),
    handle(async (runner, c) => {
      const request = await body(c, completeRequest);
      return completeRun(db, runner, sessionParam(c), request);
    }),
  );

  // A runner that cannot run it now, or is shutting down, hands the session
  // back to the queue.
  app.post(
    "/api/runner/v1/sessions/:id/release",
    limit(8 * 1024),
    handle(async (runner, c) => {
      const { leaseToken, usage, reason } = await body(c, releaseRequest);
      return releaseRun(
        db,
        runner,
        sessionParam(c),
        leaseToken,
        undefined,
        usage,
        reason,
      );
    }),
  );

  // The built-in harness's model calls, streamed as NDJSON.
  app.post(
    "/api/runner/v1/sessions/:id/model",
    limit(limits.modelRequestBytes, "The model request is too large."),
    handle(async (runner, c) => {
      const { leaseToken, call } = await body(c, modelRequest);
      await modelAccess(db, runner, sessionParam(c), leaseToken);
      const stream = await proxyModelStream(call, {
        signal: c.req.raw.signal,
      });
      return new Response(stream, {
        headers: {
          ...noStore,
          "Content-Type": "application/x-ndjson; charset=utf-8",
        },
      });
    }),
  );

  return app;
}
