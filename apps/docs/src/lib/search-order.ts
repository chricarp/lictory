type Result = { type: string; content?: unknown; url?: unknown };

// Found words arrive between <mark> tags.
const plain = (content: unknown) =>
  typeof content === "string" ? content.replace(/<\/?mark>/g, "") : "";
const letters = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, "");
/** Words without their ending: "approval" and "approve" are one word here. */
const words = (text: string) =>
  (text.toLowerCase().match(/[a-z0-9]+/g) ?? []).map((word) =>
    word.replace(/(?<=\w{4})(als?|ed|es?|ing|s)$/, ""),
  );

/** Words a question has around its subject: "how to install". */
const filler =
  /^(an?|and|can|do|does|for|how|i|in|is|my|of|on|our|the|to|we|what|where|with)$/;

/** Whether one of the results under a page is the tool of this name. */
const hasTool = (page: Result[], name: string) =>
  /^[a-z]+[A-Z]\w*$/.test(name) &&
  page.some(({ content }) => letters(plain(content)) === letters(name));

/** Where a page belongs: lower comes first. */
function rank(page: Result[], query: string) {
  const title = plain(page[0]!.content);
  const url = page[0]!.url;
  const path = typeof url === "string" ? url : "";
  if (hasTool(page, query.trim())) return 0;
  // A tool's page repeats every word of its schema.
  if (path.startsWith("/reference/mcp/")) return 5;
  if (letters(title).startsWith(letters(query))) return 1;
  // The address counts too: /factory is "Give an agent a task".
  const own = words(`${title} ${path}`);
  const asked = words(query).filter((word) => !filler.test(word));
  if (
    asked.length &&
    asked.every((word) => own.some((part) => part.startsWith(word)))
  )
    return 2;
  return /^\/(reference\/|basics\/glossary)/.test(path) ? 4 : 3;
}

/**
 * Puts the page about the query before the pages that repeat it: a title that
 * starts with it ("backup" finds "Back up and restore"), a title or address
 * with its words, the other guides, then glossary and reference. Only a tool's
 * name puts the tool first. Each page keeps the results listed under it.
 */
export function guidesFirst<T extends Result>(results: T[], query: string) {
  if (!letters(query)) return results;
  const pages: T[][] = [];
  for (const result of results)
    if (result.type === "page" || !pages.length) pages.push([result]);
    else pages.at(-1)!.push(result);
  return pages
    .map((page) => ({ page, rank: rank(page, query) }))
    .sort((one, other) => one.rank - other.rank)
    .flatMap(({ page }) => page);
}
