import { lookup } from "node:dns";
import http, { type IncomingMessage, type RequestOptions } from "node:http";
import https from "node:https";
import { isIP, type LookupFunction } from "node:net";
import { pipeline } from "node:stream";
import { createGunzip } from "node:zlib";
import { isMetadata, reach } from "@lictory/machine-protocol/addresses";
import { envBoolean, type Environment } from "@lictory/core/lib/env";
import { tr } from "@lictory/core/i18n/text";

// Requests to addresses people typed. A model server of a company's own
// normally has a private address, so the instance may allow those
// (MODELS_ALLOW_PRIVATE_NETWORKS), and then only for the connections of an
// organization's administrators. Nobody reaches link-local or metadata
// addresses, where a cloud machine hands out its own credentials. The address
// that was checked is the one connected to: there is no second lookup, and
// redirects are never followed.

// Which addresses a connection may use besides public ones.
export type Network = "public" | "personal" | "private";
export const networkOf = (
  personal: boolean,
  environment: Environment = process.env,
): Network =>
  personal
    ? "personal"
    : envBoolean("MODELS_ALLOW_PRIVATE_NETWORKS", environment)
      ? "private"
      : "public";

const closed = () =>
  tr(
    "This address belongs to a machine's own network services. Use the model server's address.",
  );
export function addressProblem(
  address: string,
  network: Network,
): string | null {
  const where = reach(address);
  if (where === "never") return closed();
  if (where === "internet" || network === "private") return null;
  return network === "personal"
    ? tr(
        "Your own connection can only use a public address. Ask an administrator to connect an internal model server.",
      )
    : tr(
        "This is not a public internet address. Whoever runs this Lictory can allow model servers on private networks (MODELS_ALLOW_PRIVATE_NETWORKS).",
      );
}
const hostOf = (url: URL) => url.hostname.replace(/^\[|\]$/g, "");
const literalProblem = (url: URL, network: Network) =>
  isMetadata(hostOf(url))
    ? closed()
    : isIP(hostOf(url))
      ? addressProblem(hostOf(url), network)
      : null;

/** What is wrong with an address before anything is sent to it, or null. */
export function urlProblem(value: string, network: Network): string | null {
  const url = URL.parse(value);
  if (!url || !["http:", "https:"].includes(url.protocol))
    return tr("Use an address that starts with https:// or http://.");
  if (url.username || url.password || url.search || url.hash)
    return tr("Leave credentials, ? and # out of the address.");
  return literalProblem(url, network);
}

const checkedLookup =
  (network: Network): LookupFunction =>
  (host, options, callback) => {
    lookup(host, { ...options, all: true }, (error, found) => {
      if (error) return callback(error, "", 0);
      const allowed = found.filter(
        (a) => addressProblem(a.address, network) === null,
      );
      const [first] = allowed;
      if (!first)
        return callback(
          new AddressRefused(addressProblem(found[0]!.address, network)!),
          "",
          0,
        );
      if (options.all) callback(null, allowed);
      else callback(null, first.address, first.family);
    });
  };
const agentsFor = (network: Network) => {
  const options = {
    keepAlive: true,
    keepAliveMsecs: 30_000,
    lookup: checkedLookup(network),
  };
  return { http: new http.Agent(options), https: new https.Agent(options) };
};
const agents = {
  public: agentsFor("public"),
  personal: agentsFor("personal"),
  private: agentsFor("private"),
};

export const upstreamTimes = {
  connectMs: 15_000,
  /** Leave room for thinking, but end silence before the coding tool gives up. */
  silenceMs: 3 * 60_000,
};

export type Target = {
  url: string;
  headers: Record<string, string>;
  network: Network;
};
/** `sent`: the whole request left, so the provider may have worked, and charged, for it. */
export class UpstreamError extends Error {
  readonly sent: boolean;
  /** Lictory did not let it leave, so it says nothing about the provider. */
  readonly refused: boolean = false;
  constructor(message: string, sent: boolean) {
    super(message);
    this.sent = sent;
  }
}
class AddressRefused extends UpstreamError {
  override readonly refused = true;
  constructor(message: string) {
    super(message, false);
  }
}
class StaleConnection extends Error {}

