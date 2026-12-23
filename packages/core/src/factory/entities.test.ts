import assert from "node:assert/strict";
import { test } from "node:test";
import {
  fleetAgentOf,
  isFleet,
  runnerCanRun,
  runnerWait,
  takesSlot,
  withoutAsking,
  type RunnerEntity,
} from "@lictory/core/factory/entities";
import {
  completeRequest,
  eventsRequest,
  fleetReport,
  sumUsage,
} from "@lictory/core/factory/protocol";

void test("a harness's permission mode is said plainly, and unknown when the runner does not report it", () => {
  assert.match(
    withoutAsking("claude-code", "acceptEdits")!,
    /^Edits files in its worktree without asking\. Asks before running commands/,
  );
  assert.match(
    withoutAsking("claude-code", "bypassPermissions")!,
    /^Never asks/,
  );
  assert.match(withoutAsking("codex", "workspace-write")!, /^Never asks/);
  assert.match(withoutAsking("opencode", "rules")!, /^Never asks/);
  assert.match(withoutAsking("gemini", "yolo")!, /^Never asks/);
  // An older runner reports no mode: unknown, never a guess.
  assert.equal(withoutAsking("claude-code", undefined), null);
  assert.equal(withoutAsking("codex", "something-new"), null);
  assert.equal(withoutAsking("gemini", undefined), null);
});

void test("a runner projected before fleets existed is an ordinary runner", () => {
  // Its row has no `fleet` key at all.
  const old = {
    id: "r1",
    name: "build-1",
    harnesses: [{ id: "claude-code", version: null }],
    ownerId: null,
    revokedAt: null,
    lastSeenAt: new Date().toISOString(),
  } as unknown as RunnerEntity;
  assert.equal(isFleet(old), false);
  assert.equal(isFleet({ fleet: null }), false);
  const agent = {
    kind: "runner",
    harness: "claude-code",
    fleetAgentId: null,
    ownerId: "ada",
    archivedAt: null,
  } as const;
  assert.equal(fleetAgentOf(old, agent), undefined);
  assert.equal(runnerWait(old, agent, "https://git.example.test/a/b"), null);
  const session = { requestedRunnerId: null };
  const fleet = {
    url: "https://shift.example.test",
    rules: {
      approval: false,
      fourEyes: false,
      checks: false,
      protectedPaths: false,
    },
    agents: [],
    repositories: [],
  };
  assert.equal(runnerCanRun({ ...old, fleet }, agent, session), false);
  assert.equal(runnerCanRun(old, agent, session), true);
  assert.equal(
    runnerCanRun(old, { ...agent, harness: null, fleetAgentId: "x" }, session),
    false,
  );
});

void test("a session waiting on a person takes no runner slot", () => {
  assert.equal(takesSlot("running"), true);
  assert.equal(takesSlot("assigned"), true);
  assert.equal(takesSlot("waiting"), false);
  assert.equal(takesSlot("failed"), false);
});

void test("a run's usage is validated at the protocol and summed without inventing a cost", () => {
  const usage = {
    inputTokens: 41_000,
    outputTokens: 900,
    turns: 12,
    model: "claude-test",
    costUsd: 0.42,
  };
  const complete = {
    leaseToken: "lease",
    outcome: "completed",
    lastSeq: 3,
  };
  assert.deepEqual(completeRequest.parse({ ...complete, usage }).usage, usage);
  // Older runners send none.
  assert.equal(completeRequest.parse(complete).usage, undefined);
  for (const wrong of [
    { ...usage, inputTokens: -1 },
    { ...usage, outputTokens: 1.5 },
    { ...usage, costUsd: -0.01 },
    { inputTokens: 1, outputTokens: 1 },
  ])
    assert.equal(
      completeRequest.safeParse({ ...complete, usage: wrong }).success,
      false,
    );
  assert.equal(
    eventsRequest.safeParse({ leaseToken: "lease", events: [{}], usage })
      .success,
    true,
  );

  assert.equal(sumUsage([]), null);
  const plain = { inputTokens: 10, outputTokens: 2, turns: 1 };
  // A cost only when every run was priced; a model only when they agree.
  assert.deepEqual(sumUsage([usage, plain]), {
    inputTokens: 41_010,
    outputTokens: 902,
    turns: 13,
  });
  // Turns too: one harness that counts none leaves no total to show.
  assert.equal(sumUsage([plain, { ...plain, turns: 0 }])?.turns, 0);
  const unused = { inputTokens: 0, outputTokens: 0, turns: 0 };
  assert.equal(sumUsage([plain, unused])?.turns, 1);
  assert.deepEqual(sumUsage([usage, usage]), {
    inputTokens: 82_000,
    outputTokens: 1_800,
    turns: 24,
    model: "claude-test",
    costUsd: 0.84,
  });
});

void test("fleet addresses are safe to show in the synchronized runner", () => {
  const url = "https://shift.example.test";
  const report = {
    url,
    rules: {
      approval: false,
      fourEyes: false,
      checks: false,
      protectedPaths: false,
    },
    agents: [],
    repositories: [],
  };
  const repository = (address: string) =>
    fleetReport.safeParse({
      ...report,
      repositories: [{ url: address, waits: {} }],
    }).success;
  for (const address of [
    "https://user:password@shift.example.test/repo",
    "https://token@shift.example.test/repo",
    "https://shift.example.test/repo?token=example",
    "https://shift.example.test/repo#token=example",
  ]) {
    assert.equal(
      fleetReport.safeParse({ ...report, url: address }).success,
      false,
    );
    assert.equal(repository(address), false);
  }
  for (const address of [
    "git@git.example.test:acme/web.git",
    "ssh://git@git.example.test/acme/web.git",
    "https://git.example.test/acme/web",
    "git.example.test/acme/*",
    "git.example.test:8080/acme/web",
  ])
    assert.equal(repository(address), true);
});
