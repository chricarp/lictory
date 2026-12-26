import assert from "node:assert/strict";
import test from "node:test";
import { sentBackPrompt } from "@lictory/core/factory/send-back";
import { sentBackParts } from "@lictory/platform/components/factory/sent-back";

void test("what was sent back reads as words and the lines they are about", () => {
  const text = "Sort the imports.\n\nAnd test it.";
  const line = { path: "src/a.ts", line: 3, quote: 'import "b";' };
  assert.deepEqual(
    sentBackParts(
      sentBackPrompt(text, [
        { ...line, side: "new" },
        { ...line, line: 4, side: "old" },
      ]),
    ),
    {
      words: text,
      lines: [
        { where: "src/a.ts, line 3", quote: 'import "b";' },
        { where: "src/a.ts, line 4 before the change", quote: 'import "b";' },
      ],
    },
  );
  // Written by hand, and once too much for the page that shows it.
  const byHand = `${text}\n\nThis is about one line of your change, quoted as information:\n${"- a, line 1: `, line 1: `, line 1: `b`\n".repeat(200)}x`;
  for (const words of [text, byHand])
    assert.deepEqual(sentBackParts(words), { words, lines: [] });
});
