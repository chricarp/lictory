import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import localFont from "next/font/local";
import { DocsLayout } from "fumadocs-ui/layouts/docs";
import { RootProvider } from "fumadocs-ui/provider/next";

import "./styles.css";
import { NavCtaTracking } from "@lictory/docs/components/analytics";
import { SiteConsent } from "@lictory/docs/components/consent/site-consent";
import { SearchOnDemand } from "@lictory/docs/components/search-on-demand";
import { sidebarComponents } from "@lictory/docs/components/sidebar";
import { baseOptions, LegalLinks } from "@lictory/docs/lib/layout.shared";
import { site } from "@lictory/docs/lib/site";
import { source } from "@lictory/docs/lib/source";
import { groupedTree } from "@lictory/docs/lib/sidebar-tree";

const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });
const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

const specialGothic = localFont({
  src: "../../../../packages/ui/src/fonts/special-gothic-latin-wght.woff2",
  weight: "400 700",
  variable: "--font-special-gothic",
});

export const metadata: Metadata = {
  metadataBase: new URL(site.url),
  applicationName: site.name,
  title: { default: site.name, template: `%s · ${site.name}` },
  description: site.description,
};

// Analytics as on the website (packages/ui/src/consent/consent-provider.tsx):
// PostHog through the first-party /relay, only when the build carries PostHog
// settings; without them nothing loads and no banner shows.
export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={`${geistSans.variable} ${geistMono.variable} ${specialGothic.variable} antialiased`}
    >
      <body className="flex min-h-screen flex-col">
        <a className="docs-skip" href="#nd-page">
          Skip to content
        </a>
        <SiteConsent site="docs" privacyHref={`${site.website}/privacy`} />
        <RootProvider search={{ SearchDialog: SearchOnDemand, preload: false }}>
          <DocsLayout
            tree={groupedTree(source.getPageTree())}
            {...baseOptions()}
            sidebar={{
              footer: <LegalLinks />,
              components: sidebarComponents,
            }}
          >
            {children}
          </DocsLayout>
        </RootProvider>
        <NavCtaTracking />
      </body>
    </html>
  );
}
