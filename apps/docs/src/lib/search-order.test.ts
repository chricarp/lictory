import assert from "node:assert/strict";
import { test } from "node:test";

import { guidesFirst } from "@lictory/docs/lib/search-order";

const page = (url: string, content: string, ...found: string[]) => [
  { type: "page", url, content },
  ...found.map((text) => ({ type: "text", url: `${url}#here`, content: text })),
];
const order = (pages: ReturnType<typeof page>[], query: string) =>
  guidesFirst(pages.flat(), query)
    .filter(({ type }) => type === "page")
    .map(({ url }) => url);

const tools = page(
  "/reference/mcp/reviews",
  "Reviews and approvals",
  "approveRevision",
);
const glossary = page("/basics/glossary", "Glossary", "Approval");
const mentions = page("/factory/agents", "Agents", "ask for approval");
const guide = page("/reviews", "Review and <mark>approve</mark>", "Revoke");
const backups = page("/backup", "<mark>Back up</mark> and restore", "Drill");

void test("guides come before the reference, first the one about the query", () => {
  const all = [tools, glossary, mentions, guide, backups];
  assert.deepEqual(order(all, "approval"), [
    "/reviews",
    "/factory/agents",
    "/backup",
    "/basics/glossary",
    "/reference/mcp/reviews",
  ]);
  assert.equal(order(all, "backup")[0], "/backup");
  assert.equal(order(all, "how to restore")[0], "/backup");
  assert.equal(order(all, "approveRevision")[0], "/reference/mcp/reviews");
  // Each page keeps what was found on it.
  assert.deepEqual(guidesFirst([...glossary, ...backups], "backup"), [
    ...backups,
    ...glossary,
  ]);
  assert.deepEqual(guidesFirst(glossary, " "), glossary);
});
