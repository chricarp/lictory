import { Radio, RadioGroup } from "@ui-sdk/react/radio";
import { dropdownItemClass } from "@lictory/ui/dropdown";
import { Checkbox } from "@lictory/ui/checkbox";
import { ContextControl } from "@lictory/platform/components/knowledge/context";
import { Link } from "@lictory/platform/lib/navigation";
import {
  usePathname,
  useRouter,
  useSearchParams,
} from "@lictory/platform/lib/navigation";
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { hideUntilFound, useRowWindow } from "@lictory/ui/row-window";
import { StableLists } from "@lictory/platform/lib/stable-lists";
import { RowBlock } from "@lictory/ui/row-block";
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  KanbanSquare,
  ListFilter,
  Plus,
  Repeat,
  Rows3,
  Settings2,
  UserRound,
  Users,
} from "lucide-react";
import { cn } from "@lictory/core/lib/utils";
import { paths } from "@lictory/core/lib/paths";
import {
  activeStatuses,
  byRank,
  enabledTypes,
  isClosedCategory,
  isTopLevel,
  priorityMeta,
  priorityOrder,
  identifier,
  projectTeams,
  typeOf,
  type Delivery,
  type Project,
} from "@lictory/core/lib/work-items";
import {
  iterationLabel,
  type WorkItem,
  type WorkItemPriority,
} from "@lictory/core/contracts/protocol";
import { Button } from "@lictory/ui/button";
import { Popover, Picker } from "@lictory/ui/popover";
import { PeoplePicker } from "@lictory/platform/components/ui/people-picker";
import { EmptyState } from "@lictory/ui/primitives";
import {
  useDelivery,
  useWorkspace,
} from "@lictory/platform/components/workspace/provider";
import { useProject } from "@lictory/platform/components/workspace/project-gate";
import { useShell } from "@lictory/platform/components/workspace/shell";
import { StatusIcon } from "@lictory/platform/components/items/status";
import {
  PriorityIcon,
  TypeIcon,
} from "@lictory/platform/components/items/icons";
import { shortRange } from "@lictory/platform/components/items/delivery-properties";
import {
  ItemCard,
  startBlocker,
} from "@lictory/platform/components/delivery/card";
import {
  ItemPeek,
  useItemPeek,
} from "@lictory/platform/components/delivery/item-peek";
import {
  useWorkStates,
  type RowWork,
} from "@lictory/platform/components/items/work-states";
import {
  useAgents,
  useLiveClaims,
} from "@lictory/platform/components/claims/claims";
import { useOpenPullRequestsByItem } from "@lictory/platform/components/code/store";
import { PageHeader } from "@lictory/platform/components/shell/page-header";
import { ScrollStrip } from "@lictory/platform/components/shell/scroll-strip";
import {
  ItemContextMenu,
  useItemMenu,
} from "@lictory/platform/components/items/item-context-menu";
import {
  MoveMenu,
  refocusMoved,
} from "@lictory/platform/components/delivery/move-menu";
import {
  rankNeighbours,
  type RankMove,
} from "@lictory/platform/components/delivery/move";
import { StatusChip, StatusDot } from "@lictory/ui/status-chip";
import { msg, tr, type Message } from "@lictory/core/i18n/text";

type Lane = "none" | "assignee" | "parent" | "priority";
const laneLabel: Record<Lane, Message> = {
  none: msg("No swimlanes"),
  assignee: msg("Assignee"),
  parent: msg("Parent"),
  priority: msg("Priority"),
};
const choiceRowClass = cn(
  dropdownItemClass,
  "data-checked:font-medium data-checked:text-primary",
);
// Closed work drops off the board after two weeks; history stays in lists.
const DONE_WINDOW = 14 * 86_400_000;

// A project's iterations that have not completed, oldest first.
const openIterations = (delivery: Delivery, projectId: string) =>
  [...delivery.iterations.values()]
    .filter((i) => i.projectId === projectId && i.state !== "completed")
    .sort((a, b) => a.number - b.number);
const activeIteration = (delivery: Delivery, projectId: string) =>
  openIterations(delivery, projectId).find((i) => i.state === "active");

// Whether work on `teamId` passes a team filter's value.
const matchesTeam = (value: string | undefined, teamId: string | null) =>
  !value || (value === "none" ? !teamId : teamId === value);

// Board and backlog are project views; `?team=` narrows them to one team of
// the project, or to work without a team ("none").
export function useTeamFilter(project: Project) {
  const { delivery, organization } = useWorkspace();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const all = organization.parts.work ? projectTeams(delivery, project.id) : [];
  const raw = organization.parts.work ? params.get("team") : null;
  const team = raw ? all.find((t) => t.id === raw) : undefined;
  const value: string | undefined = raw === "none" ? "none" : team?.id;
  const setParam = (key: string, next: string | undefined) => {
    const query = new URLSearchParams(params);
    if (next) query.set(key, next);
    else query.delete(key);
    const search = query.toString();
    router.replace(search ? `${pathname}?${search}` : pathname, {
      scroll: false,
    });
  };
  return {
    // undefined: all teams; "none": work without a team; otherwise a team id.
    value,
    team,
    teams: all
      .filter((t) => !t.archivedAt || t.id === value)
      .sort((a, b) => a.name.localeCompare(b.name)),
    teamName: (id: string | null) =>
      id ? delivery.teams.get(id)?.name : undefined,
    matches: (teamId: string | null) => matchesTeam(value, teamId),
    setTeam: (next: string | undefined) => setParam("team", next),
    setParam,
    params,
  };
}

export function TeamFilterPicker({
  filter,
}: {
  filter: ReturnType<typeof useTeamFilter>;
}) {
  if (!filter.teams.length && !filter.value) return null;
  return (
    <Popover
      width={220}
      trigger={(props) => (
        <Button {...props} variant="ghost" size="sm">
          <Users className="size-3.5" />
          {filter.value === "none"
            ? tr("No team")
            : (filter.team?.name ?? tr("All teams"))}
        </Button>
      )}
    >
      <Picker
        title={tr("Team")}
        options={[
          { value: "all", label: tr("All teams") },
          ...filter.teams.map((t) => ({ value: t.id, label: t.name })),
          { value: "none", label: tr("No team") },
        ]}
        value={filter.value ?? "all"}
        onSelect={(v) => filter.setTeam(v === "all" ? undefined : v)}
      />
    </Popover>
  );
}

