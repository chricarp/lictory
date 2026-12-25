import type { IncomingMessage } from "node:http";
import type { ModelWire } from "@lictory/machine-protocol/profiles";
import type { Database } from "@lictory/core/domain/service";
import {
  callFailed,
  callWorked,
  type Failure,
} from "@lictory/core/gateway/breaker";
import {
  releaseHold,
  reserve,
  type Estimate,
} from "@lictory/core/gateway/budgets";
import {
  AttemptEnded,
  callsOf,
  gatewayTimes,
  grantOf,
  logError,
  type Grant,
} from "@lictory/core/gateway/calls";
import { credentialRefused } from "@lictory/core/gateway/checks";
import { GATEWAY_KEY } from "@lictory/core/gateway/grant";
import { isInstallation } from "@lictory/core/gateway/models";
import { costOf, Meter, mostOf } from "@lictory/core/gateway/meter";
import {
  endpointOf,
  redactStream,
  targetFor,
  wirePaths,
  withoutSecret,
} from "@lictory/core/gateway/providers";
import { readRequest, type ModelRequest } from "@lictory/core/gateway/request";
import { RequestProblem } from "@lictory/core/gateway/scan";
import {
  decoded,
  readSmall,
  send,
  UpstreamError,
} from "@lictory/core/gateway/upstream";

// What coding tools call for their models, authenticated by the attempt's own
// key. A request goes on as the coding tool wrote it and the answer comes
// back as the provider sent it: the gateway changes the key, checks the
// model, and reads the usage as it passes.

const MAX_BODY = 32 * 1024 * 1024;
const MAX_CALLS = 64;

class GatewayError extends Error {
  constructor(
    readonly status: number,
    readonly type: string,
    message: string,
    readonly headers: Record<string, string> = { "x-should-retry": "false" },
  ) {
    super(message);
  }
}
// One shape both the Anthropic and the OpenAI clients read.
const errorBody = ({ type, message }: GatewayError) =>
  JSON.stringify({
    type: "error",
    error: { type, message, code: type, param: null },
  });
const errorHeaders = (error: GatewayError) => ({
  "content-type": "application/json",
  "cache-control": "no-store",
  ...error.headers,
});
const ended = () =>
  new GatewayError(401, "authentication_error", new AttemptEnded().message);
function asGatewayError(error: unknown, connection?: string): GatewayError {
  if (error instanceof GatewayError) return error;
  if (error instanceof AttemptEnded) return ended();
  if (error instanceof RequestProblem)
    return error.kind === "model"
      ? new GatewayError(404, "not_found_error", error.message)
      : new GatewayError(400, "invalid_request_error", error.message);
  if (error instanceof UpstreamError)
    return new GatewayError(
      502,
      "api_error",
      `${connection ?? "The model provider"} did not answer. ${error.message}`,
      {},
    );
  logError("gateway.failed", error);
  return new GatewayError(
    500,
    "api_error",
    "The model gateway failed. Lictory's log has the details.",
    {},
  );
}

async function authenticate(db: Database, request: Request): Promise<Grant> {
  const key =
    /^Bearer (\S+)$/i.exec(request.headers.get("authorization") ?? "")?.[1] ??
    request.headers.get("x-api-key") ??
    "";
  const grant = key.startsWith(GATEWAY_KEY) ? await grantOf(db, key) : null;
  if (!grant) throw ended();
  return grant;
}

async function readBody(request: Request): Promise<Buffer> {
  const tooLarge = () =>
    new GatewayError(
      413,
      "request_too_large",
      "The request is larger than 32 MB.",
    );
  if (Number(request.headers.get("content-length")) > MAX_BODY)
    throw tooLarge();
  const parts: Uint8Array[] = [];
  let size = 0;
  const reader = request.body?.getReader();
  for (;;) {
    const next = await reader?.read();
    if (!next || next.done) break;
    size += next.value.byteLength;
    if (size > MAX_BODY) throw tooLarge();
    parts.push(next.value);
  }
  return Buffer.concat(parts, size);
}

const forwarded = [
  "accept",
  "openai-beta",
  "anthropic-version",
  "anthropic-beta",
];
function requestHeaders(request: Request): Record<string, string> {
  const headers: Record<string, string> = {
    "content-type": "application/json",
  };
  for (const name of forwarded) {
    const value = request.headers.get(name);
    if (value !== null) headers[name] = value;
  }
  return headers;
}
const passes =
  /^(content-type|content-encoding|retry-after|retry-after-ms|x-should-retry|request-id|x-request-id|anthropic-ratelimit-.+|x-ratelimit-.+)$/;
