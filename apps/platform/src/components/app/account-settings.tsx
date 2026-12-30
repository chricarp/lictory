import { usePathname, useRouter } from "@lictory/platform/lib/navigation";
import { useEffect, useRef, useState } from "react";
import {
  AtSign,
  Check,
  Keyboard,
  Languages,
  Monitor,
  Moon,
  Palette,
  Sun,
  KeyRound,
  Link2,
  Mail,
  MonitorSmartphone,
  Trash2,
  UserRound,
} from "lucide-react";

import { AgentAccessSection } from "@lictory/platform/components/app/agent-access";
import { EventWebhooksSection } from "@lictory/platform/components/app/event-webhooks";
import {
  PasskeysSection,
  TwoFactorSection,
} from "@lictory/platform/components/app/security-settings";
import { ProfilePhoto } from "@lictory/platform/components/app/profile-photo";
import { useAppearance } from "@lictory/platform/components/app/appearance-provider";
import { saveAppearance } from "@lictory/platform/lib/appearance-save";
import { HandleForm } from "@lictory/platform/components/auth/handle-form";
import {
  ProviderIcon,
  isSocialProvider,
  providerLabel,
  socialProviders,
  type SocialProvider,
} from "@lictory/platform/components/auth/provider-icons";
import { Radio, RadioGroup } from "@ui-sdk/react/radio";
import { Button } from "@lictory/ui/button";
import { Input } from "@lictory/ui/input";
import { Badge } from "@lictory/ui/primitives";
import { Segmented, SegmentedItem } from "@lictory/ui/segmented";
import {
  InlineError,
  SettingsBody,
  SettingsGroup,
  SettingsList,
  SettingsSection,
} from "@lictory/platform/components/workspace/settings-section";
import {
  THEMES,
  themeLabels,
  type Appearance,
  type Theme,
} from "@lictory/core/lib/appearance";
import { authClient } from "@lictory/platform/lib/auth-client";
import {
  accountChanged,
  forgetAccountLocally,
} from "@lictory/platform/lib/account";
import { refreshSession, useSessionUser } from "@lictory/platform/lib/session";
import { Switch } from "@lictory/ui/switch";
import { oauthErrorMessage } from "@lictory/core/lib/oauth-errors";
import { MIN_PASSWORD_LENGTH } from "@lictory/core/lib/password-policy";
import { cn, formValue } from "@lictory/core/lib/utils";
import {
  activeLocale,
  errorText,
  localeNames,
  LOCALES,
  msg,
  tr,
  type Locale,
  type Message,
} from "@lictory/core/i18n/text";
import { chooseLocale } from "@lictory/platform/lib/locale";

type AccountSettingsProps = {
  user: {
    name: string;
    image: string | null;
    email: string;
    emailVerified: boolean;
    handle: string;
    twoFactorEnabled: boolean;
  };
  providers: Record<SocialProvider, boolean>;
  // Password sign-in can be turned off by the operator (SSO-only).
  signIn: { password: boolean; ssoName: string | null };
  // Sign-in methods on this account: "credential" (password) or a provider.
  accounts: { id: string; providerId: string }[];
  sessionCount: number;
  returnTo?: string;
  // Set by the provider redirect after connecting an account.
  connected?: string;
  connectionError?: string;
};

