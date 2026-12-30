import { Readable } from "node:stream";
import {
  APICallError,
  wrapLanguageModel,
  type LanguageModel,
  type LanguageModelMiddleware,
} from "ai";
import type {
  LanguageModelV4CallOptions,
  LanguageModelV4Usage,
} from "@ai-sdk/provider";
import {
  DEFAULT_AI_TIMEOUT_SECONDS,
  languageModel,
  requireModel,
  type AiProviderConfig,
} from "@lictory/core/ai/provider";
import { DomainError } from "@lictory/core/domain/errors";
import type { Database } from "@lictory/core/domain/service";
import {
  closeBreaker,
  endProbe,
  reportFailure,
  takeProbe,
} from "@lictory/core/gateway/breaker";
import {
  reserve,
  releaseHold,
  renewHolds,
} from "@lictory/core/gateway/budgets";
import type { ConnectionRow } from "@lictory/core/gateway/choice";
import { sdkFailure } from "@lictory/core/gateway/failures";
import { checkHosts } from "@lictory/core/gateway/hosts";
import { mostOf, costOf } from "@lictory/core/gateway/meter";
import { isInstallation, requireWorkModel } from "@lictory/core/gateway/models";
import {
  endpointOf,
  targetFor,
  wirePaths,
  redactStream,
} from "@lictory/core/gateway/providers";
import { RequestProblem } from "@lictory/core/gateway/scan";
import { decoded, send, UpstreamError } from "@lictory/core/gateway/upstream";
import { recordUsage } from "@lictory/core/gateway/usage";
import { tokenCount } from "@lictory/core/factory/protocol";
import type { ModelWire } from "@lictory/machine-protocol/profiles";
import { tr } from "@lictory/core/i18n/text";

export type WorkCall = {
  db: Database;
  organizationId: string;
  requestedById: string | null;
  projectId?: string | null;
  agentId?: string;
  sessionId?: string;
  purpose: "analysis" | "litto" | "summary" | "hosted";
};

// Let the SDK encode and stream its protocol, but only the gateway chooses
// the address and credentials. Do not follow an SDK URL or forward its key.
function gatewayFetch(row: ConnectionRow, wire: ModelWire) {
  return (async (_input: RequestInfo | URL, init?: RequestInit) => {
    if (typeof init?.body !== "string" || init.method !== "POST")
      throw new Error("Expected a model request.");
    const body = Buffer.from(init.body);
    checkHosts(body, wire, false);
    const endpoint = endpointOf(row);
    const target = await targetFor(endpoint, wirePaths[wire]);
    const response = await send(
      target,
      {
        method: "POST",
        body,
        headers: {
          "content-type": "application/json",
          "anthropic-version": "2023-06-01",
        },
      },
      init.signal ?? AbortSignal.timeout(DEFAULT_AI_TIMEOUT_SECONDS * 1000),
    );
    const redact = redactStream(
      target.headers.authorization?.slice(7) ?? endpoint.secret,
    );
    async function* answer() {
      for await (const chunk of decoded(response))
        yield redact(Buffer.from(chunk));
      yield redact();
    }
    return new Response(
      Readable.toWeb(Readable.from(answer())) as ReadableStream<Uint8Array>,
      {
        status: response.statusCode,
        headers: Object.fromEntries(
          ["content-type", "retry-after", "retry-after-ms"].flatMap((name) => {
            const value = response.headers[name];
            return typeof value === "string" ? [[name, value]] : [];
          }),
        ),
      },
    );
  }) as typeof fetch;
}

export async function workModel(call: WorkCall, substitute?: LanguageModel) {
  const row = await requireWorkModel(call.db, call.organizationId);
  const wire = row.wires[0]!;
  const adapter =
    wire === "anthropic-messages"
      ? "anthropic"
      : wire === "openai-responses"
        ? "openai"
        : "openai-compatible";
  const config: AiProviderConfig = isInstallation(row)
    ? requireModel()
    : {
        provider: adapter,
        adapter,
        model: row.workModel!,
        source: "console",
        apiKey: "gateway",
        baseURL: row.baseUrl ?? `https://gateway.invalid/${row.id}/v1`,
        customBaseUrl: !!row.baseUrl,
        urlSetting: "Organization settings → Models",
        keySetting: "Organization settings → Models",
        structuredOutput: "json-schema",
        timeoutMs: DEFAULT_AI_TIMEOUT_SECONDS * 1000,
      };
  const model =
    substitute ??
    (await languageModel(
      config,
      isInstallation(row) ? undefined : gatewayFetch(row, wire),
    ));
  if (typeof model === "string")
    throw new Error("Expected a configured provider.");
  return {
    config,
    model: wrapLanguageModel({
      model,
      middleware: meter(call, row, config.model),
    }),
  };
}