const responseHeaders = (
  response: IncomingMessage,
  secret: string | null,
): Record<string, string> =>
  Object.fromEntries(
    Object.entries(response.headers).flatMap(([name, value]) =>
      passes.test(name) &&
      value !== undefined &&
      !(secret && String(value).includes(secret))
        ? [[name, String(value)]]
        : [],
    ),
  );

// Endpoints that refused `stream_options`, by connection and address, and
// when they did.
const withoutUsage = new Map<string, number>();
const usageKey = ({ id, baseUrl }: Grant["connection"]) => `${id} ${baseUrl}`;
const asksForUsage = (connection: Grant["connection"]) =>
  Date.now() - (withoutUsage.get(usageKey(connection)) ?? 0) > 3_600_000;

// Remembered for when the agent gives up over it. Failing to write that down
// must not fail the call.
const noteFailure = (db: Database, grant: Grant, failure: Failure) =>
  callFailed(db, grant, failure).catch((error: unknown) =>
    logError("gateway.failure_not_noted", error),
  );

// A provider may quote the request, down to a tool name, in its message.
function emptyAccount(
  { status, body }: Refused,
  provider: Grant["connection"]["provider"],
) {
  if (status === 402) return true;
  if (![400, 403, 429].includes(status)) return false;
  try {
    const { error } = JSON.parse(body) as {
      error?: {
        type?: string;
        code?: string;
        message?: string;
        details?: { reason?: string; "@type"?: string }[];
      };
    };
    if (!error) return false;
    if (provider === "google" || provider === "vertex")
      return (
        Array.isArray(error.details) &&
        error.details.some(
          (detail) =>
            detail?.["@type"] === "type.googleapis.com/google.rpc.ErrorInfo" &&
            detail.reason === "BILLING_DISABLED",
        )
      );
    if (provider === "anthropic")
      return (
        error.type === "billing_error" ||
        (error.type === "invalid_request_error" &&
          error.message ===
            "Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits.")
      );
    return (
      [error.code, error.type].some(
        (code) =>
          code === "insufficient_quota" ||
          code === "billing_hard_limit_reached",
      ) ||
      error.message ===
        "You exceeded your current quota, please check your plan and billing details." ||
      error.message === "Billing hard limit has been reached."
    );
  } catch {
    return false;
  }
}

// What a refusal says about the provider. Null: it is about this request, and
// the agent's to fix.
function failureOf(
  refused: Refused,
  { name, provider }: Grant["connection"],
): Failure | null {
  const { status, headers } = refused;
  if (emptyAccount(refused, provider))
    return {
      cause: "provider",
      text: `The account of ${name} has no credit left.`,
      sure: true,
    };
  if (status === 429) {
    const ms =
      Number(headers["retry-after-ms"]) ||
      Number(headers["retry-after"]) * 1000 ||
      Date.parse(headers["retry-after"] ?? "") - Date.now();
    return {
      cause: "rate_limit",
      text: `${name} limits how much it is used.`,
      ...(ms > 0 && {
        until: new Date(Date.now() + Math.min(ms, 86_400_000)),
      }),
    };
  }
  if (status === 401)
    return {
      cause: "provider",
      text: `${name} refuses its key. Somebody has to replace it.`,
      sure: true,
    };
  if (status >= 500 || status === 408 || status === 403)
    return {
      cause: "provider",
      text: `${name} is not answering (${status}).`,
    };
  return null;
}

