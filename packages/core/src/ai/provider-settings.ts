// Which model services Lictory Intelligence talks to: one provider for text
// (reviews, proposal intake, Litto, titles, hosted agents) and optionally one
// for dictation. Every organization of the instance uses them.
//
// Settings come from one of two places, never both:
// - the server's environment (LICTORY_AI_*, LICTORY_TRANSCRIPTION_*, or the
//   legacy OPENAI_API_KEY), which then wins and makes the console read-only;
// - otherwise the admin console or `lictory ai setup`, stored encrypted in the
//   database (domain/ai-settings.ts) and editable by instance administrators.
//
// There is no fallback: requests go only to the configured provider, and a
// failure names the setting to check. Nothing is retried elsewhere.
//
// This module is pure (no SDK, no database); ai/provider.ts adds the SDK
// adapters and domain/ai-settings.ts the stored settings.
import { createHash } from "node:crypto";
import { z } from "zod";
import { env, type Environment } from "@lictory/core/lib/env";
import { DomainError } from "@lictory/core/domain/errors";
import {
  aiFieldLabels,
  aiProviderKinds,
  textProviderIds,
  textProviderOf,
  textProviders,
  transcriptionProviderIds,
  transcriptionProviderOf,
  type AiField,
  type AiProviderKind,
  type TextAdapter,
  type TextProviderId,
  type TranscriptionAdapter,
  type TranscriptionMode,
  type TranscriptionProviderId,
} from "@lictory/core/contracts/ai-provider";
import { tr, type Message } from "@lictory/core/i18n/text";

export { aiProviderKinds, type AiProviderKind };

export const structuredOutputModes = ["json-schema", "json-object"] as const;
export type StructuredOutputMode = (typeof structuredOutputModes)[number];

export const DEFAULT_AI_MODEL = "gpt-6-luna";
export const DEFAULT_AI_TIMEOUT_SECONDS = 240;
// The review runner adds a minute for its own work and must stay below its
// ten-minute lease (ai/runner.ts).
export const AI_TIMEOUT_SECONDS_RANGE = { minimum: 30, maximum: 480 } as const;

const OPENAI_URL = "https://api.openai.com/v1";
export const OPENAI_REALTIME_URL = OPENAI_URL;

// ------------------------------------------------------------------ settings

/** One provider's settings, as typed by the operator. Secrets included. */
export type ProviderSettings = {
  provider: string;
} & Partial<Record<AiField, string>>;

export type AiSettings = {
  text: ProviderSettings | null;
  /**
   * null turns dictation off. Undefined is the default: live OpenAI
   * dictation when text goes to OpenAI's own API, otherwise none.
   */
  transcription?: ProviderSettings | null;
  timeoutSeconds?: number;
};

export type SettingsSource = "environment" | "console";
type Part = "text" | "transcription";

// Names the variables so the configuration scan (config/config.test.ts)
// sees them read.
const setting = (name: string) => name;
const envNames: Record<Part, Partial<Record<AiField | "provider", string>>> = {
  text: {
    provider: setting("LICTORY_AI_PROVIDER"),
    apiKey: setting("LICTORY_AI_API_KEY"),
    baseUrl: setting("LICTORY_AI_BASE_URL"),
    model: setting("LICTORY_AI_MODEL"),
    region: setting("LICTORY_AI_REGION"),
    project: setting("LICTORY_AI_PROJECT"),
    location: setting("LICTORY_AI_LOCATION"),
    accessKeyId: setting("LICTORY_AI_AWS_ACCESS_KEY_ID"),
    secretAccessKey: setting("LICTORY_AI_AWS_SECRET_ACCESS_KEY"),
    tenantId: setting("LICTORY_AI_AZURE_TENANT_ID"),
    clientId: setting("LICTORY_AI_AZURE_CLIENT_ID"),
    clientSecret: setting("LICTORY_AI_AZURE_CLIENT_SECRET"),
    structuredOutput: setting("LICTORY_AI_STRUCTURED_OUTPUT"),
  },
  transcription: {
    provider: setting("LICTORY_TRANSCRIPTION_PROVIDER"),
    apiKey: setting("LICTORY_TRANSCRIPTION_API_KEY"),
    baseUrl: setting("LICTORY_TRANSCRIPTION_BASE_URL"),
    model: setting("LICTORY_TRANSCRIPTION_MODEL"),
    project: setting("LICTORY_TRANSCRIPTION_PROJECT"),
    location: setting("LICTORY_TRANSCRIPTION_LOCATION"),
    tenantId: setting("LICTORY_TRANSCRIPTION_AZURE_TENANT_ID"),
    clientId: setting("LICTORY_TRANSCRIPTION_AZURE_CLIENT_ID"),
    clientSecret: setting("LICTORY_TRANSCRIPTION_AZURE_CLIENT_SECRET"),
  },
};
const fieldNames = Object.keys(envNames.text).filter(
  (f) => f !== "provider",
) as AiField[];

/** How a message names a setting: its variable, or its console label. */
function named(
  source: SettingsSource,
  part: Part,
  field: AiField | "provider",
) {
  const variable = envNames[part][field];
  if (source === "environment" && variable) return variable;
  const label =
    field === "provider" ? tr("Provider") : tr(aiFieldLabels[field]);
  // "Dictation model", "Dictation base URL", "Dictation API key".
  const setting = label.replace(/^[A-Z][a-z]/, (c) => c.toLowerCase());
  return part === "text" ? label : tr("Dictation {setting}", { setting });
}

