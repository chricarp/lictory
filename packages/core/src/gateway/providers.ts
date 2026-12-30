import { emptyAccount } from "@lictory/core/gateway/failures";
import { isInstallation } from "@lictory/core/gateway/models";
import { requireModel } from "@lictory/core/ai/provider-settings";
import { createSign } from "node:crypto";
import { z } from "zod";
import {
  modelWires,
  providerFacts,
  type ModelEntry,
  type ModelProvider,
  type ModelWire,
} from "@lictory/machine-protocol/profiles";
import type * as s from "@lictory/core/db/schema";
import {
  decryptCredential,
  encryptCredential,
} from "@lictory/core/lib/credentials";
import {
  networkOf,
  readSmall,
  send,
  UpstreamError,
  type Network,
  type Target,
} from "@lictory/core/gateway/upstream";
import { msg, tr } from "@lictory/core/i18n/text";

// Where each provider answers each protocol, and how it takes its key.
// Requests go out as the coding tool wrote them, so only endpoints that speak
// a coding tool's own protocol are here. Left out for that reason: Bedrock's
// InvokeModel and Converse, Claude on Vertex (rawPredict wants another body)
// and Gemini's own API. Credentials that need a cloud SDK, such as AWS roles,
// are left out too.

type ConnectionRow = typeof s.modelConnection.$inferSelect;
export type Endpoint = {
  provider: ModelProvider;
  baseUrl: string | null;
  network: Network;
  secret: string | null;
};

// The organization and the connection are bound to the ciphertext: copied to
// another row it does not decrypt.
const aad = (row: Pick<ConnectionRow, "id" | "organizationId">) =>
  `model:${row.organizationId}:${row.id}`;
export const encryptSecret = (
  row: Pick<ConnectionRow, "id" | "organizationId">,
  secret: string,
) => encryptCredential(aad(row), secret);
export function endpointOf(row: ConnectionRow): Endpoint {
  if (isInstallation(row)) {
    const config = requireModel();
    const baseUrl =
      config.provider === "google"
        ? config.baseURL.replace(/\/$/, "") + "/openai"
        : config.provider === "vertex"
          ? `${config.baseURL}/v1/projects/${config.project}/locations/${config.location}/endpoints/openapi`
          : config.baseURL;
    return {
      provider: row.provider,
      baseUrl,
      network: "private",
      secret: config.googleCredentials
        ? JSON.stringify(config.googleCredentials)
        : (config.apiKey ?? null),
    };
  }
  return {
    provider: row.provider,
    baseUrl: row.baseUrl,
    network: networkOf(row.ownerId !== null),
    secret: row.secret ? decryptCredential<string>(aad(row), row.secret) : null,
  };
}
export type Path =
  "messages" | "count_tokens" | "responses" | "chat" | "models";
export const wirePaths = {
  "anthropic-messages": "messages",
  "openai-responses": "responses",
  "openai-chat": "chat",
} as const satisfies Record<ModelWire, Path>;
const suffix: Record<Path, string> = {
  messages: "/messages",
  count_tokens: "/messages/count_tokens",
  responses: "/responses",
  chat: "/chat/completions",
  models: "/models",
};
const isAnthropic = (path: Path) =>
  path === "messages" || path === "count_tokens";

function urlFor(
  { provider, baseUrl }: Pick<Endpoint, "provider" | "baseUrl">,
  path: Path,
): string {
  const base = (baseUrl ?? providerFacts[provider].baseUrl!).replace(
    /\/+$/,
    "",
  );
  const { origin, pathname, hostname } = new URL(base);
  const anthropic =
    isAnthropic(path) || (path === "models" && provider === "anthropic");
  if (provider === "azure")
    return `${origin}${anthropic ? "/anthropic" : "/openai"}/v1${suffix[path]}`;
  if (provider === "bedrock")
    return `${origin}${anthropic ? "/anthropic" : hostname.startsWith("bedrock-runtime.") ? "/openai" : ""}/v1${suffix[path]}`;
  // As the vendors' own SDKs have it: an OpenAI base holds the version, an Anthropic base does not.
  if (anthropic) return `${base.replace(/\/v1$/, "")}/v1${suffix[path]}`;
  return `${pathname === "/" ? `${origin}/v1` : base}${suffix[path]}`;
}

