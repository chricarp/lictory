import { readFile } from "node:fs/promises";
import { Hono, type Context } from "hono";
import { ZodError, type z } from "zod";
import { db } from "@lictory/core/db";
import { DomainError } from "@lictory/core/domain/errors";
import {
  invalid,
  MachineError,
  type Machine,
} from "@lictory/core/factory/machines/base";
import {
  claim,
  machineProbe,
  stoppedEarly,
} from "@lictory/core/factory/machines/claim";
import { finished, released } from "@lictory/core/factory/machines/ending";
import {
  authenticateMachine,
  enroll,
} from "@lictory/core/factory/machines/enroll";
import { heartbeat } from "@lictory/core/factory/machines/heartbeat";
import type { Lease } from "@lictory/core/factory/machines/lease";
import {
  readInputs,
  started,
  takeEvents,
} from "@lictory/core/factory/machines/progress";
import {
  endedSessions,
  fileFor,
  gitCredential,
  keepConversation,
  keepFile,
  keepWork,
  readConversation,
  readWork,
  saveChange,
  secretsFor,
} from "@lictory/core/factory/machines/work";
import { env } from "@lictory/core/lib/env";
import { platformUrl } from "@lictory/core/lib/auth-base-url";
import {
  INSTALLER_PATH,
  bundlePath,
  releaseFile,
} from "@lictory/machine-protocol/releases";
import { plansFor } from "@lictory/core/gateway/sign-ins";
import { MAX_FILE } from "@lictory/machine-protocol/files";
import {
  claimRequest,
  CREDENTIAL_PREFIX,
  diffRequest,
  endedRequest,
  enrollRequest,
  eventsRequest,
  fileKeepRequest,
  fileReadRequest,
  finishRequest,
  gitCredentialRequest,
  heartbeatRequest,
  inputsRequest,
  MAX_SESSION,
  MAX_WORK,
  releaseRequest,
  secretsRequest,
  sessionRequest,
  startRequest,
  workReadRequest,
  workRequest,
  type ProtocolErrorKind,
} from "@lictory/machine-protocol/protocol";
import { jsonLog } from "@lictory/api/log";
import { poll } from "@lictory/api/long-poll";
import { MB, limit, noStore } from "@lictory/api/middleware";
import { tokenBuckets } from "@lictory/api/token-bucket";

// The machine protocol (docs/internals/factory.md#machines): outbound HTTPS
// from `lictory-machine`, authenticated with its own credential. Thin
// adapters over factory/machines, which own leases, fencing and every state
// change. A repeated call gets the first one's answer.

// A machine runs up to 128 sessions at once, and each saves, reports and
// listens on its own. The limit stops a runaway loop, it is no quota.
const BUCKET = tokenBuckets({ capacity: 1200, refillPerSecond: 80 });
const ENROLL = tokenBuckets({ capacity: 10, refillPerSecond: 10 / 60 });

// How long a session that some machine could take, but not this one, waits
// for the next look when nothing says that something changed.
const LOOK_AGAIN_MS = 15_000;

const statuses: Record<ProtocolErrorKind, number> = {
  invalid: 400,
  unauthorized: 401,
  lease_lost: 409,
  sequence_gap: 409,
  conflict: 409,
  rate_limited: 429,
  unavailable: 503,
};
const kinds: Partial<Record<DomainError["category"], ProtocolErrorKind>> = {
  conflict: "conflict",
  // It passes, and the machine tries again.
  unavailable: "unavailable",
};

function failure(error: unknown) {
  const known =
    error instanceof MachineError
      ? error
      : error instanceof DomainError
        ? new MachineError(kinds[error.category] ?? "invalid", error.message)
        : error instanceof ZodError
          ? invalid(
              `Lictory does not understand this request: ${error.issues[0]?.path.join(".")} ${error.issues[0]?.message}`,
            )
          : null;
  if (!known)
    jsonLog("error", "machine.error", {
      error: error instanceof Error ? error.message : String(error),
    });
  const { kind, message, acked } =
    known ??
    new MachineError("unavailable", "Lictory had an error. Trying again.");
  return Response.json(
    { error: { kind, message, ...(acked !== undefined && { acked }) } },
    {
      status: statuses[kind],
      headers: {
        ...noStore,
        ...(kind === "rate_limited" && { "Retry-After": "2" }),
      },
    },
  );
}
const slowDown = () =>
  new MachineError(
    "rate_limited",
    "Too many requests from this machine. Slow down.",
  );

const answer = (result: unknown) =>
  result instanceof Response
    ? result
    : Buffer.isBuffer(result)
      ? new Response(new Uint8Array(result), {
          headers: { ...noStore, "Content-Type": "application/octet-stream" },
        })
      : Response.json(result ?? { ok: true }, { headers: noStore });

async function machineOf(c: Context) {
  const credential = /^Bearer (\S+)$/.exec(
    c.req.header("authorization") ?? "",
  )?.[1];
  const machine = credential?.startsWith(CREDENTIAL_PREFIX)
    ? await authenticateMachine(db, credential)
    : null;
  if (!machine)
    throw new MachineError(
      "unauthorized",
      "This machine's credential is not valid any more. Connect the machine again.",
    );
  if (!BUCKET.take(machine.id).ok) throw slowDown();
  return machine;
}