/** Every variable this module reads, to tell whether the environment manages AI. */
const aiVariables = [
  ...Object.values(envNames.text),
  ...Object.values(envNames.transcription),
  "LICTORY_AI_TIMEOUT_SECONDS",
  "OPENAI_API_KEY",
  "OPENAI_BASE_URL",
] as string[];

/**
 * Whether the environment configures AI (any setting present). The console
 * is then read-only: the environment is reviewed and deployed like the rest
 * of the configuration and must not be silently overridden.
 */
export function aiManagedByEnvironment(source: Environment = process.env) {
  return aiVariables.some((name) => env(name, source) !== undefined);
}

/** Whether the containers reach the host as host.docker.internal. */
export function hostModelServer(source: Environment = process.env) {
  const value = env("LICTORY_HOST_MODEL_SERVER", source)?.toLowerCase();
  return value === "true" || value === "yes" || value === "1";
}

/** Whether instance administrators may configure AI in the console. */
export function aiConsoleAllowed(source: Environment = process.env) {
  const value = env("LICTORY_AI_CONSOLE", source)?.toLowerCase();
  return !(value === "false" || value === "no" || value === "0");
}

// Settings that only an explicit provider uses. Setting one without
// LICTORY_AI_PROVIDER is a problem rather than a guess.
const explicitSettings = [
  "LICTORY_AI_BASE_URL",
  "LICTORY_AI_API_KEY",
  "LICTORY_AI_STRUCTURED_OUTPUT",
  "LICTORY_AI_REGION",
  "LICTORY_AI_PROJECT",
  "LICTORY_AI_LOCATION",
  "LICTORY_AI_AWS_ACCESS_KEY_ID",
  "LICTORY_AI_AWS_SECRET_ACCESS_KEY",
  "LICTORY_AI_AZURE_TENANT_ID",
  "LICTORY_AI_AZURE_CLIENT_ID",
  "LICTORY_AI_AZURE_CLIENT_SECRET",
] as const;

/** Which variables hold the keys and URLs, for messages naming what to check. */
type KeySettings = Partial<Record<Part | "textUrl", string>>;

/** The environment as settings. Problems are about the variables themselves. */
export function settingsFromEnvironment(source: Environment = process.env): {
  settings: AiSettings;
  problems: string[];
  keySettings: KeySettings;
} {
  const problems: string[] = [];
  const keySettings: KeySettings = {};
  const read = (part: Part, providerId: string): ProviderSettings => {
    const settings: ProviderSettings = { provider: providerId };
    for (const field of fieldNames) {
      const variable = envNames[part][field];
      const value = variable ? env(variable, source) : undefined;
      if (value !== undefined) settings[field] = value;
    }
    if (settings.apiKey) keySettings[part] = envNames[part].apiKey;
    return settings;
  };
  let text: ProviderSettings | null = null;
  const selected = env("LICTORY_AI_PROVIDER", source);
  if (selected === undefined) {
    const stray = explicitSettings.filter((name) => env(name, source));
    if (stray.length)
      problems.push(
        stray.length === 1
          ? tr(
              "{setting} is set but LICTORY_AI_PROVIDER is not. Choose the provider explicitly (lictory ai providers lists them).",
              { setting: stray[0]! },
            )
          : tr(
              "{settings} are set but LICTORY_AI_PROVIDER is not. Choose the provider explicitly (lictory ai providers lists them).",
              { settings: stray.join(" and ") },
            ),
      );
    // Existing installations: OPENAI_API_KEY and the SDK's OPENAI_BASE_URL.
    const legacyKey = env("OPENAI_API_KEY", source);
    if (legacyKey && !stray.length) {
      text = { provider: "openai", apiKey: legacyKey };
      keySettings.text = "OPENAI_API_KEY";
      const model = env("LICTORY_AI_MODEL", source);
      if (model) text.model = model;
      const legacyUrl = env("OPENAI_BASE_URL", source);
      if (legacyUrl) {
        text.baseUrl = legacyUrl;
        keySettings.textUrl = "OPENAI_BASE_URL";
      }
    }
  } else {
    text = read("text", selected);
    // The OpenAI key keeps working when the provider is named explicitly;
    // no other provider reads it.
    if (selected === "openai" && !text.apiKey) {
      const legacyKey = env("OPENAI_API_KEY", source);
      if (legacyKey) {
        text.apiKey = legacyKey;
        keySettings.text = "OPENAI_API_KEY";
      }
    }
    if (selected === "openai" && !text.baseUrl) {
      const legacyUrl = env("OPENAI_BASE_URL", source);
      if (legacyUrl) {
        text.baseUrl = legacyUrl;
        keySettings.textUrl = "OPENAI_BASE_URL";
      }
    }
  }
  let transcription: ProviderSettings | null | undefined;
  const dictation = env("LICTORY_TRANSCRIPTION_PROVIDER", source);
  if (dictation === "none") transcription = null;
  else if (dictation !== undefined) {
    transcription = read("transcription", dictation);
    // An OpenAI key in OPENAI_API_KEY serves OpenAI dictation too.
    if (
      !transcription.apiKey &&
      transcriptionProviderOf(dictation)?.vendor === "openai" &&
      env("OPENAI_API_KEY", source) &&
      textProviderOf(text?.provider ?? "")?.vendor !== "openai"
    ) {
      transcription.apiKey = env("OPENAI_API_KEY", source);
      keySettings.transcription = "OPENAI_API_KEY";
    }
  }
  const timeout = env("LICTORY_AI_TIMEOUT_SECONDS", source);
  let timeoutSeconds: number | undefined;
  if (timeout !== undefined) {
    const { minimum, maximum } = AI_TIMEOUT_SECONDS_RANGE;
    const n = Number(timeout);
    if (!/^\d+$/.test(timeout) || n < minimum || n > maximum)
      problems.push(
        tr(
          'LICTORY_AI_TIMEOUT_SECONDS must be a whole number from {minimum} to {maximum}, got "{timeout}".',
          { minimum, maximum, timeout },
        ),
      );
    else timeoutSeconds = n;
  }
  return {
    settings: { text, transcription, timeoutSeconds },
    problems,
    keySettings,
  };
}

