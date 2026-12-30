import { Link } from "@lictory/platform/lib/navigation";
import { useMemo, useState } from "react";
import { Button } from "@lictory/ui/button";
import { toast } from "@lictory/ui/toast";
import { callCapability } from "@lictory/core/capabilities/client";
import { reviewState } from "@lictory/core/code/merge-rules";
import { agentSession } from "@lictory/core/contracts/state-machines";
import {
  CircleAlert,
  CircleCheckBig,
  CircleX,
  FileText,
  GitPullRequest,
  MessageSquareWarning,
  RotateCcw,
  ShieldAlert,
} from "lucide-react";
import { EmptyState } from "@lictory/ui/primitives";
import { paths } from "@lictory/core/lib/paths";
import { identifier, needsMyReview } from "@lictory/core/lib/work-items";
import type { WorkItem } from "@lictory/core/contracts/protocol";
import { lifecycleStage, readyForSelection } from "@lictory/core/lib/lifecycle";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import { useKeepFocus } from "@lictory/platform/lib/keep-focus";
import { lastCall } from "@lictory/platform/lib/last-call";
import { ListRow } from "@lictory/platform/components/shell/list-row";
import { AgentAvatar } from "@lictory/platform/components/identity/actor";
import type {
  AgentEntity,
  RunnerEntity,
  SessionEntity,
} from "@lictory/core/factory/entities";
import {
  asSentence,
  sessionOutcome,
  titleBeside,
  useItemKey,
  useSessionHref,
} from "@lictory/platform/components/factory/parts";
import { failedForMe } from "@lictory/platform/components/factory/overview-blocks";
import { ApprovalRequest } from "@lictory/platform/components/shell/approval-request";
import {
  waitingGroup,
  waitingGroupLabels,
  waitingOnYou,
  type WaitingGroup,
} from "@lictory/platform/components/shell/home/derive";
import { SectionCaption } from "@lictory/platform/components/shell/panel";
import {
  useFactory,
  waitingOnMe,
} from "@lictory/platform/components/factory/store";
import {
  usePageAttention,
  type PageAttentionEntry,
} from "@lictory/platform/components/knowledge/page-attention";
import type { CodePullRequestAttentionReason } from "@lictory/platform/components/code/attention";
import { useCodeAttention } from "@lictory/platform/components/code/code-attention";
import { useChangePlace } from "@lictory/platform/components/code/change-href";
import { tr, trc, msg, errorText, type Message } from "@lictory/core/i18n/text";

type ItemReason =
  | "review_requested"
  | "suggestion"
  | "changes_requested"
  | "blocked"
  | "scope_changed"
  | "unready"
  | "ready";
const itemReasons: Record<ItemReason, Message> = {
  review_requested: msg("Review requested"),
  suggestion: msg("Suggestion to accept"),
  changes_requested: msg("Changes requested"),
  blocked: msg("Blocked"),
  scope_changed: msg("Scope changed after commitment"),
  unready: msg("Requirements need attention"),
  ready: msg("Ready for delivery"),
};

type Entry = {
  item: WorkItem;
  reason: ItemReason;
  detail: string;
  icon: React.ReactNode;
  weight: number;
};

const blockingCount = (n: number) =>
  tr(
    {
      one: "{count} blocking discussion open",
      other: "{count} blocking discussions open",
    },
    { count: n },
  );

// What needs my attention right now, derived from synchronized state.
// Deliberately narrow: review requests, blocked items I own, requested changes
// on my items, items of mine that became ready. An entry disappears when the
// underlying state resolves, unlike notifications, which record events.
export function useAttention() {
  const { items, userId, disciplineIds, delivery, projects, memberName } =
    useWorkspace();
  return attention(
    items,
    userId,
    disciplineIds,
    delivery,
    projects,
    memberName,
  );
}

type Workspace = ReturnType<typeof useWorkspace>;