// The section being read, for the anchor nav: the last one whose heading
// has passed a reading line a third down the viewport. A section someone
// jumped to (the URL's #hash or a nav link) stays current until they scroll
// themselves, even when the page cannot scroll it to the top (the last
// sections of a page), so `/account#webhooks` marks Event webhooks.
function useActiveSection(ids: string[]) {
  const [active, setActive] = useState(ids[0]);
  const pin = useRef<string | null>(null);
  const key = ids.join(",");
  useEffect(() => {
    const all = key.split(",");
    const sections = all
      .map((id) => document.getElementById(id))
      .filter((el): el is HTMLElement => Boolean(el));
    if (!sections.length) return;
    const hashed = () => {
      const id = decodeURIComponent(window.location.hash.slice(1));
      return all.includes(id) ? id : null;
    };
    pin.current = hashed();
    let frame = 0;
    const update = () => {
      frame = 0;
      if (pin.current) return setActive(pin.current);
      const line = window.innerHeight / 3;
      let current = sections[0]!;
      for (const el of sections)
        if (el.getBoundingClientRect().top <= line) current = el;
      setActive(current.id);
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    const jumped = () => {
      pin.current = hashed();
      schedule();
    };
    // Only a person's own scrolling releases a jump.
    const released = () => {
      if (!pin.current) return;
      pin.current = null;
      schedule();
    };
    update();
    document.addEventListener("scroll", schedule, true);
    window.addEventListener("hashchange", jumped);
    window.addEventListener("wheel", released, { passive: true });
    window.addEventListener("touchmove", released, { passive: true });
    window.addEventListener("keydown", released);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      document.removeEventListener("scroll", schedule, true);
      window.removeEventListener("hashchange", jumped);
      window.removeEventListener("wheel", released);
      window.removeEventListener("touchmove", released);
      window.removeEventListener("keydown", released);
    };
  }, [key]);
  // A nav link chosen again (the hash does not change) jumps as well.
  const jump = (id: string) => {
    pin.current = id;
    setActive(id);
  };
  return [active, jump] as const;
}

// Personal settings, laid out like organization settings: an anchor nav on the
// left and grouped cards on the right. Groups separate who you are from how
// you sign in, with the irreversible action kept apart at the end.
export function AccountSettings(props: AccountSettingsProps) {
  const hasPassword = props.accounts.some(
    (account) => account.providerId === "credential",
  );
  const nav = [
    { id: "profile", label: tr("Profile") },
    { id: "handle", label: tr("Handle") },
    { id: "email", label: tr("Email") },
    { id: "appearance", label: tr("Appearance") },
    { id: "language", label: tr("Language") },
    { id: "keyboard", label: tr("Keyboard") },
    ...(props.signIn.password
      ? [{ id: "password", label: tr("Password") }]
      : []),
    { id: "two-factor", label: tr("Two-factor") },
    ...(props.signIn.password
      ? [{ id: "passkeys", label: tr("Passkeys") }]
      : []),
    { id: "connections", label: tr("Connected accounts") },
    { id: "sessions", label: tr("Sessions") },
    { id: "tokens", label: tr("Access tokens") },
    { id: "webhooks", label: tr("Event webhooks") },
    { id: "delete", label: tr("Delete account") },
  ];

  const [active, jump] = useActiveSection(nav.map((n) => n.id));
  return (
    <div className="mt-8 gap-10 lg:grid lg:grid-cols-[160px_minmax(0,1fr)]">
      <nav
        aria-label={tr("Settings sections")}
        className="hidden pt-14 lg:sticky lg:top-11 lg:block lg:self-start"
      >
        <ul className="space-y-0.5">
          {nav.map((n) => (
            <li key={n.id}>
              <a
                href={`#${n.id}`}
                onClick={() => jump(n.id)}
                aria-current={n.id === active ? "location" : undefined}
                className={cn(
                  "block rounded-lg px-2.5 py-1.5 text-[13px] text-muted-foreground focus-ring-inset transition-[background-color,color,box-shadow] duration-100 outline-none hover:bg-muted hover:text-foreground",
                  n.id === active &&
                    "bg-card font-medium text-foreground shadow-(--shadow-border) hover:bg-card",
                )}
              >
                {n.label}
              </a>
            </li>
          ))}
        </ul>
      </nav>

      <div className="space-y-10">
        <SettingsGroup title={tr("Identity")}>
          <ProfileSection user={props.user} />
          <HandleSection handle={props.user.handle} />
          <EmailSection user={props.user} />
        </SettingsGroup>

        <SettingsGroup title={tr("Preferences")}>
          <AppearanceSection />
          <LanguageSection />
          <KeyboardSection />
        </SettingsGroup>

        <SettingsGroup title={tr("Sign-in & security")}>
          {!props.signIn.password ? null : hasPassword ? (
            <PasswordSection />
          ) : (
            <SetPasswordSection email={props.user.email} />
          )}
          <TwoFactorSection
            enabled={props.user.twoFactorEnabled}
            hasPassword={hasPassword}
            onChanged={() => void accountChanged()}
          />
          {props.signIn.password && <PasskeysSection />}
          <ConnectionsSection
            providers={props.providers}
            ssoName={props.signIn.ssoName}
            accounts={props.accounts}
            returnTo={props.returnTo}
            connected={props.connected}
            connectionError={props.connectionError}
          />
          <SessionsSection sessionCount={props.sessionCount} />
        </SettingsGroup>

        <SettingsGroup title={tr("Integrations")}>
          <AgentAccessSection />
          <EventWebhooksSection />
        </SettingsGroup>

        <SettingsGroup title={tr("Danger zone")}>
          <DeleteSection hasPassword={hasPassword} />
        </SettingsGroup>
      </div>
    </div>
  );
}

