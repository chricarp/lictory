import type { WorkItem } from "@lictory/core/contracts/protocol";
import {
  categoryOf,
  type Delivery,
  type Project,
} from "@lictory/core/lib/work-items";
import { tr, msg, type Message } from "@lictory/core/i18n/text";

// What Home shows, derived from synchronized state. Each list says how many
// rows exist in all, so Home can show the first few and link to the rest.

type Listed<T> = { rows: T[]; total: number };

type Context = {
  items: readonly WorkItem[];
  projects: readonly Project[];
  delivery: Delivery;
  userId: string;
  // Whether work may start now, by the one rule the
  // server enforces and the item and the agent queue show
  // (`claimability`: agreed scope, readiness, blockers, no live claim).
  startable?: (item: WorkItem) => boolean;
};

const newest = (a: { updatedAt: string }, b: { updatedAt: string }) =>
  b.updatedAt.localeCompare(a.updatedAt);

function first<T>(all: T[], limit: number): Listed<T> {
  return { rows: all.slice(0, limit), total: all.length };
}

type LiveSession = {
  id: string;
  workItemId: string | null;
  status: string;
  updatedAt: string;
};

// A session that is on its way or at work; one that waits on somebody else
// is held up, not over.
const live = new Set(["queued", "assigned", "running", "waiting"]);

export type Progress<S> = {
  key: string;
  at: string;
  item?: WorkItem;
  session?: S;
};

// What moves now, one row for each piece of work whoever does it: agents at
// work, and work assigned to me that has started. An agent working on my
// item is that item's row. What already waits on me is not here.
export function inProgress<S extends LiveSession>(
  {
    items,
    projects,
    delivery,
    userId,
    sessions,
    waiting,
    people = true,
  }: Context & {
    sessions: readonly S[];
    waiting: {
      sessions: ReadonlySet<string>;
      items: ReadonlySet<string>;
    };
    // Whether people's own work is followed here too.
    people?: boolean;
  },
  limit: number,
): Listed<Progress<S>> {
  const byId = new Map(projects.map((p) => [p.id, p]));
  const itemById = new Map(items.map((i) => [i.id, i]));
  const rows = new Map<string, Progress<S>>();
  for (const session of sessions) {
    if (!live.has(session.status) || waiting.sessions.has(session.id)) continue;
    const item = session.workItemId
      ? itemById.get(session.workItemId)
      : undefined;
    if (item && waiting.items.has(item.id)) continue;
    const key = item ? `item:${item.id}` : `session:${session.id}`;
    const known = rows.get(key);
    if (known && known.at >= session.updatedAt) continue;
    rows.set(key, { key, at: session.updatedAt, item, session });
  }
  if (people)
    for (const item of items) {
      const key = `item:${item.id}`;
      if (item.archivedAt || item.assigneeId !== userId) continue;
      if (waiting.items.has(item.id) || rows.has(key)) continue;
      if (byId.has(item.projectId) && categoryOf(delivery, item) === "started")
        rows.set(key, { key, at: item.updatedAt, item });
    }
  return first(
    [...rows.values()].sort((a, b) => b.at.localeCompare(a.at)),
    limit,
  );
}

// Work that can start now, by the rule agents claim by (`startable`:
// accepted scope, not started, nothing blocking it, readiness as the
// project's policy asks): mine first, then unassigned. Work assigned to
// someone else is theirs to start. A ready specification nobody accepted
// yet is not here: accepting it is its owner's act, in Waiting on you. Work
// broken down into open children starts through the children.
export function readyToStart(
  {
    items,
    projects,
    delivery,
    userId,
    startable,
  }: Context & { startable: (item: WorkItem) => boolean },
  limit: number,
): Listed<WorkItem> {
  const byId = new Map(projects.map((p) => [p.id, p]));
  const parents = new Set<string>();
  for (const child of items) {
    if (!child.parentId || child.archivedAt) continue;
    const project = byId.get(child.projectId);
    const category = project && categoryOf(delivery, child);
    if (category !== "done" && category !== "canceled")
      parents.add(child.parentId);
  }
  const ready = items.filter((item) => {
    if (item.archivedAt) return false;
    if (item.assigneeId && item.assigneeId !== userId) return false;
    const project = byId.get(item.projectId);
    if (!project) return false;
    return !parents.has(item.id) && startable(item);
  });
  ready.sort(
    (a, b) =>
      Number(b.assigneeId === userId) - Number(a.assigneeId === userId) ||
      newest(a, b),
  );
  return first(ready, limit);
}

// What finished lately and concerns me: my work items that reached done
// (merged and delivered, by the Definition of Done), and agent sessions I
// started or whose agent I own that completed or failed. A failed session
// stays here, with its Retry, until it ages out of the window. Newest first.
export const OUTCOME_DAYS = 7;

type OutcomeSession = {
  id: string;
  agentId: string;
  workItemId?: string | null;
  requestedById: string | null;
  status: string;
  updatedAt: string;
  completedAt: string | null;
};

export type Outcome<S> =
  | { kind: "item"; key: string; at: string; item: WorkItem }
  | {
      kind: "session";
      key: string;
      at: string;
      session: S;
      failed: boolean;
    };

