import assert from "node:assert/strict";
import { test } from "node:test";

import { titlesFirst } from "@lictory/docs/lib/search-order";

const page = (content: string) => ({ type: "page", content });
const text = (content: string) => ({ type: "text", content });

void test("a page about the query comes before pages that mention it", () => {
  const reference = [page("CLI reference"), text("lictory backup list")];
  const backups = [page("<mark>Back up</mark> and restore"), text("Drill")];
  assert.deepEqual(titlesFirst([...reference, ...backups], "backup"), [
    ...backups,
    ...reference,
  ]);
  assert.equal(titlesFirst(reference, " "), reference);
});
