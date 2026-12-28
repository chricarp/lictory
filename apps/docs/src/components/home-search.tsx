"use client";

import { Search } from "lucide-react";
import { useSearchContext } from "fumadocs-ui/contexts/search";

/** Opens the same search dialog as the sidebar. */
export function HomeSearch() {
  const { setOpenSearch } = useSearchContext();
  return (
    <button
      type="button"
      className="docs-home-search"
      onClick={() => setOpenSearch(true)}
    >
      <Search aria-hidden="true" />
      Search the docs
    </button>
  );
}
