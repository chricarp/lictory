import type {
  Directory,
  Entity,
  EntityOf,
  Iteration,
  LabelColor,
  MilestoneStatus,
  RefinementState,
  StatusCategory,
  Team,
  WorkflowStatus,
  WorkItem,
  WorkItemPriority,
  WorkItemType,
} from "@lictory/core/contracts/protocol";
import { intlLocale, msg, tr, type Message } from "@lictory/core/i18n/text";

export type Project = EntityOf<"project">;
export type Relation = EntityOf<"relation">;

// Refinement is the specification's own lifecycle; `ready` is derived from
// readiness checks by the server and never chosen by hand.
export const refinementMeta: Record<RefinementState, { label: Message }> = {
  draft: { label: msg("Draft") },
  refinement: { label: msg("In refinement") },
  in_review: { label: msg("In review") },
  ready: { label: msg("Ready") },
};
export const refinementOrder: RefinementState[] = [
  "draft",
  "refinement",
  "in_review",
  "ready",
];
export const categoryMeta: Record<StatusCategory, { label: Message }> = {
  backlog: { label: msg("Backlog") },
  unstarted: { label: msg("Unstarted") },
  started: { label: msg("Started") },
  done: { label: msg("Done") },
  canceled: { label: msg("Canceled") },
};
export const categoryOrder: StatusCategory[] = [
  "backlog",
  "unstarted",
  "started",
  "done",
  "canceled",
];
export const isClosedCategory = (c: StatusCategory | undefined) =>
  c === "done" || c === "canceled";

// Directory lookups for delivery configuration. Built once per directory.
export type Delivery = {
  types: Map<string, WorkItemType>;
  teams: Map<string, Team>;
  statuses: Map<string, WorkflowStatus>;
  iterations: Map<string, Iteration>;
  // Types each project has enabled.
  projectTypes: Map<string, Set<string>>;
};
export function deliveryIndex(
  directory: Pick<
    Directory,
    "types" | "teams" | "iterations" | "statuses" | "projectTypes"
  >,
): Delivery {
  const projectTypes = new Map<string, Set<string>>();
  for (const { projectId, typeId } of directory.projectTypes)
    projectTypes.set(
      projectId,
      (projectTypes.get(projectId) ?? new Set()).add(typeId),
    );
  return {
    types: new Map(directory.types.map((t) => [t.id, t])),
    teams: new Map(directory.teams.map((t) => [t.id, t])),
    statuses: new Map(directory.statuses.map((x) => [x.id, x])),
    iterations: new Map(directory.iterations.map((i) => [i.id, i])),
    projectTypes,
  };
}
const unknownType: WorkItemType = {
  id: "",
  name: "Item",
  icon: "task",
  color: "gray",
  level: 1,
  hasSpecification: false,
  position: 0,
  archivedAt: null,
};
export function typeOf(d: Delivery, item: Pick<WorkItem, "typeId">) {
  return d.types.get(item.typeId) ?? unknownType;
}
export function statusOf(d: Delivery, item: Pick<WorkItem, "statusId">) {
  return d.statuses.get(item.statusId);
}
export function categoryOf(d: Delivery, item: Pick<WorkItem, "statusId">) {
  return d.statuses.get(item.statusId)?.category;
}
// Type levels order the hierarchy: a parent sits strictly above its
// children. The default types are Epic 3 > Story 2 > Task and Bug 1 >
// Subtask 0, so a Story breaks down into Tasks and Bugs, which may also sit
// directly under an Epic. Levels from `epic` up (Epic, an Initiative above
// it) group work; organizations name and add types, the levels keep their
// meaning.
export const typeLevels = {
  subtask: 0,
  task: 1,
  story: 2,
  epic: 3,
  initiative: 4,
} as const;
export const maxTypeLevel = typeLevels.initiative;
// Grouping types (Epic by default) group implementation work: boards and
// backlogs show their children instead.
export const isTopLevel = (type: Pick<WorkItemType, "level">) =>
  type.level >= typeLevels.epic;
