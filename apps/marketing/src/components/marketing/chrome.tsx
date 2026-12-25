import Link from "next/link";

import { PrivacyPreferencesButton } from "@lictory/marketing/components/consent/site-consent";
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
  shiftPath,
} from "@lictory/marketing/lib/get-started";
import { shift } from "@lictory/ui/shift";
import { cn } from "@lictory/core/lib/utils";

// Shared footer for the landing page, guides, comparisons and roundups.

const footerLinkClass = "hover:text-foreground";

/** The landing page's sections, in reading order. */
const homeSections = [
  ["Why one system", "compare"],
  ["Product", "product"],
  ["How it works", "how-it-works"],
  ["Agents", "agents"],
  ["Specifications", "specifications"],
  ["Spaces", "spaces"],
  ["Trust", "trust"],
  ["Self-hosted", "self-hosted"],
  ["FAQ", "faq"],
] as const;

/** Site footer; section links point home when it appears on an article. */
export function MarketingFooter({ sections = "" }: { sections?: string }) {
  return (
    <footer className="marketing-footer border-t border-border py-12">
      <div className="site-width flex flex-col gap-8 text-sm text-muted-foreground sm:flex-row sm:items-start">
        <Logo className="text-foreground [&>span]:h-6" />
        <nav
          aria-label="Footer"
          className="grid grid-cols-2 gap-x-10 gap-y-8 md:grid-cols-3 xl:grid-cols-5"
        >
          <div className="flex flex-col gap-2">
            {homeSections.map(([label, id]) => (
              <Link
                key={id}
                href={`${sections}#${id}`}
                className={footerLinkClass}
              >
                {label}
              </Link>
            ))}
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
              Download Lictory
            </Link>
            <Link href={shiftPath} className={footerLinkClass}>
              {shift.name}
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
