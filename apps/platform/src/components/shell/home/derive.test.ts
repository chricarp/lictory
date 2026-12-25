import assert from "node:assert/strict";
import { test } from "node:test";
import type {
  StatusCategory,
  WorkItem,
} from "@lictory/core/contracts/protocol";
import type { AutonomyLevel } from "@lictory/core/claims/contracts";
import type { CodePullRequestEntity } from "@lictory/core/code/entities";
import { deliveryIndex, type Project } from "@lictory/core/lib/work-items";
import {
  codePullRequestAttention,
  pullRequestsWaitingLabel,
} from "@lictory/platform/components/code/attention";
import {
  inProgress,
  readyToStart,
  recentOutcomes,
  recentPages,
  waitingGroup,
  waitingKinds,
  waitingOnYou,
} from "@lictory/platform/components/shell/home/derive";

const delivery = deliveryIndex({
  types: [],
  teams: [],
  iterations: [],
  projectTypes: [],
  statuses: (
    ["backlog", "unstarted", "started", "done", "canceled"] as StatusCategory[]
  ).map((category, position) => ({
    id: category,
    projectId: "native",
    name: category,
    color: "gray",
    category,
    position,
    archivedAt: null,
  })),
});
const projects = [{ id: "native", key: "PAY" }] as Project[];

let sequence = 0;
function item(overrides: Partial<WorkItem>): WorkItem {
  sequence += 1;
  return {
    id: `item-${sequence}`,
    projectId: "native",
    number: sequence,
    title: `Item ${sequence}`,
    statusId: "backlog",
    assigneeId: null,
    refinementState: null,
    committedRevisionId: null,
    archivedAt: null,
    updatedAt: `2026-11-0${sequence % 9}T00:00:00Z`,
    ...overrides,
  } as WorkItem;
}

const me = "ada";
const context = (items: WorkItem[]) => ({
  items,
  projects,
  delivery,
  userId: me,
});

const session = (overrides: Partial<Record<string, string | null>>) => ({
  id: "s",
  workItemId: null as string | null,
  status: "running",
  updatedAt: "2026-11-02T00:00:00Z",
  ...(overrides as object),
});
const nothing = { sessions: new Set<string>(), items: new Set<string>() };

void test("in progress is my started work and agents' work, one row each, newest first", () => {
  const older = item({
    statusId: "started",
    assigneeId: me,
    updatedAt: "2026-11-01T00:00:00Z",
  });
  const newer = item({
    statusId: "started",
    assigneeId: me,
    updatedAt: "2026-11-03T00:00:00Z",
  });
  const theirs = item({ statusId: "started", assigneeId: "grace" });
  const all = [
    older,
    newer,
    theirs,
    item({ statusId: "unstarted", assigneeId: me }),
    item({
      statusId: "started",
      assigneeId: me,
      archivedAt: "2026-11-04T00:00:00Z",
    }),
  ];
  const sessions = [
    // An agent on my item: that item's row, moved up by its session.
    session({
      id: "on-older",
      workItemId: older.id,
      updatedAt: "2026-11-05T00:00:00Z",
    }),
    session({ id: "alone", status: "queued" }),
    session({ id: "over", status: "completed" }),
  ];
  const result = inProgress(
    { ...context(all), sessions, waiting: nothing },
    10,
  );
  assert.deepEqual(
    result.rows.map((r) => [r.item?.id, r.session?.id]),
    [
      [older.id, "on-older"],
      [newer.id, undefined],
      [undefined, "alone"],
    ],
  );
  assert.equal(result.total, 3);
});

void test("in progress leaves out what waits on me, and people's work without Work & Spaces", () => {
  const mine = item({ statusId: "started", assigneeId: me });
  const asked = item({ statusId: "started", assigneeId: me });
  const base = {
    ...context([mine, asked]),
    sessions: [
      session({ id: "asks", workItemId: asked.id, status: "waiting" }),
      session({ id: "works" }),
    ],
    waiting: { sessions: new Set(["asks"]), items: new Set([asked.id]) },
  };
  assert.deepEqual(
    new Set(inProgress(base, 10).rows.map((r) => r.key)),
    new Set([`item:${mine.id}`, "session:works"]),
  );
  assert.deepEqual(
    inProgress({ ...base, people: false }, 10).rows.map((r) => r.key),
    ["session:works"],
  );
});

