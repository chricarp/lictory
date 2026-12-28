import assert from "node:assert/strict";
import { test } from "node:test";
import type { Directory } from "@lictory/core/contracts/protocol";
import {
  mayName,
  mayNameAgent,
  peopleIn,
} from "@lictory/platform/components/workspace/readers";

const directory = {
  projects: [
    { id: "open", visibility: "organization" },
    { id: "closed", visibility: "members" },
    { id: "other", visibility: "members" },
  ] as Directory["projects"],
  projectMembers: [
    { projectId: "closed", userId: "ben", role: "member" },
  ] as Directory["projectMembers"],
  members: [
    { id: "owner", name: "Ada", role: "admin" },
    { id: "ben", name: "Ben", role: "member" },
  ] as Directory["members"],
};

void test("a members-only place offers its members, any other everyone", () => {
  const ids = (place: string | null) =>
    peopleIn(directory, place).map((m) => m.id);
  assert.deepEqual(ids("closed"), ["ben"]);
  assert.deepEqual(ids("open"), ["owner", "ben"]);
  assert.deepEqual(ids(null), ["owner", "ben"]);
});

void test("a members-only project is named only in its own places", () => {
  assert.ok(mayName(directory, "closed", "closed"));
  assert.ok(!mayName(directory, "open", "closed"));
  assert.ok(!mayName(directory, null, "closed"));
  assert.ok(!mayName(directory, "closed", "other"));
  assert.ok(mayName(directory, "closed", "open"));
  assert.ok(mayName(directory, "closed", null));
  // One the reader does not know stays unnamed.
  assert.ok(!mayName(directory, null, "gone"));
});

void test("an agent is offered where every reader knows it", () => {
  const agent = (projectIds: string[] | null) => ({ projectIds });
  assert.ok(mayNameAgent(directory, null, agent(null)));
  assert.ok(mayNameAgent(directory, null, agent(["closed", "open"])));
  assert.ok(!mayNameAgent(directory, null, agent(["closed"])));
  // Every project it works in is hidden from this person.
  assert.ok(!mayNameAgent(directory, null, agent([])));
  assert.ok(mayNameAgent(directory, "closed", agent(["closed"])));
  assert.ok(!mayNameAgent(directory, "other", agent(["closed"])));
});
