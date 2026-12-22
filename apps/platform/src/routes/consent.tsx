import {
  Suspense,
  use,
  type ButtonHTMLAttributes,
  type ReactNode,
} from "react";
import { analyticsConfigured } from "@lictory/core/lib/analytics/client";
import { isWorkspacePath } from "@lictory/core/lib/paths";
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
    // Destructured where it loads, so the bundle keeps this one function and
    // not the module's whole event table.
    import("@lictory/core/lib/analytics/events").then(
      ({ setWorkspacePathMatcher }) => setWorkspacePathMatcher,
    ),
  ]).then(([provider, ui, setWorkspacePathMatcher]) => {
    // Analytics without consent never records which organization, project
    // or item a path names; on this host almost every path does. Only the
    // consent code sends browser events, so the rule is set before it runs.
    setWorkspacePathMatcher(isWorkspacePath);
    return (consent = { ...provider, ...ui });
  });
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
