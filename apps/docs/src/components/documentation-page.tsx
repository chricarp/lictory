"use client";

import { ArrowLeft, ArrowRight } from "lucide-react";
import Link from "fumadocs-core/link";
import { usePathname } from "fumadocs-core/framework";
import { TOCItem, useActiveAnchor } from "fumadocs-core/toc";
import { TOCScrollArea, useTOCItems } from "fumadocs-ui/components/toc";
import { DocsPage, type DocsPageProps } from "fumadocs-ui/layouts/docs/page";
import {
  TOCPopover,
  TOCProvider,
  type TOCPopoverProps,
} from "fumadocs-ui/layouts/docs/page/slots/toc";
import { useFooterItems } from "fumadocs-ui/utils/use-footer-items";

import { Breadcrumb, isPage } from "@lictory/docs/components/sidebar";

function PageContents() {
  const items = useTOCItems();
  const active = useActiveAnchor();
  if (!items.length) return <div id="nd-toc-placeholder" />;
  return (
    <nav id="nd-toc" className="docs-toc" aria-labelledby="toc-title">
      <h2 id="toc-title">On this page</h2>
      <TOCScrollArea>
        <ul>
          {items.map((item) => (
            <li key={item.url} data-depth={Math.min(item.depth, 3)}>
              <TOCItem
                href={item.url}
                aria-current={
                  item.url === `#${active}` ? "location" : undefined
                }
              >
                {item.title}
              </TOCItem>
            </li>
          ))}
        </ul>
      </TOCScrollArea>
    </nav>
  );
}

/** The pages before and after this one, in the sidebar's order. */
function PageTurn() {
  const pages = useFooterItems();
  const pathname = usePathname();
  const index = pages.findIndex((page) => isPage(page.url, pathname));
  const previous = pages[index - 1];
  const next = index === -1 ? undefined : pages[index + 1];
  if (!previous && !next) return null;
  return (
    <nav className="docs-turn" aria-label="Previous and next page">
      {previous && (
        <Link href={previous.url} rel="prev">
          <ArrowLeft aria-hidden="true" />
          <span className="sr-only">Previous: </span>
          {previous.name}
        </Link>
      )}
      {next && (
        <Link href={next.url} rel="next">
          <span className="sr-only">Next: </span>
          {next.name}
          <ArrowRight aria-hidden="true" />
        </Link>
      )}
    </nav>
  );
}

/** On a narrow screen. Outside a landmark its <header> is a second banner. */
function PageContentsMenu(props: TOCPopoverProps) {
  return (
    <nav className="contents" aria-label="Page contents">
      <TOCPopover {...props} />
    </nav>
  );
}

const slots = {
  toc: { provider: TOCProvider, main: PageContents, popover: PageContentsMenu },
  breadcrumb: Breadcrumb,
  footer: PageTurn,
};

export function DocumentationPage(props: DocsPageProps) {
  return (
    <DocsPage
      {...props}
      className="docs-page"
      tableOfContent={{ single: true }}
      slots={slots}
    />
  );
}
