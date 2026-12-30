import { APICallError, TypeValidationError } from "ai";
import type { Failure } from "@lictory/core/gateway/breaker";
import type { ConnectionRow } from "@lictory/core/gateway/choice";
import { UpstreamError } from "@lictory/core/gateway/upstream";
import { tr } from "@lictory/core/i18n/text";

// Which failures of a model call are the provider's, for machines and for
// Lictory's own calls alike. The breaker counts these and pauses the
// connection. Null: it is about this one request, or Lictory refused it
// before the provider saw it.

type Connection = Pick<ConnectionRow, "name" | "provider">;
export type Refused = {
  status: number;
  body: string;
  headers: Record<string, string>;
};

// A provider may quote the request, down to a tool name, in its message.
export function emptyAccount(
  { status, body }: Pick<Refused, "status" | "body">,
  provider: Connection["provider"],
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

export function refusal(
  refused: Refused,
  { name, provider }: Connection,
): Failure | null {
  const { status, headers } = refused;
  if (emptyAccount(refused, provider))
    return {
      cause: "provider",
      text: tr("The account of {connection} has no credit left.", {
        connection: name,
      }),
      sure: true,
    };
  if (status === 429) {
    const ms =
      Number(headers["retry-after-ms"]) ||
      Number(headers["retry-after"]) * 1000 ||
      Date.parse(headers["retry-after"] ?? "") - Date.now();
    return {
      cause: "rate_limit",
      text: tr("{connection} limits how much it is used.", {
        connection: name,
      }),
      ...(ms > 0 && {
        until: new Date(Date.now() + Math.min(ms, 86_400_000)),
      }),
    };
  }
  if (status === 401)
    return {
      cause: "provider",
      text: tr("{connection} refuses its key. Somebody has to replace it.", {
        connection: name,
      }),
      sure: true,
    };
  if (
    status >= 500 ||
    status === 408 ||
    status === 403 ||
    (status >= 300 && status < 400)
  )
    return {
      cause: "provider",
      text: tr("{connection} is not answering ({status}).", {
        connection: name,
        status,
      }),
    };
  return null;
}

// `sure`: it was silent for so long that trying again soon is pointless.
export const noAnswer = ({ name }: Connection, sure = false): Failure => ({
  cause: "provider",
  text: tr("{connection} is not answering.", { connection: name }),
  ...(sure && { sure }),
});
export const brokeOff = ({ name }: Connection): Failure => ({
  cause: "provider",
  text: tr("{connection} stopped in the middle of an answer.", {
    connection: name,
  }),
});

// What an error of the AI SDK says about the provider. `answering`: it came
// after the answer had begun.
export function sdkFailure(
  error: unknown,
  connection: Connection,
  answering: boolean,
): Failure | null {
  const call = APICallError.isInstance(error) ? error : null;
  const { statusCode = 0 } = call ?? {};
  // It said yes, and then what came was not whole.
  if (statusCode >= 200 && statusCode < 300)
    return TypeValidationError.isInstance(call?.cause)
      ? null
      : brokeOff(connection);
  if (call && statusCode)
    return refusal(
      {
        status: statusCode,
        body: call.responseBody ?? "",
        headers: call.responseHeaders ?? {},
      },
      connection,
    );
  const cause = call?.cause ?? error;
  if (cause instanceof UpstreamError)
    return cause.refused ? null : noAnswer(connection);
  if (answering) return brokeOff(connection);
  // The installation's own model is called without `send`.
  return call?.isRetryable ||
    (cause instanceof Error && cause.name === "TimeoutError")
    ? noAnswer(connection)
    : null;
}
