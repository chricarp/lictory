import type { WorkItem } from "@lictory/core/contracts/protocol";
import { categoryOf, type Delivery } from "@lictory/core/lib/work-items";
import { msg, tr, type Message } from "@lictory/core/i18n/text";

export type LifecycleStage =
  | "proposal"
  | "refinement"
  | "review"
  | "ready"
  | "committed"
  | "underway"
  | "completed"
  | "canceled";

export const lifecycleStages: {
  id: LifecycleStage;
  label: Message;
  description: Message;
}[] = [
  {
    id: "proposal",
    label: msg("Draft"),
    description: msg("Rough intent, waiting to be refined."),
  },
  {
    id: "refinement",
    label: msg("In refinement"),
    description: msg("Clarify behavior and prepare the work."),
  },
  {
    id: "review",
    label: msg("In review"),
    description: msg("Review the current revision and resolve concerns."),
  },
  {
    id: "ready",
    label: msg("Ready"),
    description: msg("The checks pass; not yet accepted for delivery."),
  },
  {
    id: "committed",
    label: msg("Accepted for delivery"),
    description: msg("The team accepted an agreed revision for delivery."),
  },
  {
    id: "underway",
    label: msg("Underway"),
    description: msg(
      "Delivery has started; proposed changes remain reviewable.",
    ),
  },
  {
    id: "completed",
    label: msg("Completed"),
    description: msg("Delivery is done. The agreement and history remain."),
  },
  {
    id: "canceled",
    label: msg("Canceled"),
    description: msg("Work the team chose not to deliver."),
  },
];

type LifecycleItem = Pick<
  WorkItem,
  "statusId" | "refinementState" | "archivedAt"
> & {
  committedRevisionId?: string | null;
};

// Readiness is eligibility; commitment and execution are separate facts.
// Tentative iteration planning does not commit an unready specification.
export function lifecycleStage(
  item: LifecycleItem,
  delivery: Delivery,
): LifecycleStage {
  const category = categoryOf(delivery, item);
  if (category === "done") return "completed";
  if (category === "canceled") return "canceled";
  if (category === "started") return "underway";
  if (item.committedRevisionId) return "committed";
  if (item.refinementState === "ready") return "ready";
  if (item.refinementState === "in_review") return "review";
  if (item.refinementState === "refinement" || item.refinementState === null)
    return "refinement";
  return "proposal";
}

export function readyForSelection(item: LifecycleItem, delivery: Delivery) {
  return (
    !item.archivedAt &&
    item.refinementState === "ready" &&
    lifecycleStage(item, delivery) === "ready"
  );
}

// The current specification moved past the revision accepted for delivery.
export function isAmended(
  item: Pick<WorkItem, "revisionId"> & {
    committedRevisionId?: string | null;
  },
) {
  return Boolean(
    item.committedRevisionId && item.committedRevisionId !== item.revisionId,
  );
}

// A later specification can need agreement while an earlier revision is
// already being delivered. Keep that amendment discoverable without resetting
// or inventing a delivery status for the existing agreement.
export function refinementQueueStage(
  item: LifecycleItem & Pick<WorkItem, "revisionId">,
  delivery: Delivery,
): "proposal" | "refinement" | "review" | "ready" | undefined {
  if (item.archivedAt || item.refinementState === null) return undefined;
  const stage = lifecycleStage(item, delivery);
  if (
    stage === "proposal" ||
    stage === "refinement" ||
    stage === "review" ||
    stage === "ready"
  )
    return stage;
  if (!isAmended(item)) return undefined;
  return item.refinementState === "ready"
    ? "ready"
    : item.refinementState === "in_review"
      ? "review"
      : "refinement";
}

export function nextRefinementAction(
  item: Pick<
    WorkItem,
    | "refinementState"
    | "blockingThreads"
    | "reviews"
    | "readinessPassed"
    | "readinessTotal"
  >,
) {
  if (item.blockingThreads)
    return tr(
      {
        one: "Resolve {count} blocking discussion.",
        other: "Resolve {count} blocking discussions.",
      },
      { count: item.blockingThreads },
    );
  const changes = item.reviews.filter((r) => r.status === "changes_requested");
  if (changes.length)
    return tr("Address changes requested by {disciplines}.", {
      disciplines: changes.map((r) => r.responsibility).join(", "),
    });
  const pending = item.reviews.filter(
    (r) => r.required && !r.approved && r.status !== "cancelled",
  );
  if (pending.length)
    return tr("Waiting on {disciplines} to approve this revision.", {
      disciplines: pending.map((r) => r.responsibility).join(", "),
    });
  if (item.refinementState === "ready")
    return tr(
      "Accept this revision for delivery when the team is ready to build it.",
    );
  if (!item.reviews.some((r) => r.required && r.status !== "cancelled"))
    return tr(
      "Clarify the expected behavior, then request the required reviews.",
    );
  return tr(
    {
      one: "{count} readiness check still need evidence.",
      other: "{count} readiness checks still need evidence.",
    },
    { count: item.readinessTotal - item.readinessPassed },
  );
}
