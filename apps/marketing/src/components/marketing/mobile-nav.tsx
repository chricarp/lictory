import Link from "next/link";
import { ChevronRight, Menu, X } from "lucide-react";

// Server-rendered closed; behaviors/mobile-nav.ts opens and closes it.
export function MobileNav({
  links,
}: {
  links: readonly (readonly [string, string])[];
}) {
  return (
    <div className="mobile-nav" data-mobile-nav="">
      <button
        type="button"
        aria-label="Open navigation"
        aria-expanded={false}
        aria-controls="mobile-sections"
      >
        <Menu aria-hidden className="nav-menu-icon" />
        <X aria-hidden className="nav-close-icon" />
      </button>
      <nav
        id="mobile-sections"
        aria-label="Mobile sections"
        className="mobile-nav-panel"
        aria-hidden
        inert
      >
        {links.map(([label, href]) => (
          <Link key={href} href={href}>
            {label}
            <ChevronRight aria-hidden />
          </Link>
        ))}
      </nav>
    </div>
  );
}