export async function targetFor(
  endpoint: Endpoint,
  path: Path,
): Promise<Target> {
  const { provider, secret, network } = endpoint;
  const token =
    provider === "vertex" && secret ? await googleToken(secret) : secret;
  const bearer: Record<string, string> = token
    ? { authorization: `Bearer ${token}` }
    : {};
  const apiKey: Record<string, string> = token ? { "x-api-key": token } : {};
  const headers =
    provider === "azure" && !isAnthropic(path) && token
      ? { "api-key": token }
      : provider === "self-hosted" && isAnthropic(path)
        ? { ...bearer, ...apiKey }
        : provider === "anthropic" ||
            (isAnthropic(path) && ["azure", "bedrock"].includes(provider))
          ? apiKey
          : bearer;
  return { url: urlFor(endpoint, path), headers, network };
}

// ------------------------------------------------------------ Google Cloud

const serviceAccount = z.object({
  client_email: z.string().min(1),
  private_key: z.string().min(1),
});
/** Google's own address, never the one in the key file, which would send the signed claim anywhere. */
export const google: { tokenUrl: string; network: Network } = {
  network: "public",
  tokenUrl: "https://oauth2.googleapis.com/token",
};
const tokens = new Map<string, { value: Promise<string>; until: number }>();

/** What is wrong with a secret before it is stored, or null. */
export function secretProblem(
  provider: ModelProvider,
  secret: string,
): string | null {
  if (
    /[^\x20-\x7e\s]/.test(secret) ||
    (provider !== "vertex" && /\s/.test(secret))
  )
    return tr("This credential has characters a key never has. Copy it again.");
  if (provider !== "vertex") return null;
  try {
    const { private_key } = serviceAccount.parse(JSON.parse(secret));
    createSign("RSA-SHA256").update("").sign(private_key);
    return null;
  } catch {
    return tr(
      "Paste the whole JSON key file of a Google Cloud service account.",
    );
  }
}
function googleToken(secret: string): Promise<string> {
  const known = tokens.get(secret);
  if (known && known.until > Date.now()) return known.value;
  const value = signIn(secret);
  // One request for everyone who waits. A failure is not remembered.
  tokens.set(secret, { value, until: Date.now() + 45 * 60_000 });
  value.catch(() => tokens.delete(secret));
  if (tokens.size > 100) tokens.delete(tokens.keys().next().value!);
  return value;
}
async function signIn(secret: string): Promise<string> {
  const { client_email, private_key } = serviceAccount.parse(
    JSON.parse(secret),
  );
  const now = Math.floor(Date.now() / 1000);
  const part = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  const claim = `${part({ alg: "RS256", typ: "JWT" })}.${part({
    iss: client_email,
    scope: "https://www.googleapis.com/auth/cloud-platform",
    aud: google.tokenUrl,
    iat: now,
    exp: now + 3600,
  })}`;
  const signature = createSign("RSA-SHA256")
    .update(claim)
    .sign(private_key, "base64url");
  const response = await send(
    { url: google.tokenUrl, headers: {}, network: google.network },
    {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: Buffer.from(
        new URLSearchParams({
          grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
          assertion: `${claim}.${signature}`,
        }).toString(),
      ),
    },
    // Not the caller's: others may wait for the same token.
    AbortSignal.timeout(20_000),
  );
  const parsed = z
    .object({ access_token: z.string() })
    .safeParse(parse(await readSmall(response, 64_000)));
  if (!parsed.success)
    throw new UpstreamError(
      tr("Google refused the service account key. Add a new one."),
      false,
    );
  return parsed.data.access_token;
}
function parse(body: Buffer): unknown {
  try {
    return JSON.parse(body.toString("utf8"));
  } catch {
    return null;
  }
}

// --------------------------------------------------------------- questions

/** Hides a key in what a provider says about it. */
export const withoutSecret = (text: string, secret: string | null) =>
  secret ? text.replaceAll(secret, "***") : text;