void test("ready to start lists startable work that is mine or unassigned, mine first", () => {
  const unassigned = item({
    statusId: "unstarted",
    updatedAt: "2026-11-05T00:00:00Z",
  });
  const mine = item({
    statusId: "unstarted",
    assigneeId: me,
    updatedAt: "2026-11-01T00:00:00Z",
  });
  const theirs = item({ statusId: "unstarted", assigneeId: "grace" });
  // Ready, but nobody accepted its scope: not startable, so not listed.
  const unaccepted = item({ refinementState: "ready" });
  const startable = new Set([unassigned.id, mine.id, theirs.id]);
  const result = readyToStart(
    {
      ...context([unassigned, mine, theirs, unaccepted]),
      startable: (i) => startable.has(i.id),
    },
    10,
  );
  assert.deepEqual(
    result.rows.map((r) => r.id),
    [mine.id, unassigned.id],
  );
});

void test("work broken down into open children starts through its children", () => {
  const parent = item({ statusId: "unstarted", committedRevisionId: "r5" });
  const child = item({ statusId: "unstarted", parentId: parent.id });
  const doneChild = item({ statusId: "done", parentId: "other" });
  const other = item({ id: "other", statusId: "unstarted" });
  const result = readyToStart(
    {
      ...context([parent, child, doneChild, other]),
      // Claimability refuses started and closed work.
      startable: (i) => i.statusId === "unstarted",
    },
    10,
  );
  assert.deepEqual(
    result.rows.map((r) => r.id).sort(),
    [child.id, other.id].sort(),
  );
});

void test("in native delivery, ready to start follows the claimability rule the item shows", () => {
  // Ready, but nobody accepted its scope: it waits on a person, not here.
  const unaccepted = item({ refinementState: "ready" });
  // A task under an accepted specification is agreed work.
  const agreedTask = item({ statusId: "unstarted" });
  const startable = (i: WorkItem) => i.id === agreedTask.id;
  const result = readyToStart(
    { ...context([unaccepted, agreedTask]), startable },
    10,
  );
  assert.deepEqual(
    result.rows.map((r) => r.id),
    [agreedTask.id],
  );
});

void test("lists keep their total beyond the rows shown", () => {
  const all = Array.from({ length: 7 }, () =>
    item({ statusId: "started", assigneeId: me }),
  );
  const result = inProgress(
    { ...context(all), sessions: [], waiting: nothing },
    3,
  );
  assert.equal(result.rows.length, 3);
  assert.equal(result.total, 7);
});

void test("recent pages skip archived pages and pages of archived spaces", () => {
  const pages = [
    { id: "a", spaceId: "s1", updatedAt: "2026-11-01", archivedAt: null },
    { id: "b", spaceId: "s1", updatedAt: "2026-11-03", archivedAt: null },
    { id: "c", spaceId: "s1", updatedAt: "2026-11-04", archivedAt: "x" },
    { id: "d", spaceId: "gone", updatedAt: "2026-11-05", archivedAt: null },
  ];
  const result = recentPages(pages, new Set(["s1"]), 5);
  assert.deepEqual(
    result.rows.map((p) => p.id),
    ["b", "a"],
  );
  assert.equal(result.total, 2);
});

