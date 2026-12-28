import { formatDate } from "@lictory/core/lib/work-items";
import { useCallback, useEffect, useState } from "react";
import { Fingerprint, ShieldCheck } from "lucide-react";
import { encode } from "uqr";

import { Button } from "@lictory/ui/button";
import { Input } from "@lictory/ui/input";
import { Badge } from "@lictory/ui/primitives";
import {
  InlineError,
  SettingsBody,
  SettingsList,
  SettingsSection,
} from "@lictory/platform/components/workspace/settings-section";
import { authClient } from "@lictory/platform/lib/auth-client";
import { formValue } from "@lictory/core/lib/utils";
import { errorText, tr, trc } from "@lictory/core/i18n/text";
import { rich } from "@lictory/core/i18n/rich";

// Better Auth error codes, when the error carries one.
const errorCode = (error: object) => (error as { code?: string }).code;

// Account settings → Sign-in & security: an authenticator app (TOTP) with
// one-time backup codes, and passkeys. Two-factor applies to password
// sign-ins; organizations can require it (docs/internals/two-factor-authentication.md).

function Notice({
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

// The otpauth:// URI as a QR code for authenticator apps. The setup key next
// to it is the same secret for typing in by hand.
function QrCode({ value }: { value: string }) {
  const { data, size } = encode(value, { border: 2 });
  const path = data
    .flatMap((row, y) =>
      row.map((dark, x) => (dark ? `M${x} ${y}h1v1h-1z` : "")),
    )
    .join("");
  return (
    <svg
      role="img"
      aria-label={tr("QR code to scan with your authenticator app")}
      viewBox={`0 0 ${size} ${size}`}
      className="size-40 shrink-0 rounded-md bg-white"
      shapeRendering="crispEdges"
    >
      <path d={path} fill="#000" />
    </svg>
  );
}

function setupKey(totpURI: string) {
  try {
    return new URL(totpURI).searchParams.get("secret") ?? "";
  } catch {
    return "";
  }
}

function BackupCodes({ codes }: { codes: string[] }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="space-y-3">
      <p className="text-[13px] leading-5">
        {rich(
          "Save these backup codes somewhere safe. Each signs you in once. <b>They are shown only now.</b>",
          { b: (text) => <strong className="font-medium">{text}</strong> },
        )}
      </p>
      <ul
        aria-label={tr("Backup codes")}
        className="grid max-w-sm grid-cols-2 gap-x-6 gap-y-1 rounded-md bg-muted px-4 py-3 font-mono text-[13px]"
      >
        {codes.map((code) => (
          <li key={code}>{code}</li>
        ))}
      </ul>
      <Button
        size="sm"
        variant="secondary"
        onClick={async () => {
          await navigator.clipboard
            ?.writeText(codes.join("\n"))
            .then(() => setCopied(true))
            .catch(() => setCopied(false));
        }}
      >
        {copied ? tr("Copied") : tr("Copy codes")}
      </Button>
    </div>
  );
}

// Accounts with a password confirm it; accounts without one (Google or
// Microsoft only) need none (Better Auth's `allowPasswordless`).
const passwordBody = (password?: string) =>
  (password ? { password } : {}) as { password: string };

type Step =
  | { name: "idle" }
  | { name: "password"; action: "enable" | "regenerate" | "disable" }
  | { name: "verify"; totpURI: string; backupCodes: string[] }
  | { name: "codes"; backupCodes: string[]; title: string };

export function TwoFactorSection({
  enabled,
  hasPassword,
  onChanged,
}: {
  enabled: boolean;
  hasPassword: boolean;
  onChanged: () => void;
}) {
  const [step, setStep] = useState<Step>({ name: "idle" });
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  // Keyboard users land on the field the next step needs.
  useEffect(() => {
    const id =
      step.name === "password"
        ? "two-factor-password"
        : step.name === "verify"
          ? "two-factor-setup-code"
          : undefined;
    if (id) document.getElementById(id)?.focus();
  }, [step.name]);

  // Reloads the account and the session (organizations it opens).
  const changed = onChanged;

  async function run(
    action: "enable" | "regenerate" | "disable",
    password?: string,
  ) {
    setPending(true);
    setError(null);
    setSuccess(null);
    if (action === "enable") {
      const result = await authClient.twoFactor.enable(passwordBody(password));
      setPending(false);
      if (result.error || !result.data || !("totpURI" in result.data)) {
        setError(
          errorText(
            result.error,
            tr("Two-factor setup could not start. Try again."),
          ),
        );
        return;
      }
      setStep({
        name: "verify",
        totpURI: result.data.totpURI,
        backupCodes: result.data.backupCodes,
      });
      return;
    }
    if (action === "regenerate") {
      const result = await authClient.twoFactor.generateBackupCodes(
        passwordBody(password),
      );
      setPending(false);
      if (result.error || !result.data) {
        setError(
          errorText(result.error, tr("New backup codes were not created.")),
        );
        return;
      }
      setStep({
        name: "codes",
        backupCodes: result.data.backupCodes,
        title: tr("New backup codes. The previous codes no longer work."),
      });
      return;
    }
    const result = await authClient.twoFactor.disable(passwordBody(password));
    setPending(false);
    if (result.error) {
      setError(
        errorCode(result.error) === "SESSION_EXPIRED" ||
          errorCode(result.error) === "SESSION_NOT_FRESH"
          ? tr(
              "For your security, sign out and sign in again before turning off two-factor authentication.",
            )
          : errorText(
              result.error,
              tr("Two-factor authentication is still on. Try again."),
            ),
      );
      return;
    }
    setStep({ name: "idle" });
    setSuccess(tr("Two-factor authentication is off."));
    changed();
  }

  function start(action: "enable" | "regenerate" | "disable") {
    setError(null);
    setSuccess(null);
    if (hasPassword) setStep({ name: "password", action });
    else void run(action);
  }

  async function verify(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (step.name !== "verify") return;
    setPending(true);
    setError(null);
    const code = formValue(new FormData(event.currentTarget), "code").replace(
      /\s+/g,
      "",
    );
    const result = await authClient.twoFactor.verifyTotp({ code });
    setPending(false);
    if (result.error) {
      setError(
        tr(
          "That code is not valid. Check the time on your device and enter the current code.",
        ),
      );
      return;
    }
    setStep({
      name: "codes",
      backupCodes: step.backupCodes,
      title: tr("Two-factor authentication is on."),
    });
    changed();
  }

  const passwordLabels = {
    enable: tr("Continue"),
    regenerate: tr("Create new backup codes"),
    disable: tr("Turn off two-factor"),
  } as const;

  return (
    <SettingsSection
      id="two-factor"
      icon={<ShieldCheck />}
      title={tr("Two-factor authentication")}
      action={
        enabled ? (
          <Badge tone="good">{trc("feminine", "On")}</Badge>
        ) : (
          <Badge>{trc("feminine", "Off")}</Badge>
        )
      }
      footer={
        enabled
          ? tr(
              "Lost your device and backup codes? An administrator of your organization can reset it.",
            )
          : undefined
      }
    >
      <SettingsBody className="space-y-4">
        {step.name === "idle" && (
          <div className="flex flex-wrap items-center gap-2">
            {enabled ? (
              <>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={pending}
                  onClick={() => start("regenerate")}
                >
                  {tr("New backup codes")}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={pending}
                  onClick={() => start("disable")}
                >
                  {tr("Turn off")}
                </Button>
              </>
            ) : (
              <Button
                size="sm"
                variant="secondary"
                disabled={pending}
                onClick={() => start("enable")}
              >
                {pending ? tr("Starting…") : tr("Set up authenticator app")}
              </Button>
            )}
          </div>
        )}

        {step.name === "password" && (
          <form
            className="max-w-sm space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              void run(
                step.action,
                formValue(new FormData(event.currentTarget), "password"),
              );
            }}
          >
            {step.action === "disable" && (
              <p className="text-[13px] leading-5">
                {tr(
                  "Organizations that require two-factor authentication stay closed to you until you turn it on again.",
                )}
              </p>
            )}
            <label
              htmlFor="two-factor-password"
              className="block text-[13px] font-medium"
            >
              {tr("Confirm with your password")}
              <Input
                id="two-factor-password"
                name="password"
                type="password"
                autoComplete="current-password"
                className="mt-1.5 h-8 rounded-md text-sm"
                required
              />
            </label>
            <div className="flex gap-2">
              <Button
                type="submit"
                size="sm"
                variant={step.action === "disable" ? "danger" : "secondary"}
                disabled={pending}
              >
                {pending ? tr("Checking…") : passwordLabels[step.action]}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => setStep({ name: "idle" })}
              >
                {tr("Cancel")}
              </Button>
            </div>
          </form>
        )}

        {step.name === "verify" && (
          <div className="flex flex-col gap-5 sm:flex-row">
            <QrCode value={step.totpURI} />
            <form className="max-w-sm min-w-0 space-y-3" onSubmit={verify}>
              <p className="text-[13px] leading-5">
                {tr(
                  "Scan the QR code with your authenticator app, or enter the setup key by hand. Then enter the 6-digit code it shows.",
                )}
              </p>
              <div className="text-[13px]">
                <span className="font-medium">{tr("Setup key")}</span>
                <code
                  data-testid="two-factor-setup-key"
                  className="mt-1 block rounded-md bg-muted px-2 py-1.5 font-mono text-xs break-all select-all"
                >
                  {setupKey(step.totpURI)}
                </code>
              </div>
              <label
                htmlFor="two-factor-setup-code"
                className="block text-[13px] font-medium"
              >
                {tr("Code from your app")}
                <Input
                  id="two-factor-setup-code"
                  name="code"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  pattern="[0-9 ]{6,7}"
                  maxLength={7}
                  className="mt-1.5 h-8 max-w-40 rounded-md text-sm"
                  required
                />
              </label>
              <div className="flex gap-2">
                <Button
                  type="submit"
                  size="sm"
                  variant="secondary"
                  disabled={pending}
                >
                  {pending ? tr("Verifying…") : tr("Turn on")}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => setStep({ name: "idle" })}
                >
                  {tr("Cancel")}
                </Button>
              </div>
            </form>
          </div>
        )}

        {step.name === "codes" && (
          <div className="space-y-3">
            <p role="status" className="text-[13px] font-medium">
              {step.title}
            </p>
            <BackupCodes codes={step.backupCodes} />
            <Button size="sm" onClick={() => setStep({ name: "idle" })}>
              {tr("I saved my backup codes")}
            </Button>
          </div>
        )}

        <InlineError>{error ?? undefined}</InlineError>
        <Notice tone="success">{success}</Notice>
      </SettingsBody>
    </SettingsSection>
  );
}