// Computed once per change for the sidebar's badge, Home and the Inbox.
let lastAttention: Entry[] = [];
let entryCache = {
  inputs: [] as unknown[],
  of: new WeakMap<WorkItem, Entry | null>(),
};
const attention = lastCall(
  (
    items: WorkItem[],
    userId: string,
    disciplineIds: string[],
    delivery: Workspace["delivery"],
    projects: Workspace["projects"],
    memberName: Workspace["memberName"],
  ): Entry[] => {
    const mine = (i: WorkItem) =>
      i.assigneeId === userId || i.createdById === userId;
    const active = new Set(projects.map((p) => p.id));
    // Each item's entry is kept while the item and these inputs are the
    // same object: a change derives the entries of the items it changed.
    const inputs = [userId, disciplineIds, delivery, memberName];
    if (!inputs.every((value, index) => value === entryCache.inputs[index]))
      entryCache = { inputs, of: new WeakMap() };
    const entryOf = (item: WorkItem): Entry | null => {
      const found: Entry[] = [];
      const stage = lifecycleStage(item, delivery);
      if (needsMyReview(item, userId, disciplineIds)) {
        const pending = item.reviews.filter(
          (r) =>
            r.status !== "completed" &&
            r.status !== "cancelled" &&
            r.assigneeIds.some(
              (id) => id === userId || disciplineIds.includes(id),
            ),
        );
        const suggestion = item.suggestionReviewerIds.includes(userId);
        // Who waits on me: the people who asked (a review requested by
        // policy has nobody to name).
        const requesters = [
          ...new Set(
            pending
              .map((r) => r.requestedById)
              .filter((id): id is string => !!id && id !== userId),
          ),
        ].map((id) => memberName(id));
        // Blocking discussions on what I review wait on my answer too.
        const blocking =
          item.blockingThreads > 0 && blockingCount(item.blockingThreads);
        found.push({
          item,
          reason: pending.length ? "review_requested" : "suggestion",
          detail: (pending.length
            ? [
                requesters.length > 0 &&
                  tr("By {names}", { names: requesters.join(", ") }),
                pending.map((r) => r.responsibility).join(", "),
                tr("revision {number}", { number: item.revisionNumber }),
                suggestion && tr("a suggestion to accept"),
                blocking,
              ]
            : [tr("Accept or reject it"), blocking]
          )
            .filter(Boolean)
            .join(" · "),
          icon: <ShieldAlert className="size-4 text-primary" />,
          weight: 0,
        });
        return found[0] ?? null;
      }
      if (
        mine(item) &&
        item.reviews.some((r) => r.status === "changes_requested")
      )
        found.push({
          item,
          reason: "changes_requested",
          detail: item.reviews
            .filter((r) => r.status === "changes_requested")
            .map((r) => r.responsibility)
            .join(", "),
          icon: <MessageSquareWarning className="size-4 text-warning" />,
          weight: 1,
        });
      else if (mine(item) && item.blockingThreads > 0)
        found.push({
          item,
          reason: "blocked",
          detail: blockingCount(item.blockingThreads),
          icon: <CircleAlert className="size-4 text-destructive" />,
          weight: 2,
        });
      else if (
        mine(item) &&
        stage !== "completed" &&
        stage !== "canceled" &&
        Boolean(
          item.committedRevisionId &&
          item.committedRevisionId !== item.revisionId,
        )
      )
        found.push({
          item,
          reason: "scope_changed",
          detail: tr(
            "Compare the current specification with the committed scope",
          ),
          icon: <MessageSquareWarning className="size-4 text-warning" />,
          weight: 2,
        });
      else if (
        mine(item) &&
        stage === "underway" &&
        item.refinementState &&
        item.refinementState !== "ready"
      )
        found.push({
          item,
          reason: "unready",
          detail: tr("Underway · {passed}/{total} readiness checks pass", {
            passed: item.readinessPassed,
            total: item.readinessTotal,
          }),
          icon: <CircleAlert className="size-4 text-warning" />,
          weight: 2,
        });
      else if (mine(item) && readyForSelection(item, delivery))
        found.push({
          item,
          reason: "ready",
          detail: tr("{passed}/{total} checks pass", {
            passed: item.readinessPassed,
            total: item.readinessTotal,
          }),
          icon: <CircleCheckBig className="size-4 text-success" />,
          weight: 3,
        });
      return found[0] ?? null;
    };
    const list: Entry[] = [];
    for (const item of items) {
      if (item.archivedAt) continue;
      if (!active.has(item.projectId)) continue;
      let entry = entryCache.of.get(item);
      if (entry === undefined) {
        entry = entryOf(item);
        entryCache.of.set(item, entry);
      }
      if (entry) list.push(entry);
    }
    list.sort(
      (a, b) =>
        a.weight - b.weight || b.item.updatedAt.localeCompare(a.item.updatedAt),
    );
    // A change elsewhere leaves the list as it was: what is derived from it
    // (the badges, Waiting on you) is not computed again.
    const same =
      list.length === lastAttention.length &&
      list.every(
        (entry, index) =>
          entry.item === lastAttention[index]!.item &&
          entry.reason === lastAttention[index]!.reason &&
          entry.detail === lastAttention[index]!.detail,
      );
    if (!same) lastAttention = list;
    return lastAttention;
  },
);

