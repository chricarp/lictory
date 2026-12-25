import { describeNetworkError } from "./net-errors";
import type { ServerProduct } from "./servers";
import { isLoopbackHost, originOf } from "./urls";

// Turning what a person types into a server origin, and checking that the
// origin answers like a Lictory server or a Shift hub before it is added.

export type AddressResult =
  | { ok: true; origin: string; insecure: boolean }
  | { ok: false; error: string };

const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i;

// Accepts `lictory.example.com`, `https://lictory.example.com/acme/inbox`,
// `localhost:3000` and the like. Both products are served from the root of
// their origin, so a path, query or fragment is dropped. Without a scheme the
// address is HTTPS, except on this computer.
export function parseServerAddress(input: string): AddressResult {
  const value = input.trim();
  if (!value) return { ok: false, error: "Enter your server's address." };
  if (/\s/.test(value))
    return { ok: false, error: "A server address cannot contain spaces." };
  let candidate = value;
  if (!hasScheme.test(candidate)) {
    const host = candidate.split(/[/?#]/, 1)[0] ?? "";
    const hostname = host.replace(/:\d+$/, "");
    candidate = `${isLoopbackHost(hostname) ? "http" : "https"}://${candidate}`;
  }
  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    return { ok: false, error: `“${value}” is not a valid server address.` };
  }
  if (url.protocol !== "https:" && url.protocol !== "http:")
    return {
      ok: false,
      // http:// is accepted too (on this computer, or with a warning on a
      // network), so the message does not say https:// only.
      error: `A server address starts with https:// (or http://), not ${url.protocol}//.`,
    };
  if (url.username || url.password)
    return {
      ok: false,
      error: "Remove the user name and password from the address.",
    };
  if (!url.hostname)
    return { ok: false, error: `“${value}” is not a valid server address.` };
  return {
    ok: true,
    origin: url.origin,
    insecure: url.protocol === "http:" && !isLoopbackHost(url.hostname),
  };
}

// What each product answers without a session. Lictory's web app reads its
// endpoint at boot (apps/api: GET /api/session); Shift's says which product
// it is and the one address it accepts changes from (Shift's
// shift/hub/src/domain/organizations.ts).
export const PROBE_PATH = "/api/session";
export const SHIFT_PROBE_PATH = "/api/v1/instance";

type ProbeResponse = {
  status: number;
  url: string;
  contentType: string | null;
  body: unknown;
};

export type ProbeResult =
  | {
      ok: true;
      origin: string;
      insecure: boolean;
      product: ServerProduct;
      // The hub calls another host its own than the one asked: the person is
      // told before it is added.
      moved: boolean;
    }
  // `detail`: the technical cause (a network error code), shown apart.
  | { ok: false; error: string; detail?: string };

type Failure = Extract<ProbeResult, { ok: false }>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const failure = (error: string): Failure => ({ ok: false, error });

const isInsecure = (origin: string) => {
  const url = new URL(origin);
  return url.protocol === "http:" && !isLoopbackHost(url.hostname);
};

// Why a server may not send the app from one address to another: never from
// HTTPS to plain HTTP, nor from another computer to this one.
export function redirectRefusal(from: string, to: string) {
  const [source, target] = [new URL(from), new URL(to)];
  if (source.protocol === "https:" && target.protocol !== "https:")
    return "unencrypted";
  if (isLoopbackHost(target.hostname) && !isLoopbackHost(source.hostname))
    return "loopback";
  return null;
}

// The origin that answered and its JSON, or why the answer cannot be used.
// The redirect target counts (http to https, an old domain to a new one),
// unless it is refused.
function readResponse(
  requested: string,
  response: ProbeResponse,
): { origin: string; body: Record<string, unknown> | null } | Failure {
  const host = new URL(requested).host;
  const refused = redirectRefusal(requested, response.url);
  if (refused)
    return failure(
      refused === "loopback"
        ? `${host} redirected to an address on this computer, which Lictory does not follow.`
        : `${host} redirected to an unencrypted address, which Lictory does not follow.`,
    );
  if (response.status >= 500)
    return failure(
      `${host} is not working right now (HTTP ${response.status}). Try again in a moment.`,
    );
  const json =
    response.status === 200 &&
    response.contentType?.toLowerCase().includes("application/json");
  return {
    origin: new URL(response.url).origin,
    body: json && isRecord(response.body) ? response.body : null,
  };
}

// Whether GET <origin>/api/session was answered by Lictory; null when it is
// something else.
export function readProbe(
  requested: string,
  response: ProbeResponse,
): ProbeResult | null {
  const answer = readResponse(requested, response);
  if ("error" in answer) return answer;
  const { origin, body } = answer;
  if (
    !body ||
    !("user" in body) ||
    !isRecord(body.signIn) ||
    typeof body.signIn.password !== "boolean" ||
    !isRecord(body.providers)
  )
    return null;
  return {
    ok: true,
    origin,
    insecure: isInsecure(origin),
    product: "lictory",
    moved: false,
  };
}

// Whether GET <origin>/api/v1/instance was answered by a Shift hub, and the
// address that hub calls its own; null when it is something else. Fields the
// app does not know are ignored.
export function readShiftProbe(
  requested: string,
  response: ProbeResponse,
): { answered: string; own: string } | Failure | null {
  const answer = readResponse(requested, response);
  if ("error" in answer) return answer;
  const { origin: answered, body } = answer;
  if (body?.product !== "shift") return null;
  // Shift sends a bare origin; anything else is not one of its hubs.
  const own = typeof body.origin === "string" ? originOf(body.origin) : null;
  if (!own || own !== body.origin) return null;
  const host = new URL(requested).host;
  const refused = redirectRefusal(answered, own);
  if (refused)
    return failure(
      `${host} says its address is ${own}, which ${refused === "loopback" ? "works only on the server itself" : "is not encrypted"}. Ask your administrator to correct Shift's address.`,
    );
  // Plain HTTP to another computer only when it was typed.
  if (isInsecure(own) && !isInsecure(answered))
    return failure(
      `${host} says its address is ${own}, which is not encrypted. Enter that address to add it anyway.`,
    );
  return { answered, own };
}

export type ProbeFetch = (
  url: string,
  init: { signal: AbortSignal },
) => Promise<{
  status: number;
  url: string;
  headers: { get(name: string): string | null };
  json(): Promise<unknown>;
}>;

async function ask(
  url: string,
  fetch: ProbeFetch,
  timeoutMs: number,
): Promise<ProbeResponse | Failure> {
  const { host } = new URL(url);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { signal: controller.signal });
    const contentType = response.headers.get("content-type");
    const body: unknown = contentType?.includes("json")
      ? await response.json().catch(() => null)
      : null;
    return { status: response.status, url: response.url, contentType, body };
  } catch (error) {
    if (controller.signal.aborted)
      return failure(
        `${host} did not answer within ${Math.round(timeoutMs / 1000)} seconds.`,
      );
    const reason = error instanceof Error ? error.message : String(error);
    const problem = describeNetworkError(reason, host);
    return {
      ok: false,
      error: `${problem.summary} ${problem.next}`,
      detail: problem.code ?? reason,
    };
  } finally {
    clearTimeout(timer);
  }
}

