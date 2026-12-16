import { Link } from "@lictory/platform/lib/navigation";
import { useRouter, useSearchParams } from "@lictory/platform/lib/navigation";
import { useMemo, useState, useSyncExternalStore } from "react";
import { Tabs, TabsPanel } from "@ui-sdk/react/tabs";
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
  Inbox as InboxIcon,
  MessageSquareWarning,
  RotateCcw,
  Settings2,
  ShieldAlert,
} from "lucide-react";
import { useUnreadNotifications } from "@lictory/platform/components/notifications/client";
import { NotificationFeed } from "@lictory/platform/components/notifications/notifications";
import { EmptyState } from "@lictory/ui/primitives";
import { paths } from "@lictory/core/lib/paths";
import { identifier, needsMyReview } from "@lictory/core/lib/work-items";
import type { WorkItem } from "@lictory/core/contracts/protocol";
import { lifecycleStage, readyForSelection } from "@lictory/core/lib/lifecycle";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import { lastCall } from "@lictory/platform/lib/last-call";
import {
  PageHeader,
  PageTabs,
} from "@lictory/platform/components/shell/page-header";
import { ListRow } from "@lictory/platform/components/shell/list-row";
import { AgentAvatar } from "@lictory/platform/components/identity/actor";
import { factoryPaths } from "@lictory/platform/components/factory/paths";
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
import { codePaths } from "@lictory/platform/components/code/parts";

type Entry = {
  item: WorkItem;
  reason: string;
  detail: string;
  icon: React.ReactNode;
  weight: number;
};

const blockingCount = (n: number) =>
  `${n} blocking discussion${n > 1 ? "s" : ""} open`;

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
        const blocking = item.blockingThreads
          ? ` · ${blockingCount(item.blockingThreads)}`
          : "";
        found.push({
          item,
          reason: pending.length ? "Review requested" : "Suggestion to accept",
          detail: pending.length
            ? `${requesters.length ? `By ${requesters.join(", ")} · ` : ""}${pending.map((r) => r.responsibility).join(", ")} · revision ${item.revisionNumber}${suggestion ? " · a suggestion to accept" : ""}${blocking}`
            : `Accept or reject it${blocking}`,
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
          reason: "Changes requested",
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
          reason: "Blocked",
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
          reason: "Scope changed after commitment",
          detail: "Compare the current specification with the committed scope",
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
          reason: "Requirements need attention",
          detail: `Underway · ${item.readinessPassed}/${item.readinessTotal} readiness checks pass`,
          icon: <CircleAlert className="size-4 text-warning" />,
          weight: 2,
        });
      else if (mine(item) && readyForSelection(item, delivery))
        found.push({
          item,
          reason: "Ready for delivery",
          detail: `${item.readinessPassed}/${item.readinessTotal} checks pass`,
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
  { reason: string; detail: string; icon: React.ReactNode }
> = {
  review_requested: {
    reason: "Review requested",
    detail: "A page change awaits your review",
    icon: <ShieldAlert className="size-4 text-primary" />,
  },
  review_again: {
    reason: "Review again",
    detail: "The page change was updated after your review",
    icon: <ShieldAlert className="size-4 text-primary" />,
  },
  changes_requested: {
    reason: "Changes requested",
    detail: "A reviewer asked for changes to your page change",
    icon: <MessageSquareWarning className="size-4 text-warning" />,
  },
  ready_to_merge: {
    reason: "Ready to merge",
    detail: "Your page change is approved and nothing blocks it",
    icon: <CircleCheckBig className="size-4 text-success" />,
  },
};

const codePullRequestReasons: Record<
  CodePullRequestAttentionReason,
  { reason: string; icon: React.ReactNode }
> = {
  review_requested: {
    reason: "Review requested",
    icon: <GitPullRequest aria-hidden className="size-4 text-primary" />,
  },
  ready_to_merge: {
    reason: "Ready to merge",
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
// Inbox's "Waiting on you" read this, so they never disagree.
export function useWaitingOnYou() {
  const { userId } = useWorkspace();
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
      items,
      pages,
      requests: [...requests, ...failures],
      pullRequests,
    });
  }, [items, pages, pullRequests, sessions, agentById, runnerById, userId]);
}

