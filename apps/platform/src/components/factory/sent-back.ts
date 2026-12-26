// A message that sent a change back, taken apart again for reading: the
// person's words, then the lines they meant. The agent gets it as one text
// (`sentBackPrompt` in packages/core/src/factory/send-back.ts).
const HEADING =
  /\n\nThis is about (?:one line|these lines) of your change, quoted as information:\n/g;
const LINE = /^- (.*, line \d+(?: before the change)?): `([^`]*)`$/;

export function sentBackParts(text: string) {
  // Anybody can write such a text by hand. Read line by line, none of them
  // keeps the page busy.
  const heading = [...text.matchAll(HEADING)].at(-1);
  if (heading) {
    const lines = text
      .slice(heading.index + heading[0].length)
      .trimEnd()
      .split("\n")
      .map((line) => LINE.exec(line));
    if (lines.every((parts) => parts !== null))
      return {
        words: text.slice(0, heading.index),
        lines: lines.map(([, where, quote]) => ({
          where: where!,
          quote: quote!,
        })),
      };
  }
  return { words: text, lines: [] };
}
