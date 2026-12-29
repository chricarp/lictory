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

/** The header of every page. `overlay` lays it over the page's first screen. */
export function MarketingHeader({
  page,
  overlay = false,
  field,
}: {
  /** Which page it is on, also reported with its calls to action. */
  page: CtaPageType;
  overlay?: boolean;
  /** On cobalt: white. */
  field?: "blue";
}) {
  return (
    <header
      className="site-header"
      data-overlay={overlay || undefined}
      data-field={field}
    >
      <a className="skip-link" href="#main-content">
        Skip to content
      </a>
      <div className="site-width">
        <Logo className="site-logo" />
        <nav aria-label="Main" className="site-nav">
          {navLinks.map((link) => (
            <SiteNavLink key={link.href} link={link} page={page} />
          ))}
        </nav>
        <div className="site-header-end">
          <SiteNavLink link={repositoryLink} page={page} />
          <HeaderGetStartedLink page={page} />
          <MobileNav links={[...navLinks, repositoryLink]} page={page} />
        </div>
      </div>
      <SiteBehaviors />
    </header>
  );
}