// Compact labelled field matching the organization settings forms.
function Field({
  label,
  hint,
  id,
  className,
  ...props
}: React.InputHTMLAttributes<HTMLInputElement> & {
  label: string;
  hint?: string;
}) {
  return (
    <label htmlFor={id} className="block text-[13px] font-medium">
      <span className="flex items-center justify-between gap-3">
        {label}
        {hint && (
          <span className="text-xs font-normal text-muted-foreground">
            {hint}
          </span>
        )}
      </span>
      <Input
        id={id}
        className={cn("mt-1.5 h-8 rounded-md text-sm", className)}
        {...props}
      />
    </label>
  );
}

type Outcome = { tone: "success" | "error"; text: string };

// Outcome of the last submit, in the same quiet register as InlineError.
function Status({
  children,
  tone,
}: {
  children?: string | null;
  tone: "success" | "error";
}) {
  if (!children) return null;
  if (tone === "error") return <InlineError>{children}</InlineError>;
  return (
    <p role="status" className="text-xs text-success">
      {children}
    </p>
  );
}

function ProfileSection({ user }: Pick<AccountSettingsProps, "user">) {
  const [value, setValue] = useState(user.name);
  const [message, setMessage] = useState<Outcome | null>(null);
  const [pending, setPending] = useState(false);
  const dirty = value.trim() !== "" && value.trim() !== user.name;

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    const result = await authClient.updateUser({ name: value.trim() });
    setMessage(
      result.error
        ? { tone: "error", text: errorText(result.error, tr("Update failed.")) }
        : { tone: "success", text: tr("Profile updated.") },
    );
    setPending(false);
    if (!result.error) void accountChanged();
  }

  return (
    <SettingsSection id="profile" icon={<UserRound />} title={tr("Profile")}>
      <SettingsBody>
        <div className="mb-6">
          <ProfilePhoto name={user.name} image={user.image} />
        </div>
        <form onSubmit={submit} className="space-y-2">
          <label className="block text-[13px] font-medium">
            {tr("Full name")}
            <div className="mt-1.5 flex gap-2">
              <Input
                name="name"
                className="h-8 max-w-sm rounded-md text-sm"
                value={value}
                onChange={(e) => setValue(e.target.value)}
                autoComplete="name"
                required
              />
              <Button type="submit" disabled={pending || !dirty}>
                {pending ? tr("Saving…") : tr("Save")}
              </Button>
            </div>
          </label>
          {message && <Status tone={message.tone}>{message.text}</Status>}
        </form>
      </SettingsBody>
    </SettingsSection>
  );
}

function HandleSection({ handle }: { handle: string }) {
  const [saved, setSaved] = useState<string | null>(null);
  return (
    <SettingsSection id="handle" icon={<AtSign />} title={tr("Handle")}>
      <SettingsBody>
        <div className="max-w-sm space-y-2">
          <HandleForm
            key={handle}
            initial={handle}
            current={handle}
            suggestions={[]}
            submitLabel={tr("Save handle")}
            onSaved={(h) =>
              setSaved(tr("Your handle is now @{handle}.", { handle: h }))
            }
          />
          <Status tone="success">{saved}</Status>
        </div>
      </SettingsBody>
    </SettingsSection>
  );
}

