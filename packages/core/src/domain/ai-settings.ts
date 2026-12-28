// The AI provider settings instance administrators keep in the database (the
// admin console and `lictory ai setup`). The environment, when it sets any AI
// variable, takes precedence and these are not used (ai/provider-settings.ts).
//
// - Keys are encrypted with the delivery credentials key and never leave the
//   server: the console sees only whether each one is set.
// - A saved key stays with its provider: switching provider never sends the
//   old provider's key to the new one.
// - Every change is validated first (the same rules as the environment) and
//   recorded in the instance audit log, without secrets.
// - Each API and worker process keeps the resolved state in memory
//   (`aiState()`); a save announces itself on `lictory_ai_settings`, so
//   `watchAiSettings` loads the new version at once and refreshes the
//   organizations' directories.
import { machineAccess } from "@lictory/core/gateway/models";
import { eq, sql } from "drizzle-orm";
import * as s from "@lictory/core/db/schema";
import {
  decryptCredential,
  derivedCredentialsKeyInProduction,
  encryptCredential,
} from "@lictory/core/lib/credentials";
import {
  aiState,
  aiWarnings,
  environmentState,
  hostModelServer,
  isMetadataAddress,
  resolveText,
  resolveTranscriptionSettings,
  setAiState,
  type AiResolution,
  type AiSettings,
  type AiState,
  type ProviderSettings,
} from "@lictory/core/ai/provider-settings";
import {
  secretFields,
  textProviderOf,
  transcriptionProviderOf,
  type AiField,
} from "@lictory/core/contracts/ai-provider";
import type { Database } from "@lictory/core/domain/service";
import {
  aiSettingsInput,
  allFields,
  isSecret,
  mergeSettings,
  type AiSettingsInput,
} from "@lictory/core/ai/settings-input";

export { aiSettingsInput, mergeSettings, type AiSettingsInput };
import {
  InstanceAdminError,
  recordInstanceAudit,
  type InstanceActor,
} from "@lictory/core/domain/instance-audit";
import { refreshAiAvailability } from "@lictory/core/domain/ai";
import { listenForSignals } from "@lictory/core/jobs/listener";
import { msg, tr, type Message } from "@lictory/core/i18n/text";

const ROW = "instance";
// Bound as associated data: the ciphertext only decrypts as these settings.
const AAD = "instance-ai-settings";

type Part = "text" | "transcription";
type Secrets = Partial<Record<Part, Partial<Record<AiField, string>>>>;

type Stored = {
  settings: AiSettings;
  version: number;
  updatedAt: Date;
  updatedById: string | null;
  /**
   * The keys were stored but do not decrypt: the credentials key changed
   * since. The settings then carry no keys, and the provider is unusable
   * until an administrator enters them again (or the old key comes back).
   */
  keysUnreadable?: boolean;
  /**
   * Which keys each part stored (names only, kept in the clear): what an
   * unreadable row held, so none of them is dropped without a decision.
   * Absent on rows saved before it was recorded.
   */
  keyNames?: Partial<Record<Part, AiField[]>>;
};

export async function readStoredSettings(db: Database): Promise<Stored | null> {
  const [row] = await db
    .select()
    .from(s.instanceAiSetting)
    .where(eq(s.instanceAiSetting.id, ROW));
  if (!row) return null;
  const plain = row.settings as {
    text?: ProviderSettings | null;
    transcription?: ProviderSettings | null;
    timeoutSeconds?: number;
    keyNames?: Partial<Record<Part, AiField[]>>;
  };
  let secrets: Secrets = {};
  let keysUnreadable = false;
  if (row.secrets)
    try {
      secrets = decryptCredential<Secrets>(AAD, row.secrets);
    } catch {
      // Reported as a configuration problem, never fatal: administrators
      // must still be able to enter new keys.
      keysUnreadable = true;
    }
  const join = (part: Part, value: ProviderSettings | null | undefined) =>
    value ? { ...value, ...secrets[part] } : value;
  return {
    settings: {
      text: join("text", plain.text) ?? null,
      transcription: join("transcription", plain.transcription),
      timeoutSeconds: plain.timeoutSeconds,
    },
    version: row.version,
    updatedAt: row.updatedAt,
    updatedById: row.updatedById,
    keysUnreadable,
    keyNames: plain.keyNames,
  };
}