const pageReasons: Record<
  PageAttentionEntry["reason"],
  { reason: Message; detail: Message; icon: React.ReactNode }
> = {
  review_requested: {
    reason: msg("Review requested"),
    detail: msg("A page change awaits your review"),
    icon: <ShieldAlert className="size-4 text-primary" />,
  },
  review_again: {
    reason: msg("Review again"),
    detail: msg("The page change was updated after your review"),
    icon: <ShieldAlert className="size-4 text-primary" />,
  },
  changes_requested: {
    reason: msg("Changes requested"),
    detail: msg("A reviewer asked for changes to your page change"),
    icon: <MessageSquareWarning className="size-4 text-warning" />,
  },
  ready_to_merge: {
    reason: msg("Ready to merge"),
    detail: msg("Your page change is approved and nothing blocks it"),
    icon: <CircleCheckBig className="size-4 text-success" />,
  },
};

const codePullRequestReasons: Record<
  CodePullRequestAttentionReason,
  { reason: Message; icon: React.ReactNode }
> = {
  review_requested: {
    reason: msg("Review requested"),
    icon: <GitPullRequest aria-hidden className="size-4 text-primary" />,
  },
  ready_to_merge: {
    reason: msg("Ready to merge"),
    icon: <GitPullRequest aria-hidden className="size-4 text-success" />,
  },
};

// An agent's session waiting on me: one per question, or the session itself
// when it waits for my next message.
type AgentRequest = {
  session: SessionEntity;
  approval?: SessionEntity["approvals"][number];
  agent?: AgentEntity;
  runner?: RunnerEntity;
  // A session I started that failed: mine to retry or leave.
  failed?: boolean;
};

// Everything waiting on me, as one queue (see `waitingOnYou`): Home and the
// Inbox's "Waiting on you" read this, so they never disagree. What belongs to
// a part of Lictory the organization does not use waits on nobody.
export function useWaitingOnYou() {
  const { userId, organization } = useWorkspace();
  const { work, factory } = organization.parts;
  const items = useAttention();
  const pages = usePageAttention();
  const pullRequests = useCodeAttention();
  const { sessions, agentById, runnerById } = useFactory();
  return useMemo(() => {
    const requests = waitingOnMe(sessions, agentById, userId).flatMap(
      (session): AgentRequest[] => {
        const context = {
          session,
          agent: agentById.get(session.agentId),
          runner: session.runnerId
            ? runnerById.get(session.runnerId)
            : undefined,
        };
        // Without a question, it waits for my next message.
        return session.approvals.length
          ? session.approvals.map((approval) => ({ ...context, approval }))
          : [{ ...context, approval: undefined }];
      },
    );
    const failures = failedForMe(sessions, userId).map(
      (session): AgentRequest => ({
        session,
        agent: agentById.get(session.agentId),
        failed: true,
      }),
    );
    return waitingOnYou({
      items: work ? items : [],
      pages: work ? pages : [],
      requests: factory ? [...requests, ...failures] : [],
      pullRequests: factory ? pullRequests : [],
    });
  }, [
    items,
    pages,
    pullRequests,
    sessions,
    agentById,
    runnerById,
    userId,
    work,
    factory,
  ]);
}

export type WaitingRow = ReturnType<typeof useWaitingOnYou>[number];

