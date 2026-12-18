"use client";

import { usePathname } from "next/navigation";
import { useEffect } from "react";

import { enhancePage } from "@lictory/marketing/behaviors/page";

/**
 * Runs the page's behaviors (behaviors/page.ts) once the page has hydrated.
 * Each page's header renders it, so it mounts with the page as the client
 * header did. From the root layout, a click right after hydration navigated
 * before the head's metadata was React's, and the previous page's canonical
 * link and Open Graph tags stayed behind.
 */
export function SiteBehaviors() {
  const pathname = usePathname();
  useEffect(() => enhancePage(document, pathname), [pathname]);
  return null;
}
