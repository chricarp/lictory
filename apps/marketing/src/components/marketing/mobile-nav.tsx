import { X } from "lucide-react";
import Link from "next/link";

import { Dots } from "@lictory/ui/dots/dots";
import mark from "@lictory/ui/dots/mark-phone.webp";
import palm from "@lictory/ui/dots/palm-white-phone.webp";
import { Logo } from "@lictory/ui/logo";
import {
  GetStartedCta,
  RepositoryCta,
} from "@lictory/marketing/components/marketing/get-started-cta";
import {
  SiteNavLink,
  type NavLink,
} from "@lictory/marketing/components/marketing/nav-link";
import {
  compareIndexPath,
  comparisonPath,
  comparisons,
} from "@lictory/marketing/content/comparisons";
import type { CtaPageType } from "@lictory/marketing/lib/cta-analytics";

export function MobileNav({
  links,
  page,
}: {
  links: readonly NavLink[];
  page: CtaPageType;
}) {
  return (
    <dialog
      id="mobile-menu"
      className="mobile-menu"
      data-field="blue"
      aria-label="Menu"
    >
      <div className="menu-content">
        <div className="menu-top">
          <Logo className="site-logo" />
          <button type="button" aria-label="Close navigation">
            <X aria-hidden />
          </button>
        </div>
        <nav aria-label="Menu">
          {links.map((link) => (
            <SiteNavLink
              key={link.href}
              link={link}
              page={page}
              className="site-display"
            />
          ))}
        </nav>
        <div className="menu-art">
          <div className="menu-hand">
            <Dots art={palm} />
            <Dots art={mark} />
          </div>
        </div>
        <div className="menu-end">
          <div className="site-actions">
            <GetStartedCta page={page} placement="header" />
            <RepositoryCta page={page} placement="header" />
          </div>
          <ul>
            {comparisons.map((comparison) => (
              <li key={comparison.slug}>
                <Link href={comparisonPath(comparison)}>
                  vs {comparison.competitor}
                </Link>
              </li>
            ))}
            <li>
              <Link href={compareIndexPath}>All comparisons</Link>
            </li>
          </ul>
        </div>
      </div>
    </dialog>
  );
}