// The project's workflow, in order. Every item of a project uses it.
export function projectStatuses(d: Delivery, projectId: string | undefined) {
  return [...d.statuses.values()]
    .filter((x) => x.projectId === projectId)
    .sort((a, b) => a.position - b.position);
}
export function activeStatuses(d: Delivery, projectId: string | undefined) {
  return projectStatuses(d, projectId).filter((x) => !x.archivedAt);
}
export function enabledTypes(d: Delivery, projectId: string | undefined) {
  const enabled = projectId ? d.projectTypes.get(projectId) : undefined;
  return [...d.types.values()]
    .filter((t) => !t.archivedAt && (!projectId || enabled?.has(t.id)))
    .sort((a, b) => b.level - a.level || a.position - b.position);
}
export function projectTeams(d: Delivery, projectId: string | undefined) {
  return [...d.teams.values()].filter((t) => t.projectId === projectId);
}
// Parents sit strictly above children in the type hierarchy.
export function canParent(parent: WorkItemType, child: WorkItemType) {
  return parent.level > child.level;
}
export const priorityMeta: Record<
  WorkItemPriority,
  { label: Message; rank: number }
> = {
  urgent: { label: msg("Urgent"), rank: 0 },
  high: { label: msg("High"), rank: 1 },
  medium: { label: msg("Medium"), rank: 2 },
  low: { label: msg("Low"), rank: 3 },
  none: { label: msg("No priority"), rank: 4 },
};
export const priorityOrder: WorkItemPriority[] = [
  "urgent",
  "high",
  "medium",
  "low",
  "none",
];

export function identifier(
  project: Pick<Project, "key"> | undefined,
  n: number,
) {
  return `${project?.key ?? "?"}-${n || "…"}`;
}
export const identifierPattern = /^([A-Za-z][A-Za-z0-9]{1,9})-(\d+)$/;
export function parseIdentifier(value: string) {
  const match = identifierPattern.exec(value.trim());
  return match
    ? { key: match[1]!.toUpperCase(), number: Number(match[2]) }
    : undefined;
}

export type ReviewState =
  "none" | "requested" | "changes_requested" | "approved" | "partial";
export function reviewState(item: WorkItem): ReviewState {
  const active = item.reviews.filter((r) => r.status !== "cancelled");
  if (!active.length) return "none";
  if (active.some((r) => r.status === "changes_requested"))
    return "changes_requested";
  const approved = active.filter((r) => r.approved).length;
  if (approved === active.length) return "approved";
  return approved ? "partial" : "requested";
}
export function approvalsCount(item: WorkItem) {
  const active = item.reviews.filter((r) => r.status !== "cancelled");
  return {
    approved: active.filter((r) => r.approved).length,
    total: active.length,
  };
}

// A review "needs me" when I am assigned directly or through a discipline and
// I have not approved the current revision yet. The server still enforces
// authority.
export function myDisciplineIds(directory: Directory, userId: string) {
  return directory.disciplines
    .filter((d) => !d.archivedAt && d.userIds.includes(userId))
    .map((d) => d.id);
}
// An open review asked of this person: by name, or of one of their
// disciplines.
export function isReviewAskedOf(
  review: WorkItem["reviews"][number],
  userId: string,
  disciplineIds: string[],
) {
  return (
    review.status !== "cancelled" &&
    review.status !== "completed" &&
    review.assigneeIds.some((id) => id === userId || disciplineIds.includes(id))
  );
}
export function needsMyReview(
  item: WorkItem,
  userId: string,
  disciplineIds: string[],
) {
  if (item.archivedAt) return false;
  return (
    item.suggestionReviewerIds.includes(userId) ||
    item.reviews.some((r) => isReviewAskedOf(r, userId, disciplineIds))
  );
}
export function isBlocked(item: WorkItem) {
  return item.blockingThreads > 0;
}

export type ViewId =
  | "all"
  | "needs-my-review"
  | "needs-review"
  | "blocked"
  | "ready"
  | "drafts"
  | "updated";
