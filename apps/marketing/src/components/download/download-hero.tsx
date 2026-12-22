import { ArrowDown, Download } from "lucide-react";
import type { ReactNode } from "react";

import {
  heroVariant,
  type HeroVariant,
} from "@lictory/marketing/behaviors/download";
import { CtaLink } from "@lictory/marketing/components/marketing/cta-link";
import { TrackedLink } from "@lictory/marketing/components/marketing/tracked-link";
import {
  desktopDownloads,
  desktopSystems,
  otherSystems,
  releaseName,
  type DesktopDownload,
} from "@lictory/marketing/content/downloads";

// Server-rendered for a browser that has not said which system it runs
// (data-system="pending": every system to choose from). Each other answer is
// rendered too, hidden; behaviors/download.ts reads the browser and shows the
// matching one. Nothing leaves the browser.

const tracking = {
  cta: "download",
  placement: "hero",
  page: "download",
} as const;

const textLink =
  "font-medium text-foreground underline decoration-foreground/25 underline-offset-4 hover:decoration-foreground";

/** The download for this computer, or a choice when it cannot be told. */
export function DownloadHero() {
  const variants: HeroVariant[] = [
    "none",
    "mobile",
    "chromeos",
    "choice",
    ...desktopDownloads.map((download) => download.id),
  ];
  return (
    <section
      aria-label="Download the desktop app"
      data-system="pending"
      data-download-hero=""
      className="mt-10 rounded-xl border border-border bg-card p-6 sm:p-8"
    >
      {[...new Set(variants)].map((variant) => (
        <div
          key={variant}
          data-variant={variant}
          hidden={variant !== heroVariant(null)}
          className="contents"
        >
          <HeroContent variant={variant} />
        </div>
      ))}
    </section>
  );
}

function HeroContent({ variant }: { variant: HeroVariant }) {
  if (variant === "none")
    return (
      <Note>
        The desktop app is not in {releaseName} yet. Use Lictory in the browser.
      </Note>
    );
  if (variant === "mobile")
    return (
      <Note>
        The desktop app is for computers: macOS, Windows and Linux. On a phone
        or tablet, use Lictory in the browser.
      </Note>
    );
  if (variant === "chromeos")
    return (
      <Note>There is no desktop app for ChromeOS. Use Lictory in Chrome.</Note>
    );
  if (variant === "choice") return <Choice />;
  const download = desktopDownloads.find(({ id }) => id === variant)!;
  if (!download.available)
    return (
      <Note>
        {releaseName} has no {download.label}.
      </Note>
    );
  return <Promoted download={download} />;
}

function Promoted({ download }: { download: DesktopDownload }) {
  const deb =
    download.os === "linux"
      ? desktopDownloads.find(
          (item) =>
            item.file ===
            (download.file === "Lictory-linux-arm64.AppImage"
              ? "lictory_arm64.deb"
              : "lictory_amd64.deb"),
        )
      : undefined;
  const others = otherSystems(download);
  return (
    <>
      <CtaLink
        href={download.href}
        tracking={tracking}
        size="lg"
        className="w-full sm:w-auto"
      >
        <Download aria-hidden className="size-4" />
        Download for {download.system}
      </CtaLink>
      <p className="mt-4 text-sm leading-6 text-muted-foreground">
        {download.detail}{" "}
        <code className="text-[12px] [overflow-wrap:anywhere]">
          {download.file}
        </code>
      </p>
      <p className="mt-3 text-sm leading-6 text-muted-foreground">
        {deb?.available ? (
          <>
            Prefer a package?{" "}
            <TrackedLink
              href={deb.href}
              tracking={tracking}
              className={textLink}
            >
              {deb.label}
            </TrackedLink>
            .{" "}
          </>
        ) : null}
        {others.length ? (
          <>
            Not on {desktopSystems.find(({ os }) => os === download.os)!.name}?
            Download for{" "}
            {others.map(({ name, download: other }, index) => (
              <span key={other.id}>
                {index > 0 ? " or " : null}
                <TrackedLink
                  href={other.href}
                  tracking={tracking}
                  className={textLink}
                >
                  {name}
                </TrackedLink>
              </span>
            ))}
            , or <AllDownloads />.
          </>
        ) : (
          <>
            Other systems: <AllDownloads />.
          </>
        )}
      </p>
    </>
  );
}

/** Without JavaScript, or when the browser does not say: every system. */
function Choice() {
  return (
    <>
      <p className="text-[15px] font-medium">Choose your system</p>
      <div className="mt-4 flex flex-col gap-3 sm:flex-row">
        {desktopSystems.map(({ os, name }) => {
          const download = desktopDownloads.find((item) => item.os === os)!;
          if (!download.available) return null;
          return (
            <CtaLink
              key={os}
              href={download.href}
              tracking={tracking}
              size="lg"
              variant="secondary"
              className="w-full sm:w-auto"
            >
              <Download aria-hidden className="size-4" />
              {name}
            </CtaLink>
          );
        })}
      </div>
      <p className="mt-4 text-sm leading-6 text-muted-foreground">
        Linux: x64 AppImage. For arm64 and .deb packages, see <AllDownloads />.
      </p>
    </>
  );
}

function Note({ children }: { children: ReactNode }) {
  return (
    <>
      <p className="text-[15px] leading-7">{children}</p>
      <p className="mt-3 text-sm leading-6 text-muted-foreground">
        <a href="#desktop" className={textLink}>
          Every download
          <ArrowDown aria-hidden className="ml-1 inline size-3.5" />
        </a>
      </p>
    </>
  );
}

function AllDownloads() {
  return (
    <a href="#desktop" className={textLink}>
      the list of every download
    </a>
  );
}
