import { useSyncExternalStore } from "react";
// zod's tree-shakable API: every page, the sign-in page included, waits
// for this parse, and the full library would ship with it.
import { z } from "zod/mini";
import { followAccountLocale } from "@lictory/platform/lib/locale";
import {
  sessionRequest,
  takeEarlySession,
} from "@lictory/platform/lib/early-session";
import { tr, errorText } from "@lictory/core/i18n/text";

// The signed-in person, read once at boot from GET /api/session and again
// after anything changes the account (sign-in, handle, profile, sign-out).
// Workspace data never comes from here: it is synchronized by Zero.

const userSchema = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string(),
  emailVerified: z.boolean(),
  image: z.optional(z.nullable(z.string())),
  handle: z.optional(z.nullable(z.string())),
  appearance: z.optional(z.nullable(z.string())),
  theme: z.optional(z.nullable(z.string())),
  // Single-character shortcuts (?, C, /, [, G chords, J/K/O/X) on or off.
  singleKeyShortcuts: z._default(z.boolean(), true),
  // The language chosen for this account; null until the first visit.
  locale: z.optional(z.nullable(z.string())),
  twoFactorEnabled: z.optional(z.boolean()),
  // Instance policy (the server enforces it either way): instance
  // administrators open the admin console; organization creation may be
  // reserved to them.
  instanceAdmin: z._default(z.boolean(), false),
  canCreateOrganization: z._default(z.boolean(), false),
});
const heldSchema = z.object({
  id: z.string(),
  name: z.string(),
  slug: z.string(),
});
const noProviders = { google: false, microsoft: false, oidc: false };
// How people sign in on this installation (password, company SSO name), and
// who may create an account (see lib/instance-policy.ts on the server).
const defaultSignIn = {
  password: true,
  ssoName: null,
  signUpMode: "invite" as const,
};
const sessionSchema = z.object({
  user: z.nullable(userSchema),
  // Organizations that require two-factor authentication this person has
  // not turned on yet. The server refuses their data either way.
  twoFactorRequiredBy: z._default(z.array(heldSchema), []),
  providers: z._default(
    z.object({
      google: z.boolean(),
      microsoft: z.boolean(),
      oidc: z._default(z.boolean(), false),
    }),
    noProviders,
  ),
  signIn: z._default(
    z.object({
      password: z.boolean(),
      ssoName: z.nullable(z.string()),
      signUpMode: z._default(z.enum(["invite", "closed", "open"]), "invite"),
    }),
    defaultSignIn,
  ),
  // Whether the server has object storage for attachments.
  attachments: z._default(z.boolean(), true),
  // Whether the server sends email (invitations, notifications).
  email: z._default(z.boolean(), true),
  // Days between scheduling an organization's deletion and the deletion.
  organizationDeletionGraceDays: z._default(z.int().check(z.positive()), 30),
});

export type SessionUser = z.infer<typeof userSchema>;
export type AuthProviders = z.infer<typeof sessionSchema>["providers"];
export type SignInOptions = z.infer<typeof sessionSchema>["signIn"];
export type Session = {
  user: SessionUser | null;
  providers: AuthProviders;
  twoFactorRequiredBy: z.infer<typeof heldSchema>[];
  signIn: SignInOptions;
  attachments: boolean;
  email: boolean;
  organizationDeletionGraceDays: number;
};

type State =
  | { status: "loading"; session?: undefined; error?: undefined }
  | { status: "ready"; session: Session; error?: undefined }
  | { status: "error"; session?: Session; error: string };

let state: State = { status: "loading" };
let inflight: Promise<Session> | undefined;
const listeners = new Set<() => void>();

function set(next: State) {
  state = next;
  for (const listener of listeners) listener();
}

// Every page waits for the session check, so a check that gets no answer
// ends in an error with a retry instead of waiting forever.
const sessionTimeoutMs = 15_000;

// The server did not answer the session check: the connection dropped or
// the check timed out. A retry may succeed.
export class ServerUnreachableError extends Error {
  constructor() {
    super(tr("Couldn’t reach the server. Check your connection and retry."));
    this.name = "ServerUnreachableError";
  }
}