function EmailSection({ user }: Pick<AccountSettingsProps, "user">) {
  const pathname = usePathname();
  const [value, setValue] = useState(user.email);
  const [message, setMessage] = useState<Outcome | null>(null);
  const [pending, setPending] = useState(false);
  const dirty = value.trim() !== "" && value.trim() !== user.email;

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    const result = await authClient.changeEmail({
      newEmail: value.trim(),
      callbackURL: pathname,
    });
    setMessage(
      result.error
        ? {
            tone: "error",
            text: errorText(result.error, tr("Email change failed.")),
          }
        : {
            tone: "success",
            text: tr("Check the new address to confirm this change."),
          },
    );
    setPending(false);
  }

  return (
    <SettingsSection
      id="email"
      icon={<Mail />}
      title={tr("Email")}
      action={
        user.emailVerified ? (
          <Badge tone="good">{tr("Verified")}</Badge>
        ) : (
          <Badge tone="warning">{tr("Unverified")}</Badge>
        )
      }
    >
      <SettingsBody>
        <form onSubmit={submit} className="space-y-2">
          <label className="block text-[13px] font-medium">
            {tr("Email address")}
            <div className="mt-1.5 flex gap-2">
              <Input
                name="email"
                type="email"
                className="h-8 max-w-sm rounded-md text-sm"
                value={value}
                onChange={(e) => setValue(e.target.value)}
                autoComplete="email"
                required
              />
              <Button
                type="submit"
                variant="secondary"
                disabled={pending || !dirty}
              >
                {pending ? tr("Sending…") : tr("Change")}
              </Button>
            </div>
          </label>
          {message && <Status tone={message.tone}>{message.text}</Status>}
        </form>
      </SettingsBody>
    </SettingsSection>
  );
}

function PasswordSection() {
  const [message, setMessage] = useState<Outcome | null>(null);
  const [pending, setPending] = useState(false);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    const form = event.currentTarget;
    const data = new FormData(form);
    const result = await authClient.changePassword({
      currentPassword: formValue(data, "currentPassword"),
      newPassword: formValue(data, "newPassword"),
      revokeOtherSessions: true,
    });
    setMessage(
      result.error
        ? {
            tone: "error",
            text: errorText(result.error, tr("Password change failed.")),
          }
        : {
            tone: "success",
            text: tr("Password changed and other sessions signed out."),
          },
    );
    setPending(false);
    if (!result.error) form.reset();
  }

  return (
    <SettingsSection
      id="password"
      icon={<KeyRound />}
      title={tr("Password")}
      description={tr("Changing it signs out every other session.")}
    >
      <SettingsBody>
        <form onSubmit={submit} className="max-w-sm space-y-3">
          <Field
            id="current-password"
            name="currentPassword"
            label={tr("Current password")}
            type="password"
            autoComplete="current-password"
            required
          />
          <Field
            id="new-password"
            name="newPassword"
            label={tr("New password")}
            hint={tr("{limit} characters minimum", {
              limit: MIN_PASSWORD_LENGTH,
            })}
            type="password"
            autoComplete="new-password"
            minLength={MIN_PASSWORD_LENGTH}
            required
          />
          <div className="flex items-center gap-3 pt-1">
            <Button type="submit" variant="secondary" disabled={pending}>
              {pending ? tr("Updating…") : tr("Update password")}
            </Button>
            {message && <Status tone={message.tone}>{message.text}</Status>}
          </div>
        </form>
      </SettingsBody>
    </SettingsSection>
  );
}

function SetPasswordSection({ email }: { email: string }) {
  const [message, setMessage] = useState<Outcome | null>(null);
  const [sent, setSent] = useState(false);
  const [pending, setPending] = useState(false);

  // Better Auth has no client endpoint to add a password without proving
  // control of the email address, so the reset link doubles as "set".
  async function send() {
    setPending(true);
    const result = await authClient.requestPasswordReset({
      email,
      redirectTo: "/reset-password",
    });
    setSent(!result.error);
    setMessage(
      result.error
        ? {
            tone: "error",
            text: errorText(result.error, tr("We could not send the link.")),
          }
        : {
            tone: "success",
            text: tr("Check {email} for a link to set your password.", {
              email,
            }),
          },
    );
    setPending(false);
  }

  return (
    <SettingsSection
      id="password"
      icon={<KeyRound />}
      title={tr("Password")}
      action={<Badge>{tr("Not set")}</Badge>}
    >
      <SettingsBody className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-md text-[13px] leading-5 text-muted-foreground">
          {tr("Setting one signs out every session.")}
        </p>
        <div className="flex items-center gap-3">
          {message && <Status tone={message.tone}>{message.text}</Status>}
          <Button
            size="sm"
            variant="secondary"
            onClick={send}
            disabled={pending || sent}
          >
            {pending ? tr("Sending…") : tr("Email me a link")}
          </Button>
        </div>
      </SettingsBody>
    </SettingsSection>
  );
}

