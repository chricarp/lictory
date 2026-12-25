import assert from "node:assert/strict";
import { test } from "node:test";
import type { SessionMemberEntity } from "@lictory/core/factory/entities";
import { crewSummary, crewTree, memberActions, memberKey } from "./crew";

function member(
  id: string,
  parentId: string | null,
  changes: Partial<SessionMemberEntity> = {},
): SessionMemberEntity {
  return {
    id,
    parentId,
    sessionId: "session",
    type: "sessionMember",
    generation: 2,
    kind: parentId ? "crew" : "lead",
    name: id,
    participantId: "same-grant",
    model: "large",
    codingTool: "codex",
    task: "Check ordering",
    canStop: true,
    canMessage: true,
    isolated: false,
    startedAt: "2026-03-01T10:00:00Z",
    endedAt: null,
    tokens: null,
    status: "working",
    ...changes,
  };
}

void test("the current lead comes first, then its tree, even when thread IDs repeat on recovery", () => {
  const lead = member("lead", null);
  const previous = member("lead", null, { generation: 1, status: "stopped" });
  const old = member("child", "lead", { generation: 1, status: "stopped" });
  const child = member("child", "lead");
  const grandchild = member("reader", "child", { kind: "subagent" });
  const tree = crewTree([old, child, previous, grandchild, lead]);
  assert.deepEqual(
    tree.map(({ member, depth }) => [member.generation, member.id, depth]),
    [
      [2, "lead", 0],
      [2, "child", 1],
      [2, "reader", 2],
      [1, "lead", 0],
      [1, "child", 1],
    ],
  );
  assert.notEqual(memberKey(child), memberKey(old));
});

void test("a missing parent or a broken cycle never hides a thread", () => {
  const tree = crewTree([
    member("first", "second"),
    member("second", "first"),
    member("alone", "absent"),
  ]);
  assert.equal(tree.length, 3);
  assert.equal(new Set(tree.map((r) => r.member.id)).size, 3);
});

void test("the compact summary counts only agents at work", () => {
  assert.equal(
    crewSummary([
      member("lead", null),
      member("one", "lead", { status: "waiting" }),
      member("two", "lead", { status: "stopped" }),
      member("three", "lead", { status: "done" }),
      member("four", "lead", { status: "failed" }),
    ]),
    "5 agents · 1 working",
  );
});

void test("steering addresses the selected thread, including the lead, independently of stop permission", () => {
  const child = member("thread", "lead", { canStop: false });
  assert.deepEqual(memberActions(child, 2, true), {
    recipient: "thread",
    stop: false,
  });
  assert.equal(memberActions(member("lead", null), 2, true).recipient, "lead");
  assert.deepEqual(
    memberActions({ ...child, kind: "subagent", canStop: true }, 2, true),
    { recipient: null, stop: true },
  );
  assert.equal(
    memberActions({ ...child, canMessage: false }, 2, true).recipient,
    null,
  );
  for (const [generation, steer] of [
    [2, false],
    [3, true],
  ] as const)
    assert.deepEqual(
      memberActions(member("thread", "lead"), generation, steer),
      { recipient: null, stop: false },
    );
});
