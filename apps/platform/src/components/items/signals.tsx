import {
  CircleAlert,
  MessageSquare,
  ShieldCheck,
  ShieldEllipsis,
  ShieldX,
} from "lucide-react";
import { cn } from "@lictory/core/lib/utils";
import { approvalsCount, reviewState } from "@lictory/core/lib/work-items";
import type { WorkItem } from "@lictory/core/contracts/protocol";
import { tr } from "@lictory/core/i18n/text";

// Compact review + readiness signal for rows. Icons are enough at a glance;
// the title attribute explains them.
// Compact rows show only the one signal that needs attention most: blockers
// first, then the review state; the full row shows every signal.
// Whether the review slot of a row has anything to say: blockers, open
// discussions or review requests.
export function hasReviewSignal(item: WorkItem) {
  return (
    item.blockingThreads > 0 ||
    item.openThreads > 0 ||
    reviewState(item) !== "none"
  );
}

export function ReviewSignal({
  item,
  className,
  compact = false,
}: {
  item: WorkItem;
  className?: string;
  compact?: boolean;
}) {
  const state = reviewState(item);
  const { approved, total } = approvalsCount(item);
  const blocked = item.blockingThreads > 0;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-2 text-xs text-muted-foreground tabular-nums",
        className,
      )}
    >
      {blocked && (
        <span
          className={cn(
            "inline-flex items-center gap-1 text-destructive",
            !compact &&
              "rounded-sm bg-destructive/8 py-0.5 pr-2 pl-1.5 font-medium text-destructive-ink",
          )}
          title={tr(
            {
              one: "{count} blocking discussion",
              other: "{count} blocking discussions",
            },
            { count: item.blockingThreads },
          )}
        >
          <CircleAlert className="size-3.5" />
          {compact
            ? item.blockingThreads
            : tr(
                { one: "{count} blocker", other: "{count} blockers" },
                { count: item.blockingThreads },
              )}
        </span>
      )}
      {item.openThreads > item.blockingThreads && !(compact && blocked) && (
        <span
          className={cn(
            "inline-flex items-center gap-0.5",
            // Below xl a blocked row keeps the blocker and approvals.
            !compact && blocked && "@max-[65rem]/frame:hidden",
          )}
          title={tr(
            {
              one: "{count} open discussion",
              other: "{count} open discussions",
            },
            { count: item.openThreads },
          )}
        >
          <MessageSquare className="size-3.5" />
          {item.openThreads}
        </span>
      )}
      {state !== "none" && !(compact && blocked) && (
        <span
          className={cn(
            "inline-flex items-center gap-0.5",
            state === "approved" && "text-success",
            state === "changes_requested" && "text-warning",
          )}
          title={
            state === "approved"
              ? tr("All reviews approved the current revision")
              : state === "changes_requested"
                ? tr("Changes requested")
                : tr("{approved} of {total} reviews approved", {
                    approved,
                    total,
                  })
          }
        >
          {state === "approved" ? (
            <ShieldCheck className="size-3.5" />
          ) : state === "changes_requested" ? (
            <ShieldX className="size-3.5" />
          ) : (
            <ShieldEllipsis className="size-3.5" />
          )}
          {approved}/{total}
          {!compact && state !== "approved" && (
            <span className="ml-0.5 hidden @min-[65rem]/frame:inline">
              {tr("approved")}
            </span>
          )}
        </span>
      )}
    </span>
  );
}

export function ReadinessBar({
  item,
  className,
  labelled = false,
}: {
  item: WorkItem;
  className?: string;
  // Spells out "checks" where there is room.
  labelled?: boolean;
}) {
  if (!item.readinessTotal) return null;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 text-xs text-muted-foreground tabular-nums",
        className,
      )}
      title={tr("{passed} of {total} readiness checks pass", {
        passed: item.readinessPassed,
        total: item.readinessTotal,
      })}
    >
      <span aria-hidden className="flex w-8 gap-px">
        {Array.from({ length: item.readinessTotal }, (_, index) => (
          <span
            key={index}
            className={cn(
              "h-1.5 flex-1 rounded-full",
              index < item.readinessPassed
                ? "bg-success"
                : // An open blocker fails one check: show it in red.
                  index === item.readinessPassed && item.blockingThreads > 0
                  ? "bg-destructive"
                  : "inset-ring inset-ring-input",
            )}
          />
        ))}
      </span>
      {item.readinessPassed}/{item.readinessTotal}
      {labelled && (
        <span className="-ml-1 hidden @min-[65rem]/frame:inline">
          {tr("checks")}
        </span>
      )}
    </span>
  );
}