const unlinkErrors: Record<string, Message> = {
  SESSION_EXPIRED: msg(
    "For your security, sign out and sign in again before disconnecting.",
  ),
  FAILED_TO_UNLINK_LAST_ACCOUNT: msg(
    "This is your only way to sign in. Set a password first.",
  ),
};

function ConnectionsSection({
  providers,
  ssoName,
  accounts,
  returnTo,
  connected,
  connectionError,
}: Pick<
  AccountSettingsProps,
  "providers" | "accounts" | "returnTo" | "connected" | "connectionError"
> & { ssoName: string | null }) {
  const label = (provider: SocialProvider) => providerLabel(provider, ssoName);
  const router = useRouter();
  const [pending, setPending] = useState<SocialProvider | null>(null);
  const [message, setMessage] = useState<Outcome | null>(() => {
    const error = oauthErrorMessage(connectionError, "connect");
    if (error) return { tone: "error", text: error };
    if (connected && isSocialProvider(connected))
      return {
        tone: "success",
        text: tr("{provider} connected.", { provider: label(connected) }),
      };
    return null;
  });
  const back = returnTo
    ? `/account?returnTo=${encodeURIComponent(returnTo)}`
    : "/account";

  // Returning from the provider: show the outcome where it happened, then
  // drop the one-time parameters so a reload doesn't repeat it.
  useEffect(() => {
    if (!connected && !connectionError) return;
    document.getElementById("connections")?.scrollIntoView({ block: "center" });
    router.replace(back, { scroll: false });
  }, [connected, connectionError, back, router]);

  const visible = socialProviders.filter(
    (provider) =>
      providers[provider] ||
      accounts.some((account) => account.providerId === provider),
  );
  const canDisconnect = accounts.length > 1;

  async function connect(provider: SocialProvider) {
    setPending(provider);
    setMessage(null);
    const result = await authClient.linkSocial({
      provider,
      callbackURL: `${back}${back.includes("?") ? "&" : "?"}connected=${provider}`,
      errorCallbackURL: back,
    });
    if (result.error) {
      setMessage({
        tone: "error",
        text: errorText(
          result.error,
          tr("We couldn't reach {provider}. Try again.", {
            provider: label(provider),
          }),
        ),
      });
      setPending(null);
    }
  }

  async function disconnect(provider: SocialProvider, accountId: string) {
    setPending(provider);
    setMessage(null);
    const result = await authClient.unlinkAccount({ accountId });
    setPending(null);
    if (result.error) {
      const known = unlinkErrors[result.error.code ?? ""];
      setMessage({
        tone: "error",
        text: known
          ? tr(known)
          : errorText(result.error, tr("Could not disconnect that account.")),
      });
      return;
    }
    setMessage({
      tone: "success",
      text: tr("{provider} disconnected.", { provider: label(provider) }),
    });
    void accountChanged();
  }

  return (
    <SettingsSection
      id="connections"
      icon={<Link2 />}
      title={tr("Connected accounts")}
      footer={
        message ? (
          <Status tone={message.tone}>{message.text}</Status>
        ) : undefined
      }
    >
      <SettingsList
        isEmpty={visible.length === 0}
        empty={tr("No identity providers are enabled on this installation.")}
      >
        {visible.map((provider) => {
          const account = accounts.find((a) => a.providerId === provider);
          return (
            <div
              key={provider}
              className="flex items-center gap-3 px-5 py-2.5 text-[13px]"
            >
              <span className="grid size-8 shrink-0 place-items-center rounded-md bg-muted">
                <ProviderIcon provider={provider} />
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="font-medium">{label(provider)}</span>
                  {account && <Badge tone="good">{tr("Connected")}</Badge>}
                </div>
                {account && !canDisconnect && (
                  <p className="text-xs text-muted-foreground">
                    {tr(
                      "Your only way to sign in. Set a password before disconnecting it.",
                    )}
                  </p>
                )}
              </div>
              {account ? (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={pending !== null || !canDisconnect}
                  onClick={() => disconnect(provider, account.id)}
                >
                  {pending === provider
                    ? tr("Disconnecting…")
                    : tr("Disconnect")}
                </Button>
              ) : (
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={pending !== null || !providers[provider]}
                  onClick={() => connect(provider)}
                >
                  {pending === provider ? tr("Redirecting…") : tr("Connect")}
                </Button>
              )}
            </div>
          );
        })}
      </SettingsList>
    </SettingsSection>
  );
}

