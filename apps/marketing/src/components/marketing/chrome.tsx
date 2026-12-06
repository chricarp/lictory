import Link from "next/link";

import { PrivacyPreferencesButton } from "@lictory/ui/consent/consent-ui";
import { Logo } from "@lictory/ui/logo";
import {
  comparisonPath,
  comparisons,
} from "@lictory/marketing/content/comparisons";
import { roundups } from "@lictory/marketing/content/roundups";
import {
  docsUrl,
  downloadPath,
  repositoryUrl,
} from "@lictory/marketing/lib/get-started";
import { cn } from "@lictory/core/lib/utils";

// Shared footer for the landing page, guides, comparisons and roundups.

const footerLinkClass = "hover:text-foreground";

/** Site footer; section links point home when it appears on an article. */
export function MarketingFooter({ sections = "" }: { sections?: string }) {
  return (
    <footer className="marketing-footer border-t border-border py-12">
      <div className="site-width flex flex-col gap-8 text-sm text-muted-foreground sm:flex-row sm:items-start">
        <Logo className="text-foreground [&>span]:h-6" />
        <nav aria-label="Footer" className="flex flex-wrap gap-x-12 gap-y-6">
          <div className="flex flex-col gap-2">
            <Link href={`${sections}#modules`} className={footerLinkClass}>
              Product
            </Link>
            <Link href={`${sections}#how-it-works`} className={footerLinkClass}>
              How it works
            </Link>
            <Link
              href={`${sections}#agents-at-work`}
              className={footerLinkClass}
            >
              Agents at work
            </Link>
            <Link href={`${sections}#factory`} className={footerLinkClass}>
              Factory
            </Link>
            <Link href={`${sections}#agents`} className={footerLinkClass}>
              Trust
            </Link>
            <Link href={`${sections}#spaces`} className={footerLinkClass}>
              Spaces
            </Link>
            <Link href={`${sections}#open-source`} className={footerLinkClass}>
              Open source
            </Link>
            <Link href={`${sections}#faq`} className={footerLinkClass}>
              FAQ
            </Link>
          </div>
          <div className="flex flex-col gap-2">
            {comparisons.map((comparison) => (
              <Link
                key={comparison.slug}
                href={comparisonPath(comparison)}
                className={footerLinkClass}
              >
                Lictory vs {comparison.competitor}
              </Link>
            ))}
          </div>
          <div className="flex flex-col gap-2">
            {roundups.map((roundup) => (
              <Link
                key={roundup.path}
                href={roundup.path}
                className={footerLinkClass}
              >
                {roundup.headline}
              </Link>
            ))}
            <Link href="/guides" className={footerLinkClass}>
              Guides
            </Link>
          </div>
          <div className="flex flex-col gap-2">
            <Link href={downloadPath} className={footerLinkClass}>
              Download
            </Link>
            <a href={docsUrl} className={footerLinkClass}>
              Documentation
            </a>
            <a href={repositoryUrl} className={footerLinkClass}>
              Source code
            </a>
            {/* Free, MIT-licensed and self-hosted: help is the community's
                and security reports go to the private advisory channel. */}
            <a
              href={`${repositoryUrl}/blob/main/SUPPORT.md`}
              className={footerLinkClass}
            >
              Get help
            </a>
            <a
              href={`${repositoryUrl}/security/policy`}
              className={footerLinkClass}
            >
              Report a vulnerability
            </a>
          </div>
          <div className="flex flex-col gap-2">
            <Link href="/privacy" className={footerLinkClass}>
              Privacy Notice
            </Link>
            <Link href="/terms-of-service" className={footerLinkClass}>
              Terms of Use
            </Link>
            <PrivacyPreferencesButton
              className={cn(footerLinkClass, "text-left")}
            >
              Privacy preferences
            </PrivacyPreferencesButton>
          </div>
        </nav>
        <p className="sm:ml-auto">
          © {new Date().getFullYear()} Christian Carpinelli
        </p>
      </div>
    </footer>
  );
}