/** Resolves stored settings the way the console sees them. */
export function consoleState(stored: Stored, consoleAllowed: boolean): AiState {
  const unreadable: AiResolution = {
    state: "invalid",
    problems: [
      tr(
        "The stored AI keys cannot be decrypted: DELIVERY_CREDENTIALS_KEY (or BETTER_AUTH_SECRET, when that is not set) changed after they were saved. Enter the keys again, or restore the previous key.",
      ),
    ],
  };
  const text = stored.keysUnreadable
    ? unreadable
    : resolveText(stored.settings, "console");
  return {
    source: "console",
    consoleAllowed,
    text,
    transcription:
      stored.keysUnreadable && stored.settings.transcription
        ? unreadable
        : resolveTranscriptionSettings(stored.settings, text, "console"),
    problems: [],
    version: stored.version,
    updatedAt: stored.updatedAt.toISOString(),
    updatedById: stored.updatedById ?? undefined,
  };
}

/** The state this process should use now. */
export async function loadAiState(db: Database): Promise<AiState> {
  const environment = environmentState();
  if (environment.source === "environment" || !environment.consoleAllowed)
    return environment;
  const stored = await readStoredSettings(db);
  return stored ? consoleState(stored, true) : environment;
}

/** Loads the state into this process; returns whether it changed. */
export async function refreshAiState(db: Database) {
  const before = aiState();
  const next = await loadAiState(db);
  setAiState(next);
  return before.source !== next.source || before.version !== next.version;
}

// Every save is announced here (delivered after it commits); processes
// listening reload at once.
export const AI_SETTINGS_CHANNEL = "lictory_ai_settings";

// A process also reloads this often, in case an announcement was missed in
// a way its listener cannot notice (it reloads after every reconnect) or the
// row changed without a save (a restored backup).
const RELOAD_EVERY_MS = 5 * 60_000;

/**
 * Keeps this process's state current: another replica (or the CLI) may save
 * new settings. Refreshes the directories when it changes. Returns a stop
 * function.
 */
export function watchAiSettings(
  db: Database,
  options: {
    intervalMs?: number;
    // Where to LISTEN; the direct connection by default.
    listenUrl?: string;
    log?: (event: string, detail: object) => void;
  } = {},
) {
  if (environmentState().source === "environment") return () => undefined;
  // The settings version the directories were last refreshed for: kept apart
  // from the loaded one, so a refresh that failed is retried on the next
  // tick instead of being forgotten.
  let propagated: string | undefined;
  const tick = async () => {
    await refreshAiState(db);
    const current = `${aiState().source}:${aiState().version}`;
    if (current === propagated) return;
    const refreshed = await refreshAiAvailability(db);
    propagated = current;
    if (refreshed) options.log?.("ai.settings_reloaded", { refreshed });
  };
  // One reload at a time; a request while one runs reloads once more after.
  let running: Promise<void> | undefined;
  let again = false;
  const reload = () => {
    if (running) {
      again = true;
      return;
    }
    running = tick()
      .catch((error: unknown) =>
        options.log?.("ai.settings_reload_failed", {
          reason: error instanceof Error ? error.message : String(error),
        }),
      )
      .finally(() => {
        running = undefined;
        if (again) {
          again = false;
          reload();
        }
      });
  };
  const url =
    options.listenUrl ??
    (process.env.DATABASE_URL_UNPOOLED?.trim()
      ? process.env.DATABASE_URL_UNPOOLED.trim()
      : process.env.DATABASE_URL);
  const listener = url
    ? listenForSignals(url, AI_SETTINGS_CHANNEL, {
        onSignal: reload,
        // Announcements sent while not listening are gone, also those sent
        // between this process's first read and its first LISTEN.
        onListening: () => reload(),
        onLost: () => undefined,
      })
    : undefined;
  const timer = setInterval(reload, options.intervalMs ?? RELOAD_EVERY_MS);
  timer.unref();
  return () => {
    clearInterval(timer);
    void listener?.close();
  };
}

function editable() {
  const environment = environmentState();
  if (environment.source === "environment")
    throw new InstanceAdminError(
      "managed_by_environment",
      tr(
        "The server's environment configures Lictory Intelligence (LICTORY_AI_* or OPENAI_API_KEY), so it cannot be changed here. Change it on the server: sudo lictory config set …, or remove those settings to manage it here.",
      ),
      409,
    );
  if (!environment.consoleAllowed)
    throw new InstanceAdminError(
      "console_disabled",
      tr(
        "The operator turned off AI configuration in the admin console (LICTORY_AI_CONSOLE=false).",
      ),
      403,
    );
}

// An endpoint typed in the console must not point at instance metadata.
function endpointProblems(settings: AiSettings) {
  const problems: string[] = [];
  for (const name of ["text", "transcription"] as const) {
    const part = settings[name];
    if (!part?.baseUrl) continue;
    let host: string;
    try {
      host = new URL(part.baseUrl).hostname;
    } catch {
      continue;
    }
    if (isMetadataAddress(host))
      problems.push(
        name === "text"
          ? tr(
              "Base URL points at a link-local or cloud metadata address, which Lictory does not call.",
            )
          : tr(
              "Dictation base URL points at a link-local or cloud metadata address, which Lictory does not call.",
            ),
      );
  }
  return problems;
}