// --------------------------------------------------------------- resolution

export type AiProviderConfig = {
  provider: TextProviderId;
  adapter: TextAdapter;
  model: string;
  /** Always explicit, so SDKs never read their own environment defaults. */
  baseURL: string;
  /** Whether the base URL was set rather than the provider's default. */
  customBaseUrl: boolean;
  /** What sets the base URL, for messages. */
  urlSetting: string;
  /** Never logged, never sent to browsers. */
  apiKey?: string;
  /** What holds the key, for messages that name what to check. */
  keySetting?: string;
  region?: string;
  project?: string;
  location?: string;
  accessKeyId?: string;
  secretAccessKey?: string;
  /** Azure without a key: a Microsoft Entra service principal or managed identity. */
  entra?: EntraCredentials;
  /** A Google service account key, when the key is one. */
  googleCredentials?: Record<string, string>;
  structuredOutput: StructuredOutputMode;
  timeoutMs: number;
  source: SettingsSource;
};

export type AiResolution =
  /** No provider selected yet (instance setup). */
  | { state: "disabled" }
  | { state: "configured"; config: AiProviderConfig }
  /** A selection that cannot work. From the environment, the API and worker do not start. */
  | { state: "invalid"; problems: string[] };

export type TranscriptionConfig = {
  provider: TranscriptionProviderId;
  adapter: TranscriptionAdapter;
  mode: TranscriptionMode;
  model: string;
  baseURL: string;
  customBaseUrl: boolean;
  urlSetting: string;
  apiKey?: string;
  keySetting?: string;
  project?: string;
  location?: string;
  entra?: EntraCredentials;
  googleCredentials?: Record<string, string>;
  /** How long one recorded clip may take: the request timeout, 30 s to 2 min. */
  timeoutMs: number;
  source: SettingsSource;
};

export type TranscriptionResolution =
  | { state: "disabled" }
  | { state: "configured"; config: TranscriptionConfig }
  | { state: "invalid"; problems: string[] };

// Never echoes the value: a URL may carry credentials in its user info or
// query, and these messages reach startup logs and the admin console.
export function baseUrlProblem(
  name: string,
  value: string,
  https: boolean,
  keyName = tr("the API key setting"),
) {
  let url: URL | undefined;
  try {
    url = new URL(value);
  } catch {
    // Reported below.
  }
  if (url && (url.username || url.password))
    return tr(
      "{setting} must not contain credentials. Put the key in {keySetting}.",
      { setting: name, keySetting: keyName },
    );
  if (
    !url ||
    !(https ? ["https:"] : ["http:", "https:"]).includes(url.protocol) ||
    url.search ||
    url.hash
  )
    return https
      ? tr(
          "{setting} must be an https URL without credentials, query or fragment, such as https://<resource>.openai.azure.com/openai/v1.",
          { setting: name },
        )
      : tr(
          "{setting} must be an http(s) URL without credentials, query or fragment, such as http://inference.internal:11434/v1.",
          { setting: name },
        );
  return undefined;
}
const trimSlash = (url: string) => url.replace(/\/+$/, "");

// A Google service account key pasted as the "key": its JSON. Anything else
// is an API key.
function googleKey(value: string | undefined) {
  if (!value?.trimStart().startsWith("{")) return undefined;
  try {
    const parsed = JSON.parse(value) as Record<string, unknown>;
    if (
      typeof parsed.client_email === "string" &&
      typeof parsed.private_key === "string"
    )
      return parsed as Record<string, string>;
  } catch {
    // Reported by the caller.
  }
  return null;
}

type Spec = {
  label: string | Message;
  vendor: string;
  fields: Partial<Record<AiField, "required" | "optional">>;
  defaultBaseUrl?: string;
  httpsOnly?: boolean;
  defaultModel?: string;
};