const appearanceOptions: {
  value: Appearance;
  label: Message;
  icon: typeof Sun;
}[] = [
  { value: "system", label: msg("System"), icon: Monitor },
  { value: "light", label: msg("Light"), icon: Sun },
  { value: "dark", label: msg("Dark"), icon: Moon },
];

function AppearanceSection() {
  const { appearance, setAppearance, theme, setTheme } = useAppearance();
  const [error, setError] = useState<string | null>(null);

  // Applied immediately; saved in the background and reverted if it fails.
  async function save(
    body: { appearance: Appearance } | { theme: Theme },
    revert: () => void,
  ) {
    setError(null);
    const failed = await saveAppearance(body);
    if (failed) {
      revert();
      setError(failed);
    }
  }

  function chooseMode(next: Appearance) {
    if (next === appearance) return;
    const previous = appearance;
    setAppearance(next);
    void save({ appearance: next }, () => setAppearance(previous));
  }

  function chooseTheme(next: Theme) {
    if (next === theme) return;
    const previous = theme;
    setTheme(next);
    void save({ theme: next }, () => setTheme(previous));
  }

  return (
    <SettingsSection
      id="appearance"
      icon={<Palette />}
      title={tr("Appearance")}
    >
      <SettingsBody className="space-y-5">
        <div className="space-y-2">
          <p id="appearance-mode-label" className="text-[13px] font-medium">
            {tr("Mode")}
          </p>
          <Segmented
            aria-labelledby="appearance-mode-label"
            className="gap-0 rounded-lg"
            value={appearance}
            onValueChange={chooseMode}
          >
            {appearanceOptions.map(({ value, label, icon: Icon }) => (
              <SegmentedItem
                key={value}
                value={value}
                className="h-7 flex-none rounded-md px-3 text-[13px] font-normal transition-colors duration-100 data-checked:font-medium"
              >
                <Icon aria-hidden className="size-3.5" strokeWidth={1.75} />
                {tr(label)}
              </SegmentedItem>
            ))}
          </Segmented>
        </div>

        <div className="space-y-2">
          <p id="appearance-theme-label" className="text-[13px] font-medium">
            {tr("Theme")}
          </p>
          <RadioGroup
            aria-labelledby="appearance-theme-label"
            className="grid grid-cols-2 gap-3 sm:grid-cols-3"
            value={theme}
            onValueChange={(next) => {
              if (next) chooseTheme(next);
            }}
          >
            {THEMES.map((value) => (
              <Radio
                key={value}
                value={value}
                aria-label={themeLabels[value]}
                className="block h-auto w-auto cursor-default rounded-xl p-1 text-left focus-ring transition-shadow duration-100 outline-none data-checked:shadow-[0_0_0_2px_var(--primary)] data-unchecked:shadow-(--shadow-border) data-unchecked:hover:shadow-(--shadow-border-hover)"
              >
                <span className="flex overflow-hidden rounded-lg">
                  <ThemePreview theme={value} />
                  <ThemePreview theme={value} dark />
                </span>
                <span className="flex items-center justify-between gap-2 px-1.5 pt-2 pb-1 text-[13px]">
                  <span className="in-data-checked:font-medium">
                    {themeLabels[value]}
                  </span>
                  <Check
                    aria-hidden
                    className="hidden size-3.5 text-brand in-data-checked:block"
                    strokeWidth={2}
                  />
                </span>
              </Radio>
            ))}
          </RadioGroup>
        </div>
        <Status tone="error">{error}</Status>
      </SettingsBody>
    </SettingsSection>
  );
}

