import { analyticsConfigured } from "@lictory/core/lib/analytics/client";
import { enhancePage } from "@lictory/marketing/behaviors/page";
import { requestPrivacyPreferences } from "@lictory/marketing/components/consent/preferences";

// The script of the website's pages that are published without the React
// runtime (scripts/static-pages.ts): their markup is the server's, and this
// adds what React added there. The page's behaviors, "Privacy preferences"
// buttons, and the consent manager (its banner, dialog and PostHog loader)
// once the page has loaded, as on the other pages.

enhancePage(document, location.pathname);

document.addEventListener("click", (event) => {
  if ((event.target as Element | null)?.closest?.("[data-privacy-preferences]"))
    requestPrivacyPreferences();
});

if (analyticsConfigured()) void import("./consent");
