import assert from "node:assert/strict";
import { test } from "node:test";
import type {
  AgentEntity,
  SessionEntity,
  SessionEventRow,
} from "@lictory/core/factory/entities";
import {
  approvalAction,
  filesChangedLabel,
  sessionProgress,
} from "@lictory/platform/components/factory/progress";
import {
  agentActivity,
  failedForMe,
  formatDuration,
  formatUsage,
  overviewBlocks,
  sessionDuration,
  waitsOnMe,
} from "@lictory/platform/components/factory/overview-blocks";

let sequence = 0;
const event = (type: string, data: unknown): SessionEventRow => ({
  sessionId: "s1",
  sequence: ++sequence,
  type,
  data,
  createdAt: sequence,
});

void test("the last step is what the agent did, not bookkeeping", () => {
  sequence = 0;
  const progress = sessionProgress([
    event("user_message", { text: "Add refunds" }),
    event("command", { command: "bun test refunds\n--watch", exitCode: 0 }),
    event("status", { message: "Still working" }),
    event("reasoning", { text: "Next I will…" }),
  ]);
  assert.deepEqual(progress.step, {
    kind: "command",
    text: "bun test refunds",
    exitCode: 0,
  });
});

void test("files changed are counted once each, with their lines", () => {
  sequence = 0;
  const progress = sessionProgress([
    event("file_change", {
      changes: [
        { path: "src/refunds.ts", kind: "add", additions: 40, deletions: 0 },
      ],
    }),
    event("file_change", {
      changes: [
        { path: "src/refunds.ts", kind: "modify", additions: 2, deletions: 1 },
        { path: "CHANGES.md", kind: "add", additions: 3 },
      ],
    }),
    event("message", { text: "\nThe endpoint is implemented.\nMore." }),
  ]);
  assert.equal(progress.files.length, 2);
  assert.equal(progress.additions, 45);
  assert.equal(progress.deletions, 1);
  assert.equal(progress.partial, false);
  assert.equal(filesChangedLabel(progress), "2 files changed");
  assert.deepEqual(progress.step, {
    kind: "message",
    text: "The endpoint is implemented.",
  });
});

void test("a window that misses the start says the count may be higher", () => {
  sequence = 10;
  const progress = sessionProgress([
    event("file_change", { changes: [{ path: "a.ts" }] }),
  ]);
  assert.equal(progress.partial, true);
  assert.equal(filesChangedLabel(progress), "1+ files changed");
  assert.deepEqual(progress.step, { kind: "files", text: "Changed a.ts" });
});

const session = (
  id: string,
  status: SessionEntity["status"],
  extra: Partial<SessionEntity> = {},
) =>
  ({
    id,
    status,
    agentId: "forge",
    requestedById: "ada",
    approvals: [],
    updatedAt: `2026-11-24T10:0${id.length}:00.000Z`,
    completedAt: null,
    ...extra,
  }) as SessionEntity;

void test("each session is in exactly one block of the overview", () => {
  const agents = new Map<string, Pick<AgentEntity, "ownerId">>([
    ["forge", { ownerId: "ada" }],
    ["scout", { ownerId: "ben" }],
  ]);
  const sessions = [
    session("a", "waiting", {
      approvals: [{ id: "q" } as SessionEntity["approvals"][number]],
    }),
    // Waiting on Ben, who started it with his own agent: not mine to answer.
    session("bb", "waiting", { agentId: "scout", requestedById: "ben" }),
    session("ccc", "running"),
    session("dddd", "queued"),
    session("eeeee", "completed", { completedAt: "2026-11-24T11:00:00Z" }),
    session("ffffff", "failed", { completedAt: "2026-11-24T12:00:00Z" }),
  ];
  const blocks = overviewBlocks(sessions, agents, "ada");
  assert.deepEqual(
    blocks.needsYou.map((s) => s.id),
    ["a"],
  );
  // Waiting on a teammate: the team's view of who holds an agent up.
  assert.deepEqual(
    blocks.waitingOnOthers.map((s) => s.id),
    ["bb"],
  );
  // At work before queued.
  assert.deepEqual(
    blocks.running.map((s) => s.id),
    ["ccc", "dddd"],
  );
  assert.deepEqual(
    blocks.recent.map((s) => s.id),
    ["ffffff", "eeeee"],
  );
  assert.equal(blocks.queued, 1);
  const all = [
    ...blocks.needsYou,
    ...blocks.waitingOnOthers,
    ...blocks.running,
    ...blocks.recent,
  ];
  assert.equal(new Set(all.map((s) => s.id)).size, sessions.length);
  // Ben sees his own waiting session as his.
  assert.deepEqual(
    overviewBlocks(sessions, agents, "ben").needsYou.map((s) => s.id),
    ["bb"],
  );
});

