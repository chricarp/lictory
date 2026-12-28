import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import localFont from "next/font/local";

import "./styles.css";
import { SiteConsent } from "@lictory/marketing/components/consent/site-consent";
import {
  siteDescription,
  siteName,
  siteThemeColors,
  siteUrl,
} from "@lictory/marketing/lib/site";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
  // Only commands and code samples: not worth delaying the page for.
  preload: false,
});

/** Headings (packages/ui/src/sites.css). */
const specialGothic = localFont({
  src: "../../../../packages/ui/src/fonts/special-gothic-latin-wght.woff2",
  weight: "400 700",
  variable: "--font-special-gothic",
  adjustFontFallback: "Arial",
});

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  applicationName: siteName,
  title: {
    default: siteName,
    template: `%s · ${siteName}`,
  },
  description: siteDescription,
  creator: siteName,
  publisher: siteName,
  category: "technology",
  formatDetection: { email: false, address: false, telephone: false },
  // No site-wide robots policy: each indexable page declares its own (see
  // publicPageMetadata), so the not-found page carries only Next.js's noindex
  // instead of a contradictory "index, follow" next to it.
};

export const viewport: Viewport = { themeColor: siteThemeColors.page };

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} ${specialGothic.variable}`}
    >
      <body>
        <SiteConsent privacyHref="/privacy" site="marketing" />
        {children}
      </body>
    </html>
  );
}
