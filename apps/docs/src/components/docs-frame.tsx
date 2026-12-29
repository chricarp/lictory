import type { ReactNode } from "react";
import { DocsLayout } from "fumadocs-ui/layouts/docs";

import { LegalLinks } from "@lictory/docs/components/legal-links";
import { sidebarComponents } from "@lictory/docs/components/sidebar";
import { Wordmark } from "@lictory/docs/components/wordmark";
import { groupedTree } from "@lictory/docs/lib/sidebar-tree";
import { site } from "@lictory/docs/lib/site";
import { source } from "@lictory/docs/lib/source";

/** An article's surroundings: the sidebar, or its drawer on a phone. */
export function DocsFrame({ children }: { children: ReactNode }) {
  return (
    <DocsLayout
      tree={groupedTree(source.getPageTree())}
      nav={{ title: <Wordmark /> }}
      githubUrl={site.repository}
      sidebar={{ footer: <LegalLinks />, components: sidebarComponents }}
    >
      {children}
    </DocsLayout>
  );
}
