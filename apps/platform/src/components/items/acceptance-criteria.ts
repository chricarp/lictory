// The text under a specification's "Acceptance criteria" heading, up to the
// next heading of the same level; null when it has none.
export function acceptanceCriteria(markdown: string): string | null {
  const lines = markdown.split("\n");
  let level = 0;
  let fenced = false;
  const found: string[] = [];
  for (const line of lines) {
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
    const heading = fenced ? null : /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (level && heading && heading[1]!.length <= level) break;
    if (level) found.push(line);
    else if (heading && /^acceptance criteria\b/i.test(heading[2]!))
      level = heading[1]!.length;
  }
  return found.join("\n").trim() || null;
}
