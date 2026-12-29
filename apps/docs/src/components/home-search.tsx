"use client";

import { Search } from "lucide-react";
import { useEffect } from "react";
import { useSearchContext } from "fumadocs-ui/contexts/search";

/** Opens the same search dialog as the sidebar and Ctrl K; here `/` does too. */
export function HomeSearch() {
  const { setOpenSearch } = useSearchContext();
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "/" || event.ctrlKey || event.metaKey || event.altKey)
        return;
      const target = event.target as Element | null;
      if (target?.closest?.("input, textarea, select, [contenteditable]"))
        return;
      event.preventDefault();
      setOpenSearch(true);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [setOpenSearch]);
  return (
    <button
      type="button"
      className="docs-home-search"
      aria-keyshortcuts="/"
      onClick={() => setOpenSearch(true)}
    >
      <Search aria-hidden="true" />
      Search the docs
      <kbd aria-hidden="true">/</kbd>
    </button>
  );
}
