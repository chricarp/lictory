import Link from "next/link";
import type { ReactNode } from "react";

import { PrivacyPreferencesButton } from "@lictory/marketing/components/consent/site-consent";
import {
  compareIndexPath,
  comparisonPath,
  comparisons,
} from "@lictory/marketing/content/comparisons";
import { roundups } from "@lictory/marketing/content/roundups";
import {
  docsUrl,
  downloadLabel,
  downloadPath,
  repositoryLabel,
  repositoryUrl,
} from "@lictory/marketing/lib/get-started";

function Column({
  title,
  children,
}: {
  title: ReactNode;
  children: ReactNode;
}) {
  return (
    <div>
      <p>{title}</p>
      {children}
    </div>
  );
}

/** The footer of every page; the home page ends on its orange field. */
export function MarketingFooter({ field }: { field?: "orange" }) {
  return (
    <footer className="site-footer" data-field={field}>
      <div className="site-width">
        <nav aria-label="Footer">
          <Column title="Lictory">
            <a href={docsUrl}>Docs</a>
            <Link href="/guides">Guides</Link>
            <Link href={downloadPath}>{downloadLabel}</Link>
            <a href={repositoryUrl}>{repositoryLabel}</a>
          </Column>
          {/* Free and MIT-licensed: help is the community's, and security
              reports go to the private advisory channel. */}
          <Column title="Help">
            <a href={`${repositoryUrl}/blob/main/SUPPORT.md`}>Get help</a>
            <a href={`${repositoryUrl}/security/policy`}>
              Report a vulnerability
            </a>
            <Link href="/agents">Set up with your agent</Link>
          </Column>
          <Column title={<Link href={compareIndexPath}>Compare</Link>}>
            {comparisons.map((comparison) => (
              <Link key={comparison.slug} href={comparisonPath(comparison)}>
                <span className="sr-only">Lictory vs </span>
                {comparison.competitor}
              </Link>
            ))}
          </Column>
          <Column title="Choose a tool">
            {roundups.map((roundup) => (
              <Link key={roundup.path} href={roundup.path}>
                {roundup.headline}
              </Link>
            ))}
          </Column>
          <Column title="Legal">
            <Link href="/privacy">Privacy Notice</Link>
            <Link href="/terms-of-service">Terms of Use</Link>
            <PrivacyPreferencesButton>
              Privacy preferences
            </PrivacyPreferencesButton>
          </Column>
        </nav>
        <p>© {new Date().getFullYear()} Christian Carpinelli</p>
      </div>
    </footer>
  );
}
