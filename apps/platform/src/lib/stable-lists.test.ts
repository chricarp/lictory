import assert from "node:assert/strict";
import { test } from "node:test";
import { StableLists } from "@lictory/platform/lib/stable-lists";

void test("a list with the same elements keeps its previous identity", () => {
  const lists = new StableLists();
  const a = { id: "a" };
  const b = { id: "b" };
  const first = lists.keep("items", [a, b]);
  assert.equal(lists.keep("items", [a, b]), first);
});

void test("a changed element, order or length gives the new list", () => {
  const lists = new StableLists();
  const a = { id: "a" };
  lists.keep("items", [a, { id: "b" }]);
  const changed = [a, { id: "b" }];
  assert.equal(lists.keep("items", changed), changed);
  const reordered = [changed[1]!, a];
  assert.equal(lists.keep("items", reordered), reordered);
  const shorter = [a];
  assert.equal(lists.keep("items", shorter), shorter);
});

void test("each name keeps its own list", () => {
  const lists = new StableLists();
  const a = { id: "a" };
  const items = lists.keep("items", [a]);
  assert.notEqual(lists.keep("labels", [a]), items);
  assert.equal(lists.keep("items", [a]), items);
});