/** Resolves candidate settings without saving (Test, and before Save). */
export async function candidateState(db: Database, input: AiSettingsInput) {
  editable();
  const stored = await readStoredSettings(db);
  const settings = mergeSettings(stored?.settings ?? null, input);
  const state = consoleState(
    { settings, version: 0, updatedAt: new Date(), updatedById: null },
    true,
  );
  return {
    settings,
    state,
    problems: endpointProblems(settings),
    keysUnreadable: stored?.keysUnreadable ?? false,
    keysLeftBehind: keysLeftBehind(stored, input),
  };
}

// The keys as the console's error names them.
const keyLabels: Record<Part, Partial<Record<AiField, Message>>> = {
  text: {
    apiKey: msg("language model API key"),
    accessKeyId: msg("language model Access key ID"),
    secretAccessKey: msg("language model Secret access key"),
    clientSecret: msg("language model Client secret"),
  },
  transcription: {
    apiKey: msg("dictation API key"),
    accessKeyId: msg("dictation Access key ID"),
    secretAccessKey: msg("dictation Secret access key"),
    clientSecret: msg("dictation Client secret"),
  },
};

/**
 * Unreadable keys of a provider the change keeps that it neither enters
 * again nor removes ("" for that key): saving would lose them without anyone
 * deciding so, and restoring the old credentials key could no longer bring
 * them back. Switching a provider or turning it off is a decision already.
 */
function keysLeftBehind(stored: Stored | null, input: AiSettingsInput) {
  if (!stored?.keysUnreadable) return [];
  const left: string[] = [];
  for (const part of ["text", "transcription"] as const) {
    const before = stored.settings[part];
    const next = input[part];
    if (!before || !next || next === "default") continue;
    if (next.provider !== before.provider) continue;
    const spec =
      part === "text"
        ? textProviderOf(before.provider)
        : transcriptionProviderOf(before.provider);
    const names = stored.keyNames
      ? (stored.keyNames[part] ?? [])
      : secretFields.filter((f) => spec?.fields[f]);
    for (const f of names)
      if (next[f] === undefined) left.push(tr(keyLabels[part][f] ?? f));
  }
  return left;
}

const problemsOf = (state: AiState) => [
  ...new Set([
    ...(state.text.state === "invalid" ? state.text.problems : []),
    ...(state.transcription.state === "invalid"
      ? state.transcription.problems
      : []),
  ]),
];

export async function saveAiSettings(
  db: Database,
  actor: InstanceActor,
  input: AiSettingsInput,
) {
  const { settings, state, problems, keysUnreadable, keysLeftBehind } =
    await candidateState(db, input);
  // Unreadable keys go only on purpose: entered again, removed, or with
  // their provider; never as a side effect of changing a model or a URL.
  if (keysLeftBehind.length)
    throw new InstanceAdminError(
      "keys_unreadable",
      tr(
        "The stored AI keys cannot be decrypted: DELIVERY_CREDENTIALS_KEY (or BETTER_AUTH_SECRET, when that is not set) changed after they were saved. Enter the keys again, or restore the previous key. To save, enter or remove: {keys}.",
        { keys: keysLeftBehind.join(", ") },
      ),
      409,
    );
  const all = [...problems, ...problemsOf(state)];
  if (all.length) throw new InstanceAdminError("validation", all.join(" "));
  const secrets: Secrets = {};
  const plain: Record<string, unknown> = {
    timeoutSeconds: settings.timeoutSeconds,
  };
  for (const name of ["text", "transcription"] as const) {
    const value = settings[name];
    if (!value) {
      plain[name] = value;
      continue;
    }
    const open: ProviderSettings = { provider: value.provider };
    for (const f of allFields) {
      const v = value[f];
      if (v === undefined) continue;
      if (isSecret(f)) (secrets[name] ??= {})[f] = v;
      else open[f] = v;
    }
    plain[name] = open;
  }
  const hasSecrets = Object.keys(secrets).length > 0;
  plain.keyNames = Object.fromEntries(
    Object.entries(secrets).map(([part, keys]) => [part, Object.keys(keys)]),
  );
  if (hasSecrets && derivedCredentialsKeyInProduction(process.env)) {
    const [existing] = await db
      .select({ secrets: s.instanceAiSetting.secrets })
      .from(s.instanceAiSetting)
      .where(eq(s.instanceAiSetting.id, ROW));
    if (!existing?.secrets)
      throw new InstanceAdminError(
        "credentials_key_missing",
        tr(
          "Set DELIVERY_CREDENTIALS_KEY on the server before storing AI keys: they are encrypted with it. See docs/operations/configuration.md.",
        ),
        409,
      );
  }
  const encrypted = hasSecrets ? encryptCredential(AAD, secrets) : null;
  const [row] = await db
    .insert(s.instanceAiSetting)
    .values({
      id: ROW,
      machines: input.machines,
      settings: plain,
      secrets: encrypted,
      version: 1,
      updatedById: actor.user?.id ?? null,
    })
    .onConflictDoUpdate({
      target: s.instanceAiSetting.id,
      set: {
        machines: input.machines,
        settings: plain,
        secrets: encrypted,
        version: sqlIncrement,
        updatedById: actor.user?.id ?? null,
        updatedAt: new Date(),
      },
    })
    .returning();
  await recordInstanceAudit(
    db,
    actor,
    "ai.configured",
    { type: "ai", id: ROW, label: "AI provider" },
    {
      text: settings.text
        ? {
            provider: settings.text.provider,
            model: settings.text.model ?? null,
            endpoint: originOf(settings.text.baseUrl),
          }
        : null,
      dictation:
        settings.transcription === undefined
          ? "default"
          : settings.transcription
            ? {
                provider: settings.transcription.provider,
                model: settings.transcription.model ?? null,
                endpoint: originOf(settings.transcription.baseUrl),
              }
            : null,
      // Which secrets changed, never their values.
      machines: input.machines,
      keysChanged: changedSecrets(input),
      // The keys stored before could not be decrypted and were replaced.
      ...(keysUnreadable ? { unreadableKeysReplaced: true } : {}),
    },
  );
  const next = consoleState(
    {
      settings,
      version: row!.version,
      updatedAt: row!.updatedAt,
      updatedById: row!.updatedById,
    },
    true,
  );
  setAiState(next);
  // Other processes reload now (this one already has).
  await db.execute(
    sql`select pg_notify(${AI_SETTINGS_CHANNEL}, ${String(row!.version)})`,
  );
  await refreshAiAvailability(db);
  return next;
}

