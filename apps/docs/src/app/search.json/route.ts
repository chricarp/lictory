import { createFromSource } from "fumadocs-core/search/server";

import { source } from "@lictory/docs/lib/source";

// Exported at build time as /search.json, the index the search dialog loads.
// Results are ranked by relevance and never sorted by a property, so the
// index leaves out the sort tables (about a third of its size).
export const dynamic = "force-static";
export const { staticGET: GET } = createFromSource(source, {
  language: "english",
  sort: { enabled: false },
});
