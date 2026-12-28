import type { Metadata, Viewport } from "next";

import { Landing } from "@lictory/marketing/components/landing/landing";
import { landingMetadata } from "@lictory/marketing/components/landing/metadata";
import { siteThemeColors } from "@lictory/marketing/lib/site";

export const metadata: Metadata = landingMetadata;
export const viewport: Viewport = { themeColor: siteThemeColors.home };

export default function HomePage() {
  return <Landing />;
}
