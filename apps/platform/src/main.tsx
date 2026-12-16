import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { RouterProvider } from "@tanstack/react-router";
import "@ui-sdk/core/web.css";
import "@lictory/platform/app.css";
import { configureAnalytics } from "@lictory/core/lib/analytics/client";
import { setWorkspacePathMatcher } from "@lictory/core/lib/analytics/events";
import { isWorkspacePath } from "@lictory/core/lib/paths";
import { publicConfig } from "@lictory/platform/lib/public-config";
import { router } from "@lictory/platform/router";

// Browser analytics follow this installation's runtime configuration; without
// it PostHog never loads.
configureAnalytics(publicConfig.analytics);

// Analytics without consent never records which organization, project or
// item a path names; on this host almost every path does.
setWorkspacePathMatcher(isWorkspacePath);

// The document handler injects a generic title for link previews; pages set
// their own once rendered.
for (const title of document.head.querySelectorAll("title")) title.remove();

// Every layout and page is its own chunk, which the router would request
// only after the session check. The first page's chunks start now, beside
// it. A failed one reloads the page like any chunk (lib/load-recovery).
const [firstRoutes] = router.getMatchedRoutes(window.location.pathname);
for (const route of firstRoutes)
  Promise.resolve(router.loadRouteChunk(route)).catch(() => undefined);

const root = document.getElementById("root");
if (!root) throw new Error("The page is missing its root element.");
createRoot(root).render(
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>,
);