/** Hold only a possible prefix at a chunk boundary. Match bytes without decoding partial UTF-8. */
export function redactStream(
  secret: string | null,
  privateHost?: string,
): (chunk?: Buffer) => Buffer {
  if (privateHost) {
    const key = redactStream(secret);
    const host = redactStream(privateHost);
    return (chunk) =>
      chunk ? host(key(chunk)) : Buffer.concat([host(key()), host()]);
  }
  const key = Buffer.from(secret ?? "");
  let pending = Buffer.alloc(0);
  return (chunk?: Buffer): Buffer => {
    if (!chunk) return pending;
    if (!key.length) return chunk;
    let data = pending.length ? Buffer.concat([pending, chunk]) : chunk;
    pending = Buffer.alloc(0);
    if (data.includes(key))
      data = Buffer.from(
        withoutSecret(data.toString("latin1"), secret),
        "latin1",
      );
    const start = Math.max(0, data.length - key.length + 1);
    for (
      let i = data.indexOf(key[0]!, start);
      i >= 0;
      i = data.indexOf(key[0]!, i + 1)
    ) {
      if (!key.subarray(0, data.length - i).equals(data.subarray(i))) continue;
      pending = Buffer.from(data.subarray(i));
      return data.subarray(0, i);
    }
    return data;
  };
}

/** What a server that answers, but not as a model server, needs. */
export const NOT_COMPATIBLE = msg(
  "It answered, but not as an OpenAI or Anthropic API. Check the address. It often ends in /v1.",
);

/**
 * A provider's answer in a sentence for an administrator. Its own words are read, never shown: they can
 * quote the request, the key and what lies behind the address.
 */
export function refusal(
  status: number,
  body: Buffer,
  { secret, provider }: Pick<Endpoint, "secret" | "provider">,
  model?: string,
): string {
  const text = body.toString("utf8");
  if (status === 401)
    return secret
      ? tr("The key was refused. Enter another one.")
      : tr("It asks for a key. Enter one.");
  if (emptyAccount({ status, body: text }, provider))
    return tr(
      "Its account has no credit left. Add credit there and try again.",
    );
  if (status === 403)
    return tr(
      "The key was refused for this. Check what it may use, or enter another one.",
    );
  if (status === 429)
    return tr("It limits how much it is used. Try again in a few minutes.");
  if (status >= 500)
    return tr(
      "It failed with an error of its own ({status}). Try again later, or check the server's log.",
      { status },
    );
  if (status >= 300 && status < 400)
    return tr(
      "It points to another address ({status}). Enter the final address.",
      { status },
    );
  if (model && /model/i.test(text) && (status === 404 || lacksModel.test(text)))
    return tr("It has no model named {model}. Check the model's name.", {
      model,
    });
  if (status === 404 || status === 405) return tr(NOT_COMPATIBLE);
  return model
    ? tr(
        "It refused a test request to {model} ({status}). Check that this is a chat model.",
        { model, status },
      )
    : tr("It refused the request ({status}). Check the address.", { status });
}
const lacksModel =
  /model_not_found|model\b[^{}]{0,200}\b(?:not found|not exist|no such|unknown|invalid)|(?:unknown|invalid|no such) model/i;

