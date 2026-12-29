"use client";

import {
  SearchDialog,
  SearchDialogClose,
  SearchDialogContent,
  SearchDialogHeader,
  SearchDialogIcon,
  SearchDialogInput,
  SearchDialogList,
  SearchDialogOverlay,
  type SharedProps,
} from "fumadocs-ui/components/dialog/search";
import { useStaticSearch } from "fumadocs-core/search/client";
import { useEffect, useMemo } from "react";

import { track } from "@lictory/core/lib/analytics/client";
import { guidesFirst } from "@lictory/docs/lib/search-order";

// The site is a static export: the browser downloads the prebuilt index once
// (src/app/search.json) and searches it locally. No search request leaves it,
// and analytics record only that search was used and which page was chosen,
// never the query.
export default function StaticSearchDialog(props: SharedProps) {
  const search = useStaticSearch({
    from: "/search.json",
    // Enough pages to order by: a word like "agent" is on most of them.
    search: {
      limit: 300,
      groupBy: { properties: ["page_id"], maxResult: 4 },
    },
  });
  const { data } = search;
  const ordered = useMemo(
    () =>
      data && {
        ...data,
        items: guidesFirst(data.items, data.query).slice(0, 60),
      },
    [data],
  );
  useEffect(() => {
    if (props.open) track("docs_search_opened");
  }, [props.open]);
  return (
    <SearchDialog
      {...search}
      data={ordered}
      {...props}
      onSelect={(item) => {
        if ("url" in item)
          track("docs_search_result_selected", {
            path: new URL(item.url, location.origin).pathname,
          });
      }}
    >
      <SearchDialogOverlay />
      <SearchDialogContent>
        <SearchDialogHeader>
          <SearchDialogIcon />
          <SearchDialogInput />
          <SearchDialogClose
            aria-label="Close search"
            className="docs-search-close"
          >
            Close
          </SearchDialogClose>
        </SearchDialogHeader>
        <SearchDialogList />
      </SearchDialogContent>
    </SearchDialog>
  );
}
