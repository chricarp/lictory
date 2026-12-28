import { Menu, X } from "lucide-react";

import {
  SiteNavLink,
  type NavLink,
} from "@lictory/marketing/components/marketing/nav-link";
import type { CtaPageType } from "@lictory/marketing/lib/cta-analytics";

// Server-rendered closed; behaviors/mobile-nav.ts opens and closes it.
export function MobileNav({
  links,
  page,
}: {
  links: readonly NavLink[];
  page: CtaPageType;
}) {
  return (
    <div className="mobile-nav" data-mobile-nav="">
      <button
        type="button"
        aria-label="Open navigation"
        aria-expanded={false}
        aria-controls="mobile-menu"
      >
        <Menu aria-hidden />
        <X aria-hidden />
      </button>
      <nav id="mobile-menu" aria-label="Menu" aria-hidden inert>
        {links.map((link) => (
          <SiteNavLink key={link.href} link={link} page={page} />
        ))}
      </nav>
    </div>
  );
}