// Holds the most a call may use, and waits its turn when the budget has room
// that calls in flight may still use.
async function holdBudget(
  db: Database,
  grant: Grant,
  id: string,
  most: Estimate,
  request: ModelRequest,
  signal: AbortSignal,
): Promise<void> {
  const until = Date.now() + gatewayTimes.waitMs;
  const { connection } = grant;
  // What it used at least, if this process dies before the provider says.
  const least = new Meter(
    connection.wires[0]!,
    false,
    request.body.length,
    request.premium !== null,
  ).read();
  const call = {
    id,
    organizationId: grant.organizationId,
    projectId: grant.projectId,
    agentId: grant.agentId,
    participantId: grant.participantId,
    sessionId: grant.sessionId,
    attemptId: grant.attemptId,
    connectionId: connection.id,
    requestedById: grant.requestedById,
    model: request.model,
    inputTokens: least.parts[0]!.input,
    costMicroUsd: costOf(least, request.model, connection),
  };
  for (let pause = 250; ; pause = Math.min(2000, pause * 1.5)) {
    signal.throwIfAborted();
    const answer = await reserve(db, call, most);
    if ("held" in answer) return;
    // Neither client retries a 402, and both show its message.
    if ("refused" in answer) {
      // Without a time it is the price that is missing, and a person has to
      // set it.
      if (answer.until)
        await noteFailure(db, grant, {
          cause: "budget",
          text: answer.refused,
          until: answer.until,
        });
      throw new GatewayError(402, "billing_error", answer.refused);
    }
    if (Date.now() >= until)
      throw new GatewayError(
        429,
        "rate_limit_error",
        "The budget is nearly spent and other calls are using what is left. Try again in a moment.",
        { "retry-after": "30" },
      );
    await new Promise<void>((resolve) => {
      const wake = () => {
        clearTimeout(timer);
        signal.removeEventListener("abort", wake);
        resolve();
      };
      const timer = setTimeout(wake, pause);
      signal.addEventListener("abort", wake);
    });
  }
}