// Checks fields common to both parts: required, inapplicable, URL, Google
// and AWS credentials. Returns the values with defaults applied.
function checkFields(
  part: Part,
  source: SettingsSource,
  id: string,
  spec: Spec,
  settings: ProviderSettings,
  problems: string[],
  urlSetting?: string,
) {
  const name = (field: AiField | "provider") =>
    field === "baseUrl" && urlSetting ? urlSetting : named(source, part, field);
  for (const field of fieldNames) {
    const value = settings[field];
    if (value === undefined || value === "") continue;
    if (!spec.fields[field] && source === "environment")
      problems.push(
        tr(
          "{setting} does not apply to {provider} ({providerSetting}={id}). Remove it.",
          {
            setting: name(field),
            provider: tr(spec.label),
            providerSetting: name("provider"),
            id,
          },
        ),
      );
  }
  const google = spec.vendor === "google-cloud";
  const credentials = google ? googleKey(settings.apiKey) : undefined;
  if (credentials === null)
    problems.push(
      tr(
        "{setting} looks like a service account key but is not a valid one (it needs client_email and private_key).",
        { setting: name("apiKey") },
      ),
    );
  const expressKey = google && settings.apiKey && credentials === undefined;
  const project =
    settings.project ??
    (credentials ? credentials.project_id : undefined) ??
    undefined;
  for (const [field, need] of Object.entries(spec.fields) as [
    AiField,
    string,
  ][]) {
    if (need !== "required" || settings[field]) continue;
    if (field === "model" && spec.defaultModel) continue;
    if (field === "baseUrl" && spec.defaultBaseUrl) continue;
    problems.push(
      field === "model" && id === "azure"
        ? tr(
            "{setting} is required for Azure OpenAI: the name of your model deployment.",
            { setting: name("model") },
          )
        : field === "baseUrl" && id === "azure"
          ? tr(
              "{setting} is required for Azure OpenAI, such as https://<resource>.openai.azure.com/openai/v1.",
              { setting: name("baseUrl") },
            )
          : tr("{setting} is required for {provider}.", {
              setting: name(field),
              provider: tr(spec.label),
            }),
    );
  }
  if (google && !expressKey) {
    // Speech takes no API key, so only text mentions it.
    const provider = tr(spec.label);
    if (!project)
      problems.push(
        part === "text"
          ? tr(
              "{setting} is required for {provider} unless the key is an API key or a service account key naming its project.",
              { setting: name("project"), provider },
            )
          : tr(
              "{setting} is required for {provider} unless the key is a service account key naming its project.",
              { setting: name("project"), provider },
            ),
      );
    if (!settings.location)
      problems.push(
        part === "text"
          ? tr(
              "{setting} is required for {provider} unless the key is an API key (for example us-central1 or global).",
              { setting: name("location"), provider },
            )
          : tr(
              "{setting} is required for {provider} (for example us-central1 or global).",
              { setting: name("location"), provider },
            ),
      );
  }
  if (
    spec.vendor === "aws" &&
    !settings.accessKeyId !== !settings.secretAccessKey
  )
    problems.push(
      tr(
        "{setting} and {otherSetting} go together: set both, or neither to use a Bedrock API key or the server's own AWS identity.",
        {
          setting: name("accessKeyId"),
          otherSetting: name("secretAccessKey"),
        },
      ),
    );
  if (spec.vendor === "azure") {
    const entra = [settings.tenantId, settings.clientId, settings.clientSecret];
    if (settings.clientSecret && !(settings.tenantId && settings.clientId))
      problems.push(
        tr(
          "{secretSetting} needs {tenantSetting} and {clientSetting}: a Microsoft Entra service principal is all three.",
          {
            secretSetting: name("clientSecret"),
            tenantSetting: name("tenantId"),
            clientSetting: name("clientId"),
          },
        ),
      );
    if (settings.tenantId && !settings.clientSecret)
      problems.push(
        tr(
          "{tenantSetting} is for a Microsoft Entra service principal: set {clientSetting} and {secretSetting} too, or leave it empty to use a key or the server's managed identity.",
          {
            tenantSetting: name("tenantId"),
            clientSetting: name("clientId"),
            secretSetting: name("clientSecret"),
          },
        ),
      );
    if (settings.apiKey && entra.some(Boolean))
      problems.push(
        tr("Use either {setting} or Microsoft Entra ID, not both.", {
          setting: name("apiKey"),
        }),
      );
  }
  if (spec.vendor === "aws" && settings.apiKey && settings.accessKeyId)
    problems.push(
      tr(
        "Use either {setting} (a Bedrock API key) or an access key pair, not both.",
        { setting: name("apiKey") },
      ),
    );
  if (settings.baseUrl) {
    const problem = baseUrlProblem(
      name("baseUrl"),
      settings.baseUrl,
      spec.httpsOnly ?? false,
      urlSetting === "OPENAI_BASE_URL" ? "OPENAI_API_KEY" : name("apiKey"),
    );
    if (problem) problems.push(problem);
  }
  const baseURL = trimSlash(
    settings.baseUrl ??
      spec.defaultBaseUrl ??
      (spec.vendor === "aws"
        ? `https://bedrock-runtime.${settings.region ?? "us-east-1"}.amazonaws.com`
        : google
          ? expressKey
            ? "https://aiplatform.googleapis.com"
            : `https://${settings.location === "global" || !settings.location ? "" : `${settings.location}-`}aiplatform.googleapis.com`
          : ""),
  );
  return {
    baseURL,
    customBaseUrl: Boolean(settings.baseUrl),
    urlSetting: name("baseUrl"),
    project: expressKey ? undefined : project,
    location: expressKey ? undefined : settings.location,
    googleCredentials: credentials ?? undefined,
  };
}

