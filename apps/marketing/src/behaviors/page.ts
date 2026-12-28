import { trackCtaClicks } from "@lictory/marketing/behaviors/cta";
import { enhanceDownloadHero } from "@lictory/marketing/behaviors/download";
import { enhanceCopyButtons } from "@lictory/marketing/behaviors/copy";
import { enhanceMotion } from "@lictory/marketing/behaviors/motion";
import { enhanceMobileNav } from "@lictory/marketing/behaviors/mobile-nav";

/**
 * Every behavior of a website page, on its server-rendered markup. Returns
 * the cleanup, for a client navigation that replaces the page.
 */
export function enhancePage(root: Document) {
  const cleanups = [trackCtaClicks(root), enhanceCopyButtons(root)];
  for (const nav of root.querySelectorAll<HTMLElement>("[data-mobile-nav]"))
    cleanups.push(enhanceMobileNav(nav));
  for (const hero of root.querySelectorAll<HTMLElement>("[data-download-hero]"))
    cleanups.push(enhanceDownloadHero(hero));
  for (const field of root.querySelectorAll<HTMLElement>("[data-scene-motion]"))
    cleanups.push(enhanceMotion(field));
  return () => {
    for (const cleanup of cleanups) cleanup();
  };
}