// Applied by reloading: the whole app is written in one language.
function LanguageSection() {
  const [pending, setPending] = useState<Locale | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function choose(next: Locale) {
    if (next === activeLocale()) return;
    setError(null);
    setPending(next);
    if (await chooseLocale(next)) return;
    setPending(null);
    setError(
      tr("The language was not saved. Check your connection and try again."),
    );
  }

  return (
    <SettingsSection
      id="language"
      icon={<Languages />}
      title={tr("Language")}
      description={tr("For the app and the email Lictory sends you.")}
    >
      <SettingsBody className="space-y-3">
        <Segmented
          aria-label={tr("Language")}
          value={pending ?? activeLocale()}
          disabled={pending !== null}
          onValueChange={(value) => void choose(value)}
        >
          {LOCALES.map((locale) => (
            // Each language is named in itself.
            <SegmentedItem key={locale} value={locale}>
              <span lang={locale}>{localeNames[locale]}</span>
            </SegmentedItem>
          ))}
        </Segmented>
        <Status tone="error">{error}</Status>
      </SettingsBody>
    </SettingsSection>
  );
}

// Single-character shortcuts can fire by accident, from a speech-input
// command or a stray key (WCAG 2.1.4), so each person may turn them off.
// Applied at once; saved in the background and reverted if it fails.
function KeyboardSection() {
  const saved = useSessionUser().singleKeyShortcuts;
  const [chosen, setChosen] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  const on = chosen ?? saved;

  async function choose(next: boolean) {
    setError(null);
    setChosen(next);
    const response = await fetch("/api/preferences", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ singleKeyShortcuts: next }),
    }).catch(() => null);
    if (!response?.ok) {
      setChosen(null);
      setError(
        tr(
          "The shortcut setting was not saved. Check your connection and try again.",
        ),
      );
      return;
    }
    await refreshSession().catch(() => undefined);
    setChosen(null);
  }

  return (
    <SettingsSection
      id="keyboard"
      icon={<Keyboard />}
      title={tr("Keyboard")}
      description={tr("Shortcuts with Ctrl, ⌘ or Alt always work.")}
      learnMore="shortcuts"
    >
      <SettingsBody className="space-y-3">
        <label className="flex items-start justify-between gap-4">
          <span className="min-w-0">
            <span
              id="single-key-shortcuts-label"
              className="block text-[13px] font-medium"
            >
              {tr("Single-key shortcuts")}
            </span>
            <span
              id="single-key-shortcuts-hint"
              className="block text-[13px] leading-5 text-muted-foreground"
            >
              {tr(
                "?, N, C, /, [, G then a letter, J, K, O and X. Turn them off if you use speech input.",
              )}
            </span>
          </span>
          <Switch
            className="mt-0.5"
            checked={on}
            aria-labelledby="single-key-shortcuts-label"
            aria-describedby="single-key-shortcuts-hint"
            onCheckedChange={(next) => void choose(next)}
          />
        </label>
        <Status tone="error">{error}</Status>
      </SettingsBody>
    </SettingsSection>
  );
}

// A miniature workspace drawn with the theme's own tokens: scoping the
// element to the theme (and to dark) makes the real palette apply inside it.
function ThemePreview({ theme, dark }: { theme: Theme; dark?: boolean }) {
  return (
    <span
      aria-hidden
      data-theme={theme}
      className={cn(
        "flex h-16 flex-1 gap-1 bg-background p-1.5",
        dark && "dark",
      )}
    >
      <span className="w-2.5 rounded-[3px] bg-sidebar shadow-[0_0_0_1px_var(--sidebar-border)]" />
      <span className="flex flex-1 flex-col gap-1 rounded-[4px] bg-card p-1.5 shadow-(--shadow-border)">
        <span className="h-1 w-4/5 rounded-full bg-foreground/70" />
        <span className="h-1 w-1/2 rounded-full bg-muted-foreground/50" />
        <span className="mt-auto flex gap-1">
          <span className="h-2 w-5 rounded-[2px] bg-primary" />
          <span className="h-2 w-3 rounded-[2px] bg-muted" />
        </span>
      </span>
    </span>
  );
}