void test("waiting on you is one queue: agents' questions first, each thing once", () => {
  const rows = waitingOnYou({
    items: [
      {
        reason: "Changes requested",
        weight: 1,
        item: { id: "i1", updatedAt: "2026-11-05" },
      },
      {
        reason: "Review requested",
        weight: 0,
        item: { id: "i2", updatedAt: "2026-11-01" },
      },
    ],
    pages: [
      {
        reason: "ready_to_merge" as const,
        pullRequest: { id: "p1", updatedAt: "2026-11-09" },
      },
      {
        reason: "review_requested" as const,
        pullRequest: { id: "p2", updatedAt: "2026-11-02" },
      },
    ],
    requests: [
      {
        session: { id: "s1", updatedAt: "2026-10-30" },
        approval: { id: "a1", createdAt: "2026-10-30" },
      },
      {
        session: { id: "s1", updatedAt: "2026-10-30" },
        approval: { id: "a2", createdAt: "2026-10-31" },
      },
      // Waiting for my next message: the session itself, once.
      { session: { id: "s2", updatedAt: "2026-10-29" } },
      // A session I started that failed waits like a review.
      { session: { id: "s3", updatedAt: "2026-11-03" }, failed: true },
    ],
  });
  // An agent waiting on a person is stopped: its questions lead, newest
  // first; then reviews others wait on (items and pages by time); then my
  // own work: the failed session to retry, changes, merges.
  assert.deepEqual(
    rows.map((r) => r.key),
    [
      "agent:a2",
      "agent:a1",
      "agent:session:s2",
      "page:p2",
      "item:i2:Review requested",
      "agent:failed:s3",
      "item:i1:Changes requested",
      "page:p1",
    ],
  );
  assert.deepEqual(rows.map(waitingGroup), [
    "agents",
    "agents",
    "agents",
    "reviews",
    "reviews",
    "yours",
    "yours",
    "yours",
  ]);
  assert.equal(new Set(rows.map((r) => r.key)).size, rows.length);
});

void test("rows Home does not show are named by kind, so its count reconciles", () => {
  const rows = waitingOnYou({
    items: [
      {
        reason: "Blocked",
        weight: 2,
        item: { id: "i1", updatedAt: "2026-11-05" },
      },
      {
        reason: "Blocked",
        weight: 2,
        item: { id: "i2", updatedAt: "2026-11-04" },
      },
      {
        reason: "Review requested",
        weight: 0,
        item: { id: "i3", updatedAt: "2026-11-01" },
      },
    ],
    pages: [],
    requests: [
      {
        session: { id: "s1", updatedAt: "2026-10-30" },
        approval: { id: "a1", createdAt: "2026-10-30" },
      },
      { session: { id: "s3", updatedAt: "2026-11-03" }, failed: true },
    ],
  });
  assert.equal(
    waitingKinds(rows),
    "1 request from an agent · 1 review · 1 failed agent session · 2 blocked items",
  );
  // Home shows the first rows; the rest are said, not hidden.
  assert.equal(waitingKinds(rows.slice(3)), "2 blocked items");
  assert.equal(waitingKinds([]), "");
});