/** The text provider for these settings, with every problem at once. */
export function resolveText(
  settings: AiSettings,
  source: SettingsSource,
  origin: { keySetting?: string; urlSetting?: string } = {},
): AiResolution {
  const { keySetting } = origin;
  const text = settings.text;
  if (!text) return { state: "disabled" };
  const name = (field: AiField | "provider") => named(source, "text", field);
  const spec = textProviderOf(text.provider);
  if (!spec)
    return {
      state: "invalid",
      problems: [
        tr('{setting} must be one of {choices}, got "{given}".', {
          setting: name("provider"),
          choices: textProviderIds.join(", "),
          given: text.provider,
        }),
      ],
    };
  const id = text.provider as TextProviderId;
  const problems: string[] = [];
  const checked = checkFields(
    "text",
    source,
    id,
    spec,
    text,
    problems,
    origin.urlSetting,
  );
  const mode = text.structuredOutput;
  let structuredOutput: StructuredOutputMode =
    spec.structuredOutput === "json-object" ? "json-object" : "json-schema";
  if (mode !== undefined && mode !== "") {
    if (spec.structuredOutput !== "configurable") {
      if (source === "environment")
        problems.push(
          tr(
            "{setting} applies only to self-hosted and OpenAI-compatible endpoints; {provider} always uses its own structured output. Remove it.",
            {
              setting: name("structuredOutput"),
              provider: tr(spec.label),
            },
          ),
        );
    } else if (!(structuredOutputModes as readonly string[]).includes(mode))
      problems.push(
        tr('{setting} must be one of {choices}, got "{given}".', {
          setting: name("structuredOutput"),
          choices: structuredOutputModes.join(", "),
          given: mode,
        }),
      );
    else structuredOutput = mode as StructuredOutputMode;
  }
  if (problems.length) return { state: "invalid", problems };
  return {
    state: "configured",
    config: {
      provider: id,
      adapter: spec.adapter,
      model: text.model ?? spec.defaultModel ?? DEFAULT_AI_MODEL,
      ...checked,
      apiKey: checked.googleCredentials ? undefined : text.apiKey,
      keySetting:
        text.apiKey || checked.googleCredentials
          ? (keySetting ?? name("apiKey"))
          : text.clientSecret
            ? name("clientSecret")
            : spec.vendor === "azure"
              ? tr("the server's managed identity")
              : undefined,
      region: text.region,
      accessKeyId: text.accessKeyId,
      secretAccessKey: text.secretAccessKey,
      entra: entraOf(spec.vendor, text),
      structuredOutput,
      timeoutMs: (settings.timeoutSeconds ?? DEFAULT_AI_TIMEOUT_SECONDS) * 1000,
      source,
    },
  };
}

export type EntraCredentials =
  | {
      kind: "service-principal";
      tenantId: string;
      clientId: string;
      clientSecret: string;
    }
  | { kind: "managed-identity"; clientId?: string };

// Azure without a key: a service principal when its secret is set, otherwise
// the machine's managed identity (a client ID selects a user-assigned one).
function entraOf(
  vendor: string,
  settings: ProviderSettings,
): EntraCredentials | undefined {
  if (vendor !== "azure" || settings.apiKey) return undefined;
  if (settings.tenantId && settings.clientId && settings.clientSecret)
    return {
      kind: "service-principal",
      tenantId: settings.tenantId,
      clientId: settings.clientId,
      clientSecret: settings.clientSecret,
    };
  return { kind: "managed-identity", clientId: settings.clientId };
}

const clipTimeoutMs = (settings: AiSettings) =>
  Math.min(120, Math.max(30, settings.timeoutSeconds ?? 30)) * 1000;

