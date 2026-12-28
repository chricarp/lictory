import { absoluteTime, formatDate } from "@lictory/core/lib/work-items";
import { useCallback, useEffect, useState } from "react";
import { msg, tr, trServer, type Message } from "@lictory/core/i18n/text";

// The admin console's client for /api/admin/*. The server authorizes every
// call against the session (instance administrators only); this only turns
// its answers into data or a readable error, in the reader's language.

export type SignUpMode = "invite" | "closed" | "open";

export type Overview = {
  policy: {
    signUpMode: SignUpMode;
    allowedEmailDomains: string[];
    organizationCreation: "administrators" | "everyone";
    organizationDeletionGraceDays: number;
  };
  signIn: { password: boolean; sso: string | null };
  email: boolean;
  ai: AiProviderOverview;
  counts: {
    users: number;
    deactivated: number;
    administrators: number;
    organizations: number;
    pendingInvitations: number;
  };
};

// Where Lictory Intelligence sends content (ai/provider-settings.ts
// describeAiProvider / describeTranscription); never a key.
export type Described =
  | { state: "disabled" | "invalid"; problems: string[] }
  | {
      state: "configured";
      provider: string;
      label: string;
      hosting: "cloud" | "self-hosted";
      protocol?: string;
      mode?: "realtime" | "segments";
      model: string;
      endpoint: string;
      authenticated: boolean;
      keySetting: string | null;
      source: "environment" | "console";
    };

export type AiProviderOverview = {
  text: Described;
  dictation: Described;
  source: "environment" | "console" | "none";
};

// GET /api/admin/ai (domain/ai-settings.ts aiSettingsView).
export type AiSettingsView = {
  machines: boolean;
  source: "environment" | "console";
  editable: boolean;
  consoleAllowed: boolean;
  stored: {
    text: Record<string, string | boolean> | null;
    transcription: Record<string, string | boolean> | "default" | null;
    timeoutSeconds: number | null;
    version: number;
    updatedAt: string;
  } | null;
  problems: string[];
  warnings: string[];
  hostModelServer: boolean;
  text: Described;
  dictation: Described;
};

type CheckStep = {
  id: string;
  needs: string;
  ok: boolean;
  ms: number;
  detail: string;
};
export type AiCheckReport = {
  ok: boolean;
  text: { state: string; problems: string[]; checks: CheckStep[]; ok: boolean };
  dictation: {
    state: string;
    problems: string[];
    checks: CheckStep[];
    ok: boolean;
  };
};

export type AdminUser = {
  id: string;
  name: string;
  email: string;
  handle: string | null;
  image: string | null;
  emailVerified: boolean;
  instanceAdmin: boolean;
  twoFactorEnabled: boolean | null;
  deactivatedAt: string | null;
  // Deleted by its owner: an anonymized tombstone the console cannot change.
  deletedAt: string | null;
  createdAt: string;
  lastActiveAt: string | null;
  organizations: { id: string; name: string; slug: string; role: string }[];
};

export type UserPage = {
  users: AdminUser[];
  total: number;
  nextOffset: number | null;
};

export type AdminOrganization = {
  id: string;
  name: string;
  slug: string;
  createdAt: string;
  members: number;
  pendingInvitations: number;
  owners: { id: string; name: string; email: string }[];
  // Scheduled by an owner; the worker deletes it after `deleteAfter`.
  deletion: {
    status: "scheduled" | "deleting";
    deleteAfter: string;
    error: string | null;
  } | null;
};

export type ActivityEvent = {
  id: string;
  action: string;
  label: string;
  via: "web" | "cli";
  actor: { id: string; name: string | null; email: string | null } | null;
  target: { type: string | null; id: string; label: string | null } | null;
  detail: Record<string, unknown>;
  createdAt: string;
};

export type ActivityPage = { events: ActivityEvent[]; before: string | null };

export async function adminRequest<T>(
  path: string,
  init?: { method?: "GET" | "POST" | "PUT"; body?: unknown },
): Promise<T> {
  const response = await fetch(`/api/admin${path}`, {
    method: init?.method ?? "GET",
    cache: "no-store",
    credentials: "same-origin",
    headers: {
      Accept: "application/json",
      ...(init?.body !== undefined && { "Content-Type": "application/json" }),
    },
    body: init?.body === undefined ? undefined : JSON.stringify(init.body),
  });
  const body = (await response.json().catch(() => null)) as
    (T & { error?: { message?: string } }) | null;
  if (!response.ok || !body)
    throw new Error(
      body?.error?.message
        ? trServer(body.error.message)
        : tr("The admin console could not reach the server (HTTP {status}).", {
            status: response.status,
          }),
    );
  return body;
}

// Loads a resource and reloads it on demand (after a change).
export function useAdminResource<T>(path: string) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState<string>();
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let current = true;
    adminRequest<T>(path)
      .then((value) => {
        if (!current) return;
        setData(value);
        setError(undefined);
      })
      .catch((e: unknown) => {
        if (current)
          setError(e instanceof Error ? e.message : tr("Could not load."));
      });
    return () => {
      current = false;
    };
  }, [path, version]);
  const reload = useCallback(() => setVersion((v) => v + 1), []);
  return { data, error, reload };
}

export const signUpModeWords: Record<
  SignUpMode,
  { title: Message; detail: Message }
> = {
  invite: {
    title: msg("By invitation"),
    detail: msg(
      "Accounts come from organization invitations, or you create them.",
    ),
  },
  closed: {
    title: msg("Administrators only"),
    detail: msg("Only instance administrators create accounts."),
  },
  open: {
    title: msg("Anyone"),
    detail: msg(
      "Anyone who can reach this server. Use only on a private network.",
    ),
  },
};

// The product's formats, so the console reads like the app.
export const dateTime = absoluteTime;

export const date = (iso: string) => formatDate(iso);