void test("recent outcomes are my delivered work and my agents' finished sessions, newest first", () => {
  const now = Date.parse("2026-11-20T12:00:00Z");
  const delivered = item({
    statusId: "done",
    assigneeId: me,
    updatedAt: "2026-11-19T00:00:00Z",
  });
  const theirs = item({
    statusId: "done",
    assigneeId: "grace",
    updatedAt: "2026-11-19T00:00:00Z",
  });
  const old = item({
    statusId: "done",
    assigneeId: me,
    updatedAt: "2026-11-01T00:00:00Z",
  });
  const open = item({
    statusId: "started",
    assigneeId: me,
    updatedAt: "2026-11-19T00:00:00Z",
  });
  const session = (
    id: string,
    status: string,
    completedAt: string,
    requestedById: string | null,
    agentId = "forge",
  ) => ({
    id,
    agentId,
    requestedById,
    status,
    completedAt,
    updatedAt: completedAt,
  });
  const failed = session("failed", "failed", "2026-11-20T08:00:00Z", me);
  // A policy started it; I own the agent.
  const finished = session(
    "finished",
    "completed",
    "2026-11-18T00:00:00Z",
    null,
  );
  const running = session("running", "running", "2026-11-20T09:00:00Z", me);
  const someoneElses = session(
    "other",
    "failed",
    "2026-11-20T09:00:00Z",
    "grace",
    "hawk",
  );
  const result = recentOutcomes(
    {
      ...context([delivered, theirs, old, open]),
      sessions: [failed, finished, running, someoneElses],
      agentOwner: (id) => (id === "forge" ? me : "grace"),
      now,
    },
    10,
  );
  assert.deepEqual(
    result.rows.map((r) => r.key),
    ["session:failed", `item:${delivered.id}`, "session:finished"],
  );
  assert.equal(
    result.rows[0]!.kind === "session" && result.rows[0]!.failed,
    true,
  );
  // A failure already waiting on me (to retry) is listed there, once.
  const once = recentOutcomes(
    {
      ...context([delivered]),
      sessions: [failed, finished],
      agentOwner: () => me,
      now,
      waiting: { sessions: new Set(["failed"]), items: new Set() },
    },
    10,
  );
  assert.deepEqual(
    once.rows.map((r) => r.key),
    [`item:${delivered.id}`, "session:finished"],
  );
  // The session that delivered an item listed as done is that item's row:
  // one delivery, one outcome.
  const delivering = {
    ...session("delivering", "completed", "2026-11-19T06:00:00Z", me),
    workItemId: delivered.id,
  };
  assert.deepEqual(
    recentOutcomes(
      {
        ...context([delivered]),
        sessions: [delivering, finished],
        agentOwner: () => me,
        now,
      },
      10,
    ).rows.map((r) => r.key),
    [`item:${delivered.id}`, "session:finished"],
  );
});

let prSequence = 0;
function pullRequest(
  overrides: Partial<CodePullRequestEntity> = {},
): CodePullRequestEntity {
  prSequence += 1;
  return {
    type: "codePullRequest",
    id: `pr-${prSequence}`,
    organizationId: "org-1",
    repositoryId: "repo-1",
    repositoryFullName: "acme/payments",
    provider: "github",
    number: prSequence,
    title: `Pull request ${prSequence}`,
    bodyExcerpt: "",
    state: "open",
    draft: false,
    authorLogin: "teammate",
    authorIsBot: false,
    headBranch: `branch-${prSequence}`,
    headSha: `sha-${prSequence}`,
    baseBranch: "main",
    reviewDecision: "none",
    requestedReviewers: [],
    approvedBy: [],
    mergeable: true,
    checks: { state: "success", runs: [] },
    webUrl: `https://github.com/acme/payments/pull/${prSequence}`,
    mergedAt: null,
    mergedByLogin: null,
    closedAt: null,
    hostCreatedAt: "2026-11-01T00:00:00Z",
    hostUpdatedAt: `2026-11-0${(prSequence % 9) + 1}T00:00:00Z`,
    openedById: null,
    openedVia: null,
    agentId: null,
    agentSessionId: null,
    agentAuthored: false,
    mergeRequestedById: null,
    mergedVia: null,
    reviews: [],
    links: [],
    ...overrides,
  };
}

void test("code pull requests join waiting on you under Reviews and Your work", () => {
  const rows = waitingOnYou({
    items: [
      {
        reason: "Review requested",
        weight: 0,
        item: { id: "i1", updatedAt: "2026-11-03" },
      },
    ],
    pages: [
      {
        reason: "ready_to_merge" as const,
        pullRequest: { id: "p1", updatedAt: "2026-11-04" },
      },
    ],
    requests: [],
    pullRequests: [
      {
        reason: "ready_to_merge" as const,
        pullRequest: { id: "c1", hostUpdatedAt: "2026-11-05" },
      },
      {
        reason: "review_requested" as const,
        pullRequest: { id: "c2", hostUpdatedAt: "2026-11-06" },
      },
    ],
  });
  assert.deepEqual(
    rows.map((r) => r.key),
    ["pr:c2", "item:i1:Review requested", "pr:c1", "page:p1"],
  );
  assert.deepEqual(rows.map(waitingGroup), [
    "reviews",
    "reviews",
    "yours",
    "yours",
  ]);
  assert.equal(
    waitingKinds(rows),
    "1 pull request to review · 1 review · 1 pull request ready to merge · 1 page change",
  );
  const plural = waitingOnYou({
    items: [],
    pages: [],
    requests: [],
    pullRequests: [
      {
        reason: "review_requested" as const,
        pullRequest: { id: "c3", hostUpdatedAt: "2026-11-02" },
      },
      {
        reason: "review_requested" as const,
        pullRequest: { id: "c4", hostUpdatedAt: "2026-11-01" },
      },
      {
        reason: "ready_to_merge" as const,
        pullRequest: { id: "c5", hostUpdatedAt: "2026-11-02" },
      },
      {
        reason: "ready_to_merge" as const,
        pullRequest: { id: "c6", hostUpdatedAt: "2026-11-01" },
      },
    ],
  });
  assert.equal(
    waitingKinds(plural),
    "2 pull requests to review · 2 pull requests ready to merge",
  );
});

