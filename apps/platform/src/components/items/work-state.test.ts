import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { conversationsOf } from "@lictory/platform/components/factory/conversation";
import {
  openingTab,
  workState,
  type WorkChange,
  type WorkFacts,
  type WorkSession,
} from "@lictory/platform/components/items/work-state";

const session = (over: Partial<WorkSession> = {}): WorkSession => ({
  id: "s1",
  status: "completed",
  createdAt: "2026-01-01T10:00:00.000Z",
  completedAt: "2026-01-01T11:00:00.000Z",
  parentSessionId: null,
  readOnly: false,
  agentCount: 1,
  startedBySessionId: null,
  waitingForTasks: null,
  approvals: [],
  waitingFor: null,
  error: null,
  startedByPolicy: null,
  ...over,
});

const change = (over: Partial<WorkChange> = {}): WorkChange => ({
  provider: "github",
  id: "c1",
  number: 7,
  state: "open",
  draft: false,
  headSha: "a".repeat(40),
  baseBranch: "main",
  checks: { state: "success", runs: [] },
  mergeable: true,
  mergedAt: null,
  reviewDecision: "none",
  reviews: [],
  hostCreatedAt: "2026-01-01T11:00:00.000Z",
  agentSessionId: "s1",
  ...over,
});

const state = (
  over: Partial<WorkFacts> & { sessions?: WorkSession[] } = {},
) => {
  const { label, action, tab } = whole(over);
  return { says: label, next: action?.label ?? null, tab };
};

const whole = (
  over: Partial<WorkFacts> & { sessions?: WorkSession[] } = {},
) => {
  const { sessions = [], ...facts } = over;
  return workState({
    archived: false,
    status: { name: "Todo", category: "unstarted" },
    specification: null,
    agreed: false,
    conversation: conversationsOf(sessions)[0],
    change: undefined,
    heldBy: null,
    question: null,
    agentName: (s) => (s.readOnly ? "Hawk" : "Forge"),
    mine: () => true,
    decider: () => "Ada Lovelace",
    noMachine: () => false,
    merging: false,
    opening: false,
    autopilot: false,
    canReview: true,
    canSendBack: true,
    canStart: true,
    ...facts,
  });
};

const review = {
  id: "r1",
  decision: "request_changes" as const,
  headSha: "a".repeat(40),
  current: true,
  reviewerId: "ada",
  agentId: null,
  agentName: null,
  agentSessionId: null,
  body: "Round to cents",
  createdAt: "2026-01-01T12:00:00.000Z",
};
const ask = (detail: Record<string, unknown>) => [
  { title: "Run the migration?", detail } as WorkSession["approvals"][number],
];