const json = async <T extends z.ZodType>(
  c: Context,
  schema: T,
): Promise<z.output<T>> =>
  schema.parse(
    await c.req.json().catch(() => {
      throw invalid("The request is not JSON.");
    }),
  );
// One line of JSON, then bytes.
const HEAD = 4096;
async function bytes<T extends z.ZodType>(c: Context, schema: T) {
  const whole = Buffer.from(await c.req.arrayBuffer());
  const line = whole.subarray(0, HEAD).indexOf("\n");
  let about: unknown;
  try {
    about = JSON.parse(whole.subarray(0, Math.max(0, line)).toString());
  } catch {
    throw invalid("Say first, in one line of JSON, whose bytes these are.");
  }
  return { about: schema.parse(about), content: whole.subarray(line + 1) };
}

const by =
  (run: (machine: Machine, c: Context) => Promise<unknown>) =>
  async (c: Context) => {
    try {
      return answer(await run(await machineOf(c), c));
    } catch (error) {
      return failure(error);
    }
  };
const leaseOf = (
  c: Context,
  { leaseToken }: { leaseToken: string },
): Lease => ({
  attemptId: c.req.param("id") ?? "",
  leaseToken,
});
// A call about one attempt, whose body names its lease.
const held = <T extends z.ZodType<{ leaseToken: string }>>(
  schema: T,
  run: (machine: Machine, lease: Lease, body: z.output<T>) => Promise<unknown>,
) =>
  by(async (machine, c) => {
    const body = await json(c, schema);
    return run(machine, leaseOf(c, body), body);
  });
const heldBytes = <T extends z.ZodType<{ leaseToken: string }>>(
  schema: T,
  run: (
    machine: Machine,
    lease: Lease,
    about: z.output<T>,
    content: Buffer,
  ) => Promise<unknown>,
) =>
  by(async (machine, c) => {
    const { about, content } = await bytes(c, schema);
    return run(machine, leaseOf(c, about), about, content);
  });

