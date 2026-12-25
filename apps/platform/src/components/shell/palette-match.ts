// Whether `text` (lowercase) holds every word, in any order.
export const holdsWords = (words: readonly string[], text: string) =>
  words.every((word) => text.includes(word));

// The palette's item matches: the `limit` most recently updated entries
// that match, newest first, in one pass and without sorting every match
// (typing one letter matches most of a 5,000-item organization). Equal
// times keep the list's order, like a stable sort.
export function recentFirst<T extends { item: { updatedAt: string } }>(
  entries: readonly T[],
  matches: (entry: T) => boolean,
  limit: number,
): T[] {
  const top: T[] = [];
  for (const entry of entries) {
    if (!matches(entry)) continue;
    const at = entry.item.updatedAt;
    if (top.length === limit && !(at > top[limit - 1]!.item.updatedAt))
      continue;
    let i = top.length;
    while (i > 0 && at > top[i - 1]!.item.updatedAt) i--;
    top.splice(i, 0, entry);
    if (top.length > limit) top.pop();
  }
  return top;
}
