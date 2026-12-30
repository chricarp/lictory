import { trackCtaClicks } from "@lictory/marketing/behaviors/cta";
import { enhanceDownloadHero } from "@lictory/marketing/behaviors/download";
import { enhanceCopyButtons } from "@lictory/marketing/behaviors/copy";
import { enhanceDots } from "@lictory/marketing/behaviors/dots";
import { enhanceHeader } from "@lictory/marketing/behaviors/header";
import { enhanceScenes } from "@lictory/marketing/behaviors/scenes";
import { enhanceMobileNav } from "@lictory/marketing/behaviors/mobile-nav";

/**
 * Every behavior of a website page, on its server-rendered markup. Returns
 * the cleanup, for a client navigation that replaces the page.
 */
export function enhancePage(root: Document) {
  const cleanups = [
    trackCtaClicks(root),
    enhanceCopyButtons(root),
    enhanceDots(root),
    enhanceScenes(root),
    enhanceHeader(root),
    enhanceMobileNav(root),
  ];
  for (const hero of root.querySelectorAll<HTMLElement>("[data-download-hero]"))
    cleanups.push(enhanceDownloadHero(hero));
  return () => {
    for (const cleanup of cleanups) cleanup();
  };
}