/** Sends one request and resolves with the response's head. The body is read by the caller at its own pace. */
export async function send(
  target: Target,
  request: {
    method: "GET" | "POST";
    body?: Uint8Array;
    headers?: Record<string, string>;
  },
  signal: AbortSignal,
  onSilence?: () => void,
): Promise<IncomingMessage> {
  const url = new URL(target.url);
  // A literal address is never looked up, so it is checked here.
  const problem = literalProblem(url, target.network);
  if (problem) throw new AddressRefused(problem);
  const secure = url.protocol === "https:";
  const options: RequestOptions = {
    method: request.method,
    agent: agents[target.network][secure ? "https" : "http"],
    signal,
    headers: {
      ...request.headers,
      ...target.headers,
      "accept-encoding": "identity",
      ...(request.body && { "content-length": request.body.byteLength }),
    },
  };
  const once = () =>
    new Promise<IncomingMessage>((resolve, reject) => {
      const outgoing = (secure ? https : http).request(url, options, resolve);
      let sent = false;
      let connecting: NodeJS.Timeout | undefined;
      outgoing.on("finish", () => (sent = true));
      outgoing.on("socket", (socket) => {
        if (!socket.connecting) return;
        connecting = setTimeout(
          () =>
            outgoing.destroy(
              new Error(tr("It did not accept a connection in time.")),
            ),
          upstreamTimes.connectMs,
        );
        socket.once(secure ? "secureConnect" : "connect", () =>
          clearTimeout(connecting),
        );
      });
      outgoing.setTimeout(upstreamTimes.silenceMs, () => {
        onSilence?.();
        outgoing.destroy(new Error(tr("It stopped answering.")));
      });
      outgoing.on("error", (error: NodeJS.ErrnoException) => {
        clearTimeout(connecting);
        if (error instanceof AddressRefused) return reject(error);
        // A reset after sending a POST can also mean the provider lost a
        // billable response.
        const stale =
          (request.method === "GET" || !sent) &&
          outgoing.reusedSocket &&
          error.code === "ECONNRESET" &&
          !signal.aborted;
        reject(
          stale
            ? new StaleConnection()
            : new UpstreamError(readable(error), sent),
        );
      });
      outgoing.end(request.body);
    });
  for (let attempt = 0; ; attempt++)
    try {
      return await once();
    } catch (error) {
      if (!(error instanceof StaleConnection)) throw error;
      if (attempt >= 3)
        throw new UpstreamError(tr("It closed the connection."), true);
    }
}

const readable = (error: NodeJS.ErrnoException) =>
  ({
    ECONNREFUSED: tr("Nothing listens at its address."),
    ConnectionRefused: tr("Nothing listens at its address."),
    ENOTFOUND: tr("Its host name does not exist."),
    EAI_AGAIN: tr("Its host name could not be looked up."),
    ECONNRESET: tr("It closed the connection."),
    EHOSTUNREACH: tr("Its host cannot be reached."),
    ENETUNREACH: tr("Its network cannot be reached."),
    ETIMEDOUT: tr("It did not accept a connection in time."),
    DEPTH_ZERO_SELF_SIGNED_CERT: tr("Its certificate is self-signed."),
    SELF_SIGNED_CERT_IN_CHAIN: tr(
      "Its certificate comes from an authority this server does not know.",
    ),
    UNABLE_TO_VERIFY_LEAF_SIGNATURE: tr("Its certificate cannot be verified."),
    CERT_HAS_EXPIRED: tr("Its certificate has expired."),
    ERR_TLS_CERT_ALTNAME_INVALID: tr("Its certificate is for another name."),
    EPROTO: tr("It does not speak https there."),
    ERR_SSL_WRONG_VERSION_NUMBER: tr("It does not speak https there."),
    ABORT_ERR: tr("It did not answer in time."),
  })[error.code ?? ""] ??
  // Only our own errors have no code. The others can name what lies there.
  (error.code ? tr("The connection failed.") : error.message);

/** Some providers gzip even with Accept-Encoding: identity. Decode before inspecting or forwarding. */
export function decoded(response: IncomingMessage) {
  if (response.headers["content-encoding"]?.toLowerCase() !== "gzip")
    return response;
  delete response.headers["content-encoding"];
  // The iterator receives any stream error.
  return pipeline(response, createGunzip(), () => undefined);
}

/** Reads a body that should be small, and stops at `limit` bytes. */
export async function readSmall(
  response: IncomingMessage,
  limit: number,
): Promise<Buffer> {
  const parts: Buffer[] = [];
  let size = 0;
  try {
    for await (const part of decoded(response) as AsyncIterable<Buffer>) {
      parts.push(part);
      size += part.length;
      if (size >= limit) break;
    }
  } catch {
    // What arrived before it broke off is still worth showing.
  }
  response.destroy();
  return Buffer.concat(parts).subarray(0, limit);
}
