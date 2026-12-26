// The first line of what a person wrote, for a title: people write Markdown,
// titles are plain text. References and links read as their labels.
export const firstLine = (markdown: string) =>
  markdown
    .trim()
    .split("\n")[0]!
    .replace(/^(?:#{1,6}|[-*>]|\d+[.)])\s+/, "")
    .replace(/!?\[((?:\\.|[^\]\\])*)\]\([^)\s]*\)/g, "$1")
    // A backslash at the end only breaks the line.
    .replace(/(?<!\\)((?:\\\\)*)\\$/, "$1")
    .replace(/\\([!-/:-@[-`{-~])/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