export const views: { id: ViewId; label: Message; description?: Message }[] = [
  {
    id: "all",
    label: msg("Refinement"),
  },
  {
    id: "needs-my-review",
    label: msg("Needs my review"),
    description: msg(
      "Reviews and suggestions waiting on you or your disciplines.",
    ),
  },
  {
    id: "needs-review",
    label: msg("Needs review"),
  },
  {
    id: "blocked",
    label: msg("Blocked"),
    description: msg("With an open blocking discussion."),
  },
  {
    id: "ready",
    label: msg("Ready for delivery"),
    description: msg("Checks pass; not yet accepted for delivery."),
  },
  {
    id: "drafts",
    label: msg("Proposals"),
  },
  {
    id: "updated",
    label: msg("Recently updated"),
    description: msg("Changed in the last two days."),
  },
];
export function matchesView(
  item: WorkItem,
  view: ViewId,
  userId: string,
  disciplineIds: string[],
) {
  switch (view) {
    case "all":
      return true;
    case "needs-my-review":
      return needsMyReview(item, userId, disciplineIds);
    case "needs-review":
      return item.reviews.some(
        (r) => r.status === "requested" || r.status === "in_progress",
      );
    case "blocked":
      return isBlocked(item);
    case "ready":
      return item.refinementState === "ready";
    case "drafts":
      return item.refinementState === "draft" && item.reviews.length === 0;
    case "updated":
      return Date.now() - new Date(item.updatedAt).getTime() < 2 * 86_400_000;
  }
}

export type Filters = {
  // Status categories: meaningful across projects with different workflows.
  status?: StatusCategory[];
  refinement?: RefinementState[];
  type?: string[];
  team?: string[]; // team ids, or "none"

  priority?: WorkItemPriority[];
  assignee?: string[]; // user ids, or "unassigned"
  parent?: string[];
  label?: string[];
  milestone?: string[]; // milestone ids, or "none"
  blocked?: boolean;
  needsReview?: boolean;
  search?: string;
};
export type SortKey = "updated" | "created" | "priority" | "status" | "number";
export function applyFilters(
  items: WorkItem[],
  filters: Filters,
  projects: Project[],
  delivery: Delivery,
  categoryFor: (item: WorkItem) => StatusCategory | undefined = (item) =>
    categoryOf(delivery, item),
) {
  const q = filters.search?.trim().toLowerCase();
  return items.filter((item) => {
    if (filters.status?.length) {
      const category = categoryFor(item);
      if (!category || !filters.status.includes(category)) return false;
    }
    if (
      filters.refinement?.length &&
      (!item.refinementState ||
        !filters.refinement.includes(item.refinementState))
    )
      return false;
    if (filters.type?.length && !filters.type.includes(item.typeId))
      return false;
    if (filters.team?.length && !filters.team.includes(item.teamId ?? "none"))
      return false;
    if (filters.priority?.length && !filters.priority.includes(item.priority))
      return false;
    if (filters.assignee?.length) {
      const key = item.assigneeId ?? "unassigned";
      if (!filters.assignee.includes(key)) return false;
    }
    if (
      filters.parent?.length &&
      !filters.parent.includes(item.parentId ?? "none")
    )
      return false;
    if (
      filters.label?.length &&
      !filters.label.some((l) => item.labelIds.includes(l))
    )
      return false;
    if (
      filters.milestone?.length &&
      !filters.milestone.includes(item.milestoneId ?? "none")
    )
      return false;
    if (filters.blocked && !isBlocked(item)) return false;
    if (
      filters.needsReview &&
      !item.reviews.some(
        (r) => r.status !== "completed" && r.status !== "cancelled",
      )
    )
      return false;
    if (q) {
      const project = projects.find((p) => p.id === item.projectId);
      const id = identifier(project, item.number).toLowerCase();
      if (!item.title.toLowerCase().includes(q) && !id.includes(q) && id !== q)
        return false;
    }
    return true;
  });
}
export function sortItems(
  items: WorkItem[],
  key: SortKey,
  delivery: Delivery,
  categoryFor: (item: WorkItem) => StatusCategory | undefined = (item) =>
    categoryOf(delivery, item),
) {
  const statusRank = (item: WorkItem) => {
    const status = statusOf(delivery, item);
    const category = categoryFor(item);
    return category
      ? categoryOrder.indexOf(category) * 1000 + (status?.position ?? 0)
      : 99_999;
  };
  const sorted = [...items];
  sorted.sort((a, b) => {
    switch (key) {
      case "updated":
        return b.updatedAt.localeCompare(a.updatedAt);
      case "created":
        return b.createdAt.localeCompare(a.createdAt);
      case "priority":
        return (
          priorityMeta[a.priority].rank - priorityMeta[b.priority].rank ||
          b.updatedAt.localeCompare(a.updatedAt)
        );
      case "status":
        return (
          statusRank(a) - statusRank(b) ||
          b.updatedAt.localeCompare(a.updatedAt)
        );
      case "number":
        return a.number - b.number;
    }
  });
  return sorted;
}