function SessionsSection({
  sessionCount,
}: Pick<AccountSettingsProps, "sessionCount">) {
  const [message, setMessage] = useState<Outcome | null>(null);
  const [pending, setPending] = useState(false);
  // Once the others are signed out only this browser remains; the count
  // came with the page and is not refetched.
  const [revoked, setRevoked] = useState(false);
  const active = revoked ? 1 : sessionCount;
  const others = active - 1;

  async function revoke() {
    setPending(true);
    const result = await authClient.revokeOtherSessions();
    if (!result.error) setRevoked(true);
    setMessage(
      result.error
        ? {
            tone: "error",
            text: errorText(result.error, tr("Could not revoke sessions.")),
          }
        : { tone: "success", text: tr("Other sessions have been signed out.") },
    );
    setPending(false);
  }

  return (
    <SettingsSection
      id="sessions"
      icon={<MonitorSmartphone />}
      title={tr("Sessions")}
      action={
        <span className="text-xs text-muted-foreground tabular-nums">
          {tr(
            { one: "{count} active session", other: "{count} active sessions" },
            { count: active },
          )}
        </span>
      }
    >
      <SettingsBody className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-md text-[13px] leading-5 text-muted-foreground">
          {others > 0
            ? tr("This browser stays signed in.")
            : tr("No other sessions.")}
        </p>
        <div className="flex items-center gap-3">
          {message && <Status tone={message.tone}>{message.text}</Status>}
          <Button
            size="sm"
            variant="secondary"
            onClick={revoke}
            disabled={pending || others <= 0}
          >
            {pending ? tr("Revoking…") : tr("Sign out other sessions")}
          </Button>
        </div>
      </SettingsBody>
    </SettingsSection>
  );
}

function DeleteSection({ hasPassword }: { hasPassword: boolean }) {
  const userId = useSessionUser().id;
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    const password = formValue(new FormData(event.currentTarget), "password");
    const result = await authClient.deleteUser({
      ...(hasPassword ? { password } : {}),
      callbackURL: "/",
    });
    if (result.error) {
      setError(
        result.error.code === "SESSION_EXPIRED"
          ? tr(
              "For your security, sign out and sign in again, then delete your account.",
            )
          : errorText(result.error, tr("Account deletion failed.")),
      );
      setPending(false);
      return;
    }
    await forgetAccountLocally(userId);
    window.location.assign("/sign-in");
  }

  return (
    <SettingsSection
      id="delete"
      icon={<Trash2 className="text-destructive" />}
      title={tr("Delete account")}
      description={tr(
        "Removes your sign-in methods, email address, photo and memberships. This cannot be undone.",
      )}
      action={
        !open ? (
          <Button size="sm" variant="danger" onClick={() => setOpen(true)}>
            {tr("Delete account…")}
          </Button>
        ) : undefined
      }
      className={cn(open && "ring-1 ring-destructive/30")}
    >
      {open ? (
        <SettingsBody className="bg-destructive/5">
          <form onSubmit={submit} className="max-w-sm space-y-3">
            {hasPassword ? (
              <Field
                id="delete-password"
                name="password"
                label={tr("Confirm with your password")}
                type="password"
                autoComplete="current-password"
                autoFocus
                required
              />
            ) : null}
            <InlineError>{error ?? undefined}</InlineError>
            <div className="flex gap-2 pt-1">
              <Button type="submit" variant="danger" disabled={pending}>
                {pending ? tr("Deleting…") : tr("Delete permanently")}
              </Button>
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  setOpen(false);
                  setError(null);
                }}
              >
                {tr("Cancel")}
              </Button>
            </div>
          </form>
        </SettingsBody>
      ) : (
        <SettingsBody>
          <p className="text-[13px] text-muted-foreground">
            {tr(
              "Your name stays on what you contributed, as a former member. If you are an organization’s only owner, make another member an owner or delete it first; once you are gone, nobody can cancel its scheduled deletion.",
            )}
          </p>
        </SettingsBody>
      )}
    </SettingsSection>
  );
}
