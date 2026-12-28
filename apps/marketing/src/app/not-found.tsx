import type { Metadata } from "next";
import Link from "next/link";

import { Scene } from "@lictory/ui/scenes/scene";
import { MarketingFooter } from "@lictory/marketing/components/marketing/chrome";
import { MarketingHeader } from "@lictory/marketing/components/marketing/header";

export const metadata: Metadata = { title: "Page not found" };

export default function NotFound() {
  return (
    <>
      <MarketingHeader page="not_found" />
      <main id="main-content" className="site-width site-lost">
        <div>
          <h1 className="site-display">This page does not exist</h1>
          <Link href="/" className="btn" data-size="lg">
            Go home
          </Link>
        </div>
        <Scene name="lost" />
      </main>
      <MarketingFooter />
    </>
  );
}
