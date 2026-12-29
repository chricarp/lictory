import type { Metadata } from "next";
import Link from "next/link";

import { Dots } from "@lictory/ui/dots/dots";
import offer from "@lictory/ui/dots/offer.webp";
import offerPhone from "@lictory/ui/dots/offer-phone.webp";
import { MarketingFooter } from "@lictory/marketing/components/marketing/chrome";
import { MarketingHeader } from "@lictory/marketing/components/marketing/header";

export const metadata: Metadata = { title: "Page not found" };

export default function NotFound() {
  return (
    <>
      <MarketingHeader page="not_found" />
      <main id="main-content" className="site-main">
        <div className="site-width site-lost">
          <div>
            <h1 className="site-display">This page does not exist</h1>
            <Link href="/" className="btn" data-size="lg">
              Go home
            </Link>
          </div>
          <Dots art={offer} phone={offerPhone} first />
        </div>
      </main>
      <MarketingFooter />
    </>
  );
}