type PasskeyRow = {
  id: string;
  name?: string | null;
  createdAt?: string | Date;
};

export function PasskeysSection() {
  const [passkeys, setPasskeys] = useState<PasskeyRow[]>();
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const supported = typeof window.PublicKeyCredential === "function";

  const load = useCallback(
    () =>
      authClient.passkey.listUserPasskeys().then((result) => {
        if (result.error) setError(tr("Your passkeys could not be loaded."));
        else setPasskeys(result.data ?? []);
      }),
    [],
  );
  useEffect(() => {
    void load();
  }, [load]);

  async function add(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const name = formValue(new FormData(form), "name").trim();
    setPending("add");
    setError(null);
    setSuccess(null);
    const result = await authClient.passkey.addPasskey({
      ...(name ? { name } : {}),
    });
    setPending(null);
    if (result?.error) {
      setError(
        errorCode(result.error) === "SESSION_NOT_FRESH" ||
          errorCode(result.error) === "SESSION_EXPIRED"
          ? tr(
              "For your security, sign out and sign in again before adding a passkey.",
            )
          : errorCode(result.error) === "AUTH_CANCELLED" ||
              errorCode(result.error) === "ERROR_CEREMONY_ABORTED"
            ? tr("Adding the passkey was cancelled.")
            : errorText(result.error, tr("The passkey was not added.")),
      );
      return;
    }
    form.reset();
    setSuccess(tr("Passkey added. You can sign in with it."));
    await load();
  }

  async function remove(passkey: PasskeyRow) {
    setPending(passkey.id);
    setError(null);
    setSuccess(null);
    const result = await authClient.passkey.deletePasskey({ id: passkey.id });
    setPending(null);
    if (result.error) {
      setError(errorText(result.error, tr("The passkey was not removed.")));
      return;
    }
    setSuccess(
      tr(
        "Passkey removed. Also delete it from your device or password manager.",
      ),
    );
    await load();
  }

  return (
    <SettingsSection
      id="passkeys"
      icon={<Fingerprint />}
      title={tr("Passkeys")}
      description={tr("Fingerprint, face, screen lock or a security key.")}
      footer={tr(
        "They don’t replace two-factor authentication for password sign-ins.",
      )}
    >
      <SettingsList
        isEmpty={passkeys?.length === 0}
        empty={tr("No passkeys yet.")}
      >
        {(passkeys ?? []).map((passkey) => (
          <div
            key={passkey.id}
            className="flex items-center gap-3 px-5 py-2.5 text-[13px]"
          >
            <span className="min-w-0 flex-1 truncate font-medium">
              {passkey.name ?? tr("Passkey")}
            </span>
            {passkey.createdAt && (
              <span className="text-xs text-muted-foreground">
                {tr("Added {time}", { time: formatDate(passkey.createdAt) })}
              </span>
            )}
            <Button
              size="sm"
              variant="ghost"
              disabled={pending !== null}
              aria-label={
                passkey.name
                  ? tr("Remove passkey {name}", { name: passkey.name })
                  : tr("Remove passkey")
              }
              onClick={() => remove(passkey)}
            >
              {pending === passkey.id ? tr("Removing…") : tr("Remove")}
            </Button>
          </div>
        ))}
      </SettingsList>
      <SettingsBody className="space-y-2 border-t border-border">
        {supported ? (
          <form onSubmit={add} className="flex max-w-md items-end gap-2">
            <label
              htmlFor="passkey-name"
              className="block flex-1 text-[13px] font-medium"
            >
              {tr("Passkey name")}
              <Input
                id="passkey-name"
                name="name"
                placeholder={tr("e.g. Work laptop")}
                maxLength={80}
                className="mt-1.5 h-8 rounded-md text-sm"
              />
            </label>
            <Button
              type="submit"
              size="sm"
              variant="secondary"
              disabled={pending !== null}
            >
              {pending === "add"
                ? tr("Waiting for your device…")
                : tr("Add passkey")}
            </Button>
          </form>
        ) : (
          <p className="text-[13px] text-muted-foreground">
            {tr("This browser does not support passkeys.")}
          </p>
        )}
        <InlineError>{error ?? undefined}</InlineError>
        <Notice tone="success">{success}</Notice>
      </SettingsBody>
    </SettingsSection>
  );
}