// One entry of the queue: a work item or a page change as a row, an agent's
// question as a compact `ApprovalRequest` (reviewed in place before it can
// be approved). The link names why the row is here, then what it is.
export function WaitingRowView({ row }: { row: WaitingRow }) {
  const { projects, organization } = useWorkspace();
  const itemKey = useItemKey();
  const sessionHref = useSessionHref();
  const changePlace = useChangePlace();
  if (row.kind === "agent") {
    const { session, approval, agent, runner, failed } = row.request;
    const key = itemKey(session.workItemId);
    if (failed)
      return (
        <ListRow
          href={sessionHref(session)}
          leading={<CircleX className="size-4 text-destructive" />}
          identifier={key}
          title={
            <>
              <span className="sr-only">{trc("session", "Failed")} · </span>
              {titleBeside(session.title, key)}
            </>
          }
          meta={
            <>
              <span className="shrink-0 font-medium text-foreground/80">
                {agent
                  ? tr("{agent} failed", { agent: agent.name })
                  : tr("The agent failed")}
              </span>
              <span className="truncate">
                {asSentence(sessionOutcome(session))}
              </span>
            </>
          }
          time={session.completedAt ?? session.updatedAt}
          // It waits on me to retry it: the row does that in place, always
          // shown like the Review and Answer of the rows beside it (row
          // actions appear only on hover, and a phone has none).
          chips={
            agentSession.allows(session.status, "retry") &&
            // A dispatched session is retried from the agent queue.
            !session.startedByPolicy?.claimId && (
              <RetrySession sessionId={session.id} />
            )
          }
        />
      );
    if (!approval)
      return (
        <ListRow
          href={sessionHref(session)}
          leading={agent ? <AgentAvatar agent={agent} size={20} /> : undefined}
          identifier={key}
          title={titleBeside(session.title, key)}
          meta={
            agent
              ? tr("{agent} is waiting for your next message", {
                  agent: agent.name,
                })
              : tr("An agent is waiting for your next message")
          }
          time={session.updatedAt}
        />
      );
    return (
      <ApprovalRequest
        compact
        session={session}
        approval={approval}
        agent={agent}
        runner={runner}
      />
    );
  }
  if (row.kind === "page") {
    const entry = row.entry;
    const { reason: why, icon } = pageReasons[entry.reason];
    const reason = tr(why);
    const pr = entry.pullRequest;
    return (
      <ListRow
        href={`${paths.spacePage(organization.slug, entry.space.slug, entry.page.id)}/history?view=pulls&pr=${pr.id}`}
        leading={icon}
        title={
          <>
            <span className="sr-only">
              {reason} · {tr("Page")} ·{" "}
            </span>
            {entry.page.title || tr("Untitled")}
          </>
        }
        meta={
          <>
            <span className="shrink-0 font-medium text-foreground/80">
              {reason}
            </span>
            <span className="flex min-w-0 items-center gap-1">
              <FileText aria-hidden className="size-3 shrink-0" />
              <span className="truncate">
                {pr.title} · {entry.space.name}
              </span>
            </span>
          </>
        }
        time={pr.updatedAt}
      />
    );
  }
  if (row.kind === "pullRequest") {
    const { pullRequest: pr, reason: codeReason, authorLabel } = row.entry;
    const { reason: why, icon } = codePullRequestReasons[codeReason];
    const reason = tr(why);
    const noun =
      pr.provider === "lictory"
        ? trc("noun", "Change")
        : pr.provider === "gitlab"
          ? tr("Merge request")
          : tr("Pull request");
    const place = changePlace(pr);
    return (
      <ListRow
        href={place.href}
        leading={icon}
        identifier={place.key ?? `#${pr.number}`}
        title={
          <>
            <span className="sr-only">
              {reason} · {noun} ·{" "}
            </span>
            {titleBeside(pr.title, place.key)}
          </>
        }
        meta={
          <>
            <span className="shrink-0 font-medium text-foreground/80">
              {reason}
            </span>
            {authorLabel && <span className="shrink-0">{authorLabel}</span>}
            <span className="truncate font-mono">{pr.repositoryFullName}</span>
            {codeReason === "ready_to_merge" && (
              <span className="shrink-0">
                {reviewState(pr) === "approved"
                  ? pr.checks.state === "none"
                    ? tr("No checks ran, approved")
                    : tr("Checks passed, approved")
                  : pr.checks.state === "none"
                    ? tr("No checks ran")
                    : tr("Checks passed")}
              </span>
            )}
          </>
        }
        time={pr.hostUpdatedAt}
      />
    );
  }
  const { item, detail, icon } = row.entry;
  const reason = tr(itemReasons[row.entry.reason]);
  const project = projects.find((p) => p.id === item.projectId);
  const key = identifier(project, item.number);
  const href = paths.item(organization.slug, project?.key ?? "", key);
  return (
    <ListRow
      href={href}
      // A blocked item of mine has a next step like the rows beside it:
      // its blocking discussions, answered or resolved on the item.
      chips={
        row.entry.reason === "blocked" && (
          <Button
            size="sm"
            variant="secondary"
            render={<Link href={href} />}
            // The name starts with the visible label (WCAG 2.5.3), then
            // says which item's blocking discussions it opens.
            aria-label={tr(
              {
                one: "Open discussion: blocking {key}",
                other: "Open discussions: blocking {key}",
              },
              { count: item.blockingThreads, key },
            )}
          >
            {tr(
              { one: "Open discussion", other: "Open discussions" },
              { count: item.blockingThreads },
            )}
          </Button>
        )
      }
      leading={icon}
      identifier={key}
      title={
        <>
          <span className="sr-only">{reason} · </span>
          {item.title}
        </>
      }
      meta={
        <>
          <span className="shrink-0 font-medium text-foreground/80">
            {reason}
          </span>
          <span className="truncate">{detail}</span>
        </>
      }
      time={item.updatedAt}
    />
  );
}