export type WaitingRow = ReturnType<typeof useWaitingOnYou>[number];

// One entry of the queue: a work item or a page change as a row, an agent's
// question as a compact `ApprovalRequest` (reviewed in place before it can
// be approved). The link names why the row is here, then what it is.
export function WaitingRowView({ row }: { row: WaitingRow }) {
  const { projects, organization } = useWorkspace();
  const itemKey = useItemKey();
  if (row.kind === "agent") {
    const { session, approval, agent, runner, failed } = row.request;
    const key = itemKey(session.workItemId);
    if (failed)
      return (
        <ListRow
          href={factoryPaths.session(organization.slug, session.id)}
          leading={<CircleX className="size-4 text-destructive" />}
          identifier={key}
          title={
            <>
              <span className="sr-only">Failed · </span>
              {titleBeside(session.title, key)}
            </>
          }
          meta={
            <>
              <span className="shrink-0 font-medium text-foreground/80">
                {agent?.name ?? "The agent"} failed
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
            // A dispatched session is retried from the Factory queue.
            !session.startedByPolicy?.claimId && (
              <RetrySession sessionId={session.id} />
            )
          }
        />
      );
    if (!approval)
      return (
        <ListRow
          href={factoryPaths.session(organization.slug, session.id)}
          leading={agent ? <AgentAvatar agent={agent} size={20} /> : undefined}
          identifier={key}
          title={titleBeside(session.title, key)}
          meta={`${agent?.name ?? "An agent"} is waiting for your next message`}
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
    const { reason, icon } = pageReasons[entry.reason];
    const pr = entry.pullRequest;
    return (
      <ListRow
        href={`${paths.spacePage(organization.slug, entry.space.slug, entry.page.id)}/history?view=pulls&pr=${pr.id}`}
        leading={icon}
        title={
          <>
            <span className="sr-only">{reason} · Page · </span>
            {entry.page.title || "Untitled"}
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
    const { reason, icon } = codePullRequestReasons[codeReason];
    const noun = pr.provider === "gitlab" ? "Merge request" : "Pull request";
    return (
      <ListRow
        href={codePaths.pullRequest(organization.slug, pr.id)}
        leading={icon}
        identifier={`#${pr.number}`}
        title={
          <>
            <span className="sr-only">
              {reason} · {noun} ·{" "}
            </span>
            {pr.title}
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
                  ? "Checks passed, approved"
                  : "Checks passed"}
              </span>
            )}
          </>
        }
        time={pr.hostUpdatedAt}
      />
    );
  }
  const { item, reason, detail, icon } = row.entry;
  const project = projects.find((p) => p.id === item.projectId);
  const key = identifier(project, item.number);
  const href = paths.item(organization.slug, project?.key ?? "", key);
  return (
    <ListRow
      href={href}
      // A blocked item of mine has a next step like the rows beside it:
      // its blocking discussions, answered or resolved on the item.
      chips={
        reason === "Blocked" && (
          <Button
            size="sm"
            variant="secondary"
            render={<Link href={href} />}
            // The name starts with the visible label (WCAG 2.5.3), then
            // says which item's blocking discussions it opens.
            aria-label={`${item.blockingThreads > 1 ? "Open discussions" : "Open discussion"}: blocking ${key}`}
          >
            {item.blockingThreads > 1 ? "Open discussions" : "Open discussion"}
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
  return (
    <div className="h-full overflow-y-auto">
      {rows.length === 0 ? (
        <EmptyState illustration="inbox" title="Nothing needs your attention" />
      ) : (
        // One list, in groups by what I do about it (the queue's order):
        // agents stopped on my answer, reviews others wait on, my own work.
        <ul aria-label="Waiting on you" className="mx-auto w-full max-w-5xl">
          {groupRows(rows.slice(0, shown)).map(({ group, rows: inGroup }) => (
            <li key={group} className="pt-4 first:pt-2">
              <SectionCaption
                as="h2"
                count={inGroup.length}
                className="mb-1 px-3.5"
              >
                {waitingGroupLabels[group]}
              </SectionCaption>
              <ul
                aria-label={waitingGroupLabels[group]}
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
          Showing {shown} of {rows.length}
          <Button
            size="sm"
            variant="secondary"
            onClick={() => setShown((n) => n + PAGE)}
          >
            Show {Math.min(PAGE, rows.length - shown)} more
          </Button>
        </div>
      )}
    </div>
  );
}

type InboxView = "updates" | "waiting";

// One place for everything addressed to me. "Waiting on you" is current work derived
// from live state; "Updates" is the notification history (events, with read
// state). They answer different questions ("what is waiting on me?" vs
// Phones (under Tailwind's `sm`): the header keeps the title and the tabs
// take a row of their own, as on Code and the Factory. One tab list, placed
// by width.
const phoneQuery = "(max-width: 639px)";
function usePhone() {
  return useSyncExternalStore(
    (change) => {
      const query = window.matchMedia(phoneQuery);
      query.addEventListener("change", change);
      return () => query.removeEventListener("change", change);
    },
    () => window.matchMedia(phoneQuery).matches,
    () => false,
  );
}

// "what happened?") but people look for both in the same place. The Inbox
// opens on Waiting on you when something waits on me, else on Updates; `?view=`
// names one, and choosing a tab writes it.
export function Inbox() {
  const { organization } = useWorkspace();
  const router = useRouter();
  const searchParams = useSearchParams();
  const phone = usePhone();
  const waiting = useWaitingOnYou();
  // Once Waiting on you has opened by default it stays, even when its last entry
  // resolves while I look at it.
  const [waitingOpened, setWaitingOpened] = useState(false);
  if (waiting.length > 0 && !waitingOpened) setWaitingOpened(true);
  const asked = searchParams.get("view");
  const view: InboxView =
    asked === "waiting" || asked === "updates"
      ? asked
      : waitingOpened
        ? "waiting"
        : "updates";
  const unread = useUnreadNotifications(organization.id)[organization.id] ?? 0;
  const tabs: { value: InboxView; label: string; count: number }[] = [
    { value: "waiting", label: "Waiting on you", count: waiting.length },
    { value: "updates", label: "Updates", count: unread },
  ];
  const tabBar = <PageTabs label="Inbox view" tabs={tabs} />;
  return (
    <Tabs
      value={view}
      onValueChange={(next) => {
        if (next === null || next === view) return;
        router.replace(paths.inbox(organization.slug, next));
      }}
      className="flex h-full flex-col"
    >
      <PageHeader
        title="Inbox"
        icon={<InboxIcon />}
        tabs={phone ? undefined : tabBar}
        actions={
          <>
            {/* On phones the bar keeps its room for the title; the Updates
                toolbar links the settings there. */}
            <Link
              href={paths.notificationSettings(organization.slug)}
              className="inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-xs font-medium text-muted-foreground focus-ring outline-none hover:bg-muted hover:text-foreground max-sm:hidden"
            >
              <Settings2 className="size-3.5" aria-hidden />
              Notification settings
            </Link>
          </>
        }
      />
      {phone && (
        <div className="flex h-10 shrink-0 items-center border-b px-2">
          {tabBar}
        </div>
      )}
      <TabsPanel value="waiting" className="min-h-0 flex-1">
        <AttentionList rows={waiting} />
      </TabsPanel>
      <TabsPanel value="updates" className="min-h-0 flex-1">
        <NotificationFeed />
      </TabsPanel>
    </Tabs>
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
      title="Runs it again from the task and resends your earlier messages"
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
            title: "The session was not retried",
            description: (error as Error).message,
          });
        }
      }}
    >
      <RotateCcw className="size-3.5" aria-hidden /> Retry
    </Button>
  );
}