export function machineRoutes() {
  const app = new Hono();

  // Public, like the installer itself. Serve only this build's archive and
  // use the configured origin even when a proxy rewrites the Host header.
  const dist = "apps/machine/dist";
  const release = async () => {
    const manifest = await readFile(`${dist}/release.json`, "utf8").catch(
      () => null,
    );
    return manifest && releaseFile.parse(JSON.parse(manifest));
  };
  const installer = async (c: Context, name: "install" | "docker") => {
    const bundle = await release();
    if (!bundle) return c.text("The machine program is not built.", 503);
    const script = await readFile(`${dist}/${name}.sh`, "utf8");
    const values: Record<string, string> = {
      URL: platformUrl(),
      VERSION: bundle.version,
      SHA256: bundle.sha256,
      IMAGE: bundle.image,
      SERVICE: env("LICTORY_MACHINE_SERVICE_IMAGE") ?? "",
    };
    return c.body(
      script.replace(/^([A-Z0-9]+)=@$/gm, (line, name: string) => {
        const value = values[name];
        return value === undefined
          ? line
          : `${name}='${value.replaceAll("'", "'\\''")}'`;
      }),
      200,
      { ...noStore, "Content-Type": "text/x-shellscript; charset=utf-8" },
    );
  };
  app.get(INSTALLER_PATH, (c) => installer(c, "install"));
  app.get("/api/machine/docker.sh", (c) => installer(c, "docker"));
  app.get("/api/machine/releases/:file", async (c) => {
    const bundle = await release();
    if (!bundle || c.req.path !== bundlePath(bundle.version))
      return c.notFound();
    return c.body(
      new Uint8Array(await readFile(`${dist}/machine.tar.gz`)),
      200,
      {
        "Content-Type": "application/gzip",
        "Cache-Control": "public, max-age=31536000, immutable",
      },
    );
  });

  // Exchanges a one-time registration token for the machine's credential.
  app.post("/api/machine/v1/enroll", limit(256 * 1024), async (c) => {
    try {
      const address =
        c.req.header("x-forwarded-for")?.split(",")[0]?.trim() ?? "direct";
      if (!ENROLL.take(address).ok) throw slowDown();
      return answer(await enroll(db, await json(c, enrollRequest)));
    } catch (error) {
      return failure(error);
    }
  });

  app.post(
    "/api/machine/v1/heartbeat",
    limit(MB),
    by(async (machine, c) =>
      heartbeat(db, machine, await json(c, heartbeatRequest)),
    ),
  );

  // The plans somebody at the machine can sign in to.
  app.post(
    "/api/machine/v1/plans",
    limit(8 * 1024),
    by(async (machine) => ({
      plans: await plansFor(db, machine),
    })),
  );

  // Long-polls for a session.
  app.post(
    "/api/machine/v1/claim",
    limit(8 * 1024),
    by(async (machine, c) => {
      const { wait, freeSlots } = await json(c, claimRequest);
      if (!freeSlots) return { assignment: null };
      const assignment = await poll(
        c,
        wait,
        async () => {
          // One statement while idle; the claim's transaction only when a
          // session could be claimed.
          const { queued, dueMs } = await machineProbe(db, machine);
          if (!queued) return { found: null, dueMs };
          const found = await claim(db, machine);
          return found
            ? { found }
            : {
                found: null,
                dueMs: Math.min(dueMs ?? Infinity, LOOK_AGAIN_MS),
                more: stoppedEarly(machine),
              };
        },
        (signal) => signal.organizationId === machine.organizationId,
      );
      return { assignment };
    }),
  );

  app.post(
    "/api/machine/v1/attempts/:id/start",
    limit(8 * 1024),
    held(startRequest, (machine, lease, body) =>
      started(db, machine, lease, body),
    ),
  );
  app.post(
    "/api/machine/v1/attempts/:id/git-credential",
    limit(8 * 1024),
    by(async (machine, c) => {
      const body = await json(c, gitCredentialRequest);
      const found = await gitCredential(
        db,
        machine,
        leaseOf(c, body),
        body.purpose,
      );
      // Null is an answer: this repository needs none.
      return Response.json(found, { headers: noStore });
    }),
  );
  // The project's secrets once more, after a crash.
  app.post(
    "/api/machine/v1/attempts/:id/secrets",
    limit(8 * 1024),
    held(secretsRequest, async (machine, lease) => ({
      secrets: await secretsFor(db, machine, lease),
    })),
  );
  app.post(
    "/api/machine/v1/attempts/:id/events",
    limit(4 * MB),
    held(eventsRequest, (machine, lease, body) =>
      takeEvents(db, machine, lease, body),
    ),
  );
  // Long-polls for what people say.
  app.post(
    "/api/machine/v1/attempts/:id/inputs",
    limit(8 * 1024),
    by(async (machine, c) => {
      const body = await json(c, inputsRequest);
      const lease = leaseOf(c, body);
      const read = async () =>
        (await readInputs(db, machine, lease, body.after))!;
      const first = await read();
      if (first.inputs.length || !body.wait)
        return {
          inputs: first.inputs,
          ...(first.parkForTasks && { parkForTasks: true }),
        };
      const inputs = await poll(
        c,
        body.wait,
        async () => {
          const next = await read();
          return next.inputs.length
            ? { found: next.inputs }
            : { found: null, dueMs: null };
        },
        (signal) => signal.sessionId === first.sessionId,
      );
      return { inputs: inputs ?? [] };
    }),
  );
  app.post(
    "/api/machine/v1/attempts/:id/diff",
    limit(MAX_WORK),
    held(diffRequest, (machine, lease, body) =>
      saveChange(db, machine, lease, body),
    ),
  );

  // Commits the code host did not take: one line of JSON, then the bundle.
  app.post(
    "/api/machine/v1/attempts/:id/work",
    limit(MAX_WORK + HEAD),
    heldBytes(workRequest, (machine, lease, about, bundle) =>
      keepWork(db, machine, lease, about, bundle),
    ),
  );
  app.post(
    "/api/machine/v1/attempts/:id/work/read",
    limit(8 * 1024),
    held(workReadRequest, (machine, lease, body) =>
      readWork(db, machine, lease, body.member, body.main),
    ),
  );
  // The agent's own files of its conversation.
  app.post(
    "/api/machine/v1/attempts/:id/session",
    limit(MAX_SESSION + HEAD),
    heldBytes(sessionRequest, (machine, lease, about, archive) =>
      keepConversation(db, machine, lease, about, archive),
    ),
  );
  app.post(
    "/api/machine/v1/attempts/:id/session/read",
    limit(8 * 1024),
    held(workReadRequest, (machine, lease) =>
      readConversation(db, machine, lease),
    ),
  );
  // Files the agent hands to people.
  app.post(
    "/api/machine/v1/attempts/:id/files",
    limit(MAX_FILE + HEAD),
    heldBytes(fileKeepRequest, (machine, lease, { name }, content) =>
      keepFile(db, machine, lease, name, content),
    ),
  );
  app.post(
    "/api/machine/v1/attempts/:id/files/read",
    limit(8 * 1024),
    held(fileReadRequest, (machine, lease, { id }) =>
      fileFor(db, machine, lease, id),
    ),
  );
  app.post(
    "/api/machine/v1/attempts/:id/ended",
    limit(256 * 1024),
    held(endedRequest, async (machine, lease, { jobs }) => ({
      ended: await endedSessions(db, machine, lease, jobs),
    })),
  );

  app.post(
    "/api/machine/v1/attempts/:id/finish",
    limit(8 * MB),
    held(finishRequest, (machine, lease, body) =>
      finished(db, machine, lease, body),
    ),
  );
  app.post(
    "/api/machine/v1/attempts/:id/release",
    limit(256 * 1024),
    held(releaseRequest, (machine, lease, body) =>
      released(db, machine, lease, body),
    ),
  );
  return app;
}
