"use client";

import { useConsentManager, useHeadlessConsentUI } from "@c15t/react/headless";
import { Button } from "@ui-sdk/react/button";
import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@ui-sdk/react/dialog";
import { Switch, SwitchThumb } from "@ui-sdk/react/switch";
import { X } from "lucide-react";
import {
  useId,
  useState,
  type ButtonHTMLAttributes,
  type ComponentProps,
  type ReactNode,
} from "react";

import {
  analyticsConfigured,
  browserAnalyticsSettings,
} from "@lictory/core/lib/analytics/client";
import { cn } from "@lictory/core/lib/utils";
import { popupContainer } from "@lictory/ui/popup";
import { tr, msg, type Message } from "@lictory/core/i18n/text";

// Consent surfaces are built on c15t's headless hooks. They are ink with white
// text in both themes, so they read the same over the website's white and
// cobalt, the documentation and the application. The website and the
// documentation load no default styles for ui-sdk's parts and scan only this
// folder for classes, so every part is styled here.

const surface =
  "lictory-enter bg-[#0c0e16] text-white shadow-[0_0_0_1px_rgb(255_255_255/0.12),0_24px_48px_-16px_rgb(0_0_0/0.5)]";
const quiet = "text-[#b9bcc3]";
const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white";

// Accepting and rejecting look the same: neither is the easier choice. A press
// whose handler returns a promise stays busy until it settles.
function ConsentButton({
  className,
  ...props
}: Omit<ComponentProps<typeof Button>, "className"> & { className?: string }) {
  return (
    <Button
      className={cn(
        "inline-flex h-10 items-center justify-center rounded-[10px] bg-white px-4 text-sm font-medium whitespace-nowrap text-[#0c0e16] transition-colors duration-150 select-none hover:bg-[#e4e9ff] disabled:pointer-events-none disabled:opacity-50",
        focus,
        className,
      )}
      {...props}
    />
  );
}

const plainButton = `bg-transparent text-white hover:bg-white/10`;

/**
 * Reopens the consent dialog, e.g. from footers and account menus. Without
 * analytics settings there is no choice to make, so it renders nothing.
 */
export function PrivacyPreferencesButton(
  props: ButtonHTMLAttributes<HTMLButtonElement>,
) {
  return analyticsConfigured() ? <PreferencesButton {...props} /> : null;
}