void test("codePullRequestAttention surfaces review requests until the person reviews the head", () => {
  const requested = pullRequest({
    requestedReviewers: ["AdaLovelace"],
    checks: { state: "pending", runs: [] },
  });
  const draft = pullRequest({
    draft: true,
    requestedReviewers: ["adalovelace"],
  });
  const merged = pullRequest({
    state: "merged",
    requestedReviewers: ["adalovelace"],
  });
  const reviewedByMeOnHead = pullRequest({
    headSha: "head-2",
    requestedReviewers: ["adalovelace"],
    reviews: [
      {
        id: "r1",
        decision: "approve",
        headSha: "head-2",
        current: true,
        reviewerId: me,
        agentId: null,
        agentName: null,
        agentSessionId: null,
        body: "",
        createdAt: "2026-11-05T00:00:00Z",
      },
    ],
  });
  // An agent's review or an earlier head's review does not answer my request.
  const reviewedByAgentOrOlderHead = pullRequest({
    headSha: "head-2",
    requestedReviewers: ["adalovelace"],
    reviews: [
      {
        id: "r2",
        decision: "approve",
        headSha: "head-2",
        current: true,
        reviewerId: me,
        agentId: "hawk",
        agentName: "Hawk",
        agentSessionId: "s-hawk",
        body: "",
        createdAt: "2026-11-05T00:00:00Z",
      },
      {
        id: "r3",
        decision: "approve",
        headSha: "head-1",
        current: false,
        reviewerId: me,
        agentId: null,
        agentName: null,
        agentSessionId: null,
        body: "",
        createdAt: "2026-11-04T00:00:00Z",
      },
    ],
  });
  const result = codePullRequestAttention({
    pullRequests: [
      requested,
      draft,
      merged,
      reviewedByMeOnHead,
      reviewedByAgentOrOlderHead,
    ],
    userId: me,
    myLogins: new Set(["AdaLovelace"]),
    agentOwner: () => undefined,
    repositoryProjectIds: () => [],
    autonomyLevel: () => "assist",
    canMergeProject: () => false,
  });
  assert.deepEqual(
    result.map((e) => [e.pullRequest.id, e.reason]),
    [
      [requested.id, "review_requested"],
      [reviewedByAgentOrOlderHead.id, "review_requested"],
    ],
  );
});

void test("a green pull request its fleet holds for approval waits on whoever may approve it, on Autopilot too", () => {
  const held = pullRequest({
    agentId: "agent-1",
    agentSessionId: "session-1",
    checks: { state: "success", runs: [] },
  });
  const reason = "Shift requires approval.";
  const waiting = (
    mine: boolean,
    canMerge: boolean,
    pr = held,
    merge: string | null = reason,
  ) =>
    codePullRequestAttention({
      pullRequests: [pr],
      userId: me,
      myLogins: new Set<string>(),
      agentOwner: () => me,
      repositoryProjectIds: () => ["native"],
      autonomyLevel: () => "autopilot",
      canMergeProject: () => canMerge,
      fleetApproval: () => ({ merge, autopilot: reason, mine }),
    }).map((e) => e.reason);
  assert.deepEqual(waiting(true, true), ["review_requested"]);
  // The fleet may also push to a pull request a person opened.
  assert.deepEqual(waiting(true, true, pullRequest()), ["review_requested"]);
  // The person who asked for the work may not approve it themselves.
  assert.deepEqual(waiting(false, true), []);
  assert.deepEqual(waiting(true, false), []);
  // Only Autopilot is held, and this one is on it.
  const linked = pullRequest({
    agentSessionId: "session-1",
    links: [{ workItemId: "w", projectId: "native", source: "agent_session" }],
  });
  assert.deepEqual(waiting(true, true, linked, null), ["review_requested"]);
  // A missing check, which an approval does not replace.
  assert.deepEqual(waiting(false, true, linked, null), ["ready_to_merge"]);
  assert.deepEqual(waiting(false, false, linked, null), []);
});

