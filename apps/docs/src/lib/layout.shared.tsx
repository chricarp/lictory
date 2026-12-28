import type { BaseLayoutProps } from "fumadocs-ui/layouts/shared";
import { PrivacyPreferencesButton } from "@lictory/docs/components/consent/site-consent";

import { Wordmark } from "@lictory/docs/components/wordmark";
import { site } from "@lictory/docs/lib/site";

export function baseOptions(): BaseLayoutProps {
  return {
    nav: { title: <Wordmark /> },
    githubUrl: site.repository,
  };
}

// The websites' own notices (lictory.com operator), not an installation's.
export function LegalLinks() {
  return (
    <p className="docs-legal">
      <a href={site.website}>lictory.com</a>
      <a href={`${site.website}/privacy`}>Privacy</a>
      <a href={`${site.website}/terms-of-service`}>Terms</a>
      {/* Hidden unless the build carries analytics settings. */}
      <PrivacyPreferencesButton>Privacy preferences</PrivacyPreferencesButton>
    </p>
  );
}
