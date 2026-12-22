"use client";

import { lazy } from "react";

// The search dialog and its engine load when someone opens search (Ctrl/⌘ K
// or the search button), not with every page. The index (/search.json)
// downloads at the first query, as before.
export const SearchOnDemand = lazy(
  () => import("@lictory/docs/components/search"),
);