async function forward(
  db: Database,
  incoming: Request,
  wire: ModelWire,
  counting = false,
): Promise<Response> {
  const calls = callsOf(db);
  const grant = await authenticate(db, incoming);
  const { connection } = grant;
  if (!connection.wires.includes(wire))
    throw new GatewayError(
      404,
      "not_found_error",
      `${connection.name} does not speak this protocol. Choose another connection for this agent.`,
    );
  // An agent has a handful of calls open. This many is a runaway, and each
  // holds its request in memory.
  if (calls.count(grant.attemptId) >= MAX_CALLS)
    throw new GatewayError(
      429,
      "rate_limit_error",
      "This session has too many model calls open.",
      { "retry-after": "5" },
    );
  const encoding = incoming.headers.get("content-encoding");
  if (encoding && encoding !== "identity")
    throw new GatewayError(
      415,
      "invalid_request_error",
      "Send the request body uncompressed.",
    );

  const call = calls.begin(grant);
  const signal = AbortSignal.any([incoming.signal, call.end.signal]);
  const id = crypto.randomUUID();
  let request: ModelRequest;
  let meter: Meter | null = null;
  let atMost = 0;
  let settled = false;
  let recorded: Promise<void> | undefined;
  const recordUsage = () =>
    (recorded ??= calls.settle(
      { id, grant, model: request.model, atMost },
      meter!.read(),
    ));
  // Ends the call once, however it ended, with what is known of its use.
  const finish = async (record: boolean) => {
    if (settled) return;
    settled = true;
    call.close();
    if (record && !counting) {
      meter ??= new Meter(
        wire,
        false,
        request.body.length,
        request.premium !== null,
      );
      await recordUsage();
      // A hold that is not released runs out by itself.
    } else if (call.holdId) await releaseHold(db, id).catch(() => undefined);
  };
  // Measures only the time spent waiting for the provider, never waits for a
  // budget or for a slow client.
  let waiting = Infinity;
  let timedOut = false;
  const silent = () =>
    timedOut || (signal.aborted && performance.now() - waiting >= 90_000);
  const unavailable = (): Failure => ({
    cause: "provider",
    text: `${connection.name} is not answering.`,
  });
  let told: Promise<void> | undefined;
  // Says once how the provider did, for the sessions that need it.
  const judge = (failed: boolean) =>
    (told ??= counting
      ? Promise.resolve()
      : failed
        ? noteFailure(
            db,
            grant,
            silent()
              ? { ...unavailable(), sure: true }
              : {
                  cause: "provider",
                  text: `${connection.name} stopped in the middle of an answer.`,
                },
          )
        : callWorked(db, grant).catch((error: unknown) =>
            logError("gateway.success_not_noted", error),
          ));
  let response: IncomingMessage;
  let secret: string | null;
  let privateHost: string | undefined;
  try {
    const sentBody = await readBody(incoming);
    request = readRequest(
      sentBody,
      wire,
      grant.models,
      asksForUsage(connection),
      grant.hostsLimited,
    );
    if (!counting) {
      const { tokens, microUsd } = mostOf(
        { ...request, bytes: request.body.length },
        connection,
      );
      atMost = microUsd ?? 0;
      const unknown =
        microUsd === null
          ? `The price of ${request.model} is unknown. Set it on ${connection.name}.`
          : request.premium &&
            `The price of the ${request.premium} tier is unknown. Turn it off in the agent.`;
      await holdBudget(
        db,
        grant,
        id,
        unknown ? { tokens, unknown } : { tokens, microUsd: atMost },
        request,
        signal,
      );
      call.holdId = id;
    }
    const endpoint = endpointOf(connection);
    const target = await targetFor(
      endpoint,
      counting ? "count_tokens" : wirePaths[wire],
    );
    if (isInstallation(connection)) privateHost = new URL(target.url).host;
    // Vertex gets a short-lived access token, not the stored key file.
    secret =
      target.headers.authorization?.slice("Bearer ".length) ?? endpoint.secret;
    const post = async (body: Buffer) => {
      // The upload, a budget wait, a token exchange or an earlier answer can
      // outlive a lease or a key.
      const latest = await authenticate(db, incoming);
      if (
        latest.connection.secret !== connection.secret ||
        (isInstallation(connection) &&
          (connection.provider !== latest.connection.provider ||
            endpointOf(latest.connection).secret !== endpoint.secret ||
            endpointOf(latest.connection).baseUrl !== endpoint.baseUrl))
      )
        throw ended();
      waiting = performance.now();
      return send(
        target,
        { method: "POST", body, headers: requestHeaders(incoming) },
        signal,
        () => {
          timedOut = true;
        },
      );
    };
    response = await post(request.body);
    if (response.statusCode! >= 300) {
      let refused = await refusedBy(response, secret, connection.name);
      if (
        request.usageAsked &&
        [400, 422].includes(response.statusCode!) &&
        /stream_options|include_usage/.test(refused.body)
      ) {
        // This server does not know the question. Its streams are estimated
        // from now on.
        withoutUsage.set(usageKey(connection), Date.now());
        request = readRequest(
          sentBody,
          wire,
          grant.models,
          false,
          grant.hostsLimited,
        );
        response = await post(request.body);
        if (response.statusCode! >= 300)
          refused = await refusedBy(response, secret, connection.name);
      }
      if (response.statusCode! >= 300) {
        await finish(false);
        const failure = counting ? null : failureOf(refused, connection);
        if (failure) await noteFailure(db, grant, failure);
        if (response.statusCode === 401)
          await credentialRefused(db, connection);
        return new Response(
          isInstallation(connection)
            ? JSON.stringify({
                error: {
                  message: "The installation model refused the request.",
                },
              })
            : refused.body,
          {
            status: refused.status,
            headers: isInstallation(connection)
              ? { "content-type": "application/json" }
              : refused.headers,
          },
        );
      }
    }
  } catch (error) {
    // A provider that had the whole request may have worked on it.
    await finish(error instanceof UpstreamError && error.sent);
    if (call.end.signal.aborted) throw ended();
    if (incoming.signal.aborted && !silent())
      throw new GatewayError(408, "timeout_error", "Nobody is waiting.");
    if (error instanceof UpstreamError)
      await noteFailure(db, grant, { ...unavailable(), sure: silent() });
    if (
      error instanceof RequestProblem &&
      !["invalid", "model"].includes(error.kind)
    )
      await calls.refused(grant, error.kind, error.message);
    throw asGatewayError(error, connection.name);
  }

  const source = decoded(response);
  const redact = redactStream(secret, privateHost);
  const headers = responseHeaders(response, secret);
  if (isInstallation(connection))
    for (const key of Object.keys(headers))
      if (!key.startsWith("content-")) delete headers[key];
  const stream = (headers["content-type"] ?? "").startsWith(
    "text/event-stream",
  );
  if (stream)
    Object.assign(headers, {
      "cache-control": "no-cache",
      "x-accel-buffering": "no",
    });
  meter = new Meter(
    wire,
    stream,
    request.body.length,
    request.premium !== null,
  );
  const chunks = source[Symbol.asyncIterator]() as AsyncIterator<
    Buffer,
    undefined
  >;
  let controller: ReadableStreamDefaultController<Uint8Array>;
  // Also when nobody reads: a stalled client must not keep a dead attempt's
  // call open.
  const stop = () => {
    if (!call.end.signal.aborted && silent()) void judge(true);
    source.destroy();
    void finish(true);
    controller.error(signal.reason);
  };
  signal.addEventListener("abort", stop, { once: true });
  const body = new ReadableStream<Uint8Array>(
    {
      start: (own) => void (controller = own),
      // Reads only when the client takes more, so a slow one slows the
      // provider down.
      async pull() {
        try {
          waiting = performance.now();
          const { done, value } = await chunks.next();
          waiting = Infinity;
          if (settled) return;
          if (!done) {
            if (!recorded && !counting) {
              meter!.push(value);
              // A client can act on the last event without ever reading to
              // the end.
              if (
                meter!.terminal ||
                (source === response &&
                  response.complete &&
                  !response.readableLength)
              ) {
                await recordUsage();
                await judge(meter!.broken);
              }
            }
            if (!settled) controller.enqueue(redact(value));
            return;
          }
          signal.removeEventListener("abort", stop);
          // Written down before the answer ends, so the next call finds it
          // counted.
          await finish(true);
          await judge(meter!.broken);
          const tail = redact();
          if (tail.length) controller.enqueue(tail);
          controller.close();
        } catch (error) {
          signal.removeEventListener("abort", stop);
          await finish(true);
          if (!signal.aborted) await judge(true);
          // Cut off, not closed: a coding tool takes a clean end for a
          // complete answer.
          controller.error(error);
        }
      },
      async cancel() {
        signal.removeEventListener("abort", stop);
        source.destroy();
        await finish(true);
      },
    },
    { highWaterMark: 0 },
  );
  if (signal.aborted) stop();
  return new Response(body, { status: response.statusCode!, headers });
}

