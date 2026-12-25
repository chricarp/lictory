import { jsonLog } from "@lictory/api/log";
import { sql } from "drizzle-orm";
import { Hono } from "hono";
import { authenticateAccessToken } from "@lictory/core/capabilities/access-tokens";
import {
  serverContext,
  serverEffects,
} from "@lictory/core/capabilities/server";
import { trackCommitted } from "@lictory/core/capabilities/workspace";
import { db } from "@lictory/core/db";
import { auth } from "@lictory/core/lib/auth";
import { matchesPlatformOrigin } from "@lictory/core/lib/auth-base-url";
import { requestSession } from "@lictory/core/lib/session-lookup";
import { encodeMcpResponse, handleMcpHttp } from "@lictory/core/mcp/server";
import { limit, MB, sameOriginWrites } from "@lictory/api/middleware";
import { eventRoutes } from "@lictory/api/routes/events";
import { intelligenceRoutes } from "@lictory/api/routes/intelligence";
import { documentRoutes, relayRoutes } from "@lictory/api/routes/public";
import { DEFAULT_BODY_LIMIT, webRoutes } from "@lictory/api/routes/web";
import { adminRoutes } from "@lictory/api/routes/admin";
import { machineRoutes } from "@lictory/api/routes/machine";
import { modelGatewayRoutes } from "@lictory/api/routes/model-gateway";
import { runnerRoutes } from "@lictory/api/routes/runner";
import { codeWebhookRoutes } from "@lictory/api/routes/code";
import { slackRoutes } from "@lictory/api/routes/slack";
import { tokenBuckets } from "@lictory/api/token-bucket";
import { createZeroEndpoints, validApiKey } from "@lictory/api/zero/server";

function rpcError(
  status: number,
  message: string,
  headers?: HeadersInit,
  data?: unknown,
  id: string | number | null = null,
) {
  return Response.json(
    {
      jsonrpc: "2.0",
      id,
      error: { code: -32000, message, ...(data === undefined ? {} : { data }) },
    },
    { status, headers },
  );
}
// Header values are ASCII, so ">" stands for the "→" of the JSON body; the
// places are named the same way in both.
const mcpChallenge = {
  "WWW-Authenticate":
    'Bearer realm="lictory", error="invalid_token", error_description="Use an agent\'s token from Factory > Agents > the agent > Connection, or a personal access token from Account settings > Access tokens."',
};

// JSON-RPC messages per access token on /api/mcp.
export const MCP_RATE = { capacity: 300, refillPerSecond: 5 };