/** Dictation for these settings; a provider of the text's vendor shares its key. */
export function resolveTranscriptionSettings(
  settings: AiSettings,
  text: AiResolution,
  source: SettingsSource,
  options: { keySetting?: string; defaultModel?: string } = {},
): TranscriptionResolution {
  const chosen = settings.transcription;
  if (chosen === null) return { state: "disabled" };
  const name = (field: AiField | "provider") =>
    named(source, "transcription", field);
  if (chosen === undefined) {
    // The default: live dictation when text goes to OpenAI's own API.
    if (
      text.state !== "configured" ||
      text.config.provider !== "openai" ||
      text.config.baseURL !== OPENAI_URL ||
      !text.config.apiKey
    )
      return { state: "disabled" };
    return {
      state: "configured",
      config: {
        provider: "openai-realtime",
        adapter: "openai-realtime",
        mode: "realtime",
        model: options.defaultModel ?? "gpt-live-transcribe",
        baseURL: OPENAI_URL,
        customBaseUrl: false,
        urlSetting: named(source, "transcription", "baseUrl"),
        apiKey: text.config.apiKey,
        keySetting: text.config.keySetting,
        timeoutMs: clipTimeoutMs(settings),
        source,
      },
    };
  }
  const spec = transcriptionProviderOf(chosen.provider);
  if (!spec)
    return {
      state: "invalid",
      problems: [
        tr('{setting} must be one of {choices}, got "{given}".', {
          setting: name("provider"),
          choices: [...transcriptionProviderIds, "none"].join(", "),
          given: chosen.provider,
        }),
      ],
    };
  const id = chosen.provider as TranscriptionProviderId;
  // Same vendor as the text provider: its key, endpoint and project are
  // reused for anything left empty.
  const textSettings = settings.text;
  const shared =
    text.state === "configured" &&
    textSettings &&
    textProviderOf(textSettings.provider)?.vendor === spec.vendor &&
    spec.vendor !== "self-hosted";
  const merged: ProviderSettings = { ...chosen };
  let keySetting = options.keySetting;
  if (shared) {
    // Sign-in is one bundle: dictation that names any of its own
    // credentials uses only those; otherwise it takes all of the language
    // model's (Google speech never takes an express-mode API key).
    const auth = ["apiKey", "tenantId", "clientId", "clientSecret"] as const;
    const ownAuth = auth.some((field) => merged[field]);
    if (!ownAuth)
      for (const field of auth)
        if (
          textSettings[field] &&
          spec.fields[field] &&
          !(
            field === "apiKey" &&
            spec.adapter === "vertex" &&
            googleKey(textSettings.apiKey) === undefined
          )
        ) {
          merged[field] = textSettings[field];
          if (field === "apiKey" || field === "clientSecret")
            keySetting = text.config.keySetting;
        }
    for (const field of ["project", "location", "region"] as const)
      if (!merged[field] && textSettings[field] && spec.fields[field])
        merged[field] = textSettings[field];
    // A gateway or resource endpoint in front of the vendor serves both:
    // audio never goes to the vendor's public API behind the operator's back.
    if (!merged.baseUrl && spec.fields.baseUrl && textSettings.baseUrl)
      merged.baseUrl = textSettings.baseUrl;
  }
  const problems: string[] = [];
  if (
    spec.adapter === "vertex" &&
    merged.apiKey &&
    googleKey(merged.apiKey) === undefined
  )
    problems.push(
      tr(
        "{setting}: Google Cloud Speech does not accept express-mode API keys. Use a service account key (its JSON) or the server's own Google Cloud identity, with project and location.",
        { setting: name("apiKey") },
      ),
    );
  const checked = checkFields(
    "transcription",
    source,
    id,
    spec,
    {
      ...merged,
      ...(spec.adapter === "vertex" &&
      merged.apiKey &&
      googleKey(merged.apiKey) === undefined
        ? { apiKey: undefined }
        : {}),
    },
    problems,
  );
  if (problems.length) return { state: "invalid", problems };
  return {
    state: "configured",
    config: {
      provider: id,
      adapter: spec.adapter,
      mode: spec.mode,
      model: merged.model ?? spec.defaultModel ?? "",
      ...checked,
      apiKey: checked.googleCredentials ? undefined : merged.apiKey,
      keySetting:
        merged.apiKey || checked.googleCredentials
          ? (keySetting ?? name("apiKey"))
          : merged.clientSecret
            ? (keySetting ?? name("clientSecret"))
            : spec.vendor === "azure"
              ? tr("the server's managed identity")
              : undefined,
      entra: entraOf(spec.vendor, merged),
      timeoutMs: clipTimeoutMs(settings),
      source,
    },
  };
}

// ------------------------------------------------------------------ runtime

/** What this process uses now: resolved, with where it came from. */
export type AiState = {
  source: SettingsSource | "none";
  consoleAllowed: boolean;
  text: AiResolution;
  transcription: TranscriptionResolution;
  /** Problems with the settings themselves (environment variables). */
  problems: string[];
  /** Stored settings' version; 0 for the environment. */
  version: number;
  updatedAt?: string;
  updatedById?: string;
};

/** Resolves an environment, the way the API and worker read theirs. */
export function environmentState(source: Environment = process.env): AiState {
  const { settings, problems, keySettings } = settingsFromEnvironment(source);
  const text = problems.length
    ? ({ state: "invalid", problems } as const)
    : resolveText(settings, "environment", {
        keySetting: keySettings.text,
        urlSetting: keySettings.textUrl,
      });
  const transcription = resolveTranscriptionSettings(
    settings,
    text,
    "environment",
    {
      keySetting: keySettings.transcription,
      defaultModel: env("LICTORY_TRANSCRIPTION_MODEL", source),
    },
  );
  return {
    source: aiManagedByEnvironment(source) ? "environment" : "none",
    consoleAllowed: aiConsoleAllowed(source),
    text,
    transcription,
    problems,
    version: 0,
  };
}

let current: AiState | undefined;

/**
 * The AI state of this process: stored settings once domain/ai-settings.ts
 * loaded them, otherwise the environment. Synchronous on purpose: every
 * request reads it, and the loader refreshes it in the background.
 */
export function aiState(): AiState {
  return current ?? environmentState();
}
/** Replaces the process's state (domain/ai-settings.ts, tests). */
export function setAiState(state: AiState | undefined) {
  current = state;
}