// Asks `origin` which product it is: Lictory first, then Shift. The fetch
// carries no cookies (the main process passes one bound to an empty,
// in-memory session).
export async function probeServer(
  origin: string,
  fetch: ProbeFetch,
  timeoutMs = 10_000,
): Promise<ProbeResult> {
  const { host } = new URL(origin);
  const session = await ask(`${origin}${PROBE_PATH}`, fetch, timeoutMs);
  if ("error" in session) return session;
  const lictory = readProbe(origin, session);
  if (lictory) return lictory;

  const askShift = async (at: string) => {
    const response = await ask(`${at}${SHIFT_PROBE_PATH}`, fetch, timeoutMs);
    return "error" in response ? response : readShiftProbe(at, response);
  };
  const shift = await askShift(origin);
  if (!shift)
    return failure(
      `${host} answered, but neither like Lictory nor like Shift. Check the address with your administrator.`,
    );
  if ("error" in shift) return shift;
  const { own } = shift;
  if (own !== shift.answered) {
    // A hub accepts changes only at its own address, so that one is added,
    // once it says the same.
    const there = await askShift(own);
    if (there && "error" in there)
      return {
        ...there,
        error: `${host} says its address is ${own}. ${there.error}`,
      };
    if (there?.own !== own || there.answered !== own)
      return failure(
        `${host} says its address is ${own}, but no Shift answers there. Check the address with your administrator.`,
      );
  }
  return {
    ok: true,
    origin: own,
    insecure: isInsecure(own),
    product: "shift",
    moved: new URL(own).host !== host,
  };
}