void test("codePullRequestAttention surfaces green unblocked agent PRs for owners and Build mergers", () => {
  const myAgentPr = pullRequest({
    agentId: "forge",
    agentAuthored: true,
    openedById: me,
    links: [
      { workItemId: "w1", projectId: "assist-proj", source: "agent_session" },
    ],
  });
  // Agent transferred away from me: follows current owner, not openedById.
  const transferredAgentPr = pullRequest({
    agentId: "transferred",
    agentAuthored: true,
    openedById: me,
    links: [
      { workItemId: "w2", projectId: "assist-proj", source: "agent_session" },
    ],
  });
  // Agent owner without merge permission in the repository's projects cannot
  // merge it in Lictory, so it does not wait as ready to merge.
  const myAgentNoMergePerm = pullRequest({
    repositoryId: "repo-build-ro",
    agentId: "forge",
    agentAuthored: true,
    openedById: me,
    links: [
      { workItemId: "w2b", projectId: "build-ro", source: "agent_session" },
    ],
  });
  const myAgentUnlinkedRepo = pullRequest({
    repositoryId: "repo-none",
    agentId: "forge",
    agentAuthored: true,
    openedById: me,
  });
  // Someone else's agent in a Build project where I may merge.
  const buildPr = pullRequest({
    repositoryId: "repo-build",
    agentId: "graces-agent",
    agentAuthored: true,
    openedById: "grace",
    links: [
      { workItemId: "w3", projectId: "build-proj", source: "agent_session" },
    ],
  });
  // An unlinked agent PR falls back to its repository's projects for Build.
  const unlinkedBuildPr = pullRequest({
    repositoryId: "repo-build",
    agentId: "graces-agent",
    agentAuthored: true,
    openedById: "grace",
  });
  // Human PR in a Build project without a review request does not wait on me.
  const humanBuildPr = pullRequest({
    repositoryId: "repo-build",
    links: [{ workItemId: "w4", projectId: "build-proj", source: "key" }],
  });
  // Agent PR in a Build project where I cannot merge does not wait on me.
  const buildNoPermPr = pullRequest({
    repositoryId: "repo-build-ro",
    agentId: "graces-agent",
    agentAuthored: true,
    openedById: "grace",
    links: [
      { workItemId: "w5", projectId: "build-ro", source: "agent_session" },
    ],
  });
  // PR linked to Assist in a shared repo also serving Build stays Assist.
  const assistInSharedRepo = pullRequest({
    repositoryId: "repo-shared",
    agentId: "graces-agent",
    agentAuthored: true,
    openedById: "grace",
    links: [
      { workItemId: "w6", projectId: "assist-proj", source: "agent_session" },
    ],
  });
  // Autopilot merges linked agent PRs automatically; does not wait to merge
  // (whether identified by agentId or agentSessionId alone).
  const autopilotPr = pullRequest({
    agentId: "forge",
    agentSessionId: "s-auto",
    agentAuthored: true,
    openedById: me,
    links: [
      { workItemId: "w7", projectId: "auto-proj", source: "agent_session" },
    ],
  });
  const autopilotSessionOnlyPr = pullRequest({
    agentId: null,
    agentSessionId: "s-auto-only",
    agentAuthored: true,
    openedById: me,
    links: [
      { workItemId: "w7b", projectId: "auto-proj", source: "agent_session" },
    ],
  });
  // Blockers suppress ready_to_merge.
  const checksPending = pullRequest({
    agentId: "forge",
    agentAuthored: true,
    checks: { state: "pending", runs: [] },
  });
  const checksNone = pullRequest({
    agentId: "forge",
    agentAuthored: true,
    checks: { state: "none", runs: [] },
  });
  const checksFailed = pullRequest({
    agentId: "forge",
    agentAuthored: true,
    checks: { state: "failure", runs: [] },
  });
  const conflicting = pullRequest({
    agentId: "forge",
    agentAuthored: true,
    mergeable: false,
  });
  const hostChangesRequested = pullRequest({
    agentId: "forge",
    agentAuthored: true,
    reviewDecision: "changes_requested",
  });
  const lictoryChangesRequested = pullRequest({
    agentId: "forge",
    agentAuthored: true,
    headSha: "sha-blocked",
    reviews: [
      {
        id: "r-chg",
        decision: "request_changes",
        headSha: "sha-blocked",
        current: true,
        reviewerId: "grace",
        agentId: "hawk",
        agentName: "Hawk",
        agentSessionId: "s-rev",
        body: "Fix edge case",
        createdAt: "2026-11-05T00:00:00Z",
      },
    ],
  });
  // Both review requested and my green agent PR: appears once as review_requested.
  const bothReviewAndReady = pullRequest({
    agentId: "forge",
    agentAuthored: true,
    requestedReviewers: ["ada"],
  });

  const autonomy: Record<string, AutonomyLevel> = {
    "assist-proj": "assist",
    "build-proj": "build",
    "build-ro": "build",
    "auto-proj": "autopilot",
  };
  const owners: Record<string, string> = {
    forge: me,
    transferred: "grace",
    "graces-agent": "grace",
  };
  const repoProjects: Record<string, string[]> = {
    "repo-1": ["assist-proj"],
    "repo-build": ["build-proj"],
    "repo-build-ro": ["build-ro"],
    "repo-shared": ["assist-proj", "build-proj"],
  };

  const result = codePullRequestAttention({
    pullRequests: [
      myAgentPr,
      transferredAgentPr,
      myAgentNoMergePerm,
      myAgentUnlinkedRepo,
      buildPr,
      unlinkedBuildPr,
      humanBuildPr,
      buildNoPermPr,
      assistInSharedRepo,
      autopilotPr,
      autopilotSessionOnlyPr,
      checksPending,
      checksNone,
      checksFailed,
      conflicting,
      hostChangesRequested,
      lictoryChangesRequested,
      bothReviewAndReady,
    ],
    userId: me,
    myLogins: new Set(["ada"]),
    agentOwner: (id) => owners[id],
    repositoryProjectIds: (id) => repoProjects[id] ?? [],
    autonomyLevel: (id) => autonomy[id] ?? "assist",
    canMergeProject: (id) => id === "assist-proj" || id === "build-proj",
  });

  assert.deepEqual(
    result.map((e) => [e.pullRequest.id, e.reason]),
    [
      [myAgentPr.id, "ready_to_merge"],
      [buildPr.id, "ready_to_merge"],
      [unlinkedBuildPr.id, "ready_to_merge"],
      [bothReviewAndReady.id, "review_requested"],
    ],
  );
});

void test("pullRequestsWaitingLabel expresses the Code slice of the Waiting on you total", () => {
  assert.equal(pullRequestsWaitingLabel(0, 3), null);
  assert.equal(
    pullRequestsWaitingLabel(1, 1),
    "1 waiting on you, a pull request",
  );
  assert.equal(
    pullRequestsWaitingLabel(2, 2),
    "2 waiting on you, all pull requests",
  );
  assert.equal(
    pullRequestsWaitingLabel(1, 4),
    "1 of the 4 waiting on you is a pull request",
  );
  assert.equal(
    pullRequestsWaitingLabel(2, 5),
    "2 of the 5 waiting on you are pull requests",
  );
});
