import type { Metadata } from "next";
import Link from "next/link";
import {
  DocsBody,
  DocsDescription,
  DocsPage,
  DocsTitle,
} from "fumadocs-ui/layouts/docs/page";

import { DocsFrame } from "@lictory/docs/components/docs-frame";
import { Art } from "@lictory/docs/components/figures";
import { starts } from "@lictory/docs/lib/home";

export const metadata: Metadata = { title: "Page not found" };

// Inside DocsPage like every other page: the docs layout is a grid, and
// only DocsPage takes the content column (a bare <main> landed in the
// sidebar's column, squeezed to a sliver on phones).
export default function NotFound() {
  return (
    <DocsFrame>
      <DocsPage toc={[]} className="docs-page" footer={{ enabled: false }}>
        <header className="docs-header">
          <DocsTitle className="docs-title">This page does not exist</DocsTitle>
          <DocsDescription className="docs-lede">
            It may have moved. Search (Ctrl K) or start here.
          </DocsDescription>
        </header>
        <DocsBody className="docs-body">
          <Art name="search" />
          <ul>
            <li>
              <Link href="/">All pages</Link>
            </li>
            {starts.map(({ title, href }) => (
              <li key={href}>
                <Link href={href}>{title}</Link>
              </li>
            ))}
          </ul>
        </DocsBody>
      </DocsPage>
    </DocsFrame>
  );
}