// The server answered the session check with an error.
export class SessionCheckError extends Error {
  constructor(status: number) {
    super(
      tr(
        "Your session could not be checked (HTTP {status}). Reload to try again.",
        { status },
      ),
    );
    this.name = "SessionCheckError";
  }
}

async function fetchSession(): Promise<Session> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), sessionTimeoutMs);
  let body: unknown;
  try {
    const request = () =>
      fetch(sessionRequest.url, {
        ...sessionRequest.init,
        signal: controller.signal,
      });
    // The first check takes the request the document already sent
    // (lib/early-session), or sends its own if that one was lost on the
    // way; the timeout applies either way.
    const early = takeEarlySession();
    const response = await (early
      ? new Promise<Response>((resolve, reject) => {
          controller.signal.addEventListener("abort", () =>
            reject(new DOMException("Timed out", "AbortError")),
          );
          early.catch(request).then(resolve, reject);
        })
      : request());
    if (!response.ok) throw new SessionCheckError(response.status);
    body = await response.json();
  } catch (error) {
    // fetch rejects with a TypeError when the network fails.
    if (controller.signal.aborted || error instanceof TypeError)
      throw new ServerUnreachableError();
    throw error;
  } finally {
    clearTimeout(timeout);
  }
  return sessionSchema.parse(body);
}

// Resolves the current session, reusing a request already in flight. `force`
// reads again from the server (after a sign-in or account change).
export function loadSession(force = false): Promise<Session> {
  if (!force && state.status === "ready") return Promise.resolve(state.session);
  if (inflight) return inflight;
  inflight = fetchSession()
    .then(async (session) => {
      if (session.user)
        await followAccountLocale(
          session.user.locale,
          Boolean(state.session?.user),
        );
      set({ status: "ready", session });
      return session;
    })
    .catch((error: unknown) => {
      const message = errorText(
        error,
        tr("Your session could not be checked."),
      );
      set({ status: "error", session: state.session, error: message });
      throw error;
    })
    .finally(() => {
      inflight = undefined;
    });
  return inflight;
}

export const refreshSession = () => loadSession(true);

// Forgets the session locally (after signing out) without a request.
export function clearSession() {
  set({
    status: "ready",
    session: {
      user: null,
      providers: state.session?.providers ?? noProviders,
      signIn: state.session?.signIn ?? defaultSignIn,
      twoFactorRequiredBy: [],
      attachments: state.session?.attachments ?? true,
      email: state.session?.email ?? true,
      organizationDeletionGraceDays:
        state.session?.organizationDeletionGraceDays ?? 30,
    },
  });
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
const snapshot = () => state;

export function useSessionState() {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}

// For components rendered inside the signed-in layout.
export function useSessionUser(): SessionUser {
  const current = useSessionState();
  const user = current.session?.user;
  if (!user) throw new Error("useSessionUser requires a signed-in session.");
  return user;
}

// Whether this person uses single-character shortcuts (WCAG 2.1.4: they can
// be turned off). Shortcuts with Ctrl, Cmd or Alt do not depend on it.
export function useSingleKeyShortcuts(): boolean {
  return useSessionState().session?.user?.singleKeyShortcuts ?? true;
}

export function useAuthProviders(): AuthProviders {
  return useSessionState().session?.providers ?? noProviders;
}

export function useSignInOptions(): SignInOptions {
  return useSessionState().session?.signIn ?? defaultSignIn;
}

// Organizations holding the signed-in person until they turn on two-factor.
export function useTwoFactorRequiredBy() {
  return useSessionState().session?.twoFactorRequiredBy ?? [];
}

// How long an organization stays locked before it is deleted.
export function useOrganizationDeletionGraceDays(): number {
  return useSessionState().session?.organizationDeletionGraceDays ?? 30;
}

// False when the server sends no email: choices about email say so.
export function useEmailAvailable(): boolean {
  return useSessionState().session?.email ?? true;
}

// False when the server has no file storage: uploads are not offered.
export function useAttachmentsAvailable(): boolean {
  return useSessionState().session?.attachments ?? true;
}