export function createApp(options: { draining?: () => boolean } = {}) {
  const app = new Hono();

  // Per access token, counted in JSON-RPC messages (a batch counts each),
  // so a looping client cannot hammer the write path; a busy agent stays far
  // below it. In-process, like the runner protocol's buckets.
  const mcpRequests = tokenBuckets(MCP_RATE);

  app.get("/healthz", (c) => c.text("ok"));
  // Ready while the database answers and the process is not draining. An
  // answer counts for 30 s, so the health check (every 10 s) and monitors
  // query PostgreSQL at most twice a minute; a failure is never reused.
  let databaseAnsweredAt = Number.NEGATIVE_INFINITY;
  app.get("/readyz", async (c) => {
    if (options.draining?.()) return c.text("draining", 503);
    if (performance.now() - databaseAnsweredAt < 30_000) return c.text("ready");
    try {
      await db.execute(sql`select 1`);
      databaseAnsweredAt = performance.now();
      return c.text("ready");
    } catch {
      databaseAnsweredAt = Number.NEGATIVE_INFINITY;
      return c.text("database unavailable", 503);
    }
  });

  app.use("/api/*", sameOriginWrites);

  app.on(["GET", "POST"], "/api/auth/*", limit(1 * MB), (c) =>
    auth.handler(c.req.raw),
  );

  // Model Context Protocol (Streamable HTTP, stateless JSON responses).
  // External agents authenticate with a personal access token and act with
  // exactly that person's permissions.
  app.post("/api/mcp", limit(8 * MB, "Request too large."), async (c) => {
    const request = c.req.raw;
    // Browsers must not drive this endpoint from other sites (DNS
    // rebinding); non-browser MCP clients send no Origin.
    const origin = request.headers.get("origin");
    if (origin && !matchesPlatformOrigin(origin))
      return rpcError(403, "Invalid request origin.");
    const secret = /^Bearer\s+(.+)$/i
      .exec(request.headers.get("authorization") ?? "")?.[1]
      ?.trim();
    const token = secret ? await authenticateAccessToken(db, secret) : null;
    if (!token)
      return rpcError(
        401,
        "A valid Lictory access token is required. An agent's token comes from Factory → Agents → the agent → Connection (a new token is shown once); a person's own from Account settings → Access tokens. Revoked and expired tokens are refused.",
        mcpChallenge,
      );
    let payload: unknown;
    let parsed = true;
    try {
      payload = await request.json();
    } catch {
      parsed = false;
    }
    const cost = Array.isArray(payload) ? payload.length : 1;
    if (cost > MCP_RATE.capacity)
      return rpcError(
        413,
        `A batch holds at most ${MCP_RATE.capacity} messages; this one has ${cost}. Split it.`,
      );
    const taken = mcpRequests.take(token.tokenId, { cost });
    if (!taken.ok) {
      // A single request's error answers its id.
      const id = (payload as { id?: unknown } | null)?.id;
      return rpcError(
        429,
        `Too many requests with this access token (at most ${MCP_RATE.capacity} at once, then ${MCP_RATE.refillPerSecond} a second). Retry after ${taken.retryAfter} ${taken.retryAfter === 1 ? "second" : "seconds"}.`,
        {
          "Retry-After": String(taken.retryAfter),
          "Cache-Control": "no-store",
        },
        { retryAfterSeconds: taken.retryAfter },
        !Array.isArray(payload) &&
          (typeof id === "string" || typeof id === "number")
          ? id
          : null,
      );
    }
    if (!parsed)
      return Response.json(
        {
          jsonrpc: "2.0",
          id: null,
          error: { code: -32700, message: "Parse error" },
        },
        { status: 400 },
      );
    const ctx = serverContext(
      {
        userId: token.userId,
        surface: "mcp",
        tokenId: token.tokenId,
        agentName: token.name,
        agent: token.agent,
        parts: token.parts,
        access: token.access,
        client: request.headers.get("user-agent"),
      },
      request.headers,
    );
    const { body, status } = await handleMcpHttp(ctx, payload, {
      headers: request.headers,
    });
    if (body === null) return new Response(null, { status });
    const encoded = encodeMcpResponse(
      body,
      request.headers.get("accept-encoding"),
    );
    return new Response(encoded.body, {
      status,
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
        Vary: "Accept-Encoding",
        ...(encoded.encoding ? { "Content-Encoding": encoded.encoding } : {}),
      },
    });
  });
  // No server-initiated streams or sessions.
  app.on(
    ["GET", "DELETE"],
    "/api/mcp",
    () => new Response(null, { status: 405, headers: { Allow: "POST" } }),
  );

  // Zero's query and mutate endpoints, called by zero-cache only (the
  // reverse proxy blocks them publicly). Production requires the shared API
  // keys so a proxy misconfiguration cannot expose them.
  if (
    process.env.NODE_ENV === "production" &&
    (!process.env.ZERO_QUERY_API_KEY || !process.env.ZERO_MUTATE_API_KEY)
  )
    throw new Error(
      "ZERO_QUERY_API_KEY and ZERO_MUTATE_API_KEY are required in production.",
    );
  const zero = createZeroEndpoints(db, {
    onCommitted: (outcome, request) =>
      trackCommitted(
        serverEffects(
          { userId: outcome.userId, surface: "web" },
          request.headers,
        ),
        outcome,
      ),
  });
  const zeroSession = async (request: Request, key: string | undefined) => {
    if (!validApiKey(key, request.headers.get("x-api-key"))) return null;
    return (await requestSession(request.headers))?.user.id;
  };
  app.post("/api/zero/query", limit(1 * MB), async (c) => {
    const userID = await zeroSession(c.req.raw, process.env.ZERO_QUERY_API_KEY);
    if (!userID) return c.json({ error: "unauthorized" }, 401);
    return c.json(await zero.query(c.req.raw, userID));
  });
  app.post("/api/zero/mutate", limit(16 * MB), async (c) => {
    const userID = await zeroSession(
      c.req.raw,
      process.env.ZERO_MUTATE_API_KEY,
    );
    if (!userID) return c.json({ error: "unauthorized" }, 401);
    return c.json(await zero.mutate(c.req.raw, userID));
  });

  // The runner protocol: bearer runner credentials, its own body limits.
  app.route("/", runnerRoutes());
  // The machine protocol: a machine's own credential, its own body limits.
  app.route("/", machineRoutes());
  // The model gateway: the attempt's own key, its own body limit.
  app.route("/", modelGatewayRoutes());
  // Code host webhooks: their own body limit, signature authentication.
  app.route("/", codeWebhookRoutes());
  // Slack's Events API, interactivity and OAuth redirect: signed by Slack.
  app.route("/", slackRoutes());

  app.use("/api/*", limit(DEFAULT_BODY_LIMIT));
  app.route("/", webRoutes());
  app.route("/", adminRoutes());
  app.route("/", intelligenceRoutes());
  app.route("/", eventRoutes());
  app.all("/api/*", (c) =>
    c.json({ error: { category: "unavailable", message: "Not found." } }, 404),
  );
  app.route("/", relayRoutes());
  app.route("/", documentRoutes());

  app.onError((error, c) => {
    jsonLog("error", "api.unhandled", {
      path: c.req.path,
      error:
        error instanceof Error
          ? { name: error.name, message: error.message, stack: error.stack }
          : String(error),
    });
    return c.json(
      {
        error: {
          category: "server",
          message: "The operation failed unexpectedly. Retry shortly.",
        },
      },
      500,
    );
  });

  return app;
}