// Consecutive rows of one group (the queue is already in group order).
function groupRows(rows: readonly WaitingRow[]) {
  const groups: { group: WaitingGroup; rows: WaitingRow[] }[] = [];
  for (const row of rows) {
    const group = waitingGroup(row);
    const last = groups.at(-1);
    if (last?.group === group) last.rows.push(row);
    else groups.push({ group, rows: [row] });
  }
  return groups;
}

export function AttentionList({ rows }: { rows: readonly WaitingRow[] }) {
  // Rendered incrementally: very large organizations can have thousands of
  // items, but attention is scarce; the first page is what matters.
  const PAGE = 50;
  const [shown, setShown] = useState(PAGE);
  const keepFocus = useKeepFocus<HTMLDivElement>();
  return (
    <div {...keepFocus} className="h-full overflow-y-auto outline-none">
      {rows.length === 0 ? (
        <EmptyState
          illustration="inbox"
          title={tr("Nothing needs your attention")}
        />
      ) : (
        // One list, in groups by what I do about it (the queue's order):
        // agents stopped on my answer, reviews others wait on, my own work.
        <ul
          aria-label={tr("Waiting on you")}
          className="mx-auto w-full max-w-5xl"
        >
          {groupRows(rows.slice(0, shown)).map(({ group, rows: inGroup }) => (
            <li key={group} className="pt-4 first:pt-2">
              <SectionCaption
                as="h2"
                count={inGroup.length}
                className="mb-1 px-3.5"
              >
                {tr(waitingGroupLabels[group])}
              </SectionCaption>
              <ul
                aria-label={tr(waitingGroupLabels[group])}
                className="divide-y divide-border/70"
              >
                {inGroup.map((row) => (
                  <WaitingRowView key={row.key} row={row} />
                ))}
              </ul>
            </li>
          ))}
        </ul>
      )}
      {rows.length > shown && (
        <div className="flex items-center justify-center gap-3 border-t px-4 py-3 text-xs text-muted-foreground">
          {tr("Showing {shown} of {count}", { shown, count: rows.length })}
          <Button
            size="sm"
            variant="secondary"
            onClick={() => setShown((n) => n + PAGE)}
          >
            {tr("Show {count} more", {
              count: Math.min(PAGE, rows.length - shown),
            })}
          </Button>
        </div>
      )}
    </div>
  );
}

// Runs a failed session again from its task, as the session page's Retry.
function RetrySession({ sessionId }: { sessionId: string }) {
  const { organization } = useWorkspace();
  const [busy, setBusy] = useState(false);
  return (
    <Button
      size="sm"
      variant="secondary"
      disabled={busy}
      title={tr(
        "Runs it again from the task and resends your earlier messages",
      )}
      onClick={async () => {
        setBusy(true);
        try {
          await callCapability("retryAgentSession", {
            organizationId: organization.id,
            sessionId,
          });
        } catch (error) {
          setBusy(false);
          toast({
            type: "error",
            title: tr("The session was not retried"),
            description: errorText(error, tr("Try again.")),
          });
        }
      }}
    >
      <RotateCcw className="size-3.5" aria-hidden /> {tr("Retry")}
    </Button>
  );
}