export function recentOutcomes<S extends OutcomeSession>(
  {
    items,
    projects,
    delivery,
    userId,
    sessions,
    agentOwner,
    now,
    waiting,
  }: Context & {
    sessions: readonly S[];
    agentOwner: (agentId: string) => string | null | undefined;
    now: number;
    // Already in "Waiting on you" (a failure to retry, a change to merge):
    // listed once, where there is something to do about it.
    waiting?: { sessions: ReadonlySet<string>; items: ReadonlySet<string> };
  },
  limit: number,
): Listed<Outcome<S>> {
  const since = now - OUTCOME_DAYS * 86_400_000;
  const recent = (at: string) => Date.parse(at) >= since;
  const byId = new Map(projects.map((p) => [p.id, p]));
  const rows: Outcome<S>[] = [];
  for (const item of items) {
    if (item.archivedAt || !recent(item.updatedAt)) continue;
    if (item.assigneeId !== userId && item.createdById !== userId) continue;
    const project = byId.get(item.projectId);
    if (project && categoryOf(delivery, item) === "done")
      rows.push({
        kind: "item",
        key: `item:${item.id}`,
        at: item.updatedAt,
        item,
      });
  }
  // One delivery is one outcome: a completed session whose item is listed
  // as done is that item's row, not a second row with another status word.
  const doneItems = new Set(
    rows.flatMap((r) => (r.kind === "item" ? [r.item.id] : [])),
  );
  for (const session of sessions) {
    if (session.status !== "completed" && session.status !== "failed") continue;
    if (waiting?.sessions.has(session.id)) continue;
    if (session.workItemId && waiting?.items.has(session.workItemId)) continue;
    if (
      session.status === "completed" &&
      session.workItemId &&
      doneItems.has(session.workItemId)
    )
      continue;
    const at = session.completedAt ?? session.updatedAt;
    if (!recent(at)) continue;
    if (
      session.requestedById !== userId &&
      agentOwner(session.agentId) !== userId
    )
      continue;
    rows.push({
      kind: "session",
      key: `session:${session.id}`,
      at,
      session,
      failed: session.status === "failed",
    });
  }
  return first(
    rows.sort((a, b) => b.at.localeCompare(a.at)),
    limit,
  );
}

type PageLike = {
  id: string;
  spaceId: string;
  updatedAt: string;
  archivedAt: string | null;
};

// Pages whose published version changed most recently, in active spaces.
export function recentPages<P extends PageLike>(
  pages: Iterable<P>,
  activeSpaceIds: ReadonlySet<string>,
  limit: number,
): Listed<P> {
  const recent: P[] = [];
  for (const page of pages)
    if (!page.archivedAt && activeSpaceIds.has(page.spaceId)) recent.push(page);
  return first(recent.sort(newest), limit);
}

// Everything waiting on me, in one queue: work items (reviews, requested
// changes, blocking discussions), page changes, code pull requests, and the
// questions agents ask me. Home's and the Inbox's "Waiting on you" show this
// same list, so the greeting, the card and the tab always count the same
// things. It is grouped by what I do about it: agents stopped on my answer
// first, then reviews others wait on, then my own work (a failed session to
// retry, changes requested, blockers, merges); within a group, by urgency
// then newest first.

type WaitingItem = { weight: number; item: { id: string; updatedAt: string } };
type WaitingPage = {
  reason: keyof typeof pageWeight;
  pullRequest: { id: string; updatedAt: string };
};
type WaitingPullRequest = {
  reason: keyof typeof pullRequestWeight;
  pullRequest: { id: string; hostUpdatedAt: string };
};
// An agent's session waiting on me: one entry per question it asks, one
// for the session when it waits for my next message, or one for a session
// I started that failed (I retry it or decide what next).
type WaitingRequest = {
  session: { id: string; updatedAt: string };
  approval?: { id: string; createdAt: string };
  failed?: boolean;
};

export const pageWeight = {
  review_requested: 0,
  review_again: 0,
  changes_requested: 1,
  ready_to_merge: 3,
} as const;

const pullRequestWeight = {
  review_requested: 0,
  ready_to_merge: 3,
} as const;

export type Waiting<I, P, R, C = WaitingPullRequest> =
  | { kind: "agent"; key: string; weight: number; at: string; request: R }
  | { kind: "item"; key: string; weight: number; at: string; entry: I }
  | { kind: "page"; key: string; weight: number; at: string; entry: P }
  | { kind: "pullRequest"; key: string; weight: number; at: string; entry: C };

export function waitingOnYou<
  I extends WaitingItem & { reason: string },
  P extends WaitingPage,
  R extends WaitingRequest,
  C extends WaitingPullRequest = WaitingPullRequest,
