"use client";

import {
  useEffect,
  useState,
  type ButtonHTMLAttributes,
  type ComponentType,
} from "react";

import { analyticsConfigured } from "@lictory/core/lib/analytics/client";
import { requestPrivacyPreferences } from "@lictory/marketing/components/consent/preferences";

type SiteConsentProps = {
  privacyHref?: string;
  site: "marketing" | "docs";
};

/**
 * The shared consent manager (packages/ui/src/consent) with its banner,
 * dialog and PostHog loader, as a chunk of its own that the browser loads
 * once the page has hydrated: nothing of it is in the page's HTML (its
 * banner and dialog only ever render in the browser), and builds without
 * analytics settings never load it. Rendered before the page, as the
 * provider did, so the banner comes first in the tab order.
 *
 * Loaded from an effect, not with lazy(): a component suspending in the
 * root layout right after hydration held back the hydration of the page's
 * metadata, and a link followed in that moment left the previous page's
 * canonical link and Open Graph tags in the head.
 */
export function SiteConsent(props: SiteConsentProps) {
  const [ConsentManager, setConsentManager] =
    useState<ComponentType<SiteConsentProps>>();
  useEffect(() => {
    if (!analyticsConfigured()) return;
    let current = true;
    void import("@lictory/marketing/components/consent/consent-manager").then(
      (module) => {
        if (current) setConsentManager(() => module.default);
      },
    );
    return () => {
      current = false;
    };
  }, []);
  return ConsentManager ? <ConsentManager {...props} /> : null;
}

/**
 * Reopens the consent dialog, like the shared PrivacyPreferencesButton, with
 * the same markup, without loading the consent manager with the page.
 */
export function PrivacyPreferencesButton({
  onClick,
  type = "button",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement>) {
  if (!analyticsConfigured()) return null;
  return (
    <button
      data-privacy-preferences=""
      type={type}
      onClick={(event) => {
        onClick?.(event);
        requestPrivacyPreferences();
      }}
      {...props}
    />
  );
}
