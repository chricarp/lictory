"use client";

import { useEffect, useRef } from "react";

import { ConsentProvider } from "@lictory/ui/consent/consent-provider";
import { PrivacyPreferencesButton } from "@lictory/ui/consent/consent-ui";
import { websitesConsent } from "@lictory/ui/consent/shared-consent";
import { onPrivacyPreferencesRequest } from "@lictory/marketing/components/consent/preferences";

/** Opens the dialog for the page's "Privacy preferences" buttons. */
function PreferencesBridge() {
  const holder = useRef<HTMLSpanElement>(null);
  useEffect(
    () =>
      onPrivacyPreferencesRequest(() =>
        holder.current?.querySelector("button")?.click(),
      ),
    [],
  );
  return (
    <span ref={holder} hidden>
      <PrivacyPreferencesButton tabIndex={-1} />
    </span>
  );
}

export default function ConsentManager({
  privacyHref,
  site,
}: {
  privacyHref?: string;
  site: "marketing" | "docs";
}) {
  return (
    <ConsentProvider
      privacyHref={privacyHref}
      site={site}
      sharedConsent={websitesConsent}
    >
      <PreferencesBridge />
    </ConsentProvider>
  );
}