export function Board() {
  const project = useProject();
  return <ProjectBoard project={project} />;
}

function ProjectBoard({ project }: { project: Project }) {
  const {
    items,
    projects,
    delivery,
    organization,
    memberName,
    mutate,
    capabilitiesIn,
    canManage,
    view,
  } = useWorkspace();
  const capabilities = capabilitiesIn(project.id);
  const { openCreate, toast } = useShell();
  // Agent claims, as a compact mark on each claimed card.
  const claims = useLiveClaims();
  const agentById = useAgents();
  // Open pull requests, as a chip on each card they deliver.
  const pullRequests = useOpenPullRequestsByItem();
  const teamFilter = useTeamFilter(project);
  const { params, setParam } = teamFilter;
  const peek = useItemPeek();
  const itemMenu = useItemMenu();
  const iterations = openIterations(delivery, project.id);
  const active = activeIteration(delivery, project.id);
  // A Factory's tasks have no sprints to plan, types to tell apart or
  // context to review: its board shows all of them.
  const planned = organization.parts.work;
  const usesIterations = planned && project.iterationMode !== "off";
  const iterationParam = planned ? params.get("iteration") : null;
  const iterationId =
    iterationParam === "all"
      ? undefined
      : (iterationParam ?? (usesIterations ? active?.id : undefined));
  const iteration = iterationId
    ? delivery.iterations.get(iterationId)
    : undefined;
  const lane = (params.get("lanes") as Lane | null) ?? "none";
  const assigneeParam = params.get("assignee");
  const typeParam = planned ? params.get("type") : null;
  const assignees = useMemo(
    () => assigneeParam?.split(",").filter(Boolean) ?? [],
    [assigneeParam],
  );
  const typeFilter = useMemo(
    () => typeParam?.split(",").filter(Boolean) ?? [],
    [typeParam],
  );
  const teamValue = teamFilter.value;
  const showCanceled = params.get("canceled") === "1";
  const setShowCanceled = (show: boolean) =>
    setParam("canceled", show ? "1" : undefined);
  const columns = useMemo(
    () =>
      activeStatuses(delivery, project.id).filter(
        (s) => showCanceled || s.category !== "canceled",
      ),
    [delivery, project.id, showCanceled],
  );
  // Fixed per mount: the done window needs day precision, not live updates.
  const [now] = useState(() => Date.now());
  const scoped = useMemo(
    () =>
      items
        .filter((i) => {
          if (i.projectId !== project.id || i.archivedAt) return false;
          if (!matchesTeam(teamValue, i.teamId)) return false;
          // Higher-level types group delivery work; plan their children here.
          if (isTopLevel(typeOf(delivery, i))) return false;
          if (iterationId && i.iterationId !== iterationId) return false;
          const category = delivery.statuses.get(i.statusId)?.category;
          if (
            !iterationId &&
            isClosedCategory(category) &&
            now - new Date(i.updatedAt).getTime() > DONE_WINDOW
          )
            return false;
          if (
            assignees.length &&
            !assignees.includes(i.assigneeId ?? "unassigned")
          )
            return false;
          if (typeFilter.length && !typeFilter.includes(i.typeId)) return false;
          return true;
        })
        .sort(byRank),
    [
      items,
      project.id,
      iterationId,
      delivery,
      teamValue,
      assignees,
      typeFilter,
      now,
    ],
  );
  const lanes = useMemo(() => {
    if (lane === "none") return [{ key: "all", label: "", items: scoped }];
    const keyOf = (i: WorkItem) =>
      lane === "assignee"
        ? (i.assigneeId ?? "none")
        : lane === "parent"
          ? (i.parentId ?? "none")
          : i.priority;
    const keys =
      lane === "priority"
        ? priorityOrder.filter((p) => scoped.some((i) => i.priority === p))
        : [...new Set(scoped.map(keyOf))].sort((a, b) =>
            a === "none" ? 1 : b === "none" ? -1 : 0,
          );
    return keys.map((key) => ({
      key,
      label:
        lane === "assignee"
          ? key === "none"
            ? tr("Unassigned")
            : memberName(key)
          : lane === "parent"
            ? key === "none"
              ? tr("No parent")
              : (items.find((i) => i.id === key)?.title ?? tr("Parent"))
            : tr(priorityMeta[key as WorkItemPriority].label),
      items: scoped.filter((i) => keyOf(i) === key),
    }));
  }, [lane, scoped, items, memberName]);
  const states = useWorkStates(
    project.id,
    scoped,
    capabilities.changeProperties,
  );
  // The card being dragged and where it would land: read by the columns it
  // concerns, so a drag re-renders those columns and not the whole board.
  const [dragStore] = useState(createDragStore);
  const canMove = capabilities.changeProperties;
  const projectOf = (i: WorkItem) => projects.find((p) => p.id === i.projectId);
  // A drop, or "Move" on a card: the same rules either way.
  const place = (
    itemId: string | undefined,
    laneKey: string,
    statusId: string,
    index: number,
  ) => {
    const item = scoped.find((i) => i.id === itemId);
    if (!item) return;
    const laneItems = lanes.find((l) => l.key === laneKey)?.items ?? scoped;
    const column = laneItems.filter(
      (i) => i.statusId === statusId && i.id !== item.id,
    );
    const blocker = startBlocker(delivery, project, item, statusId);
    const label = identifier(projectOf(item), item.number);
    if (blocker?.policy === "block") {
      toast(
        tr(
          "{key} is not ready to start: {detail}. {project} requires a ready specification.",
          { key: label, detail: blocker.detail, project: project.name },
        ),
      );
      return;
    }
    const patch: {
      statusId?: string;
      assigneeId?: string | null;
      priority?: WorkItemPriority;
    } = {};
    if (item.statusId !== statusId) patch.statusId = statusId;
    if (lane === "assignee") {
      const assigneeId = laneKey === "none" ? null : laneKey;
      if (assigneeId !== item.assigneeId) patch.assigneeId = assigneeId;
    } else if (lane === "priority" && laneKey !== item.priority)
      patch.priority = laneKey as WorkItemPriority;
    if (Object.keys(patch).length)
      void mutate({
        type: "updateWorkItem",
        workItemId: item.id,
        ...patch,
      });
    const after = column[index - 1]?.id ?? null;
    const before = column[index]?.id ?? null;
    const current = laneItems.filter((i) => i.statusId === statusId);
    const at = current.findIndex((i) => i.id === item.id);
    const unchanged =
      at !== -1 &&
      current[at - 1]?.id === (after ?? undefined) &&
      current[at + 1]?.id === (before ?? undefined);
    if (!unchanged && (after || before))
      void mutate({
        type: "rankWorkItem",
        workItemId: item.id,
        afterId: after,
        beforeId: before,
      });
    if (blocker?.policy === "warn")
      toast(
        tr("{key} started before its specification is ready ({detail}).", {
          key: label,
          detail: blocker.detail,
        }),
      );
  };
  const drop = (laneKey: string, statusId: string, index: number) => {
    const itemId = dragStore.get().drag;
    dragStore.set({ drag: undefined, over: undefined });
    place(itemId, laneKey, statusId, index);
  };
  const rank = (cards: WorkItem[], item: WorkItem, to: RankMove) => {
    const neighbours = rankNeighbours(
      cards.map((c) => c.id),
      item.id,
      to,
    );
    if (!neighbours) return;
    void mutate({ type: "rankWorkItem", workItemId: item.id, ...neighbours });
    refocusMoved(item.id);
  };
  // Factory tasks start in progress, regardless of the column.
  const canCreate =
    planned &&
    (capabilities.editSpecifications || capabilities.changeProperties);
  const createTeamId =
    teamFilter.value && teamFilter.value !== "none" ? teamFilter.value : null;
  // Cards act through the board's latest state; the handle keeps its
  // identity, so memoized cards re-render only when their own data does.
  const create = (statusId: string) =>
    openCreate({
      intent: "work",
      projectId: project.id,
      teamId: createTeamId,
      statusId,
      iterationId: iterationId ?? null,
    });
  const latest = useRef({ place, rank, lanes, drop, create });
  useLayoutEffect(() => {
    latest.current = { place, rank, lanes, drop, create };
  });
  const cardActions = useMemo<CardActions>(() => {
    const column = (laneKey: string, statusId: string) =>
      latest.current.lanes
        .find((l) => l.key === laneKey)
        ?.items.filter((i) => i.statusId === statusId) ?? [];
    const toStatus = (laneKey: string, itemId: string, statusId: string) =>
      latest.current.place(
        itemId,
        laneKey,
        statusId,
        column(laneKey, statusId).filter((i) => i.id !== itemId).length,
      );
    return {
      menu: itemMenu,
      dragStart: (itemId, e) => {
        dragStore.set({ drag: itemId });
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", itemId);
      },
      dragEnd: () => {
        dragStore.set({ drag: undefined, over: undefined });
      },
      drop: (laneKey, statusId, index) =>
        latest.current.drop(laneKey, statusId, index),
      create: (statusId) => latest.current.create(statusId),
      rank: (laneKey, statusId, itemId, to) => {
        const cards = column(laneKey, statusId);
        const item = cards.find((i) => i.id === itemId);
        if (item) latest.current.rank(cards, item, to);
      },
      toStatus,
      moveToColumn: (laneKey, itemId, statusId) => {
        toStatus(laneKey, itemId, statusId);
        refocusMoved(itemId);
      },
      onOpen: peek.onLinkClick,
    };
  }, [itemMenu, peek.onLinkClick, dragStore]);
  const filtered = Boolean(
    assignees.length || typeFilter.length || teamFilter.value,
  );
  const points = useMemo(
    () => scoped.reduce((sum, i) => sum + (i.estimate ?? 0), 0),
    [scoped],
  );
  // Each column's cards keep their array while a change touches other
  // columns, so those columns skip the re-render.
  const [stable] = useState(() => new StableLists());
  const columnCards = useMemo(
    () =>
      new Map(
        lanes.map((l) => [
          l.key,
          columns.map((status) =>
            stable.keep(
              `${l.key}\u0000${status.id}`,
              l.items.filter((i) => i.statusId === status.id),
            ),
          ),
        ]),
      ),
    [lanes, columns, stable],
  );
  const cardLabel = useCallback(
    (item: WorkItem) =>
      identifier(
        projects.find((p) => p.id === item.projectId),
        item.number,
      ),
    [projects],
  );
  const showTeam = planned && !teamFilter.value;
  const peeked = peek.peeked;
  const cardData = useCallback(
    (item: WorkItem): CardData => {
      const claim = claims.get(item.id);
      return {
        project: projects.find((p) => p.id === item.projectId),
        planned,
        teamName:
          showTeam && item.teamId
            ? delivery.teams.get(item.teamId)?.name
            : undefined,
        selected: peeked === identifier(project, item.number),
        claim,
        pullRequests: pullRequests.get(item.id),
        claimAgent: agentById.get(claim?.agentId ?? ""),
        work: states.rows.get(item.id),
      };
    },
    [
      projects,
      planned,
      showTeam,
      delivery,
      peeked,
      project,
      claims,
      pullRequests,
      agentById,
      states,
    ],
  );
  // Board work without a team, for the hint when a team's board is empty
  // (counted only then).
  const teamless =
    !scoped.length && teamFilter.team
      ? items.filter(
          (i) =>
            i.projectId === project.id &&
            !i.archivedAt &&
            !i.teamId &&
            !isTopLevel(typeOf(delivery, i)) &&
            (iterationId
              ? i.iterationId === iterationId
              : !isClosedCategory(
                  delivery.statuses.get(i.statusId)?.category,
                ) || now - new Date(i.updatedAt).getTime() <= DONE_WINDOW),
        ).length
      : 0;
  const assigneeSummary = assignees.length
    ? tr(
        { one: "{count} person", other: "{count} people" },
        { count: assignees.length },
      )
    : tr("Anyone");
  const typeSummary = typeFilter.length
    ? tr(
        { one: "{count} type", other: "{count} types" },
        { count: typeFilter.length },
      )
    : tr("All types");
  const toggle = (key: string, list: string[], v: string) =>
    setParam(
      key,
      (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]).join(","),
    );
  const assigneePicker = (
    <PeoplePicker
      multiple
      title={tr("Assignee")}
      none={{ value: "unassigned", label: tr("Unassigned") }}
      value={assignees}
      onSelect={(v) => toggle("assignee", assignees, v)}
    />
  );
  const typePicker = (
    <Picker
      multiple
      title={tr("Types")}
      options={enabledTypes(delivery, project.id)
        .filter((t) => !isTopLevel(t))
        .map((t) => ({
          value: t.id,
          label: t.name,
          icon: <TypeIcon type={t} />,
        }))}
      value={typeFilter}
      onSelect={(v) => toggle("type", typeFilter, v)}
    />
  );
  const teamPicker = (
    <Picker
      title={tr("Team")}
      options={[
        { value: "all", label: tr("All teams") },
        ...teamFilter.teams.map((t) => ({ value: t.id, label: t.name })),
        { value: "none", label: tr("No team") },
      ]}
      value={teamFilter.value ?? "all"}
      onSelect={(v) => teamFilter.setTeam(v === "all" ? undefined : v)}
    />
  );
  const boardOptions = (
    <div className="p-1">
      <p className="px-2 pt-1 pb-1 text-xs font-semibold text-muted-foreground">
        {tr("Swimlanes")}
      </p>
      <RadioGroup<Lane>
        aria-label={tr("Swimlanes")}
        value={lane}
        onValueChange={(next) => {
          if (next) setParam("lanes", next === "none" ? undefined : next);
        }}
        className="flex flex-col gap-0"
      >
        {(Object.keys(laneLabel) as Lane[]).map((key) => (
          <Radio key={key} value={key} className={choiceRowClass}>
            {tr(laneLabel[key])}
          </Radio>
        ))}
      </RadioGroup>
      <div className="my-1 border-t" />
      <label className="flex items-center gap-2 px-2 py-1.5 text-[13px]">
        <Checkbox
          checked={showCanceled}
          onCheckedChange={(checked) => setShowCanceled(checked === true)}
        />
        {tr("Show canceled column")}
      </label>
    </div>
  );
  // Phones show one column per screen: start at the first one with work,
  // not at an empty Backlog.
  const { firstFilled, columnCounts } = useMemo(() => {
    const counts = new Map<string, number>();
    for (const i of scoped)
      counts.set(i.statusId, (counts.get(i.statusId) ?? 0) + 1);
    return {
      firstFilled: columns.find((c) => counts.has(c.id))?.id,
      columnCounts: columns.map((c) => ({
        status: c,
        count: counts.get(c.id) ?? 0,
      })),
    };
  }, [scoped, columns]);
  return (
    <div className="flex h-full min-h-0 flex-col">
      <PageHeader
        title={tr("Board")}
        icon={<KanbanSquare />}
        breadcrumbs={[
          {
            label: project.name,
            href: paths.project(organization.slug, project.key),
          },
        ]}
        meta={
          // Counts per column sit in the column headers; this is the total.
          <span className="tabular-nums">
            {tr(
              planned
                ? { one: "{count} item", other: "{count} items" }
                : { one: "{count} task", other: "{count} tasks" },
              { count: scoped.length },
            )}
            {planned &&
              project.estimateScale !== "none" &&
              points > 0 &&
              ` · ${tr("{points} pts", { points })}`}
          </span>
        }
        actions={
          <>
            {usesIterations && (
              <Popover
                width={260}
                align="end"
                trigger={(props) => (
                  <Button
                    {...props}
                    variant="ghost"
                    size="sm"
                    // Room for the sprint's name beside the Active chip.
                    className="max-w-72 max-sm:max-w-40"
                  >
                    <Repeat className="size-3.5" />
                    <span className="min-w-0 truncate">
                      {iteration
                        ? iterationLabel(iteration, project?.iterationMode)
                        : tr("All work")}
                    </span>
                    {iteration?.state === "active" && (
                      <StatusChip
                        tone="success"
                        icon={<StatusDot />}
                        className="shrink-0 max-sm:hidden"
                      >
                        {tr("Active")}
                      </StatusChip>
                    )}
                  </Button>
                )}
              >
                <Picker
                  title={
                    project.iterationMode === "automatic"
                      ? tr("Cycle")
                      : tr("Sprint")
                  }
                  options={[
                    { value: "all", label: tr("All work") },
                    ...iterations.map((i) => ({
                      value: i.id,
                      label: iterationLabel(i, project?.iterationMode),
                      hint: i.state === "active" ? tr("Active") : shortRange(i),
                    })),
                  ]}
                  value={iterationId ?? "all"}
                  onSelect={(v) => setParam("iteration", v)}
                />
              </Popover>
            )}
            {/* Phones: one button for every filter. */}
            <div className="sm:hidden">
              <BoardFilters
                active={
                  assignees.length +
                  typeFilter.length +
                  (lane !== "none" ? 1 : 0) +
                  (teamFilter.value ? 1 : 0)
                }
                views={{
                  ...(teamFilter.teams.length || teamFilter.value
                    ? {
                        team: {
                          label: tr("Team"),
                          value:
                            teamFilter.value === "none"
                              ? tr("No team")
                              : (teamFilter.team?.name ?? tr("All teams")),
                          content: teamPicker,
                        },
                      }
                    : {}),
                  assignee: {
                    label: tr("Assignee"),
                    value: assigneeSummary,
                    content: assigneePicker,
                  },
                  ...(planned && {
                    type: {
                      label: tr("Types"),
                      value: typeSummary,
                      content: typePicker,
                    },
                  }),
                  options: {
                    label: tr("Swimlanes"),
                    value: tr(laneLabel[lane]),
                    content: boardOptions,
                  },
                }}
              />
            </div>
            <div className="flex items-center gap-1 max-sm:hidden">
              <TeamFilterPicker filter={teamFilter} />
              {planned && (
                <ContextControl
                  project={project}
                  lists={[
                    { label: project.name },
                    ...(createTeamId
                      ? [
                          {
                            label:
                              delivery.teams.get(createTeamId)?.name ??
                              tr("Team"),
                            teamId: createTeamId,
                          },
                        ]
                      : []),
                    ...(iteration
                      ? [
                          {
                            label: iterationLabel(
                              iteration,
                              project.iterationMode,
                            ),
                            iterationId: iteration.id,
                            iteration,
                          },
                        ]
                      : []),
                  ]}
                />
              )}
              <Popover
                width={260}
                align="end"
                trigger={(props) => (
                  <Button {...props} variant="ghost" size="sm">
                    <UserRound className="size-3.5" />
                    {assigneeSummary}
                  </Button>
                )}
              >
                {assigneePicker}
              </Popover>
              {planned && (
                <Popover
                  width={220}
                  align="end"
                  trigger={(props) => (
                    <Button {...props} variant="ghost" size="sm">
                      {typeSummary}
                    </Button>
                  )}
                >
                  {typePicker}
                </Popover>
              )}
              <Popover
                width={220}
                align="end"
                trigger={(props) => (
                  <Button
                    {...props}
                    variant="ghost"
                    size="sm"
                    aria-label={tr("Board options")}
                  >
                    <Rows3 className="size-3.5" />
                  </Button>
                )}
              >
                {boardOptions}
              </Popover>
              {canManage(project.id) && (
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={tr("Workflow settings")}
                  title={tr("Workflow settings")}
                  render={
                    <Link
                      href={paths.projectSettings(
                        organization.slug,
                        project.key,
                        "workflow",
                      )}
                    />
                  }
                >
                  <Settings2 className="size-3.5" />
                </Button>
              )}
            </div>
          </>
        }
      />
      {usesIterations &&
      iterationParam !== "all" &&
      !iteration &&
      !scoped.length ? (
        <EmptyState
          illustration="planning"
          title={
            project.iterationMode === "automatic"
              ? tr("No active cycle")
              : tr("No active sprint")
          }
          action={
            <Button
              variant="secondary"
              render={
                <Link
                  href={paths.backlog(
                    organization.slug,
                    project.key,
                    teamFilter.value,
                  )}
                />
              }
            >
              {tr("Plan in the backlog")}
            </Button>
          }
        >
          {project.iterationMode === "automatic" &&
            tr("The next cycle starts automatically.")}
        </EmptyState>
      ) : (
        <BoardScroller startAt={firstFilled} columns={columnCounts}>
          <div className="inline-flex min-h-full min-w-full flex-col gap-3 p-3 pr-4">
            {lanes.map((l) => (
              <section
                key={l.key}
                aria-label={l.label || tr("Board")}
                className={cn(lanes.length === 1 && "flex flex-1 flex-col")}
              >
                {lane !== "none" && (
                  <h2 className="sticky left-3 mb-1.5 inline-flex items-center gap-2 text-xs font-medium">
                    {lane === "priority" && (
                      <PriorityIcon priority={l.key as WorkItemPriority} />
                    )}
                    {l.label}
                    <span className="text-muted-foreground tabular-nums">
                      {l.items.length}
                    </span>
                  </h2>
                )}
                <div
                  className={cn("flex gap-2.5", lanes.length === 1 && "flex-1")}
                >
                  {columns.map((status, at) => (
                    <BoardColumn
                      key={status.id}
                      cards={columnCards.get(l.key)![at]!}
                      laneKey={l.key}
                      status={status}
                      columns={columns}
                      header={l.key === lanes[0]!.key}
                      showPoints={planned && project.estimateScale !== "none"}
                      canCreate={canCreate}
                      dragStore={dragStore}
                      canMove={canMove}
                      actions={cardActions}
                      label={cardLabel}
                      card={cardData}
                    />
                  ))}
                </div>
              </section>
            ))}
          </div>
          {!scoped.length && view.status !== "hydrating" && (
            <EmptyState
              illustration={filtered ? "search" : "planning"}
              title={
                filtered
                  ? tr("No matching work")
                  : tr("No work on this board yet")
              }
            >
              {teamFilter.team && !assignees.length && !typeFilter.length
                ? teamless > 0 &&
                  tr(
                    {
                      one: "{count} item has no team: choose “No team” to see it.",
                      other:
                        "{count} items have no team: choose “No team” to see them.",
                    },
                    { count: teamless },
                  )
                : !filtered &&
                  (planned
                    ? tr("Accept a ready specification, or create a task.")
                    : tr("Start a task and it will appear here."))}
            </EmptyState>
          )}
        </BoardScroller>
      )}
      <ItemPeek project={project} peek={peek} />
      <ItemContextMenu menu={itemMenu} />
    </div>
  );
}