/** The configured text provider: of this environment, or of the process. */
export function resolveAiProvider(source?: Environment): AiResolution {
  return source ? environmentState(source).text : aiState().text;
}
export function aiProvider(source?: Environment) {
  const resolved = resolveAiProvider(source);
  return resolved.state === "configured" ? resolved.config : undefined;
}
export function aiConfigured(source?: Environment) {
  return aiProvider(source) !== undefined;
}
/** Why model work is refused, for clients that act on it. */
export const AI_UNAVAILABLE = "ai_unavailable";
/**
 * The configured text provider, or the one refusal of work that needs the
 * model: before an instance administrator connects one, or when the
 * connected one cannot be used (stored keys that no longer decrypt).
 */
export function requireModel() {
  const resolution = aiState().text;
  if (resolution.state === "configured") return resolution.config;
  throw new DomainError(
    "unavailable",
    resolution.state === "disabled"
      ? tr(
          "Lictory has no AI model connected. An instance administrator connects one at /admin/ai.",
        )
      : tr(
          "Lictory's AI model settings cannot be used. An instance administrator fixes them at /admin/ai.",
        ),
    undefined,
    AI_UNAVAILABLE,
  );
}
export function resolveTranscription(
  source?: Environment,
): TranscriptionResolution {
  return source
    ? environmentState(source).transcription
    : aiState().transcription;
}
export function dictationConfig(source?: Environment) {
  const resolved = resolveTranscription(source);
  return resolved.state === "configured" ? resolved.config : undefined;
}
export function dictationConfigured(source?: Environment) {
  return dictationConfig(source) !== undefined;
}

// -------------------------------------------------------------- networking

// Host names that only make sense from the machine itself.
const loopbackNames = new Set(["localhost", "0.0.0.0", "::1", "[::1]"]);

function ipv4(host: string) {
  const parts = host.split(".");
  if (parts.length !== 4 || !parts.every((p) => /^\d{1,3}$/.test(p)))
    return undefined;
  const n = parts.map(Number);
  return n.every((p) => p <= 255) ? n : undefined;
}

export function isLoopbackUrl(url: string) {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return false;
  }
  return loopbackNames.has(host) || ipv4(host)?.[0] === 127;
}

// Private networks, the container host alias, single-label names (Compose
// services, intranet hosts) and internal DNS suffixes.
export function isPrivateHost(hostname: string) {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (loopbackNames.has(host) || loopbackNames.has(`[${host}]`)) return true;
  const ip = ipv4(host);
  if (ip) {
    const [a, b] = ip as [number, number];
    return (
      a === 10 ||
      a === 127 ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 169 && b === 254) ||
      (a === 100 && b >= 64 && b <= 127)
    );
  }
  if (host.includes(":")) return /^(?:f[cd]|fe80)/.test(host);
  return (
    !host.includes(".") ||
    host === "host.docker.internal" ||
    /\.(?:internal|local|lan|home\.arpa|svc|cluster\.local)$/.test(host)
  );
}

/**
 * Addresses no model endpoint lives at, but cloud instance metadata does
 * (credentials of the machine). An endpoint entered in the console may be
 * any public or private address except these; the environment is the
 * operator's own and is not restricted.
 */
