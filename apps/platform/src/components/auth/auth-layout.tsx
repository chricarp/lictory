import type { ReactNode } from "react";

import { desktop } from "@lictory/platform/lib/desktop";
import { Link } from "@lictory/platform/lib/navigation";
import { siteUrl } from "@lictory/platform/lib/site";
import { PrivacyPreferencesButton } from "@lictory/platform/routes/consent";
import { LogoMark } from "@lictory/ui/logo";
import { cn } from "@lictory/core/lib/utils";
import { tr } from "@lictory/core/i18n/text";

const palm = new URL(
  "../../../../../packages/ui/src/dots/palm-mask.webp",
  import.meta.url,
).href;

// One frame for signing in, signing up and setting up an organization
// (`OnboardingFrame` uses these too): the mark and the card's top edge stay
// where they are from screen to screen, whatever the card holds, so the flow
// reads as one sequence instead of jumping between layouts.
// The ground is the theme's `--field`, cobalt in Lictory's own, with an open
// hand of white dots under the card on a wide screen.
export const frameGroundClass =
  "relative isolate flex min-h-dvh flex-col items-center overflow-clip bg-field px-4 pt-10 pb-10 sm:pt-16";
export const frameMarkClass =
  "mx-auto mb-7 grid size-10 shrink-0 place-items-center rounded-md text-white";
export const frameCardClass = "rounded-xl bg-card px-6 py-8 shadow-xl sm:px-8";
// Quiet words that stand on the field itself, not on the card. The hand's dots
// stop at their edge.
export const frameLinkClass =
  "rounded-sm bg-field px-2 py-1 text-xs text-white outline-none underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white";

// A card's own picture gives way where the hand is drawn: one per screen.
export const framePictureClass = "min-[1100px]:hidden";

export function FrameArt() {
  return (
    <span
      aria-hidden
      data-frame-art
      className="absolute inset-0 -z-10 hidden bg-white [mask-size:100%_auto] [mask-position:left_bottom] [mask-repeat:no-repeat] min-[1100px]:block"
      style={{ maskImage: `url("${palm}")` }}
    />
  );
}

export function AuthLayout({ children }: { children: ReactNode }) {
  const app = desktop();
  return (
    <main className={frameGroundClass}>
      <FrameArt />
      <div className="lictory-enter flex w-full max-w-[400px] flex-1 flex-col">
        <a
          href={siteUrl}
          aria-label={tr("Lictory home")}
          className={cn(
            frameMarkClass,
            "transition-transform duration-150 ease-out outline-none focus-visible:outline-2 focus-visible:outline-white active:scale-[0.97]",
          )}
        >
          <LogoMark className="size-9" />
        </a>
        <div className={frameCardClass}>{children}</div>
      </div>
      {/* The wrong server in the desktop app: there is no menu yet. */}
      {app?.showServers && (
        <button
          type="button"
          onClick={() => app.showServers?.()}
          className={cn("mt-10", frameLinkClass)}
        >
          {tr("Use another server")}
        </button>
      )}
      <PrivacyPreferencesButton className={cn("mt-10", frameLinkClass)}>
        {tr("Privacy preferences")}
      </PrivacyPreferencesButton>
    </main>
  );
}

export function AuthHeading({
  title,
  description,
}: {
  title: string;
  description?: ReactNode;
}) {
  return (
    <div className="mb-7 text-center">
      <h1 className="type-hero">{title}</h1>
      {description ? (
        <p className="mt-3 text-sm leading-6 text-pretty text-muted-foreground">
          {description}
        </p>
      ) : null}
    </div>
  );
}

export function AuthFooter({ children }: { children: ReactNode }) {
  return (
    <p className="mt-7 text-center text-sm leading-6 text-muted-foreground">
      {children}
    </p>
  );
}

export function AuthLink({
  href,
  children,
}: {
  href: string;
  children: ReactNode;
}) {
  return (
    <Link
      href={href}
      className="rounded-sm font-medium text-link underline decoration-link/40 underline-offset-[3px] focus-ring transition-colors duration-100 outline-none hover:decoration-link"
    >
      {children}
    </Link>
  );
}