type DropTarget = { lane: string; statusId: string; index: number };
type DragState = { drag?: string; over?: DropTarget };

// The board's drag: which card moves and where it would land. Columns read
// only their share of it, so a drag re-renders the columns it crosses.
function createDragStore() {
  let state: DragState = {};
  const listeners = new Set<() => void>();
  return {
    get: () => state,
    set: (next: DragState) => {
      state = next;
      for (const listener of listeners) listener();
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
type DragStore = ReturnType<typeof createDragStore>;

function useDragState<T>(store: DragStore, select: (state: DragState) => T) {
  return useSyncExternalStore(store.subscribe, () => select(store.get()));
}

// The drop index among the column's cards without the dragged one. A long
// column draws only the cards near the viewport (the pointer is among them);
// each carries its index in the column.
function indexAt(e: React.DragEvent<HTMLElement>, drag: string | undefined) {
  const drawn = [
    ...e.currentTarget.querySelectorAll<HTMLElement>("[data-card-index]"),
  ];
  const dragged = drawn.find((c) => c.dataset.card === drag);
  const draggedAt = dragged ? Number(dragged.dataset.cardIndex) : -1;
  const others = drawn.filter((c) => c !== dragged);
  const at = (c: HTMLElement) => {
    const index = Number(c.dataset.cardIndex);
    return draggedAt !== -1 && index > draggedAt ? index - 1 : index;
  };
  const below = others.find((c) => {
    const r = c.getBoundingClientRect();
    return e.clientY < r.top + r.height / 2;
  });
  if (below) return at(below);
  const last = others.at(-1);
  return last ? at(last) + 1 : 0;
}

const BoardColumn = memo(function BoardColumn({
  cards,
  laneKey,
  status,
  columns,
  header,
  showPoints,
  canCreate,
  dragStore,
  canMove,
  actions,
  label,
  card,
}: {
  cards: WorkItem[];
  laneKey: string;
  status: Column;
  columns: Column[];
  header: boolean;
  showPoints: boolean;
  canCreate: boolean;
  dragStore: DragStore;
  canMove: boolean;
  actions: CardActions;
  label: (item: WorkItem) => string;
  card: (item: WorkItem) => CardData;
}) {
  // The dragged card when it is in this column, and the drop index when the
  // pointer is over it.
  const drag = useDragState(dragStore, (s) =>
    s.drag !== undefined && cards.some((c) => c.id === s.drag)
      ? s.drag
      : undefined,
  );
  const dropAt = useDragState(dragStore, (s) =>
    s.over?.lane === laneKey && s.over.statusId === status.id
      ? s.over.index
      : undefined,
  );
  const target = dropAt !== undefined;
  const points = useMemo(
    () => cards.reduce((sum, i) => sum + (i.estimate ?? 0), 0),
    [cards],
  );
  return (
    <div
      data-board-column={status.id}
      className={cn(
        "flex max-w-[340px] min-w-[224px] flex-1 basis-0 flex-col rounded-[1.125rem] bg-tray p-1.5 ring-1 ring-border/60 ring-inset",
        // Phones: one column per screen, snapping, with the next one showing
        // at the edge so the flow reads as a row of columns.
        "max-sm:max-w-none max-sm:min-w-[calc(100vw-5.5rem)] max-sm:snap-start",
        target && "bg-primary/8 ring-1 ring-primary/30",
      )}
      onDragOver={(e) => {
        const { drag: dragged, over } = dragStore.get();
        if (!dragged) return;
        e.preventDefault();
        const index = indexAt(e, dragged);
        if (
          over?.lane !== laneKey ||
          over.statusId !== status.id ||
          over.index !== index
        )
          dragStore.set({
            drag: dragged,
            over: { lane: laneKey, statusId: status.id, index },
          });
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null))
          dragStore.set({ drag: dragStore.get().drag, over: undefined });
      }}
      onDrop={(e) => {
        e.preventDefault();
        actions.drop(laneKey, status.id, indexAt(e, dragStore.get().drag));
      }}
    >
      {header && (
        <ColumnHeader
          status={status}
          count={cards.length}
          points={showPoints ? points : undefined}
          onCreate={canCreate ? () => actions.create(status.id) : undefined}
        />
      )}
      <ColumnCards
        cards={cards}
        laneKey={laneKey}
        status={status}
        columns={columns}
        dropAt={dropAt}
        drag={drag}
        canMove={canMove}
        actions={actions}
        card={card}
        label={label}
        dropAtEnd={
          target && dropAt >= cards.filter((c) => c.id !== drag).length
        }
      />
    </div>
  );
});

function DropLine() {
  return <div className="my-0.5 h-0.5 rounded-full bg-primary" aria-hidden />;
}

function ColumnHeader({
  status,
  count,
  points,
  onCreate,
}: {
  status: ReturnType<typeof activeStatuses>[number];
  count: number;
  points?: number;
  onCreate?: () => void;
}): ReactNode {
  return (
    <div className="flex h-8 items-center gap-1.5 px-1.5 text-xs font-medium">
      <StatusIcon category={status.category} color={status.color} />
      <span className="truncate">{status.name}</span>
      <span className="text-muted-foreground tabular-nums">{count}</span>
      {points !== undefined && points > 0 && (
        <span className="text-muted-foreground tabular-nums">
          {`· ${tr("{points} pts", { points })}`}
        </span>
      )}
      {onCreate && (
        <button
          onClick={onCreate}
          aria-label={tr("New item in {status}", { status: status.name })}
          className="ml-auto grid size-6 place-items-center rounded-md text-muted-foreground focus-ring outline-none hover:bg-muted hover:text-foreground"
        >
          <Plus className="size-3.5" />
        </button>
      )}
    </div>
  );
}

// The board scrolls sideways when its columns outgrow the frame (Litto open
// on a laptop). A fade on the edge that has more columns says so, instead of
// the last column looking cut off. Phones show one column per screen and,
// above it, every column by name and count: the whole flow at a glance, and
// a press on a name brings that column into view (no arrows over cards).
function BoardScroller({
  children,
  startAt,
  columns,
}: {
  children: ReactNode;
  // The column phones open at (one column fills the screen there).
  startAt?: string;
  columns: readonly {
    status: ReturnType<typeof activeStatuses>[number];
    count: number;
  }[];
}) {
  const ref = useRef<HTMLDivElement>(null);
  // On a phone (also one the window narrows to), open at the first column
  // that holds work instead of an empty one, once, unless the person has
  // already scrolled.
  const started = useRef(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || !startAt) return;
    const phone = window.matchMedia("(max-width: 639px)");
    const apply = () => {
      if (started.current || !phone.matches || el.scrollLeft > 0) return;
      const column = el.querySelector<HTMLElement>(
        `[data-board-column="${CSS.escape(startAt)}"]`,
      );
      if (!column) return;
      started.current = true;
      el.scrollLeft =
        column.getBoundingClientRect().left -
        el.getBoundingClientRect().left -
        12;
    };
    apply();
    phone.addEventListener("change", apply);
    return () => phone.removeEventListener("change", apply);
  }, [startAt]);
  const [more, setMore] = useState({ left: false, right: false });
  const [inView, setInView] = useState<string | undefined>(startAt);
  const show = (id: string) => {
    const el = ref.current;
    const column = el?.querySelector<HTMLElement>(
      `[data-board-column="${CSS.escape(id)}"]`,
    );
    if (!el || !column) return;
    const reduce = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    el.scrollTo({
      left:
        column.getBoundingClientRect().left -
        el.getBoundingClientRect().left +
        el.scrollLeft -
        12,
      behavior: reduce ? "auto" : "smooth",
    });
  };
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const left = el.scrollLeft > 1;
      const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
      setMore((m) =>
        m.left === left && m.right === right ? m : { left, right },
      );
      // The column nearest the board's start edge is the one in view.
      const box = el.getBoundingClientRect();
      let nearest: string | undefined;
      let distance = Infinity;
      for (const column of el.querySelectorAll<HTMLElement>(
        "[data-board-column]",
      )) {
        const d = Math.abs(column.getBoundingClientRect().left - box.left);
        if (d < distance) {
          distance = d;
          nearest = column.dataset.boardColumn;
        }
      }
      setInView(nearest);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    if (el.firstElementChild) observer.observe(el.firstElementChild);
    el.addEventListener("scroll", measure, { passive: true });
    return () => {
      observer.disconnect();
      el.removeEventListener("scroll", measure);
    };
  }, []);
  // Steps to the next column that is partly out of view, aligning its edge
  // with the board's, so repeated presses never stop mid-column.
  const step = (side: "left" | "right") => {
    const el = ref.current;
    if (!el) return;
    const box = el.getBoundingClientRect();
    const edges = [...el.querySelectorAll<HTMLElement>("[data-board-column]")]
      .map((column) => {
        const r = column.getBoundingClientRect();
        return {
          left: r.left - box.left + el.scrollLeft,
          right: r.right - box.left + el.scrollLeft,
        };
      })
      .sort((a, b) => a.left - b.left);
    const view = { left: el.scrollLeft, right: el.scrollLeft + el.clientWidth };
    const gutter = 12;
    const target =
      side === "right"
        ? edges.find((c) => c.right > view.right + 1)
        : edges.findLast((c) => c.left < view.left - 1);
    const left = target
      ? side === "right"
        ? target.right - el.clientWidth + gutter
        : target.left - gutter
      : side === "right"
        ? el.scrollWidth
        : 0;
    const reduce = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    el.scrollTo({ left, behavior: reduce ? "auto" : "smooth" });
  };
  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <ScrollStrip className="shrink-0 border-b sm:hidden">
        <ul
          aria-label={tr("Board columns")}
          className="flex [scrollbar-width:none] gap-1 overflow-x-auto px-3 py-1.5"
        >
          {columns.map(({ status, count }) => (
            <li key={status.id}>
              <button
                type="button"
                aria-pressed={inView === status.id}
                onClick={() => show(status.id)}
                className={cn(
                  "inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-[13px] whitespace-nowrap text-muted-foreground focus-ring-inset outline-none",
                  inView === status.id &&
                    "bg-muted font-medium text-foreground",
                )}
              >
                <StatusIcon category={status.category} color={status.color} />
                {status.name}
                <span className="text-xs text-muted-foreground tabular-nums">
                  {count}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </ScrollStrip>
      <div
        ref={ref}
        className="min-h-0 flex-1 [scrollbar-width:thin] overflow-auto max-sm:snap-x max-sm:snap-mandatory max-sm:scroll-px-3"
      >
        {children}
      </div>
      {(["left", "right"] as const).map((side) => (
        <div
          key={side}
          className={cn(
            // Wider screens only: phones step with the column names above.
            "pointer-events-none absolute inset-y-0 flex items-center transition-opacity duration-150 max-sm:hidden",
            side === "left"
              ? "left-0 w-12 justify-start bg-linear-to-r pl-1.5"
              : "right-0 w-16 justify-end bg-linear-to-l pr-1.5",
            "from-background to-transparent",
            more[side] ? "opacity-100" : "opacity-0",
          )}
        >
          {/* More columns that way: one press scrolls by a column. */}
          <button
            type="button"
            tabIndex={more[side] ? 0 : -1}
            aria-hidden={!more[side] || undefined}
            aria-label={
              side === "left"
                ? tr("Scroll to earlier columns")
                : tr("Scroll to later columns")
            }
            onClick={() => step(side)}
            className={cn(
              "grid size-8 place-items-center rounded-full bg-card text-muted-foreground shadow-(--shadow-border) focus-ring transition-[color,transform] duration-150 outline-none hover:text-foreground active:scale-[0.95]",
              more[side] && "pointer-events-auto",
            )}
          >
            {side === "left" ? (
              <ChevronLeft className="size-4" />
            ) : (
              <ChevronRight className="size-4" />
            )}
          </button>
        </div>
      ))}
    </div>
  );
}

type FilterView = { label: string; value: string; content: ReactNode };

// Every board filter behind one button, for phones: a list of what is
// filtered, each opening its picker in place, with a way back.
function BoardFilters({
  views,
  active,
}: {
  views: Record<string, FilterView>;
  // How many filters are set.
  active: number;
}) {
  const [shown, setShown] = useState<string>();
  const view = shown ? views[shown] : undefined;
  return (
    <Popover
      width={280}
      align="end"
      onOpenChange={(open) => !open && setShown(undefined)}
      trigger={(props) => (
        <Button
          {...props}
          variant="ghost"
          size="icon"
          aria-label={
            active
              ? tr("Filters ({count} set)", { count: active })
              : tr("Filters")
          }
          className="relative"
        >
          <ListFilter className="size-4" />
          {active > 0 && (
            <span
              aria-hidden
              className="absolute top-1 right-1 size-1.5 rounded-full bg-primary"
            />
          )}
        </Button>
      )}
    >
      {view ? (
        <div className="flex max-h-[70dvh] min-h-0 flex-col">
          <button
            type="button"
            onClick={() => setShown(undefined)}
            className="flex h-9 shrink-0 items-center gap-1.5 border-b px-2.5 text-[13px] text-muted-foreground focus-ring-inset outline-none hover:text-foreground"
          >
            <ArrowLeft aria-hidden className="size-3.5" />
            {tr("Filters")}
          </button>
          <div className="min-h-0 overflow-y-auto">{view.content}</div>
        </div>
      ) : (
        <ul aria-label={tr("Filters")} className="p-1">
          {Object.entries(views).map(([key, v]) => (
            <li key={key}>
              <button
                type="button"
                onClick={() => setShown(key)}
                className="flex h-10 w-full items-center gap-2 rounded-md px-2.5 text-left text-[13px] focus-ring-inset outline-none hover:bg-muted"
              >
                <span className="font-medium">{v.label}</span>
                <span className="ml-auto truncate text-muted-foreground">
                  {v.value}
                </span>
                <ChevronRight
                  aria-hidden
                  className="size-3.5 shrink-0 text-muted-foreground"
                />
              </button>
            </li>
          ))}
        </ul>
      )}
    </Popover>
  );
}

type CardActions = {
  menu: ReturnType<typeof useItemMenu>;
  dragStart: (itemId: string, e: React.DragEvent) => void;
  dragEnd: () => void;
  drop: (laneKey: string, statusId: string, index: number) => void;
  create: (statusId: string) => void;
  rank: (
    laneKey: string,
    statusId: string,
    itemId: string,
    to: RankMove,
  ) => void;
  toStatus: (laneKey: string, itemId: string, statusId: string) => void;
  moveToColumn: (laneKey: string, itemId: string, statusId: string) => void;
  onOpen: (event: React.MouseEvent, id: string) => void;
};
type CardData = {
  planned: boolean;
  project: Project | undefined;
  teamName: string | undefined;
  selected: boolean;
  claim: ReturnType<ReturnType<typeof useLiveClaims>["get"]>;
  pullRequests: ReturnType<ReturnType<typeof useOpenPullRequestsByItem>["get"]>;
  claimAgent: ReturnType<ReturnType<typeof useAgents>["get"]>;
  work: RowWork | undefined;
};
type Column = ReturnType<typeof activeStatuses>[number];

// A column's cards. Long columns draw the cards near the viewport (see
// @lictory/ui/row-window); the others are placeholders of their height that
// hold the text find-in-page searches.
function ColumnCards({
  cards,
  laneKey,
  status,
  columns,
  dropAt,
  drag,
  canMove,
  actions,
  card,
  label,
  dropAtEnd,
}: {
  cards: WorkItem[];
  laneKey: string;
  status: Column;
  columns: Column[];
  dropAt: number | undefined;
  drag: string | undefined;
  canMove: boolean;
  actions: CardActions;
  card: (item: WorkItem) => CardData;
  label: (item: WorkItem) => string;
  dropAtEnd: boolean;
}) {
  const delivery = useDelivery();
  const { organization } = useWorkspace();
  const keys = useMemo(() => cards.map((c) => c.id), [cards]);
  const estimate = useCallback(() => CARD_ESTIMATE, []);
  const { listRef, blocks, drawn, height, measure } = useRowWindow({
    keys,
    estimate,
    keep: [drag ? keys.indexOf(drag) : -1, dropAt, dropAt && dropAt - 1],
    gap: CARD_GAP,
  });
  const drawCard = (item: WorkItem, index: number) => {
    if (!drawn(index))
      return (
        <CardPlaceholder
          key={item.id}
          index={index}
          height={height(index)}
          text={`${label(item)} ${item.title}`}
        />
      );
    const data = card(item);
    return (
      <div key={item.id} ref={measure(item.id)}>
        {dropAt === index && <DropLine />}
        <BoardCard
          item={item}
          index={index}
          count={cards.length}
          laneKey={laneKey}
          status={status}
          columns={columns}
          delivery={delivery}
          orgSlug={organization.slug}
          dragging={drag === item.id}
          canMove={canMove}
          actions={actions}
          {...data}
        />
      </div>
    );
  };
  const drawnCards: ReactNode[] = [];
  for (const block of blocks) {
    if (block.open) {
      for (let index = block.start; index < block.end; index++)
        drawnCards.push(drawCard(cards[index]!, index));
      continue;
    }
    const inBlock = cards.slice(block.start, block.end);
    drawnCards.push(
      <RowBlock
        key={`block-${block.start}`}
        as="div"
        start={block.start}
        height={block.height}
        heights={inBlock.map((_, i) => height(block.start + i))}
        texts={inBlock.map((item) => `${label(item)} ${item.title}`)}
        className={blockClass}
      />,
    );
  }
  return (
    <div ref={listRef} className="flex min-h-12 flex-col gap-1.5">
      {drawnCards}
      {dropAtEnd && <DropLine />}
    </div>
  );
}

// Before a card is drawn: a title of two lines over a line of signals.
const CARD_ESTIMATE = 98;
// The column's gap-1.5 between cards.
const CARD_GAP = 6;
const blockClass = "shrink-0 overflow-hidden px-3 text-[13px]";

const CardPlaceholder = memo(function CardPlaceholder({
  index,
  height,
  text,
}: {
  index: number;
  height: number;
  text: string;
}) {
  return (
    <div
      data-row-placeholder={index}
      aria-hidden
      style={{ height }}
      className="shrink-0 overflow-hidden p-3 text-[13px]"
    >
      <span ref={hideUntilFound}>{text}</span>
    </div>
  );
});

const BoardCard = memo(function BoardCard({
  item,
  index,
  count,
  laneKey,
  status,
  columns,
  delivery,
  orgSlug,
  dragging,
  canMove,
  actions,
  project,
  teamName,
  planned,
  selected,
  claim,
  pullRequests,
  claimAgent,
  work,
}: {
  item: WorkItem;
  index: number;
  count: number;
  laneKey: string;
  status: Column;
  columns: Column[];
  delivery: ReturnType<typeof useDelivery>;
  orgSlug: string;
  dragging: boolean;
  canMove: boolean;
  actions: CardActions;
} & CardData) {
  const onRank = (to: RankMove) =>
    actions.rank(laneKey, status.id, item.id, to);
  return (
    <ItemCard
      item={item}
      project={project}
      teamName={teamName}
      planned={planned}
      delivery={delivery}
      orgSlug={orgSlug}
      dragging={dragging}
      draggable={canMove}
      selected={selected}
      onOpen={actions.onOpen}
      claim={claim}
      pullRequests={pullRequests}
      claimAgent={claimAgent}
      work={work}
      cardIndex={index}
      onDragStart={(e) => actions.dragStart(item.id, e)}
      onDragEnd={actions.dragEnd}
      menu={{
        menu: actions.menu,
        rank: { index, count, onRank },
        // As Move > Column: the lane's rules and the readiness policy apply.
        onStatus: (statusId) => actions.toStatus(laneKey, item.id, statusId),
      }}
      move={
        canMove && (
          <MoveMenu
            itemId={item.id}
            label={identifier(project, item.number)}
            index={index}
            count={count}
            where={status.name}
            columns={columns}
            column={status.id}
            onColumn={(statusId) =>
              actions.moveToColumn(laneKey, item.id, statusId)
            }
            onRank={onRank}
          />
        )
      }
    />
  );
});
