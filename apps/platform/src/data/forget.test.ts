import assert from "node:assert/strict";
import { test } from "node:test";
import type { Command } from "@lictory/core/contracts/protocol";
import {
  forgetKeys,
  keysNaming,
  namesReadable,
  unreadableKeys,
  type Readable,
} from "@lictory/platform/data/forget";

const readable: Readable = {
  projects: new Set(["open"]),
  items: new Set(["item"]),
  spaces: new Set(["space"]),
  pages: new Set(["page"]),
};

void test("entries naming what is gone are chosen, others stay", () => {
  assert.deepEqual(
    keysNaming(
      [
        "lictory:seen:left",
        "lictory:discussion-draft:me:left:reply:t",
        "lictory:seen:item",
        "other:left",
      ],
      new Set(["left"]),
    ),
    ["lictory:seen:left", "lictory:discussion-draft:me:left:reply:t"],
  );
  assert.deepEqual(keysNaming(["lictory:seen:left"], new Set()), []);
});

void test("text kept for items and pages out of reach is chosen", () => {
  const keys = [
    "lictory:recovery:me:org",
    "lictory:recovery:me:org:specification:item:main",
    "lictory:recovery:me:org:specification:left:main",
    "lictory:recovery:me:org:page:page:draft",
    "lictory:recovery:me:org:page:left:draft",
    "lictory:branch-draft:me:org:item:b",
    "lictory:branch-draft:me:org:left:b",
    "lictory:recovery:me:elsewhere:specification:left:main",
    "lictory:recovery:them:org:specification:left:main",
  ];
  assert.deepEqual(unreadableKeys(keys, "me", "org", readable), [
    keys[2],
    keys[4],
    keys[6],
  ]);
  // Unknown is not gone.
  assert.deepEqual(
    unreadableKeys(keys, "me", "org", { ...readable, pages: null }),
    [keys[2], keys[6]],
  );
});

void test("a kept change is offered back only where the person still reads", () => {
  const command = (value: object) => value as Command;
  const create = (projectId: string) =>
    command({ type: "createWorkItem", workItemId: "new", projectId });
  assert.equal(namesReadable(create("open"), readable), true);
  assert.equal(namesReadable(create("left"), readable), false);
  const reply = (workItemId: string) =>
    command({ type: "replyToThread", workItemId, threadId: "t" });
  assert.equal(namesReadable(reply("item"), readable), true);
  assert.equal(namesReadable(reply("left"), readable), false);
  assert.equal(namesReadable(reply("new"), readable, new Set(["new"])), true);
  const project = command({ type: "createProject", projectId: "new" });
  assert.equal(namesReadable(project, readable), true);
  const page = command({ type: "createPage", pageId: "new", spaceId: "left" });
  assert.equal(namesReadable(page, readable), false);
  assert.equal(namesReadable(page, { ...readable, spaces: null }), true);
});

void test("only the chosen entries are removed", () => {
  const kept = new Map([
    ["a", "1"],
    ["b", "2"],
  ]);
  forgetKeys(
    {
      get length() {
        return kept.size;
      },
      key: (index) => [...kept.keys()][index] ?? null,
      removeItem: (key) => kept.delete(key),
    },
    () => ["a"],
  );
  assert.deepEqual([...kept.keys()], ["b"]);
});