// This permission also applies when the provider itself comes from the environment.
export async function setMachineAccess(
  db: Database,
  actor: InstanceActor,
  machines: boolean,
) {
  const values = {
    machines,
    updatedById: actor.user?.id ?? null,
    updatedAt: new Date(),
  };
  await db
    .insert(s.instanceAiSetting)
    .values({ id: ROW, ...values })
    .onConflictDoUpdate({ target: s.instanceAiSetting.id, set: values });
  await recordInstanceAudit(
    db,
    actor,
    "ai.configured",
    { type: "ai", id: ROW, label: "AI provider" },
    { machines },
  );
}
const sqlIncrement = sql`${s.instanceAiSetting.version} + 1`;

function originOf(url: string | undefined) {
  if (!url) return null;
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

function changedSecrets(input: AiSettingsInput) {
  const changed: string[] = [];
  for (const name of ["text", "transcription"] as const) {
    const part = input[name];
    if (!part || part === "default") continue;
    for (const f of secretFields)
      if (part[f] !== undefined)
        changed.push(`${name}.${f}${part[f] === "" ? " (cleared)" : ""}`);
  }
  return changed;
}

/** What the console shows: values except secrets, which are only "set". */
export async function aiSettingsView(db: Database) {
  const environment = environmentState();
  const state = aiState();
  const stored =
    environment.source === "environment" ? null : await readStoredSettings(db);
  const view = (part: Part, value: ProviderSettings | null | undefined) => {
    if (!value) return value;
    const shown: Record<string, string | boolean> = {
      provider: value.provider,
    };
    const spec =
      textProviderOf(value.provider) ?? transcriptionProviderOf(value.provider);
    for (const f of allFields) {
      if (spec && !spec.fields[f]) continue;
      // An unreadable key is still stored: shown as set, so the console
      // offers to remove it.
      if (isSecret(f))
        shown[`${f}Set`] = stored?.keysUnreadable
          ? (stored.keyNames?.[part]?.includes(f) ?? false)
          : Boolean(value[f]);
      else if (value[f] !== undefined) shown[f] = value[f];
    }
    return shown;
  };
  return {
    source: environment.source === "environment" ? "environment" : "console",
    machines: await machineAccess(db),
    editable:
      environment.source !== "environment" && environment.consoleAllowed,
    consoleAllowed: environment.consoleAllowed,
    stored: stored
      ? {
          text: view("text", stored.settings.text),
          transcription:
            stored.settings.transcription === undefined
              ? "default"
              : view("transcription", stored.settings.transcription),
          timeoutSeconds: stored.settings.timeoutSeconds ?? null,
          version: stored.version,
          updatedAt: stored.updatedAt.toISOString(),
        }
      : null,
    problems: problemsOf(state),
    warnings: aiWarnings(state, process.env.NODE_ENV === "production"),
    // The console warns beside a same-machine endpoint until this is set.
    hostModelServer: hostModelServer(),
  };
}
