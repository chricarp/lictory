import Link from "next/link";
import { Children, type ReactNode } from "react";

import { Logo } from "@lictory/ui/logo";
import { CobaltHeader } from "@lictory/marketing/components/marketing/header";
import { PrivacyPreferencesButton } from "@lictory/marketing/components/consent/site-consent";
import {
  compareIndexPath,
  comparisonPath,
  comparisons,
} from "@lictory/marketing/content/comparisons";
import { roundups } from "@lictory/marketing/content/roundups";
import type { CtaPageType } from "@lictory/marketing/lib/cta-analytics";
import {
  docsUrl,
  downloadLabel,
  downloadPath,
  repositoryLabel,
  repositoryUrl,
} from "@lictory/marketing/lib/get-started";

function Column({
  title,
  wide = false,
  children,
}: {
  title: ReactNode;
  /** Long names: the whole width on a phone. */
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <div className={wide ? "site-footer-wide" : undefined}>
      <p>{title}</p>
      <ul>
        {Children.map(children, (link) => (
          <li>{link}</li>
        ))}
      </ul>
    </div>
  );
}

/** A cobalt footer continues the last field, including its header. */
export function MarketingFooter({ cobaltPage }: { cobaltPage?: CtaPageType }) {
  return (
    <footer className="site-footer" data-field={cobaltPage && "blue"}>
      <div className="site-width">
        <nav id="site-links" aria-label="Footer" className="site-footer-links">
          <Logo className="site-logo site-footer-wide" />
          <Column title="Lictory">
            <Link href="/#product">Product</Link>
            <a href={docsUrl}>Docs</a>
            <Link href="/guides">Guides</Link>
            <Link href={downloadPath}>{downloadLabel}</Link>
            <Link href="/agents">Set up with your agent</Link>
            <a href={repositoryUrl}>{repositoryLabel}</a>
            {/* Free and MIT-licensed: help is the community's, and security
                reports go to the private advisory channel. */}
            <a href={`${repositoryUrl}/blob/main/SUPPORT.md`}>Get help</a>
            <a href={`${repositoryUrl}/security/policy`}>
              Report a vulnerability
            </a>
          </Column>
          <Column title="Compare">
            {comparisons.map((comparison) => (
              <Link key={comparison.slug} href={comparisonPath(comparison)}>
                <span className="sr-only">Lictory vs </span>
                {comparison.competitor}
              </Link>
            ))}
            <Link href={compareIndexPath}>All comparisons</Link>
          </Column>
          <Column title="Choose a tool" wide>
            {roundups.map((roundup) => (
              <Link key={roundup.path} href={roundup.path}>
                {roundup.headline}
              </Link>
            ))}
          </Column>
        </nav>
        <div className="site-footer-end">
          <p>© {new Date().getFullYear()} Christian Carpinelli</p>
          <nav aria-label="Legal">
            <ul>
              <li>
                <Link href="/privacy">Privacy Notice</Link>
              </li>
              <li>
                <Link href="/terms-of-service">Terms of Use</Link>
              </li>
              <li>
                <PrivacyPreferencesButton>
                  Privacy preferences
                </PrivacyPreferencesButton>
              </li>
            </ul>
          </nav>
        </div>
      </div>
      {cobaltPage && <CobaltHeader page={cobaltPage} />}
    </footer>
  );
}