function PreferencesButton({
  onClick,
  type = "button",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement>) {
  const { openDialog } = useHeadlessConsentUI();
  return (
    <button
      type={type}
      onClick={(event) => {
        onClick?.(event);
        openDialog();
      }}
      {...props}
    />
  );
}

/**
 * Without `privacyHref` (no configured notice) the banner links nowhere.
 * `sites` names the websites one shared choice covers.
 */
export function ConsentBanner({
  privacyHref,
  sites,
}: {
  privacyHref?: string;
  sites?: string;
}) {
  const { banner, performBannerAction, openDialog } = useHeadlessConsentUI();
  const [pending, setPending] = useState(false);
  if (!banner.isVisible) return null;

  const act = async (action: "accept" | "reject") => {
    setPending(true);
    try {
      await performBannerAction(action);
    } finally {
      setPending(false);
    }
  };

  return (
    <section
      aria-label={tr("We value your privacy")}
      className={cn(
        surface,
        "fixed right-3 bottom-3 left-3 z-[60] rounded-2xl p-4 sm:left-auto sm:w-[23.5rem]",
      )}
    >
      <p className={cn("text-sm leading-normal", quiet)}>
        {browserAnalyticsSettings()?.consent === "cookieless"
          ? tr(
              "Visits are counted without cookies. Analytics cookies are optional.",
            )
          : tr("Analytics cookies are optional.")}
        {sites && <> {tr("One choice for {sites}.", { sites })}</>}
        {privacyHref && (
          <>
            {" "}
            <a
              href={privacyHref}
              className={cn(
                "rounded-sm text-white underline underline-offset-3",
                focus,
              )}
            >
              {tr("Privacy Notice")}
            </a>
          </>
        )}
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {/* Rejecting must be as easy and as visible as accepting. */}
        <ConsentButton
          className="flex-1 px-2"
          disabled={pending}
          onClick={() => act("reject")}
        >
          {tr("Reject All")}
        </ConsentButton>
        <ConsentButton
          className="flex-1 px-2"
          disabled={pending}
          onClick={() => act("accept")}
        >
          {tr("Accept All")}
        </ConsentButton>
        <ConsentButton
          className={cn(plainButton, "px-3")}
          disabled={pending}
          onClick={() => openDialog()}
        >
          {tr("Customize")}
        </ConsentButton>
      </div>
    </section>
  );
}

export function ConsentDialog({ sites }: { sites?: string }) {
  const { dialog, closeUI, performDialogAction, saveCustomPreferences } =
    useHeadlessConsentUI();
  const { getDisplayedConsents, selectedConsents, setSelectedConsent } =
    useConsentManager();
  const [pending, setPending] = useState(false);

  const run = async (operation: () => Promise<void>) => {
    setPending(true);
    try {
      await operation();
    } finally {
      setPending(false);
    }
  };

  return (
    <Dialog
      open={dialog.isVisible}
      onOpenChange={(open) => {
        if (!open) closeUI();
      }}
      container={popupContainer()}
    >
      <DialogBackdrop className="fixed inset-0 z-[70] bg-black/50" />
      <DialogContent
        className={cn(
          surface,
          // Phones: a sheet resting above the bottom edge. Wider: centered.
          "fixed inset-x-0 top-auto bottom-3 z-[70] mx-auto my-0 flex h-auto max-h-[min(36rem,calc(100dvh-1.5rem))] w-[calc(100%-1.5rem)] max-w-md flex-col gap-0 overflow-hidden rounded-[20px] border-0 p-0 text-base outline-none sm:inset-y-0 sm:my-auto sm:h-fit",
        )}
      >
        <header className="flex items-start gap-3 px-5 pt-5">
          <div className="min-w-0 flex-1">
            <DialogTitle className="m-0 text-lg font-semibold">
              {tr("Privacy Settings")}
            </DialogTitle>
            <DialogDescription
              className={cn("mx-0 mt-1 mb-0 text-sm leading-normal", quiet)}
            >
              {sites
                ? tr(
                    "Choose which optional data Lictory may collect in this browser on {sites}. You can change this at any time.",
                    { sites },
                  )
                : tr(
                    "Choose which optional data Lictory may collect in this browser. You can change this at any time.",
                  )}
            </DialogDescription>
          </div>
          <DialogClose
            aria-label={tr("Close")}
            className={cn(
              "-mt-1.5 -mr-2 grid size-9 shrink-0 place-items-center rounded-[10px] bg-transparent text-white transition-colors hover:bg-white/10",
              focus,
            )}
          >
            <X className="size-4" />
          </DialogClose>
        </header>

        <ul className="mt-3 flex-1 divide-y divide-white/10 overflow-y-auto px-5">
          {getDisplayedConsents().map((consent) => {
            const kind = consentTypes[consent.name];
            return (
              <ConsentRow
                key={consent.name}
                title={kind ? tr(kind.title) : consent.name}
                description={kind ? tr(kind.description) : ""}
                checked={
                  consent.disabled
                    ? true
                    : Boolean(selectedConsents[consent.name])
                }
                disabled={(consent.disabled ?? false) || pending}
                locked={consent.disabled}
                onChange={(value) => setSelectedConsent(consent.name, value)}
              />
            );
          })}
        </ul>

        <footer className="flex flex-wrap items-center gap-2 p-4">
          <ConsentButton
            className="flex-1 px-3"
            disabled={pending}
            onClick={() => run(() => performDialogAction("reject"))}
          >
            {tr("Reject All")}
          </ConsentButton>
          <ConsentButton
            className="flex-1 px-3"
            disabled={pending}
            onClick={() => run(() => performDialogAction("accept"))}
          >
            {tr("Accept All")}
          </ConsentButton>
          <ConsentButton
            className={cn(plainButton, "px-3")}
            disabled={pending}
            onClick={() => run(() => saveCustomPreferences())}
          >
            {tr("Save Settings")}
          </ConsentButton>
        </footer>
      </DialogContent>
    </Dialog>
  );
}

// The categories `ConsentProvider` offers.
const consentTypes: Partial<
  Record<string, { title: Message; description: Message }>
> = {
  necessary: {
    title: msg("Strictly Necessary"),
    description: msg(
      "These cookies are essential for the website to function properly and cannot be disabled.",
    ),
  },
  measurement: {
    title: msg("Analytics"),
    description: msg(
      "These cookies help us understand how visitors interact with the website and improve its performance.",
    ),
  },
};

function ConsentRow({
  title,
  description,
  checked,
  disabled,
  locked,
  onChange,
}: {
  title: string;
  description: ReactNode;
  checked: boolean;
  disabled?: boolean;
  locked?: boolean;
  onChange: (checked: boolean) => void;
}) {
  const titleId = useId();
  const descriptionId = useId();
  return (
    <li className="flex items-start gap-4 py-3.5">
      <div className="min-w-0 flex-1">
        <p id={titleId} className="text-[15px] font-medium">
          {title}
          {locked && (
            <span className={cn("ml-2 text-[13px] font-normal", quiet)}>
              {tr("Always on")}
            </span>
          )}
        </p>
        <p
          id={descriptionId}
          className={cn("mt-0.5 text-[13px] leading-normal", quiet)}
        >
          {description}
        </p>
      </div>
      <Switch
        checked={checked}
        disabled={disabled}
        onCheckedChange={onChange}
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        className={cn(
          "relative inline-flex h-6 w-10 shrink-0 items-center rounded-full bg-white/25 p-0.5 transition-colors duration-150 data-checked:bg-white data-disabled:cursor-not-allowed data-disabled:opacity-60",
          focus,
        )}
      >
        <SwitchThumb className="size-5 rounded-full bg-white transition-transform duration-150 ease-out data-checked:translate-x-4 data-checked:bg-[#0c0e16]" />
      </Switch>
    </li>
  );
}