type Refused = {
  status: number;
  body: string;
  headers: Record<string, string>;
};
// What the provider said, as it said it: coding tools recognize its wording
// and try again without what it refused.
async function refusedBy(
  response: IncomingMessage,
  secret: string | null,
  connection: string,
): Promise<Refused> {
  const status = response.statusCode!;
  let text = (await readSmall(response, 1_000_000)).toString("utf8");
  if (secret && text.includes("\\")) {
    try {
      text = JSON.stringify(JSON.parse(text));
    } catch {
      // An incomplete JSON error may still quote the key.
      text = "";
    }
    text = withoutSecret(text, JSON.stringify(secret).slice(1, -1));
  }
  text = withoutSecret(text, secret);
  const own = (error: GatewayError): Refused => ({
    status: error.status,
    body: errorBody(error),
    headers: errorHeaders(error),
  });
  if (status < 400)
    return own(
      new GatewayError(
        502,
        "api_error",
        `${connection} redirects to another address. Somebody has to enter that one.`,
      ),
    );
  // Providers quote parts of the key here, and it is not the agent's to fix.
  if (status === 401)
    return own(
      new GatewayError(
        401,
        "authentication_error",
        `The provider refused the key of ${connection}. Somebody has to replace it.`,
      ),
    );
  return { status, body: text, headers: responseHeaders(response, secret) };
}

// Read by clients of either family.
async function models(db: Database, request: Request): Promise<Response> {
  const { models, connection } = await authenticate(db, request);
  const at = connection.createdAt;
  const data = models.map((id) => ({
    id,
    type: "model",
    object: "model",
    display_name: connection.models.find((m) => m.id === id)?.label ?? id,
    created_at: at.toISOString(),
    created: Math.floor(at.getTime() / 1000),
    owned_by: connection.provider,
  }));
  return Response.json({
    object: "list",
    data,
    has_more: false,
    first_id: data[0]?.id ?? null,
    last_id: data.at(-1)?.id ?? null,
  });
}

export type GatewayOperation = ModelWire | "count_tokens" | "models" | null;
// `operation` null: nothing is at this address.
export async function serveModels(
  db: Database,
  request: Request,
  operation: GatewayOperation,
): Promise<Response> {
  try {
    if (operation === null)
      throw new GatewayError(
        404,
        "not_found_error",
        "The model gateway has nothing at this address.",
      );
    if (operation === "models") return await models(db, request);
    return operation === "count_tokens"
      ? await forward(db, request, "anthropic-messages", true)
      : await forward(db, request, operation);
  } catch (error) {
    const known = asGatewayError(error);
    return new Response(errorBody(known), {
      status: known.status,
      headers: errorHeaders(known),
    });
  }
}
