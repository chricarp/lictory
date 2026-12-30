import { useMemo } from "react";
import { paths } from "@lictory/core/lib/paths";
import { typeOf, type Project } from "@lictory/core/lib/work-items";
import type { OrganizationParts } from "@lictory/core/contracts/parts";
import type { WorkItem } from "@lictory/core/contracts/protocol";
import { refinementQueueStage } from "@lictory/core/lib/lifecycle";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import { msg, tr, type Message } from "@lictory/core/i18n/text";

type Delivery = ReturnType<typeof useWorkspace>["delivery"];

// The queue an item was opened from. Item pages keep it in `?from=` so the
// sidebar, breadcrumb and list beside the item stay in that place.
export type ItemOrigin = "proposals" | "refinement" | "reviews";
const origins: Record<ItemOrigin, Message> = {
  proposals: msg("Proposals"),
  refinement: msg("Refinement"),
  reviews: msg("My reviews"),
};
export const refinementStages = ["refinement", "review", "ready"] as const;
export type RefinementStage = (typeof refinementStages)[number];

export function itemOrigin(params: {
  get(name: string): string | null;
}): ItemOrigin | undefined {
  const from = params.get("from");
  return from && Object.hasOwn(origins, from)
    ? (from as ItemOrigin)
    : undefined;
}

// The part of an item address that keeps its queue when moving to a related
// item (parent, sibling).
export function originParams(params: { get(name: string): string | null }) {
  const next = new URLSearchParams();
  for (const name of ["from", "stage", "type"]) {
    const value = params.get(name);
    if (value) next.set(name, value);
  }
  return next;
}

// Every item of a project: tasks where the Factory is the only part.
export const itemsLabel = (parts: OrganizationParts) =>
  parts.work ? tr("All items") : tr("Tasks");

export function originLink(
  org: string,
  project: string,
  origin: ItemOrigin | undefined,
  params: { get(name: string): string | null },
  parts: OrganizationParts,
) {
  if (origin === "proposals")
    return { label: tr(origins[origin]), href: paths.proposals(org, project) };
  if (origin === "reviews")
    return { label: tr(origins[origin]), href: paths.reviews(org, project) };
  if (origin === "refinement") {
    const stage = params.get("stage");
    return {
      label: tr(origins[origin]),
      href: `${paths.refinement(org, project)}${stage ? `?stage=${encodeURIComponent(stage)}` : ""}`,
    };
  }
  const type = params.get("type");
  return {
    label: itemsLabel(parts),
    href: paths.items(
      org,
      project,
      type ? new URLSearchParams({ type }) : undefined,
    ),
  };
}

// Proposal and refinement queues of one project, shared by the queue pages
// and the list beside an opened item.
// `enabled` false (a list that is not a queue) skips the work: the queues
// are derived again on every change to any item.
export function useLifecycleQueues(project: Project, enabled = true) {
  const { items, delivery } = useWorkspace();
  const projectItems = useMemo(
    () =>
      enabled
        ? items.filter((i) => i.projectId === project.id && !i.archivedAt)
        : noItems,
    [enabled, items, project.id],
  );
  return useMemo(() => {
    const stages = new Map(
      projectItems
        .filter((item) => typeOf(delivery, item).hasSpecification)
        .map((item) => [item.id, stageOf(item, delivery)]),
    );
    const proposals = projectItems.filter(
      (item) => stages.get(item.id) === "proposal",
    );
    const refining = projectItems.filter((item) =>
      (refinementStages as readonly (string | undefined)[]).includes(
        stages.get(item.id),
      ),
    );
    return { projectItems, stages, proposals, refining };
  }, [projectItems, delivery]);
}

const noItems: WorkItem[] = [];

// An item's queue stage, kept per item while it and the delivery setup are
// unchanged, so a change to one item derives one stage.
type Stage = ReturnType<typeof refinementQueueStage>;
let stageCache = {
  delivery: null as Delivery | null,
  of: new WeakMap<WorkItem, Stage>(),
};
function stageOf(item: WorkItem, delivery: Delivery): Stage {
  if (stageCache.delivery !== delivery)
    stageCache = { delivery, of: new WeakMap() };
  if (!stageCache.of.has(item))
    stageCache.of.set(item, refinementQueueStage(item, delivery));
  return stageCache.of.get(item);
}
