import { createHmac } from "node:crypto";
import { env, type Environment } from "@lictory/core/lib/env";

// An opt-in webhook for the operator of an installation: one POST when an
// account is created (`user.created`) and one when an organization is
// (`workspace.created`, the name receivers outside Lictory expect). Unset
// LICTORY_SIGNUP_WEBHOOK_URL turns it off.
//
// Delivery is best effort and never part of the act: Better Auth has already
// committed the row when its hooks call `announce`, which returns at once.
// A few attempts with a short timeout each run in the background; failures
// are logged with the destination's host only (the URL may carry
// credentials), never the secret. Deliveries in flight are lost when the
// process stops. The payload holds identifiers only, no email or name.
// apps/docs/content/docs/self-hosting/signup-webhook.mdx documents the
// receiver's side.

export type SignupEvent =
  | { type: "user.created"; userId: string }
  | { type: "workspace.created"; workspaceId: string; userId?: string };

const TIMEOUT_MS = 5_000;
const RETRY_DELAYS_MS = [1_000, 5_000];

export function signupPayload(
  event: SignupEvent,
  now = new Date(),
  id: string = crypto.randomUUID(),
) {
  const data =
    event.type === "user.created"
      ? { user_id: event.userId }
      : {
          workspace_id: event.workspaceId,
          ...(event.userId ? { user_id: event.userId } : {}),
        };
  return JSON.stringify({
    id: `evt_${id}`,
    type: event.type,
    created_at: now.toISOString(),
    data,
  });
}

// `t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<body>">`, keyed with the
// secret's UTF-8 bytes.
export function signupSignature(
  secret: string,
  timestamp: number,
  body: string,
) {
  const mac = createHmac("sha256", secret)
    .update(`${timestamp}.${body}`, "utf8")
    .digest("hex");
  return `t=${timestamp},v1=${mac}`;
}

function destination(source: Environment) {
  const raw = env("LICTORY_SIGNUP_WEBHOOK_URL", source);
  if (!raw) return undefined;
  try {
    const url = new URL(raw);
    if (url.protocol === "https:" || url.protocol === "http:") return url;
  } catch {
    // Reported below without echoing the value.
  }
  console.warn(
    "LICTORY_SIGNUP_WEBHOOK_URL is not an http(s) URL; the signup webhook is skipped.",
  );
  return undefined;
}

const pending = new Set<Promise<void>>();

async function deliver(
  url: URL,
  secret: string | undefined,
  event: SignupEvent,
  retryDelaysMs: readonly number[],
) {
  const body = signupPayload(event);
  // fetch refuses credentials in a URL; they become Basic authentication.
  const authorization =
    url.username || url.password
      ? `Basic ${Buffer.from(`${decodeURIComponent(url.username)}:${decodeURIComponent(url.password)}`).toString("base64")}`
      : undefined;
  const target = new URL(url);
  target.username = "";
  target.password = "";
  for (let attempt = 0; ; attempt++) {
    let problem: string;
    let retryable = true;
    try {
      const headers: Record<string, string> = {
        "content-type": "application/json",
        "user-agent": "Lictory-Webhook",
      };
      if (authorization) headers.authorization = authorization;
      if (secret)
        headers["lictory-signature"] = signupSignature(
          secret,
          Math.floor(Date.now() / 1000),
          body,
        );
      const response = await fetch(target, {
        method: "POST",
        headers,
        body,
        redirect: "manual",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      await response.body?.cancel().catch(() => undefined);
      if (response.ok) return;
      problem = `HTTP ${response.status}`;
      // A refusal the receiver would repeat is not retried.
      retryable = response.status >= 500 || response.status === 429;
    } catch (error) {
      problem =
        error instanceof Error && error.name === "TimeoutError"
          ? "timed out"
          : "network error";
    }
    const delay = retryable ? retryDelaysMs[attempt] : undefined;
    if (delay === undefined) {
      console.warn(
        `Signup webhook ${event.type} to ${url.host} failed after ${attempt + 1} attempt(s): ${problem}.`,
      );
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, delay).unref());
  }
}

// Sends the event in the background when the webhook is configured. Never
// throws and never waits for the receiver.
export function announce(
  event: SignupEvent,
  source: Environment = process.env,
  retryDelaysMs: readonly number[] = RETRY_DELAYS_MS,
) {
  try {
    const url = destination(source);
    if (!url) return;
    const delivery = deliver(
      url,
      env("LICTORY_SIGNUP_WEBHOOK_SECRET", source),
      event,
      retryDelaysMs,
    )
      .catch(() => undefined)
      .finally(() => pending.delete(delivery));
    pending.add(delivery);
  } catch {
    // Configuration reading never fails the act that triggered it.
  }
}

// Resolves when every delivery started so far has finished (tests).
export async function settleSignupWebhooks() {
  while (pending.size) await Promise.all(pending);
}
