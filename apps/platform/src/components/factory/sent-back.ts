// A message that sent a change back, taken apart again for reading: the
// person's words, then the lines they meant. The agent gets it as one text
// (`sentBackPrompt` in packages/core/src/factory/send-back.ts).
const QUOTED =
  /\n\nThis is about (?:one line|these lines) of your change, quoted as information:\n((?:- .*, line \d+(?: before the change)?: `.*`(?:\n|$))+)$/;

export function sentBackParts(text: string) {
  const match = QUOTED.exec(text);
  if (!match) return { words: text, lines: [] };
  return {
    words: text.slice(0, match.index),
    lines: match[1]!
      .trim()
      .split("\n")
      .flatMap((line) => {
        const parts = /^- (.*, line \d+(?: before the change)?): `(.*)`$/.exec(
          line,
        );
        return parts ? [{ where: parts[1]!, quote: parts[2]! }] : [];
      }),
  };
}
