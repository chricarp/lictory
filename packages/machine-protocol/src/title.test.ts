import assert from "node:assert/strict";
import { test } from "node:test";
import { titled } from "./title";

for (const [said, title, rest] of [
  [
    "Title: Round every line\n\nChanged fee.ts.",
    "Round every line",
    "Changed fee.ts.",
  ],
  [
    "**Title:** `Round every line`.\nChanged fee.ts.",
    "Round every line",
    "Changed fee.ts.",
  ],
  [
    'Done.\n\n## Title: "Round"\n\nVerdict: fixed',
    "Round",
    "Done.\n\n\n\nVerdict: fixed",
  ],
  ["The subtitle: is long.", null, "The subtitle: is long."],
  [
    "Changed:\n- Title: now an h1\n* Title: too",
    null,
    "Changed:\n- Title: now an h1\n* Title: too",
  ],
  [
    "```yaml\ntitle: Home\n```\nTitle: Name the page",
    "Name the page",
    "```yaml\ntitle: Home\n```",
  ],
  ["~~~\ntitle: Home", null, "~~~\ntitle: Home"],
  ["Title: Bump @types/node, ask @team", "Bump @types/node, ask team", ""],
  ["Title:\nChanged fee.ts.", null, "Title:\nChanged fee.ts."],
] as const)
  void test(`${JSON.stringify(said)}`, () =>
    assert.deepEqual(titled(said), { title, rest }));
