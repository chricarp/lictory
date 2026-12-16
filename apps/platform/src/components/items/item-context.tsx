import { createContext, useContext, useMemo, useState } from "react";
import { StableLists } from "@lictory/platform/lib/stable-lists";
import type {
  WorkItemType,
  Capabilities,
  Command,
  Entity,
  EntityOf,
  WorkItem,
} from "@lictory/core/contracts/protocol";
import { byType, type Project } from "@lictory/core/lib/work-items";

export type Revision = EntityOf<"revision">;

export type ItemContextValue = {
  item: WorkItem;
  project: Project;
  entities: Entity[];
  revisions: Revision[]; // newest first
  current: Revision | undefined;
  threads: EntityOf<"thread">[]; // about the specification itself
  suggestionThreads: EntityOf<"thread">[]; // about a suggestion's proposed text
  messages: EntityOf<"message">[];
  suggestions: EntityOf<"suggestion">[];
  suggestionReviewers: EntityOf<"suggestionReviewer">[];
  suggestionDecisions: EntityOf<"suggestionDecision">[];
  reviews: EntityOf<"review">[];
  assignments: EntityOf<"assignment">[];
  approvals: EntityOf<"approval">[];
  readiness: EntityOf<"readiness"> | undefined;
  activity: EntityOf<"activity">[];
  userId: string;
  disciplineIds: string[];
  memberName: (id: string | null | undefined) => string;
  disciplineName: (id: string | null | undefined) => string;
  mutate: (command: Command) => Promise<string | undefined>;
  mutateConfirmed: (command: Command) => Promise<string>;
  // Archived or not yet confirmed: nothing about the item can change.
  readOnly: boolean;
  // What my disciplines in the item's project allow; the server re-checks.
  // Configured type; `reviewable` when it carries a specification (revisions,
  // suggestions, threads, reviews, readiness). Other types keep a plain,
  // revisioned description.
  type: WorkItemType;
  reviewable: boolean;
  canEdit: boolean; // specification text, title, creation of children
  canChangeProperties: boolean; // status, priority, owner, epic, labels, milestone
  canRequestReviews: boolean;
  capabilities: Capabilities;
  // Commands that must target the exact current revision.
  base: { workItemId: string; baseRevisionId: string };
  revisionNumber: (id: string) => number | undefined;
};

export const ItemContext = createContext<ItemContextValue | null>(null);
export function useItem() {
  const value = useContext(ItemContext);
  if (!value) throw new Error("useItem requires ItemDetail.");
  return value;
}

export function useItemContextValue(input: {
  item: WorkItem;
  type: WorkItemType;
  project: Project;
  entities: Entity[];
  userId: string;
  disciplineIds: string[];
  memberName: ItemContextValue["memberName"];
  disciplineName: ItemContextValue["disciplineName"];
  capabilities: Capabilities;
  mutate: ItemContextValue["mutate"];
  mutateConfirmed: ItemContextValue["mutateConfirmed"];
}): ItemContextValue {
  const {
    item,
    type,
    project,
    entities,
    userId,
    disciplineIds,
    memberName,
    disciplineName,
    capabilities,
    mutate,
    mutateConfirmed,
  } = input;
  // The item's own history and the organization's lists, without other work
  // items: a change elsewhere leaves this list, and the context built from
  // it, as they were.
  const [stable] = useState(() => new StableLists());
  const scoped = stable.keep(
    "scoped",
    entities.filter((e) =>
      e.type === "workItem"
        ? e.id === item.id
        : !("workItemId" in e) || e.workItemId === item.id,
    ),
  );
  return useMemo(() => {
    // Each list keeps its identity while its entities are unchanged, so a
    // change to the item's status does not re-derive what reads its threads
    // or suggestions (the specification's marks re-parse the whole text).
    const keep = <T,>(name: string, list: T[]) => stable.keep(name, list);
    const revisions = keep(
      "revisions",
      byType(scoped, "revision").sort((a, b) => b.number - a.number),
    );
    const current = revisions[0];
    const readOnly =
      Boolean(item.archivedAt) || !current || current.id.startsWith("pending:");
    const allThreads = byType(scoped, "thread").sort((a, b) =>
      a.createdAt.localeCompare(b.createdAt),
    );
    return {
      item,
      type,
      reviewable: type.hasSpecification,
      project,
      entities: scoped,
      revisions,
      current,
      threads: keep(
        "threads",
        allThreads.filter((t) => !t.suggestionId && !t.pullRequestId),
      ),
      suggestionThreads: keep(
        "suggestionThreads",
        allThreads.filter((t) => Boolean(t.suggestionId)),
      ),
      messages: keep(
        "messages",
        byType(scoped, "message").sort((a, b) =>
          a.createdAt.localeCompare(b.createdAt),
        ),
      ),
      suggestions: keep(
        "suggestions",
        byType(scoped, "suggestion").sort((a, b) =>
          b.createdAt.localeCompare(a.createdAt),
        ),
      ),
      suggestionReviewers: keep(
        "suggestionReviewers",
        byType(scoped, "suggestionReviewer"),
      ),
      suggestionDecisions: keep(
        "suggestionDecisions",
        byType(scoped, "suggestionDecision").sort((a, b) =>
          a.createdAt.localeCompare(b.createdAt),
        ),
      ),
      reviews: keep("reviews", byType(scoped, "review")),
      assignments: keep("assignments", byType(scoped, "assignment")),
      approvals: keep("approvals", byType(scoped, "approval")),
      readiness: byType(scoped, "readiness").find(
        (r) => r.workItemId === item.id,
      ),
      activity: keep(
        "activity",
        byType(scoped, "activity").sort((a, b) =>
          b.createdAt.localeCompare(a.createdAt),
        ),
      ),
      userId,
      disciplineIds,
      memberName,
      disciplineName,
      mutate,
      mutateConfirmed,
      readOnly,
      canEdit:
        !readOnly && capabilities.editSpecifications && !item.mainProtected,
      canChangeProperties: !readOnly && capabilities.changeProperties,
      canRequestReviews: !readOnly && capabilities.requestReviews,
      capabilities,
      base: { workItemId: item.id, baseRevisionId: current?.id ?? "" },
      revisionNumber: (id) => revisions.find((r) => r.id === id)?.number,
    };
  }, [
    item,
    type,
    project,
    scoped,
    stable,
    userId,
    disciplineIds,
    memberName,
    disciplineName,
    capabilities,
    mutate,
    mutateConfirmed,
  ]);
}
