import { ArrowUpRight } from "lucide-react";

import { Logo } from "@lictory/ui/logo";
import { HeaderGetStartedLink } from "@lictory/marketing/components/marketing/get-started-cta";
import { MobileNav } from "@lictory/marketing/components/marketing/mobile-nav";
import {
  SiteNavLink,
  type NavLink,
} from "@lictory/marketing/components/marketing/nav-link";
import { SiteBehaviors } from "@lictory/marketing/components/site-behaviors";
import type { CtaPageType } from "@lictory/marketing/lib/cta-analytics";
import {
  docsUrl,
  downloadLabel,
  downloadPath,
  getStartedLabel,
  repositoryLabel,
  repositoryUrl,
} from "@lictory/marketing/lib/get-started";

const navLinks: readonly NavLink[] = [
  { label: "Product", href: "/#product" },
  { label: "Docs", href: docsUrl },
  { label: "Guides", href: "/guides", page: "guide" },
  { label: downloadLabel, href: downloadPath, page: "download" },
];
const repositoryLink: NavLink = { label: repositoryLabel, href: repositoryUrl };

type HeaderProps = { page: CtaPageType };

/** The pale bar and each clipped cobalt bar paint the same grid as the
 * controls. No links, ids or analytics in these layers, even before JS. */
function HeaderPaint({ page }: HeaderProps) {
  return (
    <div className="site-bar header-paint" aria-hidden inert>
      <div className="header-row">
        <span className="site-logo">
          <span />
        </span>
        <div className="site-nav">
          {navLinks.map((link) => (
            <span
              key={link.href}
              data-current={link.page === page || undefined}
            >
              {link.label}
            </span>
          ))}
        </div>
        <div className="site-header-end">
          <span>
            {repositoryLabel}
            <ArrowUpRight />
          </span>
          <span className="btn">{getStartedLabel}</span>
          <span className="menu-toggle">
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.9"
              strokeLinecap="round"
            >
              <path d="M4 8h16M4 16h16" />
            </svg>
          </span>
        </div>
      </div>
    </div>
  );
}

/** Place inside a cobalt field. Its edges cut the bar as the page scrolls. */
export function CobaltHeader({ page }: HeaderProps) {
  return (
    <div className="header-cut" aria-hidden inert>
      <HeaderPaint page={page} />
    </div>
  );
}

export function MarketingHeader({ page }: HeaderProps) {
  return (
    <>
      <header className="site-header site-bar">
        <a className="skip-link" href="#main-content">
          Skip to content
        </a>
        <div className="header-row">
          <Logo className="site-logo" />
          <nav aria-label="Main" className="site-nav">
            {navLinks.map((link) => (
              <SiteNavLink key={link.href} link={link} page={page} />
            ))}
          </nav>
          <div className="site-header-end">
            <SiteNavLink link={repositoryLink} page={page} />
            <HeaderGetStartedLink page={page} />
            <button
              type="button"
              hidden
              className="menu-toggle"
              aria-label="Open navigation"
              aria-haspopup="dialog"
              aria-controls="mobile-menu"
            />
            <a
              className="menu-toggle"
              href="#site-links"
              aria-label="Navigation"
            />
          </div>
        </div>
      </header>
      <HeaderPaint page={page} />
      <MobileNav links={navLinks} page={page} />
      <SiteBehaviors />
    </>
  );
}
