import { loader } from "fumadocs-core/source";
import { applyMdxPreset } from "fumadocs-mdx/config";
import { defineDocs } from "fumadocs-mdx/macro";

import { rehypeFigures } from "@lictory/docs/lib/mdx/rehype-figures";
import { rehypeTables } from "@lictory/docs/lib/mdx/rehype-tables";

// Compiled at build time from content/docs (MDX pages and meta.json order).
// Each page also keeps a Markdown copy (getText("processed")) for /<page>.md
// and llms-full.txt, where lib/markdown.ts writes each component below as
// plain Markdown.
const docs = defineDocs({
  dir: "content/docs",
  docs: {
    mdxOptions: applyMdxPreset({
      // Before code highlighting, which would take the Mermaid fences.
      rehypePlugins: (plugins) => [rehypeFigures, rehypeTables, ...plugins],
    }),
    postprocess: {
      includeProcessedMarkdown: {
        headingIds: false,
        mdxAsPlaceholder: [
          "Steps",
          "Step",
          "Tabs",
          "Tab",
          "Cards",
          "Card",
          "Callout",
          "Cli",
          "CliReference",
          "Scene",
          "Home",
        ],
      },
    },
  },
});

export const source = loader({
  baseUrl: "/",
  source: docs.toFumadocsSource(),
});