>({
  items,
  pages,
  requests,
  pullRequests = [],
}: {
  items: readonly I[];
  pages: readonly P[];
  requests: readonly R[];
  pullRequests?: readonly C[];
}): Waiting<I, P, R, C>[] {
  const rows: Waiting<I, P, R, C>[] = [
    ...requests.map((request) => ({
      kind: "agent" as const,
      key: request.approval
        ? `agent:${request.approval.id}`
        : request.failed
          ? `agent:failed:${request.session.id}`
          : `agent:session:${request.session.id}`,
      // A live agent waiting is stopped: first. A failure waits like a
      // review does.
      weight: request.failed ? 0 : -1,
      at: request.approval?.createdAt ?? request.session.updatedAt,
      request,
    })),
    ...items.map((entry) => ({
      kind: "item" as const,
      key: `item:${entry.item.id}:${entry.reason}`,
      weight: entry.weight,
      at: entry.item.updatedAt,
      entry,
    })),
    ...pages.map((entry) => ({
      kind: "page" as const,
      key: `page:${entry.pullRequest.id}`,
      weight: pageWeight[entry.reason],
      at: entry.pullRequest.updatedAt,
      entry,
    })),
    ...pullRequests.map((entry) => ({
      kind: "pullRequest" as const,
      key: `pr:${entry.pullRequest.id}`,
      weight: pullRequestWeight[entry.reason],
      at: entry.pullRequest.hostUpdatedAt,
      entry,
    })),
  ];
  return rows.sort(
    (a, b) =>
      groupOrder[waitingGroup(a)] - groupOrder[waitingGroup(b)] ||
      a.weight - b.weight ||
      b.at.localeCompare(a.at),
  );
}

export type WaitingGroup = "agents" | "reviews" | "yours";
const groupOrder: Record<WaitingGroup, number> = {
  agents: 0,
  reviews: 1,
  yours: 2,
};
// Waiting on you's headings, in the queue's order.
export const waitingGroupLabels: Record<WaitingGroup, Message> = {
  agents: msg("Agents waiting on you"),
  reviews: msg("Reviews"),
  yours: msg("Your work"),
};

export function waitingGroup(
  row: Waiting<
    WaitingItem & { reason: string },
    WaitingPage,
    WaitingRequest,
    WaitingPullRequest
  >,
): WaitingGroup {
  if (row.kind === "agent") return row.request.failed ? "yours" : "agents";
  if (row.kind === "page")
    return row.entry.reason === "review_requested" ||
      row.entry.reason === "review_again"
      ? "reviews"
      : "yours";
  if (row.kind === "pullRequest")
    return row.entry.reason === "review_requested" ? "reviews" : "yours";
  return row.entry.reason === "review_requested" ? "reviews" : "yours";
}

// What a list of waiting rows holds, by kind, for rows Home does not show
// ("2 blocked items · 1 failed session"): the count above the card and the
// rows in it reconcile without opening the Inbox. Kinds in the queue's
// order; each named once with its count.
const kindCounts = {
  failed: (count: number) =>
    tr(
      {
        one: "{count} failed agent session",
        other: "{count} failed agent sessions",
      },
      { count },
    ),
  request: (count: number) =>
    tr(
      {
        one: "{count} request from an agent",
        other: "{count} requests from agents",
      },
      { count },
    ),
  page: (count: number) =>
    tr(
      { one: "{count} page change", other: "{count} page changes" },
      { count },
    ),
  pullRequestReview: (count: number) =>
    tr(
      {
        one: "{count} pull request to review",
        other: "{count} pull requests to review",
      },
      { count },
    ),
  pullRequestReady: (count: number) =>
    tr(
      {
        one: "{count} pull request ready to merge",
        other: "{count} pull requests ready to merge",
      },
      { count },
    ),
  review: (count: number) =>
    tr({ one: "{count} review", other: "{count} reviews" }, { count }),
  blocked: (count: number) =>
    tr(
      { one: "{count} blocked item", other: "{count} blocked items" },
      { count },
    ),
  changesRequested: (count: number) =>
    tr(
      {
        one: "{count} item with changes requested",
        other: "{count} items with changes requested",
      },
      { count },
    ),
  ready: (count: number) =>
    tr(
      {
        one: "{count} item ready for delivery",
        other: "{count} items ready for delivery",
      },
      { count },
    ),
  other: (count: number) =>
    tr(
      { one: "{count} item to check", other: "{count} items to check" },
      { count },
    ),
};
const itemKinds: Record<string, keyof typeof kindCounts> = {
  review_requested: "review",
  blocked: "blocked",
  changes_requested: "changesRequested",
  ready: "ready",
};

export function waitingKinds(
  rows: readonly Waiting<
    WaitingItem & { reason: string },
    WaitingPage,
    WaitingRequest,
    WaitingPullRequest
  >[],
): string {
  const counts = new Map<keyof typeof kindCounts, number>();
  const add = (kind: keyof typeof kindCounts) =>
    counts.set(kind, (counts.get(kind) ?? 0) + 1);
  for (const row of rows) {
    if (row.kind === "agent") add(row.request.failed ? "failed" : "request");
    else if (row.kind === "page") add("page");
    else if (row.kind === "pullRequest")
      add(
        row.entry.reason === "review_requested"
          ? "pullRequestReview"
          : "pullRequestReady",
      );
    else add(itemKinds[row.entry.reason] ?? "other");
  }
  return [...counts]
    .map(([kind, count]) => kindCounts[kind](count))
    .join(" · ");
}
