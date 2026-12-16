import {
  Suspense,
  use,
  type ButtonHTMLAttributes,
  type ReactNode,
} from "react";
import { analyticsConfigured } from "@lictory/core/lib/analytics/client";
import type * as ProviderModule from "@lictory/ui/consent/consent-provider";
import type * as UiModule from "@lictory/ui/consent/consent-ui";

// Consent (c15t) exists only for installations with analytics settings: the
// components in @lictory/ui/consent render nothing without them. Its code
// loads only there, and the app renders once it has (the root waits for it),
// so the preferences buttons never appear late.
type Consent = typeof ProviderModule & typeof UiModule;
let consent: Consent | undefined;
let consentLoad: Promise<Consent> | undefined;
// Analytics are configured when main.tsx starts, after modules load.
function loadConsent() {
  consentLoad ??= Promise.all([
    import("@lictory/ui/consent/consent-provider"),
    import("@lictory/ui/consent/consent-ui"),
  ]).then(([provider, ui]) => (consent = { ...provider, ...ui }));
  return consentLoad;
}

function WithConsent({
  children,
  privacyHref,
}: {
  children: ReactNode;
  privacyHref?: string;
}) {
  const { ConsentProvider } = use(loadConsent());
  return (
    <ConsentProvider privacyHref={privacyHref}>{children}</ConsentProvider>
  );
}

/** `ConsentProvider` from @lictory/ui/consent/consent-provider. */
export function ConsentRoot({
  children,
  privacyHref,
  fallback,
}: {
  children: ReactNode;
  privacyHref?: string;
  // Shown while the consent code loads.
  fallback: ReactNode;
}) {
  if (!analyticsConfigured()) return children;
  return (
    <Suspense fallback={fallback}>
      <WithConsent privacyHref={privacyHref}>{children}</WithConsent>
    </Suspense>
  );
}

/** `PrivacyPreferencesButton` from @lictory/ui/consent/consent-ui. */
export function PrivacyPreferencesButton(
  props: ButtonHTMLAttributes<HTMLButtonElement>,
) {
  if (!consent) return null;
  const { PrivacyPreferencesButton: Button } = consent;
  return <Button {...props} />;
}