void test("the badge and Needs you count the same sessions, questions or not", () => {
  const agents = new Map<string, Pick<AgentEntity, "ownerId">>([
    ["forge", { ownerId: "ada" }],
    ["scout", { ownerId: "ben" }],
  ]);
  const sessions = [
    // A question for Ada.
    session("a", "waiting", {
      approvals: [{ id: "q" } as SessionEntity["approvals"][number]],
    }),
    // Waiting for Ada's next message: no question, still hers to answer.
    session("bb", "waiting"),
    // Ben's agent, started by Ada: she answers it too.
    session("ccc", "waiting", { agentId: "scout" }),
    session("dddd", "waiting", { agentId: "scout", requestedById: "ben" }),
    session("eeeee", "running"),
    session("lead", "waiting", {
      waitingForTasks: { mode: "all", until: "2026-11-24T11:00:00Z" },
    }),
  ];
  for (const userId of ["ada", "ben", "cy"]) {
    const badge = sessions.filter((s) => waitsOnMe(s, agents, userId));
    assert.deepEqual(
      badge.map((s) => s.id).sort(),
      overviewBlocks(sessions, agents, userId)
        .needsYou.map((s) => s.id)
        .sort(),
    );
  }
  assert.deepEqual(
    sessions.filter((s) => waitsOnMe(s, agents, "ada")).map((s) => s.id),
    ["a", "bb", "ccc"],
  );
});

void test("an agent's activity is the session that needs a person first", () => {
  const sessions = [
    session("a", "running"),
    session("bb", "waiting"),
    session("ccc", "completed"),
    session("dddd", "queued", { agentId: "scout" }),
  ];
  const forge = agentActivity("forge", sessions);
  assert.equal(forge.current?.id, "bb");
  assert.equal(forge.active, 2);
  assert.equal(forge.lastActive, "2026-11-24T10:03:00.000Z");
  assert.equal(agentActivity("scout", sessions).current?.id, "dddd");
  const idle = agentActivity("sentry", sessions);
  assert.equal(idle.current, null);
  assert.equal(idle.lastActive, null);
});

void test("an approval request names the exact action it asks for", () => {
  assert.deepEqual(
    approvalAction({
      tool: "Bash",
      input: { command: " bun run db:migrate " },
    }),
    { kind: "command", text: "bun run db:migrate" },
  );
  assert.deepEqual(
    approvalAction({
      tool: "command",
      input: { kind: "command", request: "npm audit" },
    }),
    { kind: "command", text: "npm audit" },
  );
  assert.deepEqual(
    approvalAction({ tool: "Write", input: { file_path: "CHANGES.md" } }),
    { kind: "file", tool: "Write", text: "CHANGES.md" },
  );
  assert.deepEqual(approvalAction({ tool: "WebFetch", input: {} }), {
    kind: "tool",
    text: "WebFetch",
  });
  // A plain question names no action; nothing is guessed.
  assert.equal(approvalAction({ tool: null, input: null }), null);
  assert.equal(approvalAction(null), null);
});

void test("a failed session waits on the person who started it until retried or replaced", () => {
  const now = Date.parse("2026-11-20T12:00:00Z");
  const failed = (id: string, at: string, extra: Partial<SessionEntity> = {}) =>
    ({
      id,
      status: "failed",
      requestedById: "ada",
      workItemId: null,
      createdAt: at,
      completedAt: at,
      updatedAt: at,
      ...extra,
    }) as SessionEntity;
  const sessions = [
    failed("mine", "2026-11-19T10:00:00Z"),
    failed("theirs", "2026-11-19T10:00:00Z", { requestedById: "ben" }),
    failed("old", "2026-11-01T10:00:00Z"),
    failed("replaced", "2026-11-18T10:00:00Z", { workItemId: "i1" }),
    failed("later", "2026-11-19T11:00:00Z", {
      workItemId: "i1",
      status: "running",
      completedAt: null,
    }),
  ];
  assert.deepEqual(
    failedForMe(sessions, "ada", now).map((s) => s.id),
    ["mine"],
  );
});

void test("a session's duration is its running time, not its time in the queue", () => {
  const base = {
    status: "completed" as const,
    createdAt: "2026-11-24T10:00:00.000Z",
    startedAt: "2026-11-24T10:01:00.000Z",
    completedAt: "2026-11-24T10:05:30.000Z",
  };
  assert.equal(sessionDuration(base), 270_000);
  assert.equal(formatDuration(270_000), "4m");
  // Still running: until now.
  assert.equal(
    sessionDuration(
      { ...base, status: "running", completedAt: null },
      Date.parse("2026-11-24T10:02:00.000Z"),
    ),
    60_000,
  );
  // Never left the queue: no duration.
  assert.equal(
    sessionDuration({ ...base, status: "canceled", startedAt: null }),
    null,
  );
  assert.equal(formatDuration(45_000), "45s");
  // A run that ended within a second did take time.
  assert.equal(formatDuration(300), "under 1s");
  assert.equal(formatDuration(72 * 60_000), "1h 12m");
  assert.equal(formatDuration(51 * 3_600_000), "2d 3h");
});

void test("usage reads as tokens, turns and the harness's own cost", () => {
  assert.equal(
    formatUsage({
      inputTokens: 38_400,
      outputTokens: 2_600,
      turns: 12,
      costUsd: 0.42,
    }),
    "41K tokens · 12 turns · $0.42",
  );
  // No cost reported: none shown, never a zero.
  assert.equal(
    formatUsage({ inputTokens: 1_250_000, outputTokens: 0, turns: 1 }),
    "1.3M tokens · 1 turn",
  );
  assert.equal(
    formatUsage({ inputTokens: 1_250_000, outputTokens: 0, turns: 0 }),
    "1.3M tokens",
  );
  assert.equal(
    formatUsage({
      inputTokens: 900,
      outputTokens: 20,
      turns: 2,
      costUsd: 0.003,
    }),
    "920 tokens · 2 turns · under $0.01",
  );
});
