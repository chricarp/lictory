import assert from "node:assert/strict";
import { test } from "node:test";
import { acceptanceCriteria } from "@lictory/platform/components/items/acceptance-criteria";

void test("the criteria are the text under their heading, with its subheadings", () => {
  assert.equal(
    acceptanceCriteria(
      "## Intent\nRefunds.\n\n## Acceptance criteria\n- Round\n\n### Errors\n- Say why\n\n## Notes\nNone",
    ),
    "- Round\n\n### Errors\n- Say why",
  );
  assert.equal(acceptanceCriteria("```\n## Acceptance criteria\nx\n```"), null);
  assert.equal(acceptanceCriteria("## Acceptance criteria\n\n## Notes"), null);
});
