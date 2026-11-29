import type { WorkItem } from "@lictory/core/contracts/protocol";
import { categoryOf, type Delivery } from "@lictory/core/lib/work-items";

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
  label: string;
  description: string;
}[] = [
  {
    id: "proposal",
    label: "Draft",
    description: "Rough intent, waiting to be refined.",
  },
  {
    id: "refinement",
    label: "In refinement",
    description: "Clarify behavior and prepare the work.",
  },
  {
    id: "review",
    label: "In review",
    description: "Review the current revision and resolve concerns.",
  },
  {
    id: "ready",
    label: "Ready",
    description: "The checks pass; not yet accepted for delivery.",
  },
  {
    id: "committed",
    label: "Accepted for delivery",
    description: "The team accepted an agreed revision for delivery.",
  },
  {
    id: "underway",
    label: "Underway",
    description: "Delivery has started; proposed changes remain reviewable.",
  },
  {
    id: "completed",
    label: "Completed",
    description: "Delivery is done. The agreement and history remain.",
  },
  {
    id: "canceled",
    label: "Canceled",
    description: "Work the team chose not to deliver.",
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
    return `Resolve ${item.blockingThreads} blocking discussion${item.blockingThreads === 1 ? "" : "s"}.`;
  const changes = item.reviews.filter((r) => r.status === "changes_requested");
  if (changes.length)
    return `Address changes requested by ${changes.map((r) => r.responsibility).join(", ")}.`;
  const pending = item.reviews.filter(
    (r) => r.required && !r.approved && r.status !== "cancelled",
  );
  if (pending.length)
    return `Waiting on ${pending.map((r) => r.responsibility).join(", ")} to approve this revision.`;
  if (item.refinementState === "ready")
    return "Accept this revision for delivery when the team is ready to build it.";
  if (!item.reviews.some((r) => r.required && r.status !== "cancelled"))
    return "Clarify the expected behavior, then request the required reviews.";
  return `${item.readinessTotal - item.readinessPassed} readiness check${item.readinessTotal - item.readinessPassed === 1 ? "" : "s"} still need evidence.`;
}
