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
  assert.deepEqual(sentBackParts(text), { words: text, lines: [] });
});
