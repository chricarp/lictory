import { lookup as lookupAddress, type LookupAddress } from "node:dns";
import type { Agent } from "undici";
import {
  isMetadataAddress,
  isPrivateHost,
} from "@lictory/core/ai/provider-settings";
import { CodeHostError } from "@lictory/core/code/provider";
import { tr } from "@lictory/core/i18n/text";

// Which addresses code host requests may reach. Organization administrators
// enter self-managed host URLs (GitHub Enterprise Server, GitLab), and the
// API and worker send authenticated requests to them: accepting any address
// would let an administrator make the server call what only it can reach
// (internal services, cloud instance metadata). This is server-side request
// forgery, so every request is checked twice: the URL when it is entered
// and before each call, and the addresses a host name resolves to at
// connection time (DNS rebinding included).
//
// - Cloud instance metadata and link-local addresses are always refused
//   (the same rule as AI endpoints entered in the admin console).
// - Private, loopback and internal-suffix hosts are refused unless the
//   operator lists the host in CODE_HOST_PRIVATE_HOSTS (a self-managed
//   GitLab on the company network), or outside production for loopback
//   (local development and test stand-ins).
// - Redirects are never followed, so a response cannot steer a request
//   elsewhere.
//
// Agent event webhooks have their own guard (lib/egress.ts): any URL a
// person or agent types, one installation-wide private-network switch and a
// bounded node:http request, where this one serves named, operator-listed
// hosts through fetch. docs/internals/agent-events.md#egress says why.

function allowlist() {
  return new Set(
    (process.env.CODE_HOST_PRIVATE_HOSTS ?? "")
      .split(",")
      .map((h) => h.trim().toLowerCase())
      .filter(Boolean),
  );
}

const production = () => process.env.NODE_ENV === "production";

const loopback = (host: string) =>
  host === "localhost" || host === "::1" || /^127\.\d+\.\d+\.\d+$/.test(host);

function refused(host: string) {
  return new CodeHostError(
    "validation",
    tr(
      "{host} is a private or internal address. An operator must list it in CODE_HOST_PRIVATE_HOSTS before Lictory connects to a code host there.",
      { host },
    ),
  );
}

// Throws unless requests may be sent to this host name or address.
export function assertReachableHost(hostname: string) {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (isMetadataAddress(host))
    throw new CodeHostError(
      "validation",
      tr(
        "{host} is a link-local or cloud metadata address, which Lictory never calls.",
        { host },
      ),
    );
  if (allowlist().has(host)) return;
  if (!production() && loopback(host)) return;
  if (isPrivateHost(host)) throw refused(host);
}

// A self-managed host's canonical origin (with a path prefix when the host
// lives under one): https, no credentials, query or fragment.
export function selfManagedOrigin(input: string, product: string): string {
  const value = input.trim().replace(/\/+$/, "");
  let url: URL;
  try {
    url = new URL(value.includes("://") ? value : `https://${value}`);
  } catch {
    throw new CodeHostError(
      "validation",
      tr(
        "Enter the address of your {product}, for example https://code.example.com.",
        { product },
      ),
    );
  }
  if (url.username || url.password || url.search || url.hash)
    throw new CodeHostError(
      "validation",
      tr(
        "Enter the {product} address without credentials, query or fragment.",
        { product },
      ),
    );
  const host = url.hostname.toLowerCase();
  const plainAllowed =
    url.protocol === "http:" &&
    (allowlist().has(host) || (!production() && loopback(host)));
  if (url.protocol !== "https:" && !plainAllowed)
    throw new CodeHostError(
      "validation",
      tr("{product} addresses must use https.", { product }),
    );
  assertReachableHost(host);
  const path = url.pathname.replace(/\/+$/, "");
  return `${url.origin}${path}`;
}

// Every connection checks the addresses it is about to use.
const guardedConnections: Agent.Options = {
  connect: {
    lookup: (hostname, options, callback) => {
      lookupAddress(hostname, { ...options, all: true }, (error, found) => {
        if (error) return callback(error, "", 4);
        const addresses = found;
        const allowed = allowlist().has(hostname.toLowerCase());
        for (const { address } of addresses) {
          if (isMetadataAddress(address))
            return callback(
              new CodeHostError(
                "validation",
                tr(
                  "{hostname} resolves to a link-local or cloud metadata address, which Lictory never calls.",
                  { hostname },
                ),
              ),
              "",
              4,
            );
          if (
            !allowed &&
            !(!production() && loopback(address)) &&
            isPrivateHost(address)
          )
            return callback(refused(hostname), "", 4);
        }
        if ((options as { all?: boolean }).all)
          return (callback as (e: null, a: LookupAddress[]) => void)(
            null,
            addresses,
          );
        callback(null, addresses[0]!.address, addresses[0]!.family);
      });
    },
  },
};
// undici loads with the first guarded request, not with the server; every
// request waits for its guarded agent.
let guardedAgent: Promise<Agent> | undefined;
const agent = () =>
  (guardedAgent ??= import("undici").then(
    ({ Agent }) => new Agent(guardedConnections),
    (error: unknown) => {
      // The next request tries the load again; this one fails, guarded.
      guardedAgent = undefined;
      throw error;
    },
  ));

// The fetch every code host adapter uses by default.
export const codeHostFetch = (async (
  input: RequestInfo | URL,
  init?: RequestInit,
) => {
  const href =
    typeof input === "string"
      ? input
      : input instanceof URL
        ? input.href
        : input.url;
  // An address in the URL is never looked up: judge it (and the name) here.
  assertReachableHost(new URL(href).hostname);
  try {
    return await fetch(input, {
      ...init,
      redirect: "manual",
      dispatcher: await agent(),
    } as RequestInit);
  } catch (error) {
    const cause = (error as { cause?: unknown }).cause;
    if (cause instanceof CodeHostError) throw cause;
    throw error;
  }
}) as typeof fetch;
