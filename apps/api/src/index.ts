// First: stops with every configuration problem before other modules load.
import { jsonLog } from "@lictory/api/log";
import "@lictory/api/configuration";

import { getRequestListener } from "@hono/node-server";
import { installation } from "@lictory/core/factory/workspaces/access";
import { workspaceServer } from "@lictory/core/factory/workspaces/server";
import { requestSession } from "@lictory/core/lib/session-lookup";
import { closeDatabase, db } from "@lictory/core/db";
import { refreshAiAvailability } from "@lictory/core/domain/ai";
import { installCodeLoop } from "@lictory/core/code/loop";
import { installFactoryLoop } from "@lictory/core/factory/loop";
import { timing } from "@lictory/core/factory/machines/base";
import { keepPresence } from "@lictory/core/factory/machines/recovery";
import { closeGateway } from "@lictory/core/gateway/calls";
import {
  refreshAiState,
  watchAiSettings,
} from "@lictory/core/domain/ai-settings";
import { realtime } from "@lictory/core/domain/realtime";
import { flushAnalytics } from "@lictory/core/lib/analytics/server";
import { env, envInteger } from "@lictory/core/lib/env";
import { mailTransportSummary } from "@lictory/core/lib/mailer";
import { storageConfiguration } from "@lictory/core/storage";
import { createApp } from "@lictory/api/app";
import { closeLongPolls } from "@lictory/api/long-poll";
import { closeEventStreams } from "@lictory/api/routes/events";

// The Lictory API on Node: Better Auth, capabilities, MCP, Zero's query and
// mutate endpoints, event streams and the SPA document. Background work runs
// in the worker, never here.

// The factory loop's ports: agents in channels, session threads, claims
// following their sessions (docs/internals/factory.md#the-factory-loop).
installFactoryLoop(db);
// The code loop's ports: session workspaces and pull requests, Definition
// of Done evidence and Autopilot merges (docs/internals/code-hosts.md).
installCodeLoop(db);

const port = envInteger("PORT") ?? 3002;
const hostname = env("HOST") ?? "0.0.0.0";
const DRAIN_MS = envInteger("SHUTDOWN_TIMEOUT_MS") ?? 25_000;
// Partial mail settings stop the API (configuration rules); without any
// transport it starts with email disabled and a startup warning.
const mail = mailTransportSummary();

// AI provider settings stored from the admin console (the environment, when
// it configures AI, is already in effect). A database that cannot be read yet
// leaves AI as the environment says and the watcher retries.
await refreshAiState(db).catch((error: unknown) =>
  jsonLog("warn", "api.ai_settings_load_failed", {
    reason: error instanceof Error ? error.message : String(error),
  }),
);
watchAiSettings(db, {
  log: (event, detail) => jsonLog("info", event, { ...detail }),
});

// File storage is optional: without it attachments are disabled. A partial or
// malformed configuration stops the API with the variables to fix.
try {
  const files = storageConfiguration();
  jsonLog(
    "info",
    "api.storage",
    files
      ? {
          preset: files.preset,
          endpoint: files.endpoint ?? `aws:${files.region}`,
          bucket: files.bucket,
        }
      : {
          attachments: "disabled",
          reason: "No S3_* or R2_* storage settings.",
        },
  );
} catch (error) {
  jsonLog("error", "api.storage_invalid", {
    message: error instanceof Error ? error.message : String(error),
  });
  process.exit(1);
}

let phase: "serving" | "draining" | "closing" = "serving";
let inflight = 0;
const app = createApp({ draining: () => phase !== "serving" });

const server = workspaceServer(
  installation(db),
  requestSession,
  getRequestListener(async (request, env) => {
    // A client can send another request on a keep-alive socket after
    // server.close(). It must not reach the database while the pool closes.
    if (phase === "closing")
      return Response.json(
        { error: { kind: "unavailable", message: "Lictory is restarting." } },
        { status: 503, headers: { connection: "close", "retry-after": "1" } },
      );
    inflight++;
    try {
      return await app.fetch(request, env);
    } finally {
      inflight--;
    }
  }),
);
server.listen(port, hostname, () => {
  const address = server.address();
  jsonLog("info", "api.listening", {
    port: address && typeof address !== "string" ? address.port : port,
    hostname,
    mail,
  });
});

// Organizations still showing the AI provider state from before this start.
void refreshAiAvailability(db).then(
  (refreshed) =>
    refreshed &&
    jsonLog("info", "api.ai_availability_refreshed", { refreshed }),
  (error: unknown) =>
    jsonLog("warn", "api.ai_availability_refresh_failed", {
      reason: error instanceof Error ? error.message : String(error),
    }),
);

// Machines are not blamed for the time no process could hear them.
const heard = () =>
  keepPresence(db).catch((error: unknown) =>
    jsonLog("warn", "api.presence_failed", {
      reason: error instanceof Error ? error.message : String(error),
    }),
  );
void heard();
// Well within the third of a lease after which Lictory counts as away.
const presence = setInterval(
  () => void heard(),
  (timing.lease * 1000) / 9,
).unref();

// Stop advertising readiness first. A streaming call still needs the machine
// to renew its lease, and its workspace tunnel to stay open.
async function shutdown(signal: string) {
  if (phase !== "serving") return;
  phase = "draining";
  jsonLog("info", "api.shutdown", { signal, inflight });
  const forced = setTimeout(() => {
    jsonLog("error", "api.shutdown_timeout", { inflight });
    process.exit(1);
  }, DRAIN_MS + 5_000);
  forced.unref();
  const deadline = Date.now() + DRAIN_MS;
  await closeGateway(db, DRAIN_MS).catch(() => undefined);
  phase = "closing";
  clearInterval(presence);
  closeLongPolls();
  const closed = new Promise<void>((resolve) => server.close(() => resolve()));
  closeEventStreams();
  if ("closeIdleConnections" in server) server.closeIdleConnections();
  while (inflight > 0 && Date.now() < deadline)
    await new Promise((resolve) => setTimeout(resolve, 50));
  // A request already in flight may have started a call as the listener closed.
  await closeGateway(db, Math.max(0, deadline - Date.now())).catch(
    () => undefined,
  );
  await Promise.race([closed, new Promise((r) => setTimeout(r, 1_000))]);
  await flushAnalytics().catch(() => undefined);
  await realtime.close().catch(() => undefined);
  await closeDatabase().catch(() => undefined);
  process.exit(0);
}

process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
