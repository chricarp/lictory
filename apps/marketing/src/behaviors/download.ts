import {
  desktopDownloads,
  primaryDownload,
} from "@lictory/marketing/content/downloads";
import {
  browserHints,
  detectSystem,
  type DetectedSystem,
} from "@lictory/marketing/lib/download-platform";

/**
 * What the download hero shows: a download's id, or why none is promoted
 * ("none", "mobile", "chromeos" or "choice").
 */
export type HeroVariant = string;

/** The hero for a detected system; `null` before the browser has said. */
export function heroVariant(system: DetectedSystem | null): HeroVariant {
  if (!desktopDownloads.some((download) => download.available)) return "none";
  const primary = system ? primaryDownload(system) : null;
  if (primary) return primary.id;
  if (system?.kind === "mobile") return "mobile";
  if (system?.kind === "chromeos") return "chromeos";
  return "choice";
}

type HighEntropyValues = {
  platform?: string;
  mobile?: boolean;
  architecture?: string;
  bitness?: string;
};
type UserAgentData = {
  platform?: string;
  mobile?: boolean;
  getHighEntropyValues?: (hints: string[]) => Promise<HighEntropyValues>;
};

/**
 * Shows the hero for the visitor's system (components/download/
 * download-hero.tsx): the User-Agent's answer at once, then Chromium's
 * architecture hint once it arrives (its User-Agent string says x64 even on
 * arm64).
 */
export function enhanceDownloadHero(hero: HTMLElement) {
  let current = true;
  // The server rendered the hero for a browser that has not said.
  let shown = heroVariant(null);
  const show = (system: DetectedSystem) => {
    const variant = heroVariant(system);
    hero.dataset.system = primaryDownload(system)?.id ?? system.kind;
    if (variant === shown) return;
    shown = variant;
    for (const element of hero.querySelectorAll<HTMLElement>("[data-variant]"))
      element.hidden = element.dataset.variant !== variant;
  };
  show(detectSystem(browserHints(navigator)));
  const data = (navigator as Navigator & { userAgentData?: UserAgentData })
    .userAgentData;
  data?.getHighEntropyValues?.(["architecture", "bitness"]).then(
    (values) => {
      if (!current) return;
      show(
        detectSystem({
          ...browserHints(navigator),
          userAgentData: {
            platform: values.platform ?? data.platform,
            mobile: values.mobile ?? data.mobile,
            architecture: values.architecture,
            bitness: values.bitness,
          },
        }),
      );
    },
    // Without the hint, the User-Agent's answer stands.
    () => undefined,
  );
  return () => {
    current = false;
  };
}