function meter(
  call: WorkCall,
  row: ConnectionRow,
  model: string,
): LanguageModelMiddleware {
  const {
    db,
    organizationId,
    purpose,
    requestedById,
    projectId = null,
    agentId = null,
    sessionId = null,
  } = call;
  const service = { organizationId, kind: "model" as const, key: row.id };
  async function begin(params: LanguageModelV4CallOptions) {
    const id = crypto.randomUUID();
    const by = {
      id,
      organizationId,
      purpose,
      requestedById,
      projectId,
      agentId,
      sessionId,
      attemptId: null,
      connectionId: row.id,
      model,
    };
    const bytes = Buffer.byteLength(
      JSON.stringify([params.prompt, params.tools]),
    );
    const most = mostOf(
      { bytes, model, maxOutputTokens: params.maxOutputTokens ?? null },
      row,
    );
    const least = mostOf({ bytes, model, maxOutputTokens: 0 }, row);
    const answer = await reserve(
      db,
      { ...by, inputTokens: least.tokens, costMicroUsd: least.microUsd },
      most.microUsd === null
        ? {
            tokens: most.tokens,
            unknown: `The price of ${model} is unknown. Ask an administrator to check Models.`,
          }
        : { tokens: most.tokens, microUsd: most.microUsd },
      async (tx) => {
        const wait = await takeProbe(tx, [service], id);
        if (wait)
          throw new DomainError(
            "unavailable",
            tr("{problem} Try again later.", { problem: wait.text }),
          );
      },
    );
    if (!("held" in answer))
      throw new DomainError(
        "unavailable",
        "refused" in answer
          ? answer.refused
          : tr(
              "Other model calls are using the remaining budget. Try again when they finish.",
            ),
      );
    const timer = setInterval(() => {
      void renewHolds(db, [id]).catch(() =>
        console.warn("Could not renew model budget hold", id),
      );
    }, 30000);
    let done = false;
    const finish = async (
      usage?: LanguageModelV4Usage,
      error?: unknown,
      answering = false,
    ) => {
      if (done) return;
      done = true;
      clearInterval(timer);
      params.abortSignal?.removeEventListener("abort", cancel);
      const cached = tokenCount(usage?.inputTokens.cacheRead);
      const written = tokenCount(usage?.inputTokens.cacheWrite);
      const input = Math.max(
        cached + written,
        usage?.inputTokens.total === undefined
          ? least.tokens
          : tokenCount(usage.inputTokens.total),
      );
      const output = tokenCount(usage?.outputTokens.total);
      const status = APICallError.isInstance(error)
        ? error.statusCode
        : undefined;
      const cause = APICallError.isInstance(error) ? error.cause : error;
      const refused =
        cause instanceof RequestProblem ||
        (cause instanceof UpstreamError && !cause.sent);
      const failure =
        error === undefined || params.abortSignal?.aborted
          ? null
          : sdkFailure(error, row, answering);
      const estimated =
        usage?.inputTokens.total === undefined ||
        usage.outputTokens.total === undefined;
      const cost = costOf(
        {
          parts: [
            { model: null, input, cached, written, writtenLong: 0, output },
          ],
          premium: false,
        },
        model,
        row,
      );
      // If settlement fails, the worker recovers the durable hold. A database
      // failure after generation must never trigger another provider request.
      await db
        .transaction(async (tx) => {
          await releaseHold(tx, id);
          if (!refused && !status)
            await recordUsage(tx, {
              ...by,
              source: "lictory",
              inputTokens: input,
              cachedInputTokens: cached,
              cacheWriteTokens: written,
              outputTokens: output,
              costMicroUsd: cost,
              atMostMicroUsd: most.microUsd ?? 0,
              estimated,
            });
          if (failure) await reportFailure(tx, service, failure);
          else if (usage) await closeBreaker(tx, service);
          else await endProbe(tx, organizationId, id);
        })
        .catch(() => console.error("Could not settle model call", id));
    };
    const cancel = () => {
      void finish();
    };
    if (params.abortSignal?.aborted) {
      await finish(undefined, new RequestProblem("Model request canceled."));
      params.abortSignal.throwIfAborted();
    }
    params.abortSignal?.addEventListener("abort", cancel, { once: true });
    return finish;
  }
  return {
    specificationVersion: "v4",
    async wrapGenerate({ params, doGenerate }) {
      const finish = await begin(params);
      try {
        const result = await doGenerate();
        await finish(result.usage);
        return result;
      } catch (error) {
        await finish(undefined, error);
        throw error;
      }
    },
    async wrapStream({ params, doStream }) {
      const finish = await begin(params);
      try {
        const result = await doStream();
        const reader = result.stream.getReader();
        return {
          ...result,
          stream: new ReadableStream({
            async pull(controller) {
              try {
                const next = await reader.read();
                if (next.done) {
                  await finish();
                  controller.close();
                  return;
                }
                controller.enqueue(next.value);
                if (next.value.type === "finish")
                  await finish(next.value.usage);
                if (next.value.type === "error")
                  await finish(undefined, next.value.error, true);
              } catch (error) {
                await finish(undefined, error, true);
                controller.error(error);
              }
            },
            async cancel(reason) {
              try {
                await reader.cancel(reason);
              } finally {
                await finish();
              }
            },
          }),
        };
      } catch (error) {
        await finish(undefined, error);
        throw error;
      }
    },
  };
}