void describe("what the header says and offers next", () => {
  void test("before anyone works on it", () => {
    assert.deepEqual(state(), {
      says: "Not started",
      next: "Start agent",
      tab: "overview",
    });
    assert.equal(state({ canStart: false }).next, null);
    assert.deepEqual(
      state({ specification: { label: "In review", tone: "attention" } }),
      { says: "In review", next: null, tab: "overview" },
    );
    assert.equal(state({ agreed: true }).says, "Ready to build");
    assert.equal(state({ heldBy: "Cursor" }).says, "Cursor is working");
    assert.equal(state({ archived: true, change: change() }).next, null);
  });

  void test("a lead waiting for tasks has no request for a person", () => {
    const sessions = [
      session({
        status: "waiting",
        waitingForTasks: { mode: "all", until: "2026-01-02T00:00:00Z" },
      }),
    ];
    assert.equal(whole({ sessions }).turn, "agent");
    assert.deepEqual(state({ sessions }), {
      says: "Waiting for tasks",
      next: "Stop",
      tab: "activity",
    });
    assert.equal(state({ sessions, mine: () => false }).next, null);
  });

  void test("while the agent works or waits", () => {
    assert.deepEqual(state({ sessions: [session({ status: "running" })] }), {
      says: "Forge is working",
      next: "Stop",
      tab: "activity",
    });
    // Its open change does not hide that it works on it again.
    assert.equal(
      state({ sessions: [session({ status: "running" })], change: change() })
        .says,
      "Forge is working",
    );
    assert.equal(
      state({
        sessions: [session({ status: "queued" })],
        noMachine: () => true,
      }).says,
      "No machine is online for Forge",
    );
    assert.deepEqual(
      state({
        sessions: [
          session({
            status: "running",
            approvals: ask({ agent: { name: "Reviewer" }, memberId: "child" }),
          }),
        ],
      }),
      { says: "Reviewer asks you something", next: "Answer", tab: "activity" },
    );
    const asking = [
      session({ status: "waiting", approvals: ask({ reason: "Which one?" }) }),
    ];
    assert.deepEqual(state({ sessions: asking }), {
      says: "Forge asks you something",
      next: "Answer",
      tab: "activity",
    });
    assert.deepEqual(state({ sessions: asking, mine: () => false }), {
      says: "Forge waits for Ada",
      next: null,
      tab: "activity",
    });
    assert.equal(
      state({
        sessions: [
          session({
            status: "waiting",
            approvals: ask({ tool: "Bash", input: { command: "ls" } }),
          }),
        ],
      }).next,
      "Decide",
    );
    assert.equal(
      state({ sessions: [session({ status: "waiting" })] }).next,
      "Reply",
    );
  });

  void test("an earlier change must not hide work saved for publication or a new hold", () => {
    const saved = {
      sessions: [session({ mayPublish: true })],
      change: change(),
    };
    assert.deepEqual(state(saved), {
      says: "Work saved but not published",
      next: "Publish again",
      tab: "activity",
    });
    assert.equal(state({ ...saved, mine: () => false }).next, null);
    const queued = session({
      status: "queued",
      reason: "recovery",
      saved: true,
    });
    assert.match(whole({ sessions: [queued] }).detail ?? "", /last save/);
    const held = session({
      ...queued,
      waitingFor: {
        on: "provider",
        text: "The provider is unavailable.",
        runnerId: "r",
        until: null,
      },
    });
    assert.equal(
      state({ sessions: [held], change: change() }).says,
      "Waiting for a model connection",
    );
    assert.equal(state({ sessions: [held] }).next, "Check models");
  });

  void test("while a question about the specification is open", () => {
    const question = { from: "Forge", on: null };
    assert.deepEqual(
      state({ question, sessions: [session({ status: "waiting" })] }),
      { says: "Forge has a question", next: "Answer", tab: "overview" },
    );
    // What the session itself asks comes first.
    assert.equal(
      state({
        question,
        sessions: [
          session({
            status: "waiting",
            approvals: ask({ reason: "Which one?" }),
          }),
        ],
      }).tab,
      "activity",
    );
  });

  void test("when it stopped without finishing", () => {
    const failed = session({ status: "failed", error: "Out of disk" });
    assert.deepEqual(state({ sessions: [failed] }), {
      says: "Forge failed",
      next: "Retry",
      tab: "activity",
    });
    assert.deepEqual(state({ sessions: [session({ status: "canceled" })] }), {
      says: "Stopped",
      next: "Retry",
      tab: "activity",
    });
    // What it was sent back for is not done, though its change is open.
    assert.equal(
      state({
        sessions: [
          session(),
          session({
            ...failed,
            id: "s2",
            parentSessionId: "s1",
            createdAt: "2026-01-02T10:00:00.000Z",
          }),
        ],
        change: change(),
      }).says,
      "Forge failed",
    );
    assert.equal(
      state({
        sessions: [failed],
        change: change({
          state: "merged",
          mergedAt: "2026-01-02T10:00:00.000Z",
        }),
      }).says,
      "Merged",
    );
  });

  void test("with a change to decide on", () => {
    const sessions = [session()];
    const says = (over: Partial<WorkChange>, facts: Partial<WorkFacts> = {}) =>
      state({ sessions, change: change(over), ...facts });
    assert.deepEqual(says({}), {
      says: "Ready for your review",
      next: "Review changes",
      tab: "changes",
    });
    assert.deepEqual(
      says({
        checks: {
          state: "failure",
          runs: [{ name: "ci", state: "failure", url: null }],
        },
      }),
      { says: "Checks failed", next: "Send back", tab: "changes" },
    );
    assert.equal(says({ mergeable: false }).says, "Conflicts with main");
    assert.deepEqual(says({ reviews: [review] }), {
      says: "Changes requested",
      next: "Send back",
      tab: "changes",
    });
    assert.equal(
      says({ reviews: [review] }, { canSendBack: false }).next,
      "Review changes",
    );
    assert.equal(
      says({ checks: { state: "pending", runs: [] } }).says,
      "Checks are running",
    );
    assert.deepEqual(says({ reviews: [{ ...review, decision: "approve" }] }), {
      says: "Approved, ready to merge",
      next: "Merge",
      tab: "changes",
    });
    // An approval of an earlier commit says nothing about this one.
    assert.equal(
      says({ reviews: [{ ...review, decision: "approve", headSha: "b" }] })
        .says,
      "Ready for your review",
    );
    assert.partialDeepStrictEqual(says({}, { merging: true }), {
      says: "Merging",
      next: null,
    });
    assert.equal(says({}, { autopilot: true }).says, "Waiting for Autopilot");
  });

  void test("a finished part of another task leaves the review to that task", () => {
    const part = [session({ id: "part", startedBySessionId: "s1" })];
    const { label, turn } = whole({ sessions: part, change: change() });
    assert.deepEqual([label, turn], ["Forge finished", "nobody"]);
    const own = change({ agentSessionId: "part" });
    assert.equal(whole({ sessions: part, change: own }).turn, "you");
  });

  void test("while another agent reviews it", () => {
    const reviewer = session({
      id: "r",
      readOnly: true,
      status: "running",
      createdAt: "2026-01-01T12:00:00.000Z",
    });
    assert.deepEqual(
      state({ sessions: [session(), reviewer], change: change() }),
      {
        says: "Hawk is reviewing",
        next: "Review changes",
        tab: "changes",
      },
    );
  });

  void test("whose turn it is", () => {
    const turn = (over: Parameters<typeof whole>[0]) => whole(over).turn;
    assert.equal(turn({}), "nobody");
    const running = [session({ status: "running" })];
    assert.equal(turn({ sessions: running }), "agent");
    const waiting = [session({ status: "waiting" })];
    assert.equal(turn({ sessions: waiting }), "you");
    assert.equal(turn({ sessions: waiting, mine: () => false }), "others");
    assert.equal(turn({ sessions: [session({ status: "failed" })] }), "you");
    assert.equal(
      turn({ sessions: [session({ status: "canceled" })] }),
      "nobody",
    );
    assert.equal(turn({ change: change() }), "you");
    assert.equal(turn({ change: change(), canReview: false }), "others");
    const pending = change({ checks: { state: "pending", runs: [] } });
    assert.equal(turn({ change: pending }), "agent");
    assert.equal(
      turn({ change: change({ state: "merged", mergedAt: "2026-01-02" }) }),
      "over",
    );
  });

  void test("once it is over", () => {
    const sessions = [session()];
    assert.deepEqual(
      state({
        sessions,
        change: change({
          state: "merged",
          mergedAt: "2026-01-02T10:00:00.000Z",
        }),
      }),
      {
        says: "Merged",
        next: null,
        tab: "overview",
      },
    );
    assert.equal(state({ sessions, opening: true }).next, null);
    assert.equal(state({ sessions }).next, "Read what it did");
    assert.deepEqual(state({ status: { name: "Done", category: "done" } }), {
      says: "Done",
      next: null,
      tab: "overview",
    });
  });
});

void test("an item opens where its work is, also when that arrives after what the browser kept", () => {
  const kept = { complete: true, tab: "activity" } as const;
  const current = { complete: true, tab: "changes" } as const;
  assert.equal(openingTab(null, { ...kept, complete: false }, false), null);
  const opened = openingTab(null, kept, false);
  assert.equal(opened, "activity");
  assert.equal(openingTab(opened, current, false), "changes");
  // Nothing moves under a reader, or while the connection is away.
  assert.equal(openingTab(opened, current, true), "activity");
  assert.equal(
    openingTab(opened, { ...current, complete: false }, false),
    "activity",
  );
});
