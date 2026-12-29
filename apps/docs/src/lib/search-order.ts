type Result = { type: string; content?: unknown };

const letters = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, "");

/**
 * Puts the pages whose title starts with the query first ("backup" finds
 * "Back up and restore"): the index ranks a long page that repeats the word
 * above the page about it. Each page keeps the results listed under it.
 */
export function titlesFirst<T extends Result>(results: T[], query: string) {
  const term = letters(query);
  if (!term) return results;
  const first: T[] = [];
  const rest: T[] = [];
  let group = rest;
  for (const result of results) {
    if (result.type === "page")
      group =
        typeof result.content === "string" &&
        // Highlighted words arrive between <mark> tags.
        letters(result.content.replace(/<\/?mark>/g, "")).startsWith(term)
          ? first
          : rest;
    group.push(result);
  }
  return [...first, ...rest];
}
