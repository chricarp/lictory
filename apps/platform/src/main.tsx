import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { RouterProvider } from "@tanstack/react-router";
import "@ui-sdk/core/web.css";
import "@lictory/platform/app.css";
import { configureAnalytics } from "@lictory/core/lib/analytics/client";
import { publicConfig } from "@lictory/platform/lib/public-config";
import { deviceLocale, showLocale } from "@lictory/platform/lib/locale";
import { router } from "@lictory/platform/router";

// Browser analytics follow this installation's runtime configuration; without
// it PostHog never loads.
configureAnalytics(publicConfig.analytics);

// The document handler injects a generic title for link previews; pages set
// their own once rendered.
for (const title of document.head.querySelectorAll("title")) title.remove();

// Every layout and page is its own chunk, which the router would request
// only after the session check. The first page's chunks start now, beside
// it. A failed one reloads the page like any chunk (lib/load-recovery).
const [firstRoutes] = router.getMatchedRoutes(window.location.pathname);
for (const route of firstRoutes)
  Promise.resolve(router.loadRouteChunk(route)).catch(() => undefined);

// Without its root the page shows that it didn't load: one of the document's
// stylesheets kept failing (lib/load-recovery), and the app would render
// half-styled.
const root = document.getElementById("root");
// Text is written in the reader's language from the first render on.
const locale = deviceLocale();
if (locale !== "en") await showLocale(locale);
if (root)
  createRoot(root).render(
    <StrictMode>
      <RouterProvider router={router} />
    </StrictMode>,
  );
