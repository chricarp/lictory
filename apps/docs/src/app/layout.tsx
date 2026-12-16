import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { DocsLayout } from "fumadocs-ui/layouts/docs";
import { RootProvider } from "fumadocs-ui/provider/next";

import { ConsentProvider } from "@lictory/ui/consent/consent-provider";
import { websitesConsent } from "@lictory/ui/consent/shared-consent";

import "./styles.css";
import { NavCtaTracking } from "@lictory/docs/components/analytics";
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
      className={`${geistSans.variable} ${geistMono.variable} antialiased`}
    >
      <body className="flex min-h-screen flex-col">
        <ConsentProvider
          site="docs"
          privacyHref={`${site.website}/privacy`}
          sharedConsent={websitesConsent}
        >
          <RootProvider
            search={{ SearchDialog: SearchOnDemand, preload: false }}
          >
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
        </ConsentProvider>
      </body>
    </html>
  );
}
