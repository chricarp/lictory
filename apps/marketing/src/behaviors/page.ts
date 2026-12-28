import { trackCtaClicks } from "@lictory/marketing/behaviors/cta";
import { enhanceDownloadHero } from "@lictory/marketing/behaviors/download";
import { enhanceHeader } from "@lictory/marketing/behaviors/header";
import { enhanceMobileNav } from "@lictory/marketing/behaviors/mobile-nav";

/**
 * Every behavior of a website page, on its server-rendered markup. Returns
 * the cleanup, for a client navigation that replaces the page.
 */
export function enhancePage(root: Document, pathname: string) {
  const cleanups = [trackCtaClicks(root)];
  const copy = root.querySelector<HTMLButtonElement>("[data-copy-prompt]");
  const prompt = root.querySelector<HTMLElement>("[data-agent-prompt]");
  if (copy && prompt) {
    const copyPrompt = async () => {
      try {
        await navigator.clipboard.writeText(prompt.innerText);
        copy.textContent = "Copied";
      } catch {
        copy.textContent = "Select the prompt and copy it manually";
      }
    };
    const onCopy = () => void copyPrompt();
    copy.addEventListener("click", onCopy);
    cleanups.push(() => copy.removeEventListener("click", onCopy));
  }
  for (const header of root.querySelectorAll<HTMLElement>(
    "[data-marketing-header]",
  ))
    cleanups.push(enhanceHeader(header, pathname));
  for (const nav of root.querySelectorAll<HTMLElement>("[data-mobile-nav]"))
    cleanups.push(enhanceMobileNav(nav));
  for (const hero of root.querySelectorAll<HTMLElement>("[data-download-hero]"))
    cleanups.push(enhanceDownloadHero(hero));
  return () => {
    for (const cleanup of cleanups) cleanup();
  };
}
