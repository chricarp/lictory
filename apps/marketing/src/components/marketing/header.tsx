import Link from "next/link";
import { Logo } from "@lictory/ui/logo";
import { HeaderGetStartedLinks } from "@lictory/marketing/components/marketing/get-started-cta";
import { MobileNav } from "@lictory/marketing/components/marketing/mobile-nav";
import { SiteBehaviors } from "@lictory/marketing/components/site-behaviors";
import type { CtaPageType } from "@lictory/marketing/lib/cta-analytics";
import {
  downloadLabel,
  downloadPath,
  shiftDownloadPath,
  shiftLabel,
  shiftPath,
} from "@lictory/marketing/lib/get-started";

// Server-rendered: the scroll state, the section being read and the phone
// menu are behaviors on this markup (behaviors/header.ts, mobile-nav.ts),
// started by SiteBehaviors with the page.

/** Section anchors point home when this header appears on an article. */
export function MarketingHeader({
  sections = "",
  page,
}: {
  sections?: string;
  /** Reported with the header's calls to action. */
  page: CtaPageType;
}) {
  const links = [
    ["Product", `${sections}#product`],
    ["How it works", `${sections}#how-it-works`],
    ["Agents", `${sections}#agents`],
    ["Self-hosted", `${sections}#self-hosted`],
    ["Guides", "/guides"],
    [shiftLabel, shiftPath],
    // Shift is another product: its pages lead to its own downloads.
    [downloadLabel, page === "shift" ? shiftDownloadPath : downloadPath],
  ] as const;

  return (
    <header className="marketing-header" data-marketing-header="">
      <a className="skip-link" href="#main-content">
        Skip to content
      </a>
      <div className="header-inner">
        <Logo className="header-logo" />
        <nav aria-label="Sections" className="desktop-nav">
          <span
            aria-hidden
            className="nav-indicator"
            style={{ opacity: 0, transform: "translateX(0px)" }}
          />
          {links.map(([label, href]) => (
            <Link key={href} href={href}>
              {label}
            </Link>
          ))}
        </nav>
        <div className="header-account">
          <HeaderGetStartedLinks page={page} />
        </div>
        <MobileNav links={links} />
      </div>
      <SiteBehaviors />
    </header>
  );
}