const dollarsPerToken = (value: string | undefined) => {
  const price = Math.round(Number(value) * 1e12);
  return value !== undefined && Number.isSafeInteger(price) && price >= 0
    ? price
    : undefined;
};
const listed = z.object({
  data: z.array(
    z.looseObject({
      id: z.string().min(1).max(200),
      display_name: z.string().optional().catch(undefined),
      name: z.string().optional().catch(undefined),
      pricing: z
        .object({
          prompt: z.string(),
          completion: z.string(),
          input_cache_read: z.string().optional(),
          input_cache_write: z.string().optional(),
        })
        .optional()
        .catch(undefined),
    }),
  ),
});
/** What the provider offers, with prices only where it names them itself. Null: it keeps no list. */
export async function listModels(
  endpoint: Endpoint,
  signal: AbortSignal,
): Promise<ModelEntry[] | null> {
  if (endpoint.provider === "vertex") return null;
  const target = await targetFor(endpoint, "models");
  if (endpoint.provider === "anthropic") target.url += "?limit=1000";
  const response = await send(
    target,
    { method: "GET", headers: { "anthropic-version": "2023-06-01" } },
    signal,
  );
  const body = await readSmall(response, 20_000_000);
  const status = response.statusCode!;
  if (status === 404 || status === 405) return null;
  if (status !== 200)
    throw new UpstreamError(refusal(status, body, endpoint), true);
  const parsed = listed.safeParse(parse(body));
  if (!parsed.success) throw new UpstreamError(tr(NOT_COMPATIBLE), true);
  return parsed.data.data.map((m) => {
    const [input, output] = [
      dollarsPerToken(m.pricing?.prompt),
      dollarsPerToken(m.pricing?.completion),
    ];
    const cachedInput = dollarsPerToken(m.pricing?.input_cache_read);
    const cacheWrite = dollarsPerToken(m.pricing?.input_cache_write);
    const label = (m.display_name ?? m.name)?.slice(0, 120);
    return {
      // Gemini names its models "models/…" in the list and without it in a call.
      id: endpoint.provider === "google" ? m.id.replace(/^models\//, "") : m.id,
      ...(label && { label }),
      ...(input !== undefined &&
        output !== undefined && {
          price: {
            input,
            output,
            ...(cachedInput !== undefined && { cachedInput }),
            ...(cacheWrite !== undefined && { cacheWrite }),
          },
        }),
    };
  });
}

/** Asks for one word, as a coding tool would. */
export async function askOnce(
  endpoint: Endpoint,
  wire: ModelWire,
  model: string,
  signal: AbortSignal,
): Promise<void> {
  const say = "Answer with the word ok.";
  const body = {
    "anthropic-messages": {
      model,
      max_tokens: 16,
      messages: [{ role: "user", content: say }],
    },
    "openai-responses": { model, input: say, store: false },
    "openai-chat": { model, messages: [{ role: "user", content: say }] },
  }[wire];
  const target = await targetFor(endpoint, wirePaths[wire]);
  const response = await send(
    target,
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "anthropic-version": "2023-06-01",
      },
      body: Buffer.from(JSON.stringify(body)),
    },
    signal,
  );
  const answer = await readSmall(response, 1_000_000);
  if (response.statusCode !== 200)
    throw new UpstreamError(
      refusal(response.statusCode!, answer, endpoint, model),
      true,
    );
}

/**
 * Which protocols a server speaks: an empty request to one it knows is refused for what it lacks, not
 * for its address. Some servers answer 200 to any address, and none answers an empty request.
 */
export async function spokenWires(
  endpoint: Endpoint,
  signal: AbortSignal,
): Promise<ModelWire[]> {
  const spoken = await Promise.all(
    modelWires.map(async (wire) => {
      const response = await send(
        await targetFor(endpoint, wirePaths[wire]),
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "anthropic-version": "2023-06-01",
          },
          body: Buffer.from("{}"),
        },
        signal,
      );
      const status = response.statusCode!;
      const body = await readSmall(response, 20_000);
      if (status === 401 || status === 403)
        throw new UpstreamError(refusal(status, body, endpoint), true);
      // Some say 404 for a model they lack.
      const unknown =
        [404, 405, 501].includes(status) &&
        !/model/i.test(body.toString("latin1"));
      return unknown || status === 200 ? [] : [wire];
    }),
  );
  return spoken.flat();
}

/** Checks a key where the list of models is public and proves nothing. */
export async function checkOpenRouterKey(
  endpoint: Endpoint,
  signal: AbortSignal,
): Promise<void> {
  const target = await targetFor(endpoint, "models");
  target.url = target.url.replace(/\/models$/, "/key");
  const response = await send(target, { method: "GET" }, signal);
  const body = await readSmall(response, 100_000);
  if (response.statusCode !== 200)
    throw new UpstreamError(
      refusal(response.statusCode!, body, endpoint),
      true,
    );
}

/** What is wrong with a provider's address, or null. */
export function hostProblem(
  provider: ModelProvider,
  baseUrl: string | null,
): string | null {
  const facts = providerFacts[provider];
  if (!baseUrl)
    return facts.baseUrl
      ? null
      : tr("Enter its address, such as {example}.", {
          example: facts.baseUrlHint ?? "",
        });
  const { protocol, hostname } = new URL(baseUrl);
  if (provider === "self-hosted") return null;
  if (
    protocol !== "https:" &&
    !["127.0.0.1", "localhost", "[::1]"].includes(hostname)
  )
    return tr(
      "{provider} needs an https address, because its key travels with every call.",
      { provider: facts.label },
    );
  // A Google token opens the whole cloud project, so it goes nowhere else.
  if (
    provider === "vertex" &&
    !/(^|\.)googleapis\.com$/.test(hostname) &&
    hostname !== "127.0.0.1"
  )
    return tr("Use Vertex's own address, such as {example}.", {
      example: facts.baseUrlHint ?? "",
    });
  return null;
}