export function isMetadataAddress(address: string) {
  let host = address.toLowerCase().replace(/^\[|\]$/g, "");
  if (host.includes(":")) {
    // One spelling per address: compressed, lowercase.
    try {
      host = new URL(`http://[${host}]`).hostname.replace(/^\[|\]$/g, "");
    } catch {
      return false;
    }
    // IPv4 in IPv6 (mapped, NAT64): judge the IPv4 address it carries.
    const embedded =
      /^(?:::ffff:|64:ff9b::)(?:(\d+\.\d+\.\d+\.\d+)|([0-9a-f]{1,4}):([0-9a-f]{1,4}))$/.exec(
        host,
      );
    if (embedded) {
      if (embedded[1]) return isMetadataAddress(embedded[1]);
      const hi = parseInt(embedded[2]!, 16);
      const lo = parseInt(embedded[3]!, 16);
      return isMetadataAddress(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`);
    }
    return /^fe[89ab][0-9a-f]:/.test(host) || host === "fd00:ec2::254";
  }
  const ip = ipv4(host);
  if (ip) {
    const [a, b, c, d] = ip as [number, number, number, number];
    return (
      (a === 169 && b === 254) ||
      (a === 100 && b === 100 && c === 100 && d === 200) ||
      a === 0
    );
  }
  return host === "metadata.google.internal" || host === "metadata";
}

function urlWarnings(
  name: string,
  baseURL: string,
  customBaseUrl: boolean,
  production: boolean,
) {
  if (!customBaseUrl) return [];
  const url = new URL(baseURL);
  const warnings: string[] = [];
  if (isLoopbackUrl(baseURL))
    warnings.push(
      tr(
        "{setting} points at {host}. Inside a container that is the container itself, not the server: use host.docker.internal for a service on the same machine, or the service's private address. Ignore this when the API and worker run directly on the host.",
        { setting: name, host: url.hostname },
      ),
    );
  if (production && url.protocol === "http:" && !isPrivateHost(url.hostname))
    warnings.push(
      tr(
        "{setting} uses plain http to {host}, which looks like a public address: content would cross the network unencrypted. Use https, or a private address.",
        { setting: name, host: url.hostname },
      ),
    );
  return warnings;
}

/** Warnings for working but risky settings, for startup and the console. */
export function aiWarnings(state: AiState, production: boolean) {
  const warnings: string[] = [];
  if (state.text.state === "configured") {
    const { config } = state.text;
    warnings.push(
      ...urlWarnings(
        config.urlSetting,
        config.baseURL,
        config.customBaseUrl,
        production,
      ),
    );
  }
  if (state.transcription.state === "configured") {
    const { config } = state.transcription;
    warnings.push(
      ...urlWarnings(
        config.urlSetting,
        config.baseURL,
        config.customBaseUrl,
        production,
      ),
    );
  }
  return warnings;
}

/**
 * Startup rule for the API and the worker (config/validate.ts): an invalid
 * environment stops them; risky but working settings warn. Settings stored
 * from the console never stop a service: they are checked when saved.
 */
export function aiProviderRule(source: Environment) {
  const state = environmentState(source);
  const problems = [
    ...(state.text.state === "invalid" ? state.text.problems : []),
    ...(state.transcription.state === "invalid"
      ? state.transcription.problems
      : []),
  ];
  if (problems.length)
    return `Lictory Intelligence is misconfigured: ${problems.join(" ")} See docs/operations/ai-providers.md.`;
  // Nobody could ever connect a model: the console is the other way.
  if (!state.consoleAllowed && state.text.state === "disabled")
    return "LICTORY_AI_CONSOLE=false leaves the environment as the only place to connect an AI model, and it sets none. Set LICTORY_AI_PROVIDER and its key. See docs/operations/ai-providers.md.";
  const warnings = aiWarnings(state, env("NODE_ENV", source) === "production");
  return warnings.length ? { warning: warnings.join(" ") } : undefined;
}

// ----------------------------------------------------------- request shape

// Asks the provider not to keep requests (OpenAI and Azure Responses; Azure
// stores by default). Other providers' retention is their contract with the
// operator, not a request parameter. Keys of other providers are ignored.
export const providerOptions = {
  openai: { store: false },
  azure: { store: false },
} as const;

/**
 * The system instructions for a structured request. In JSON mode the
 * endpoint only promises some JSON object, so the schema is written into the
 * instructions; the answer is still validated against the schema afterwards.
 */
export function structuredSystem(
  config: Pick<AiProviderConfig, "structuredOutput">,
  system: string,
  schema: z.ZodType,
) {
  if (config.structuredOutput !== "json-object") return system;
  return `${system}

Reply with a single JSON object and nothing else. It must match this JSON Schema exactly (every property is required; use null where the schema allows it):
${JSON.stringify(z.toJSONSchema(schema))}`;
}

/**
 * A short, stable identifier of where generated chat steps came from, stored
 * with each assistant message. It names no host and no key.
 */
export function providerFingerprint(
  config: Pick<AiProviderConfig, "provider" | "baseURL">,
) {
  const adapter = textProviderOf(config.provider)?.adapter ?? config.provider;
  return createHash("sha256")
    .update(`${adapter} ${config.baseURL}`)
    .digest("hex")
    .slice(0, 16);
}
// Transcripts written before fingerprints existed came from OpenAI.
export const legacyFingerprint = providerFingerprint({
  provider: "openai",
  baseURL: OPENAI_URL,
});

// ---------------------------------------------------------------- describe

function endpointOf(baseURL: string) {
  try {
    const url = new URL(baseURL);
    return `${url.origin}${url.pathname === "/" ? "" : url.pathname}`;
  } catch {
    return baseURL;
  }
}

/** For the admin console and the CLI: where requests go, without credentials. */
export function describeAiProvider(source?: Environment) {
  const resolved = resolveAiProvider(source);
  if (resolved.state !== "configured")
    return {
      state: resolved.state,
      problems: resolved.state === "invalid" ? resolved.problems : [],
    } as const;
  const { config } = resolved;
  const spec = textProviders[config.provider];
  return {
    state: "configured",
    provider: config.provider,
    label: spec.label,
    hosting: spec.hosting,
    protocol: spec.protocol,
    model: config.model,
    endpoint: endpointOf(config.baseURL),
    authenticated: Boolean(
      !!config.apiKey ||
      !!config.accessKeyId ||
      !!config.googleCredentials ||
      !!config.entra,
    ),
    keySetting: config.keySetting ?? null,
    region: config.region ?? null,
    project: config.project ?? null,
    location: config.location ?? null,
    structuredOutput: config.structuredOutput,
    timeoutSeconds: config.timeoutMs / 1000,
    source: config.source,
  } as const;
}

export function describeTranscription(source?: Environment) {
  const resolved = resolveTranscription(source);
  if (resolved.state !== "configured")
    return {
      state: resolved.state,
      problems: resolved.state === "invalid" ? resolved.problems : [],
    } as const;
  const { config } = resolved;
  const spec = transcriptionProviderOf(config.provider)!;
  return {
    state: "configured",
    provider: config.provider,
    label: spec.label,
    hosting: spec.hosting,
    mode: config.mode,
    model: config.model,
    endpoint: endpointOf(config.baseURL),
    authenticated:
      !!config.apiKey || !!config.googleCredentials || !!config.entra,
    keySetting: config.keySetting ?? null,
    source: config.source,
  } as const;
}
