import { Download } from "lucide-react";
import type { ReactNode } from "react";

import {
  heroVariant,
  type HeroVariant,
} from "@lictory/marketing/behaviors/download";
import { CtaLink } from "@lictory/marketing/components/marketing/cta-link";
import {
  desktopDownloads,
  desktopSystems,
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
      className="download-hero"
    >
      {[...new Set(variants)].map((variant) => (
        <div
          key={variant}
          data-variant={variant}
          hidden={variant !== heroVariant(null)}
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
        The desktop app is for computers. On a phone or tablet, use Lictory in
        the browser.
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
  return (
    <>
      <CtaLink href={download.href} tracking={tracking} size="lg">
        <Download aria-hidden />
        Download for {download.system}
      </CtaLink>
      <p>
        {download.detail}
        <code>{download.file}</code>
      </p>
      <AllFiles>Another system or package</AllFiles>
    </>
  );
}

/** Without JavaScript, or when the browser does not say: every system. */
function Choice() {
  return (
    <>
      <p>Choose your system</p>
      <div className="site-actions">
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
            >
              <Download aria-hidden />
              {name}
            </CtaLink>
          );
        })}
      </div>
      <AllFiles>Linux on arm64, and .deb packages</AllFiles>
    </>
  );
}

function Note({ children }: { children: ReactNode }) {
  return (
    <>
      <p>{children}</p>
      <AllFiles>Every file</AllFiles>
    </>
  );
}

function AllFiles({ children }: { children: ReactNode }) {
  return (
    <p>
      <a href="#files">{children}</a>
    </p>
  );
}