// One formatter per format, made on first use: `toLocaleString` with options
// builds a new one per call, which rows and tooltips do on every render.
// Same output: the options name the fields, so no defaults are added.
let shortDayFormat: Intl.DateTimeFormat | undefined;
let absoluteFormat: Intl.DateTimeFormat | undefined;
let dateFormat: Intl.DateTimeFormat | undefined;
export function relativeTime(iso: string, now = Date.now()) {
  const time = new Date(iso).getTime();
  if (Number.isNaN(time)) return tr("just now");
  const seconds = Math.round((now - time) / 1000);
  if (seconds < 45) return tr("just now");
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return tr("{minutes}m ago", { minutes });
  const hours = Math.round(minutes / 60);
  if (hours < 24) return tr("{hours}h ago", { hours });
  const days = Math.round(hours / 24);
  if (days < 30) return tr("{days}d ago", { days });
  return (shortDayFormat ??= new Intl.DateTimeFormat(intlLocale(), {
    month: "short",
    day: "numeric",
  })).format(new Date(iso));
}
// The product's one absolute format ("Nov 27, 2026, 4:50 AM"), for tooltips
// beside a relative time and for moments that must be exact. Dates without
// a time use `formatDate` ("Nov 27, 2026").
export function absoluteTime(iso: string | number | Date) {
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? ""
    : (absoluteFormat ??= new Intl.DateTimeFormat(intlLocale(), {
        year: "numeric",
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
      })).format(date);
}

export function byType<T extends Entity["type"]>(entities: Entity[], type: T) {
  return entities.filter((e): e is EntityOf<T> => e.type === type);
}
export function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return (
    (
      (parts[0]?.[0] ?? "") + (parts.length > 1 ? parts.at(-1)![0] : "")
    ).toUpperCase() || "?"
  );
}
// PAY from "Payments", PLT from "Platform Tools", trimmed to the key format.
export function suggestKey(name: string) {
  const words = name
    .replace(/[^A-Za-z0-9 ]/g, "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  const base =
    words.length > 1
      ? words.map((w) => w[0]).join("")
      : (words[0] ?? "").slice(0, 4);
  const key = base
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, 10);
  return /^[A-Z][A-Z0-9]{1,9}$/.test(key)
    ? key
    : key.length === 1
      ? `${key}P`
      : "";
}

export type Label = EntityOf<"label">;
export type Milestone = EntityOf<"milestone">;
export const labelColorClasses: Record<
  LabelColor,
  { dot: string; chip: string }
> = {
  gray: {
    dot: "bg-zinc-400",
    chip: "bg-zinc-500/12 text-zinc-700 dark:text-zinc-300",
  },
  blue: {
    dot: "bg-blue-500",
    chip: "bg-blue-500/12 text-blue-700 dark:text-blue-300",
  },
  green: {
    dot: "bg-emerald-500",
    chip: "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300",
  },
  amber: {
    dot: "bg-amber-500",
    chip: "bg-amber-500/14 text-amber-800 dark:text-amber-300",
  },
  red: {
    dot: "bg-red-500",
    chip: "bg-red-500/12 text-red-700 dark:text-red-300",
  },
  purple: {
    dot: "bg-violet-500",
    chip: "bg-violet-500/12 text-violet-700 dark:text-violet-300",
  },
  pink: {
    dot: "bg-pink-500",
    chip: "bg-pink-500/12 text-pink-700 dark:text-pink-300",
  },
  teal: {
    dot: "bg-teal-500",
    chip: "bg-teal-500/12 text-teal-700 dark:text-teal-300",
  },
};
export const milestoneStatusMeta: Record<MilestoneStatus, Message> = {
  planned: msg("Planned"),
  active: msg("Active"),
  completed: msg("Completed"),
  cancelled: msg("Cancelled"),
};
export function formatDate(iso: string | number | Date | null) {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? ""
    : (dateFormat ??= new Intl.DateTimeFormat(intlLocale(), {
        month: "short",
        day: "numeric",
        year: "numeric",
      })).format(d);
}
// Backlog and board order: fractional rank, identifier as a tie-break.
export function byRank(a: WorkItem, b: WorkItem) {
  return a.rank < b.rank ? -1 : a.rank > b.rank ? 1 : a.number - b.number;
}
// Sibling order: manual position first, identifier as a stable tie-break.
export function byPosition(a: WorkItem, b: WorkItem) {
  return a.position - b.position || a.number - b.number;
}
