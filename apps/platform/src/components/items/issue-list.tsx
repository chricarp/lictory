import { Input } from "@ui-sdk/react/input";
import { Radio, RadioGroup } from "@ui-sdk/react/radio";
import { Checkbox } from "@lictory/ui/checkbox";
import { DropdownItem, dropdownItemClass } from "@lictory/ui/dropdown";
import { useItemPageCounts } from "@lictory/platform/components/knowledge/store";
import { LoadingState } from "@lictory/ui/spinner";
import { useSingleKeyShortcuts } from "@lictory/platform/lib/session";
import {
  canListHandleKey,
  isItemMenuKey,
} from "@lictory/platform/lib/shortcuts";
import {
  usePathname,
  useRouter,
  useSearchParams,
} from "@lictory/platform/lib/navigation";
import {
  memo,
  useCallback,
  useDeferredValue,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import {
  hideUntilFound,
  type Measure,
  useRowWindow,
} from "@lictory/ui/row-window";
import { RowBlock } from "@lictory/ui/row-block";
import {
  readListState,
  writeListState,
} from "@lictory/platform/lib/list-params";
import { ArrowUpDown, Filter, Plus, Search, X } from "lucide-react";
import { cn } from "@lictory/core/lib/utils";
import { track } from "@lictory/core/lib/analytics/client";
import {
  applyFilters,
  formatDate,
  identifier,
  type Label,
  type Milestone,
  priorityMeta,
  priorityOrder,
  sortItems,
  categoryMeta,
  categoryOrder,
  categoryOf,
  enabledTypes,
  projectTeams,
  refinementMeta,
  refinementOrder,
  type Filters,
  type Project,
  type SortKey,
} from "@lictory/core/lib/work-items";
import { lifecycleStage, lifecycleStages } from "@lictory/core/lib/lifecycle";
import type {
  StatusCategory,
  Team,
  WorkItem,
  WorkItemType,
} from "@lictory/core/contracts/protocol";
import { Button } from "@lictory/ui/button";
import { Popover, Picker } from "@lictory/ui/popover";
import { toast } from "@lictory/ui/toast";
import { MutationRejected } from "@lictory/platform/data/mutations";
import { PeoplePicker } from "@lictory/platform/components/ui/people-picker";
import { EmptyState, Kbd } from "@lictory/ui/primitives";
import type { IllustrationKind } from "@lictory/ui/state-illustration";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import { useShell } from "@lictory/platform/components/workspace/shell";
import {
  IssueRow,
  type IssueRowPatch,
} from "@lictory/platform/components/items/issue-row";
import {
  ItemContextMenu,
  menuScope,
  openItemMenu,
  useItemMenu,
} from "@lictory/platform/components/items/item-context-menu";
import {
  RefinementIcon,
  StatusIcon,
} from "@lictory/platform/components/items/status";
import { TypeIcon } from "@lictory/platform/components/items/icons";
import { useWorkStates } from "@lictory/platform/components/items/work-states";
import { PriorityIcon } from "@lictory/platform/components/items/properties";
import { ColorDot } from "@lictory/platform/components/items/labels";
import { PageHeader } from "@lictory/platform/components/shell/page-header";
import { useAnnounce } from "@lictory/platform/components/shell/announcer";
import {
  ItemPreviewCard,
  useItemPreview,
} from "@lictory/platform/components/items/item-preview";
import {
  BulkActionBar,
  type BulkRun,
} from "@lictory/platform/components/items/bulk-action-bar";
import {
  emptySelection,
  formatBulkOutcome,
  pruneSelection,
  selectedInOrder,
  toggleSelection,
  uniqueOrder,
  type BulkFailure,
  type SelectionState,
} from "@lictory/platform/components/items/bulk-selection";
import { msg, tr, trc, trServer, errorText } from "@lictory/core/i18n/text";

export function IssueList({
  items,
  project,
  hrefFor,
  selectedId,
  compact = false,
  title,
  description,
  breadcrumbs,
  emptyTitle = tr("No items"),
  emptyBody,
  emptyIllustration = "proposal",
  createKind,
  showArchivedToggle = true,
  allowEpicFilter = true,
  header,
  summary,
  groupBy = "status",
  reviewFilter,
  itemHint,
  createLabel,
  createIntent,
  actions,
}: {
  items: WorkItem[];
  project: Project | undefined;
  hrefFor: (item: WorkItem) => string;
  selectedId?: string;
  compact?: boolean;
  title: string;
  description?: string;
  // Pages above this one in the page header (the project).
  breadcrumbs?: readonly { label: string; href: string }[];
  emptyTitle?: string;
  emptyBody?: ReactNode;
  emptyIllustration?: IllustrationKind;
  createKind?: "epic" | "story";
  showArchivedToggle?: boolean;
  allowEpicFilter?: boolean;
  header?: ReactNode;
  summary?: ReactNode;
  groupBy?: "status" | "turn" | "refinement" | "lifecycle" | "review";
  // Review grouping: which open reviews count. A personal queue groups by the
  // reviews asked of the viewer, not every review the item is waiting on.
  reviewFilter?: (review: WorkItem["reviews"][number]) => boolean;
  itemHint?: (item: WorkItem) => string;
  createLabel?: string;
  createIntent?: "proposal" | "work";
  // More page actions before the list's own (saved views).
  actions?: ReactNode;
}) {
  const {
    items: allItems,
    organization,
    projects,
    memberName,
    mutate,
    mutateConfirmed,
    view,
    labels: allLabels,
    milestones: allMilestones,
    capabilitiesIn,
    delivery,
  } = useWorkspace();
  const { openCreate } = useShell();
  // Phones list a row as the title over one line of key and signals, like
  // the list beside an open item.
  const phone = usePhone();
  const capabilities = capabilitiesIn(project?.id);
  const canCreate =
    capabilities.editSpecifications || capabilities.changeProperties;
  const router = useRouter();
  // J, K, O and X can be turned off; the arrow keys and Enter always work.
  const singleKey = useSingleKeyShortcuts();
  const itemMenu = useItemMenu();
  // Filters, sort, grouping and the archived toggle are URL state.
  const searchParams = useSearchParams();
  const pathname = usePathname();
  const defaultGroup = !compact || groupBy === "turn";
  const state = useMemo(
    () => readListState(searchParams, defaultGroup),
    [searchParams, defaultGroup],
  );
  const { filters, sort, group, archived: showArchived } = state;
  const commit = useCallback(
    (next: Partial<typeof state>) => {
      track("work_item_list_configured", {
        organization_id: organization.id,
        project_id: project?.id ?? null,
        changed_controls: Object.keys(next),
        ...(next.filters
          ? {
              filter_names: Object.keys(next.filters).filter((key) =>
                Boolean(next.filters?.[key as keyof Filters]),
              ),
              has_search: Boolean(next.filters.search),
            }
          : {}),
        ...(next.sort ? { sort: next.sort } : {}),
        ...(next.group !== undefined ? { grouped: next.group } : {}),
        ...(next.archived !== undefined
          ? { show_archived: next.archived }
          : {}),
      });
      const params = writeListState(
        searchParams,
        { ...state, ...next },
        defaultGroup,
      );
      const query = params.toString();
      router.replace(query ? `${pathname}?${query}` : pathname, {
        scroll: false,
      });
    },
    [
      searchParams,
      state,
      defaultGroup,
      router,
      pathname,
      organization.id,
      project?.id,
    ],
  );
  const setFilters = (fn: (f: Filters) => Filters) =>
    commit({ filters: fn(filters) });
  const setSort = (value: SortKey) => commit({ sort: value });
  const setGroup = (value: boolean) => commit({ group: value });
  const setShowArchived = (value: boolean) => commit({ archived: value });
  // Search is typed locally and written to the URL after a short pause.
  const [search, setSearch] = useState(filters.search ?? "");
  const [searchExpanded, setSearchExpanded] = useState(Boolean(filters.search));
  const searchOpen = searchExpanded || Boolean(search);
  const searchInputId = useId();
  const searchInputRef = useRef<HTMLInputElement>(null);
  const searchButtonRef = useRef<HTMLButtonElement>(null);
  const closeSearch = () => {
    setSearchExpanded(false);
    setSearch("");
    if (filters.search) setFilters((f) => ({ ...f, search: undefined }));
    searchButtonRef.current?.focus();
  };
  const [urlSearch, setUrlSearch] = useState(filters.search ?? "");
  if (urlSearch !== (filters.search ?? "")) {
    setUrlSearch(filters.search ?? "");
    setSearch(filters.search ?? "");
  }
  const inURL = useEffectEvent(
    (value: string) => value === (filters.search ?? ""),
  );
  const writeSearch = useEffectEvent((value: string) =>
    setFilters((f) => ({ ...f, search: value || undefined })),
  );
  useEffect(() => {
    if (inURL(search)) return;
    const timer = setTimeout(() => writeSearch(search), 250);
    return () => clearTimeout(timer);
  }, [search]);
  const [focus, setFocus] = useState<string | undefined>(selectedId);
  // Hovering a row moves the keyboard cursor so j/k continue from it, but the
  // highlight follows the pointer: it clears once the pointer leaves the row.
  const [cursorShown, setCursorShown] = useState(true);
  // The element that had focus when j/k last moved the cursor.
  const navigatedFrom = useRef<HTMLElement | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const { previewed, target: previewTarget } = useItemPreview();
  const previewedItem = previewed
    ? items.find((i) => i.id === previewed.itemId)
    : undefined;
  const pageCounts = useItemPageCounts();
  const planned = organization.parts.work;
  const searchLabel = planned ? tr("Search items") : tr("Search tasks");
  const states = useWorkStates(
    project?.id,
    items,
    capabilities.changeProperties,
  );
  const projectById = useMemo(
    () => new Map(projects.map((p) => [p.id, p])),
    [projects],
  );
  // Rows look their parent, labels and milestone up by id; a row's labels
  // keep their identity while the item and the labels are unchanged, so
  // memoized rows skip unchanged items.
  const itemById = useMemo(
    () => new Map(allItems.map((i) => [i.id, i])),
    [allItems],
  );
  const milestoneById = useMemo(
    () => new Map(allMilestones.map((m) => [m.id, m])),
    [allMilestones],
  );
  const labelsOf = useCallback(
    (item: WorkItem) => labelsFor(allLabels, item),
    [allLabels],
  );
  const categoryFor = useCallback(
    (item: WorkItem) => categoryOf(delivery, item),
    [delivery],
  );
  // Sorted once per change of the items or the order; typing filters the
  // sorted list (filtering keeps the order), a step behind the input so
  // keys are never held up by a long list.
  const sorted = useMemo(
    () =>
      sortItems(
        items.filter((i) => showArchived || !i.archivedAt),
        sort,
        delivery,
        categoryFor,
      ),
    [items, sort, showArchived, delivery, categoryFor],
  );
  const typed = useDeferredValue(search);
  const visible = useMemo(
    () =>
      applyFilters(
        sorted,
        { ...filters, search: typed },
        projects,
        delivery,
        categoryFor,
      ),
    [sorted, filters, typed, projects, delivery, categoryFor],
  );
  // A column nobody in the list fills is noise: the estimate column shows
  // only when something here is estimated.
  const showEstimate =
    project?.estimateScale !== "none" &&
    visible.some((i) => i.estimate !== null);
  const groups = useMemo<
    {
      key: string;
      label?: string;
      status?: StatusCategory;
      items: WorkItem[];
    }[]
  >(() => {
    if (!group || (groupBy === "turn" && !states.ready))
      return [{ key: "all", items: visible }];
    if (groupBy === "turn")
      return turnGroups
        .map(({ turn, label }) => ({
          key: turn,
          label: tr(label),
          items: visible.filter((item) => states.turns.get(item.id) === turn),
        }))
        .filter((g) => g.items.length);
    if (groupBy === "lifecycle" && project)
      return lifecycleStages
        .map((stage) => ({
          key: stage.id,
          label: tr(stage.label),
          items: visible.filter(
            (item) => lifecycleStage(item, delivery) === stage.id,
          ),
        }))
        .filter((g) => g.items.length);
    // Review queues group by what is asked: each requested responsibility,
    // then proposed changes (suggestions and pull requests) waiting on you.
    if (groupBy === "review") {
      const byResponsibility = new Map<string, WorkItem[]>();
      const proposed: WorkItem[] = [];
      for (const item of visible) {
        const open = item.reviews.filter(
          (r) =>
            r.status !== "cancelled" &&
            r.status !== "completed" &&
            (reviewFilter?.(r) ?? true),
        );
        if (!open.length) proposed.push(item);
        for (const r of open)
          byResponsibility.set(r.responsibility, [
            ...(byResponsibility.get(r.responsibility) ?? []),
            item,
          ]);
      }
      return [
        ...[...byResponsibility].map(([responsibility, items]) => ({
          key: `review-${responsibility}`,
          label: tr("{responsibility} review", { responsibility }),
          items,
        })),
        ...(proposed.length
          ? [
              {
                key: "proposed",
                label: tr("Proposed changes"),
                items: proposed,
              },
            ]
          : []),
      ];
    }
    if (groupBy === "refinement") {
      const refinementGroups = refinementOrder
        .map((state) => ({
          key: state,
          label: tr(refinementMeta[state].label),
          items: visible.filter((item) => item.refinementState === state),
        }))
        .filter((g) => g.items.length);
      const plain = visible.filter((item) => item.refinementState === null);
      return [
        ...refinementGroups,
        ...(plain.length
          ? [{ key: "plain", label: tr("Plain work"), items: plain }]
          : []),
      ];
    }
    const statusGroups = categoryOrder
      .map((status) => ({
        key: status,
        label: tr(categoryMeta[status].label),
        status,
        items: visible.filter((item) => categoryFor(item) === status),
      }))
      .filter((g) => g.items.length);
    const unknown = visible.filter((item) => !categoryFor(item));
    return [
      ...statusGroups,
      ...(unknown.length
        ? [
            {
              key: "unknown-status",
              label: tr("Unknown status"),
              items: unknown,
            },
          ]
        : []),
    ];
  }, [
    group,
    groupBy,
    reviewFilter,
    visible,
    delivery,
    project,
    categoryFor,
    states,
  ]);
  const order = useMemo(() => groups.flatMap((g) => g.items), [groups]);
  const orderedIds = useMemo(
    () => uniqueOrder(order.map((item) => item.id)),
    [order],
  );
  const canBulk = Boolean(project && capabilities.changeProperties);
  const [selection, setSelection] = useState<SelectionState>(emptySelection);
  const [bulkFlight, setBulkFlight] = useState<WorkItem[] | null>(null);
  const bulkBusy = bulkFlight !== null;
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  // Selection follows the filtered order: rows that leave the list (or the
  // capability) leave the selection. Frozen while a bulk change is in flight.
  if (!bulkBusy) {
    const pruned = canBulk
      ? pruneSelection(selection, orderedIds)
      : selection.ids.size > 0 || selection.anchorId !== null
        ? emptySelection
        : selection;
    if (pruned !== selection) setSelection(pruned);
  }
  const selectedItems = useMemo(
    () =>
      canBulk ? (bulkFlight ?? selectedInOrder(order, selection.ids)) : [],
    [canBulk, bulkFlight, order, selection.ids],
  );
  // The row the item menu is open on, and the rows it acts on (the whole
  // selection when the row is one of several selected), highlighted.
  const [menuItemId, setMenuItemId] = useState<string | null>(null);
  const menuTargets = useMemo(
    () =>
      new Set(
        menuItemId ? menuScope(menuItemId, { items: selectedItems }) : [],
      ),
    [menuItemId, selectedItems],
  );
  // The row focus returns to when the bar closes under it.
  const lastToggled = useRef<string | null>(null);
  // Row callbacks read the current order and cursor, so they keep their
  // identity (and memoized rows stay put) while the list changes.
  const orderedIdsRef = useRef(orderedIds);
  const focusRef = useRef(focus);
  useLayoutEffect(() => {
    orderedIdsRef.current = orderedIds;
    focusRef.current = focus;
  });
  const toggleRowSelect = useCallback(
    (itemId: string, shiftKey: boolean) => {
      if (!canBulk || bulkBusy) return;
      lastToggled.current = itemId;
      setFocus(itemId);
      setCursorShown(true);
      setSelection((current) =>
        toggleSelection(current, itemId, orderedIdsRef.current, {
          shiftKey,
        }),
      );
    },
    [canBulk, bulkBusy],
  );
  const enterRow = useCallback((itemId: string) => {
    setFocus(itemId);
    setCursorShown(true);
  }, []);
  const leaveRow = useCallback((itemId: string) => {
    // j/k may have moved the cursor off this row already.
    if (itemId === focusRef.current) setCursorShown(false);
  }, []);
  const clearSelection = useCallback(() => {
    if (bulkBusy) return;
    setSelection(emptySelection);
  }, [bulkBusy]);
  const runBulk = useCallback<BulkRun>(
    (targets, action, commandFor) => {
      if (!project || bulkBusy || targets.length === 0) return;
      setBulkFlight(selectedItems.length ? selectedItems : targets);
      void (async () => {
        try {
          const results = await Promise.allSettled(
            targets.map((item) => mutateConfirmed(commandFor(item))),
          );
          const failures: BulkFailure[] = [];
          for (const [index, result] of results.entries()) {
            if (result.status === "rejected") {
              const item = targets[index]!;
              const reason =
                result.reason instanceof MutationRejected
                  ? trServer(result.reason.details.message)
                  : errorText(
                      result.reason,
                      tr("This change could not be saved."),
                    );
              failures.push({
                id: item.id,
                key: identifier(project, item.number),
                reason,
              });
            }
          }
          const report = formatBulkOutcome(action, targets.length, failures);
          toast({
            type: report.tone,
            title: report.title,
            description: report.description,
            duration: report.tone === "error" ? 10_000 : 4000,
          });
          if (mountedRef.current) {
            // Failed items stay selected, and so do selected items this
            // action did not apply to (archived rows on a property change).
            const targeted = new Set(targets.map((item) => item.id));
            const remaining = [
              ...selectedItems
                .filter((item) => !targeted.has(item.id))
                .map((item) => item.id),
              ...report.remainingIds,
            ];
            setSelection(
              remaining.length
                ? { ids: new Set(remaining), anchorId: remaining[0] ?? null }
                : emptySelection,
            );
          }
        } finally {
          if (mountedRef.current) setBulkFlight(null);
        }
      })();
    },
    [project, bulkBusy, selectedItems, mutateConfirmed],
  );
  const menuSelection = useMemo(
    () =>
      canBulk && project && selectedItems.length > 0
        ? { items: selectedItems, project, busy: bulkBusy, onRun: runBulk }
        : undefined,
    [canBulk, project, selectedItems, bulkBusy, runBulk],
  );
  const announce = useAnnounce();
  const barWasOpen = useRef(false);
  useEffect(() => {
    const open = selectedItems.length > 0;
    if (open && !barWasOpen.current)
      announce(
        tr("{count} selected, bulk actions open", {
          count: selectedItems.length,
        }),
      );
    // The bar unmounted under focus (Escape, Clear, a finished change):
    // focus returns to the row last checked, without scrolling the list.
    if (
      !open &&
      barWasOpen.current &&
      document.activeElement === document.body
    ) {
      const rows = [
        ...(listRef.current?.querySelectorAll<HTMLElement>("[data-item-row]") ??
          []),
      ];
      const row =
        rows.find((r) => r.dataset.itemId === lastToggled.current) ??
        rows.find((r) => r.dataset.focused !== undefined);
      row?.querySelector<HTMLElement>("a")?.focus({ preventScroll: true });
    }
    barWasOpen.current = open;
  }, [selectedItems.length, announce]);
  const [lastSelected, setLastSelected] = useState(selectedId);
  if (lastSelected !== selectedId) {
    setLastSelected(selectedId);
    if (selectedId) setFocus(selectedId);
  }
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (
        !canListHandleKey(
          event,
          listRef.current,
          document,
          containerRef.current,
        )
      )
        return;
      const target = event.target as HTMLElement | null;
      // The menu key and Shift+F10 open the highlighted row's menu, from
      // wherever the list takes keys (a row's own trigger opens itself).
      if (
        isItemMenuKey(event) &&
        cursorShown &&
        focus &&
        !target?.closest(`[data-item-menu="${CSS.escape(focus)}"]`)
      ) {
        event.preventDefault();
        openItemMenu(itemMenu, focus);
        return;
      }
      // Enter activates the focused control (search toggle, menus, links),
      // unless j/k moved the cursor while that control kept focus: a row link
      // focused by the click that opened its item must not swallow Enter.
      if (
        event.key === "Enter" &&
        target !== navigatedFrom.current &&
        target?.closest(
          "button, a, select, summary, [role='button'], [role^='menuitem'], [role='option'], [role='tab']",
        )
      )
        return;
      const index = order.findIndex((i) => i.id === focus);
      if ((singleKey && event.key === "j") || event.key === "ArrowDown") {
        event.preventDefault();
        const next = order[Math.min(order.length - 1, index + 1)];
        if (next) setFocus(next.id);
        setCursorShown(true);
        navigatedFrom.current = target;
      } else if ((singleKey && event.key === "k") || event.key === "ArrowUp") {
        event.preventDefault();
        const prev = order[Math.max(0, index - 1)];
        if (prev) setFocus(prev.id);
        setCursorShown(true);
        navigatedFrom.current = target;
      } else if (
        (event.key === "Enter" || (singleKey && event.key === "o")) &&
        focus &&
        cursorShown
      ) {
        const item = order.find((i) => i.id === focus);
        if (item) {
          event.preventDefault();
          router.push(hrefFor(item));
        }
      } else if (
        singleKey &&
        event.key === "x" &&
        canBulk &&
        !bulkBusy &&
        focus &&
        cursorShown
      ) {
        if (orderedIds.includes(focus)) {
          event.preventDefault();
          lastToggled.current = focus;
          setSelection((current) =>
            toggleSelection(current, focus, orderedIds),
          );
        }
      } else if (
        event.key === "Escape" &&
        !event.defaultPrevented &&
        !bulkBusy &&
        selection.ids.size > 0
      ) {
        event.preventDefault();
        setSelection(emptySelection);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [
    order,
    orderedIds,
    focus,
    cursorShown,
    hrefFor,
    router,
    singleKey,
    canBulk,
    bulkBusy,
    selection.ids.size,
    itemMenu,
  ]);
  useEffect(() => {
    // Focus moving anywhere ends the Enter override: Enter then activates
    // whatever the user focused, even if it is the same control again.
    const onFocusIn = () => {
      navigatedFrom.current = null;
    };
    window.addEventListener("focusin", onFocusIn);
    return () => window.removeEventListener("focusin", onFocusIn);
  }, []);
  useEffect(() => {
    listRef.current
      ?.querySelector<HTMLElement>("[data-focused]")
      ?.scrollIntoView({ block: "nearest" });
  }, [focus]);
  const update = useCallback(
    (itemId: string, patch: IssueRowPatch) =>
      void mutate({ type: "updateWorkItem", workItemId: itemId, ...patch }),
    [mutate],
  );
  const keepRows = [focus, selectedId, menuItemId];
  // Heights before a row is drawn (drawn rows are measured): a title with
  // a key and signals beneath it beside an item and on phones, one line (or
  // a title over its hint) otherwise.
  const rowHeight = useCallback(
    (item: WorkItem) => (compact || phone ? 64 : itemHint?.(item) ? 56 : 40),
    [compact, phone, itemHint],
  );
  const activeFilterCount =
    (filters.status?.length ? 1 : 0) +
    (filters.refinement?.length ? 1 : 0) +
    (filters.type?.length ? 1 : 0) +
    (filters.team?.length ? 1 : 0) +
    (filters.priority?.length ? 1 : 0) +
    (filters.assignee?.length ? 1 : 0) +
    (filters.parent?.length ? 1 : 0) +
    (filters.label?.length ? 1 : 0) +
    (filters.milestone?.length ? 1 : 0) +
    (filters.blocked ? 1 : 0) +
    (filters.needsReview ? 1 : 0);
  const epics = useMemo(() => {
    const parentIds = new Set(allItems.map((item) => item.parentId));
    return allItems.filter(
      (i) =>
        parentIds.has(i.id) && i.projectId === project?.id && !i.archivedAt,
    );
  }, [allItems, project?.id]);
  const types = enabledTypes(delivery, project?.id);
  const teams = projectTeams(delivery, project?.id)
    .filter((t) => !t.archivedAt || filters.team?.includes(t.id))
    .sort((a, b) => a.name.localeCompare(b.name));
  // Search, filters, sort and create: in the list's own bar beside an item,
  // in the page header on its own page.
  const controls = (
    <>
      {compact ? (
        <button
          ref={searchButtonRef}
          type="button"
          className="inline-flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground focus-ring transition-[background-color,color] duration-100 ease-out outline-none hover:bg-muted hover:text-foreground"
          aria-label={
            searchOpen
              ? planned
                ? tr("Close item search")
                : tr("Close task search")
              : searchLabel
          }
          title={searchOpen ? tr("Close search (Esc)") : searchLabel}
          aria-expanded={searchOpen}
          aria-controls={searchInputId}
          onClick={() => {
            if (searchOpen) closeSearch();
            else {
              setSearchExpanded(true);
              requestAnimationFrame(() => searchInputRef.current?.focus());
            }
          }}
        >
          {searchOpen ? (
            <X className="size-3.5" />
          ) : (
            <Search className="size-3.5" />
          )}
        </button>
      ) : (
        <Input
          value={search}
          onValueChange={setSearch}
          placeholder={tr("Filter…")}
          aria-label={tr("Filter by title or identifier")}
          className="h-7 w-32 rounded-md bg-muted/70 px-2 text-xs outline-none placeholder:text-placeholder focus:bg-muted max-sm:hidden touch:text-base"
        />
      )}
      <Popover
        width={280}
        align="end"
        trigger={(props) => (
          <Button
            {...props}
            variant="ghost"
            size="sm"
            aria-label={
              activeFilterCount > 0
                ? tr("Filters, {count} active", {
                    count: activeFilterCount,
                  })
                : tr("Filters")
            }
          >
            <Filter className="size-3.5" />
            {!compact && <span className="max-sm:hidden">{tr("Filters")}</span>}
            {activeFilterCount > 0 && (
              // The count is in the button's name; drawn so the visible
              // label stays a part of that name (WCAG 2.5.3).
              <span
                aria-hidden
                data-count={activeFilterCount}
                className="rounded-full bg-foreground px-1.5 text-[10px] font-semibold text-background before:content-[attr(data-count)]"
              />
            )}
          </Button>
        )}
      >
        <FilterPanel
          planned={planned}
          filters={filters}
          setFilters={setFilters}
          epics={allowEpicFilter ? epics : []}
          types={types}
          teams={teams}
          project={project}
          labels={allLabels.filter(
            (l) => l.projectId === project?.id && !l.archivedAt,
          )}
          milestones={allMilestones.filter(
            (m) => m.projectId === project?.id && !m.archivedAt,
          )}
        />
      </Popover>
      <Popover
        width={200}
        align="end"
        trigger={(props) => (
          <Button
            {...props}
            variant="ghost"
            size="sm"
            aria-label={tr("Sort and group")}
          >
            <ArrowUpDown className="size-3.5" />
          </Button>
        )}
      >
        <div className="p-1">
          <p className="px-2 pt-1 pb-1 text-[11px] font-medium text-muted-foreground uppercase">
            {tr("Sort by")}
          </p>
          <RadioGroup<SortKey>
            aria-label={tr("Sort by")}
            value={sort}
            onValueChange={(next) => {
              if (next) setSort(next);
            }}
            className="flex flex-col gap-0"
          >
            {(
              [
                "updated",
                "created",
                "priority",
                "status",
                "number",
              ] as SortKey[]
            ).map((key) => (
              <Radio
                key={key}
                value={key}
                className={cn(
                  dropdownItemClass,
                  "data-checked:font-medium data-checked:text-primary",
                )}
              >
                {
                  {
                    updated: tr("Last updated"),
                    created: tr("Created"),
                    priority: tr("Priority"),
                    status: tr("Status"),
                    number: tr("Identifier"),
                  }[key]
                }
              </Radio>
            ))}
          </RadioGroup>
          <div className="my-1 border-t" />
          <label className="flex items-center gap-2 px-2 py-1.5 text-[13px]">
            <Checkbox
              checked={group}
              onCheckedChange={(checked) => setGroup(checked === true)}
            />{" "}
            {
              {
                lifecycle: tr("Group by lifecycle"),
                refinement: tr("Group by refinement"),
                review: tr("Group by review"),
                turn: tr("Group by who acts next"),
                status: tr("Group by status"),
              }[groupBy]
            }
          </label>
          {showArchivedToggle && (
            <label className="flex items-center gap-2 px-2 py-1.5 text-[13px]">
              <Checkbox
                checked={showArchived}
                onCheckedChange={(checked) => setShowArchived(checked === true)}
              />{" "}
              {tr("Show archived")}
            </label>
          )}
        </div>
      </Popover>
      {createKind && project && canCreate && (
        <Button
          size="sm"
          onClick={() =>
            openCreate({
              kind: createKind,
              intent: createIntent,
              projectId: project.id,
            })
          }
          aria-label={
            createLabel ??
            (createKind === "epic" ? tr("New epic") : tr("New story"))
          }
          // Phones create from the bar's own button, which opens the same
          // dialog for this page (a proposal on Proposals): one "+" per bar.
          className={cn(!compact && "max-sm:hidden")}
        >
          <Plus className="size-3.5" />
          {!compact && <span>{createLabel ?? tr("New item")}</span>}
        </Button>
      )}
    </>
  );
  return (
    <div ref={containerRef} className="relative flex h-full min-h-0 flex-col">
      {compact ? (
        // Beside an open item, whose title is the page's heading.
        <header className="flex h-11 shrink-0 items-center gap-2 border-b px-3">
          <div className={cn("min-w-0", compact && "relative h-7 flex-1")}>
            <div
              aria-hidden={compact && searchOpen ? true : undefined}
              inert={compact && searchOpen}
              className={cn(
                "flex min-w-0 items-center gap-2",
                compact &&
                  "h-7 transition-opacity duration-150 ease-out motion-reduce:transition-none",
                compact && searchOpen && "pointer-events-none opacity-0",
              )}
            >
              <h2 className="truncate text-sm font-semibold">{title}</h2>
              <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                {visible.length}
              </span>
              {header}
            </div>
            {compact && (
              <div
                aria-hidden={!searchOpen}
                inert={!searchOpen}
                className={cn(
                  "absolute inset-0 transition-[clip-path,opacity] duration-150 ease-[cubic-bezier(0.2,0,0,1)] motion-reduce:transition-none",
                  searchOpen
                    ? "opacity-100 [clip-path:inset(0)]"
                    : "pointer-events-none opacity-0 [clip-path:inset(0_0_0_100%)]",
                )}
              >
                <Search
                  aria-hidden
                  className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground"
                />
                <Input
                  ref={searchInputRef}
                  id={searchInputId}
                  value={search}
                  onValueChange={setSearch}
                  onBlur={(e) => {
                    if (!search && e.relatedTarget !== searchButtonRef.current)
                      setSearchExpanded(false);
                  }}
                  onKeyDown={(e) => {
                    if (e.key !== "Escape") return;
                    e.preventDefault();
                    e.stopPropagation();
                    closeSearch();
                  }}
                  placeholder={
                    planned ? tr("Search items…") : tr("Search tasks…")
                  }
                  aria-label={tr("Filter by title or identifier")}
                  className="h-7 w-full min-w-0 rounded-md bg-muted/70 pr-2 pl-7 text-xs focus-ring-inset outline-none placeholder:text-placeholder focus:bg-muted touch:text-base"
                />
              </div>
            )}
          </div>
          <div className="ml-auto flex min-w-0 shrink-0 items-center gap-1">
            {controls}
          </div>
        </header>
      ) : (
        <PageHeader
          title={title}
          description={description}
          breadcrumbs={breadcrumbs}
          meta={
            <>
              <span className="tabular-nums">
                {planned
                  ? tr(
                      { one: "{count} item", other: "{count} items" },
                      { count: visible.length },
                    )
                  : tr(
                      { one: "{count} task", other: "{count} tasks" },
                      { count: visible.length },
                    )}
              </span>
              {header}
            </>
          }
          actions={
            <>
              {actions}
              {controls}
            </>
          }
        />
      )}
      {!compact && (
        // Phones: the filter takes a row of its own under the header.
        <div className="shrink-0 border-b px-3 py-2 sm:hidden">
          <Input
            value={search}
            onValueChange={setSearch}
            placeholder={tr("Filter…")}
            aria-label={tr("Filter by title or identifier")}
            className="h-9 w-full rounded-md bg-muted/70 px-2.5 text-base outline-none placeholder:text-placeholder focus:bg-muted"
          />
        </div>
      )}
      {summary}
      {activeFilterCount > 0 && (
        <div className="flex flex-wrap items-center gap-1 border-b px-3 py-1.5 text-xs">
          {filters.status?.map((s) => (
            <Chip
              key={s}
              onRemove={() =>
                setFilters((f) => ({
                  ...f,
                  status: f.status?.filter((x) => x !== s),
                }))
              }
            >
              <StatusIcon category={s} /> {tr(categoryMeta[s].label)}
            </Chip>
          ))}
          {filters.refinement?.map((r) => (
            <Chip
              key={r}
              onRemove={() =>
                setFilters((f) => ({
                  ...f,
                  refinement: f.refinement?.filter((x) => x !== r),
                }))
              }
            >
              <RefinementIcon state={r} /> {tr(refinementMeta[r].label)}
            </Chip>
          ))}
          {filters.type?.map((t) => (
            <Chip
              key={t}
              onRemove={() =>
                setFilters((f) => ({
                  ...f,
                  type: f.type?.filter((x) => x !== t),
                }))
              }
            >
              {delivery.types.get(t)?.name ?? tr("Type")}
            </Chip>
          ))}
          {filters.team?.map((t) => (
            <Chip
              key={t}
              onRemove={() =>
                setFilters((f) => ({
                  ...f,
                  team: f.team?.filter((x) => x !== t),
                }))
              }
            >
              {t === "none"
                ? tr("No team")
                : (delivery.teams.get(t)?.name ?? tr("Team"))}
            </Chip>
          ))}
          {filters.priority?.map((p) => (
            <Chip
              key={p}
              onRemove={() =>
                setFilters((f) => ({
                  ...f,
                  priority: f.priority?.filter((x) => x !== p),
                }))
              }
            >
              <PriorityIcon priority={p} /> {tr(priorityMeta[p].label)}
            </Chip>
          ))}
          {filters.assignee?.map((a) => (
            <Chip
              key={a}
              onRemove={() =>
                setFilters((f) => ({
                  ...f,
                  assignee: f.assignee?.filter((x) => x !== a),
                }))
              }
            >
              {a === "unassigned" ? tr("Unassigned") : memberName(a)}
            </Chip>
          ))}
          {filters.parent?.map((p) => (
            <Chip
              key={p}
              onRemove={() =>
                setFilters((f) => ({
                  ...f,
                  parent: f.parent?.filter((x) => x !== p),
                }))
              }
            >
              {p === "none"
                ? tr("No parent")
                : identifier(
                    project,
                    epics.find((e) => e.id === p)?.number ?? 0,
                  )}
            </Chip>
          ))}
          {filters.label?.map((l) => (
            <Chip
              key={l}
              onRemove={() =>
                setFilters((f) => ({
                  ...f,
                  label: f.label?.filter((x) => x !== l),
                }))
              }
            >
              {allLabels.find((x) => x.id === l)?.name ?? tr("Label")}
            </Chip>
          ))}
          {filters.milestone?.map((m) => (
            <Chip
              key={m}
              onRemove={() =>
                setFilters((f) => ({
                  ...f,
                  milestone: f.milestone?.filter((x) => x !== m),
                }))
              }
            >
              {m === "none"
                ? tr("No milestone")
                : (allMilestones.find((x) => x.id === m)?.name ??
                  tr("Milestone"))}
            </Chip>
          ))}
          {filters.blocked && (
            <Chip
              onRemove={() => setFilters((f) => ({ ...f, blocked: false }))}
            >
              {tr("Blocked")}
            </Chip>
          )}
          {filters.needsReview && (
            <Chip
              onRemove={() => setFilters((f) => ({ ...f, needsReview: false }))}
            >
              {tr("Needs review")}
            </Chip>
          )}
          <button
            onClick={() => setFilters((f) => ({ search: f.search }))}
            className="ml-1 text-muted-foreground hover:text-foreground"
          >
            {tr("Clear")}
          </button>
        </div>
      )}
      {/* Before the list in the tab order; drawn over its bottom edge. */}
      {canBulk && project && selectedItems.length > 0 && (
        <BulkActionBar
          items={selectedItems}
          project={project}
          busy={bulkBusy}
          onRun={runBulk}
          onClear={clearSelection}
        />
      )}
      <div className="min-h-0 flex-1 overflow-y-auto">
        {view.status === "hydrating" && items.length === 0 ? (
          <LoadingState label={tr("Opening work items")} />
        ) : visible.length === 0 ? (
          <EmptyState
            illustration={
              compact
                ? undefined
                : activeFilterCount || filters.search
                  ? "search"
                  : emptyIllustration
            }
            title={
              activeFilterCount || filters.search
                ? planned
                  ? tr("No matching items")
                  : tr("No matching tasks")
                : emptyTitle
            }
            action={
              createKind &&
              project &&
              canCreate &&
              !activeFilterCount &&
              !filters.search ? (
                <Button
                  variant="secondary"
                  onClick={() =>
                    openCreate({
                      kind: createKind,
                      intent: createIntent,
                      projectId: project.id,
                    })
                  }
                >
                  <Plus className="size-3.5" />{" "}
                  {createIntent === "proposal"
                    ? tr("New proposal")
                    : planned
                      ? tr("New item")
                      : tr("New task")}{" "}
                  {singleKey && <Kbd>C</Kbd>}
                </Button>
              ) : undefined
            }
          >
            {activeFilterCount || filters.search ? null : emptyBody}
          </EmptyState>
        ) : (
          <ul
            ref={listRef}
            className={cn(
              selectedItems.length > 0 &&
                (compact || phone ? "pb-24" : "pb-16"),
            )}
          >
            {groups.map((g, groupIndex) => (
              <li key={g.key}>
                {g.label && (
                  <div className="sticky top-0 z-1 flex h-8 items-center gap-2 border-b bg-muted/40 px-3 text-xs font-medium backdrop-blur">
                    {g.status && <StatusIcon category={g.status} />}
                    {g.label}
                    <span className="text-muted-foreground tabular-nums">
                      {g.items.length}
                    </span>
                    {!compact && groupIndex === 0 && (
                      // Column names, aligned with the rows' fixed slots.
                      <span
                        aria-hidden
                        className="ml-auto hidden items-center gap-2 font-normal text-muted-foreground md:flex"
                      >
                        {showEstimate && (
                          <span
                            className="w-7 text-center"
                            title={tr("Estimate")}
                          >
                            {tr("Est.")}
                          </span>
                        )}
                        {planned && (
                          <>
                            <span
                              className="mr-3 w-36 @min-[65rem]/frame:w-52"
                              title={tr(
                                "Reviews and discussions of the current revision",
                              )}
                            >
                              {trc("noun", "Review")}
                            </span>
                            <span
                              className="w-16 @min-[65rem]/frame:w-24"
                              title={tr("Readiness checks that pass")}
                            >
                              {tr("Checks")}
                            </span>
                          </>
                        )}
                        <span className="sr-only">{tr("Assignee")}</span>
                        <span className="w-7" />
                        <span className="hidden w-14 justify-end sm:flex">
                          {tr("Updated")}
                        </span>
                      </span>
                    )}
                  </div>
                )}
                <WindowedRows
                  items={g.items}
                  rowHeight={rowHeight}
                  keep={keepRows}
                  placeholder={(item) =>
                    `${identifier(projectById.get(item.projectId), item.number)} ${item.title}`
                  }
                  row={(item, measure) => (
                    <IssueRow
                      key={item.id}
                      item={item}
                      project={projectById.get(item.projectId)}
                      hint={itemHint?.(item)}
                      parent={
                        item.parentId ? itemById.get(item.parentId) : undefined
                      }
                      labels={labelsOf(item)}
                      milestone={
                        item.milestoneId
                          ? milestoneById.get(item.milestoneId)
                          : undefined
                      }
                      href={hrefFor(item)}
                      selected={item.id === selectedId}
                      checked={selection.ids.has(item.id)}
                      selectionActive={selection.ids.size > 0}
                      focused={cursorShown && item.id === focus}
                      compact={compact || phone}
                      memberName={memberName}
                      onUpdate={
                        capabilities.changeProperties ? update : undefined
                      }
                      onToggleSelect={canBulk ? toggleRowSelect : undefined}
                      onFocus={enterRow}
                      onBlur={leaveRow}
                      preview={compact ? previewTarget : undefined}
                      pages={pageCounts.get(item.id)}
                      showEstimate={showEstimate}
                      planned={planned}
                      showWork={states.rows.size > 0}
                      work={states.rows.get(item.id)}
                      menu={itemMenu}
                      menuTarget={menuTargets.has(item.id)}
                      measure={measure}
                    />
                  )}
                />
              </li>
            ))}
          </ul>
        )}
      </div>
      <ItemContextMenu
        menu={itemMenu}
        selection={menuSelection}
        onOpen={setMenuItemId}
      />
      {previewed && previewedItem && (
        <ItemPreviewCard
          item={previewedItem}
          project={projectById.get(previewedItem.projectId)}
          anchor={previewed.anchor}
        />
      )}
    </div>
  );
}

function Chip({
  children,
  onRemove,
}: {
  children: ReactNode;
  onRemove: () => void;
}) {
  return (
    <span className="inline-flex h-6 items-center gap-1 rounded-md bg-muted px-1.5">
      {children}
      <button
        onClick={onRemove}
        aria-label={tr("Remove filter")}
        className="text-muted-foreground hover:text-foreground"
      >
        <X className="size-3" />
      </button>
    </span>
  );
}

function FilterPanel({
  planned,
  filters,
  setFilters,
  epics,
  types,
  teams,
  project,
  labels,
  milestones,
}: {
  // Off for a Factory's tasks: nothing about them is refined or reviewed.
  planned: boolean;
  filters: Filters;
  setFilters: (fn: (f: Filters) => Filters) => void;
  epics: WorkItem[];
  types: WorkItemType[];
  teams: Team[];
  project: Project | undefined;
  labels: Label[];
  milestones: Milestone[];
}) {
  type Section =
    | "status"
    | "refinement"
    | "type"
    | "team"
    | "priority"
    | "assignee"
    | "parent"
    | "label"
    | "milestone";
  const [section, setSection] = useState<"menu" | Section>("menu");
  const toggle = (key: Section, value: string) =>
    setFilters((f) => {
      const current: string[] = f[key] ?? [];
      const next = current.includes(value)
        ? current.filter((x) => x !== value)
        : [...current, value];
      return { ...f, [key]: next };
    });
  if (section === "status")
    return (
      <Picker
        multiple
        title={tr("Status")}
        options={categoryOrder.map((s) => ({
          value: s,
          label: tr(categoryMeta[s].label),
          icon: <StatusIcon category={s} />,
        }))}
        value={filters.status ?? []}
        onSelect={(v) => toggle("status", v)}
      />
    );
  if (section === "refinement")
    return (
      <Picker
        multiple
        title={tr("Refinement")}
        options={refinementOrder.map((r) => ({
          value: r,
          label: tr(refinementMeta[r].label),
          icon: <RefinementIcon state={r} />,
        }))}
        value={filters.refinement ?? []}
        onSelect={(v) => toggle("refinement", v)}
      />
    );
  if (section === "type")
    return (
      <Picker
        multiple
        title={tr("Type")}
        options={types.map((t) => ({
          value: t.id,
          label: t.name,
          icon: <TypeIcon type={t} />,
        }))}
        value={filters.type ?? []}
        onSelect={(v) => toggle("type", v)}
      />
    );
  if (section === "team")
    return (
      <Picker
        multiple
        title={tr("Team")}
        options={[
          ...teams.map((t) => ({ value: t.id, label: t.name })),
          { value: "none", label: tr("No team") },
        ]}
        value={filters.team ?? []}
        onSelect={(v) => toggle("team", v)}
      />
    );
  if (section === "priority")
    return (
      <Picker
        multiple
        title={tr("Priority")}
        options={priorityOrder.map((p) => ({
          value: p,
          label: tr(priorityMeta[p].label),
          icon: <PriorityIcon priority={p} />,
        }))}
        value={filters.priority ?? []}
        onSelect={(v) => toggle("priority", v)}
      />
    );
  if (section === "assignee")
    return (
      <PeoplePicker
        multiple
        title={tr("Assignee")}
        none={{ value: "unassigned", label: tr("Unassigned") }}
        value={filters.assignee ?? []}
        onSelect={(v) => toggle("assignee", v)}
      />
    );
  if (section === "parent")
    return (
      <Picker
        multiple
        title={tr("Parent")}
        options={[
          { value: "none", label: tr("No parent") },
          ...epics.map((e) => ({
            value: e.id,
            label: e.title,
            hint: identifier(project, e.number),
          })),
        ]}
        value={filters.parent ?? []}
        onSelect={(v) => toggle("parent", v)}
      />
    );
  if (section === "label")
    return (
      <Picker
        multiple
        title={tr("Labels")}
        options={labels.map((l) => ({
          value: l.id,
          label: l.name,
          icon: <ColorDot color={l.color} />,
        }))}
        value={filters.label ?? []}
        onSelect={(v) => toggle("label", v)}
        emptyText={tr("No labels")}
      />
    );
  if (section === "milestone")
    return (
      <Picker
        multiple
        title={tr("Milestone")}
        options={[
          { value: "none", label: tr("No milestone") },
          ...milestones.map((m) => ({
            value: m.id,
            label: m.name,
            hint: m.targetDate ? formatDate(m.targetDate) : undefined,
          })),
        ]}
        value={filters.milestone ?? []}
        onSelect={(v) => toggle("milestone", v)}
      />
    );
  const labelsFor: Record<Section, string> = {
    status: tr("Status"),
    refinement: tr("Refinement"),
    type: tr("Type"),
    team: tr("Team"),
    priority: tr("Priority"),
    assignee: tr("Assignee"),
    parent: tr("Parent"),
    label: tr("Labels"),
    milestone: tr("Milestone"),
  };
  return (
    <div className="p-1">
      <p className="px-2 pt-1 pb-1 text-[11px] font-medium text-muted-foreground uppercase">
        {tr("Filter by")}
      </p>
      {(
        [
          "status",
          ...(planned ? (["refinement"] as const) : []),
          ...(planned && types.length > 1 ? (["type"] as const) : []),
          ...(planned && (teams.length || filters.team?.length)
            ? (["team"] as const)
            : []),
          "priority",
          "assignee",
          ...(planned && epics.length ? (["parent"] as const) : []),
          ...(labels.length ? (["label"] as const) : []),
          ...(planned && milestones.length ? (["milestone"] as const) : []),
        ] as Section[]
      ).map((key) => (
        <DropdownItem key={key} onClick={() => setSection(key)}>
          <span>{labelsFor[key]}</span>
          {(filters[key]?.length ?? 0) > 0 && (
            <span className="text-xs text-muted-foreground">
              {filters[key]!.length}
            </span>
          )}
        </DropdownItem>
      ))}
      {planned && <ReviewFilters filters={filters} setFilters={setFilters} />}
    </div>
  );
}

function ReviewFilters({
  filters,
  setFilters,
}: {
  filters: Filters;
  setFilters: (fn: (f: Filters) => Filters) => void;
}) {
  return (
    <>
      <div className="my-1 border-t" />
      <label className="flex items-center gap-2 px-2 py-1.5 text-[13px]">
        <Checkbox
          checked={Boolean(filters.blocked)}
          onCheckedChange={(checked) =>
            setFilters((f) => ({ ...f, blocked: checked === true }))
          }
        />{" "}
        {tr("Blocked")}
      </label>
      <label className="flex items-center gap-2 px-2 py-1.5 text-[13px]">
        <Checkbox
          checked={Boolean(filters.needsReview)}
          onCheckedChange={(checked) =>
            setFilters((f) => ({ ...f, needsReview: checked === true }))
          }
        />{" "}
        {tr("Review outstanding")}
      </label>
    </>
  );
}

// A Factory's tasks, by who has to act for them to go on.
const turnGroups = [
  { turn: "you", label: msg("Needs you") },
  { turn: "agent", label: msg("Working") },
  { turn: "others", label: msg("Waiting for someone else") },
  { turn: "nobody", label: msg("No agent on it") },
  { turn: "over", label: msg("Done") },
] as const;

const phoneQuery = "(max-width: 39.99rem)";
function subscribePhone(onChange: () => void) {
  const media = window.matchMedia(phoneQuery);
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
}
function usePhone() {
  return useSyncExternalStore(
    subscribePhone,
    () => window.matchMedia(phoneQuery).matches,
    () => false,
  );
}

const noLabels: Label[] = [];
// An item's labels, the same array while the item and the labels are.
const labelCache = new WeakMap<readonly Label[], WeakMap<WorkItem, Label[]>>();
function labelsFor(allLabels: readonly Label[], item: WorkItem) {
  let byItem = labelCache.get(allLabels);
  if (!byItem) labelCache.set(allLabels, (byItem = new WeakMap()));
  let labels = byItem.get(item);
  if (!labels) {
    labels = item.labelIds.length
      ? allLabels.filter((l) => item.labelIds.includes(l.id))
      : noLabels;
    byItem.set(item, labels);
  }
  return labels;
}

// The rows of one group, windowed when the group is long (see
// @lictory/ui/row-window): rows away from the viewport are placeholders of
// their height holding the text find-in-page searches.
function WindowedRows({
  items,
  rowHeight,
  keep,
  placeholder,
  row,
}: {
  items: WorkItem[];
  rowHeight: (item: WorkItem) => number;
  keep: readonly (string | null | undefined)[];
  placeholder: (item: WorkItem) => string;
  row: (item: WorkItem, measure: Measure) => ReactNode;
}) {
  const keys = useMemo(() => items.map((item) => item.id), [items]);
  const estimate = useCallback(
    (index: number) => rowHeight(items[index]!),
    [items, rowHeight],
  );
  const { listRef, blocks, drawn, height, measure } = useRowWindow({
    keys,
    estimate,
    keep: keep.map((id) => (id ? keys.indexOf(id) : -1)),
    positions: true,
  });
  const children: ReactNode[] = [];
  for (const block of blocks) {
    if (!block.open) {
      const indexes = rowIndexes(block.start, block.end);
      children.push(
        <RowBlock
          key={`block-${block.start}`}
          start={block.start}
          height={block.height}
          heights={indexes.map(height)}
          texts={indexes.map((index) => placeholder(items[index]!))}
          className={placeholderClass}
        />,
      );
      continue;
    }
    for (let index = block.start; index < block.end; index++) {
      const item = items[index]!;
      children.push(
        drawn(index) ? (
          row(item, measure(item.id))
        ) : (
          <RowPlaceholder
            key={item.id}
            index={index}
            height={height(index)}
            text={placeholder(item)}
          />
        ),
      );
    }
  }
  return <ul ref={listRef}>{children}</ul>;
}

const placeholderClass = "overflow-hidden px-3 text-[13px] leading-10";
const rowIndexes = (start: number, end: number) =>
  Array.from({ length: end - start }, (_, i) => start + i);

const RowPlaceholder = memo(function RowPlaceholder({
  index,
  height,
  text,
}: {
  index: number;
  height: number;
  text: string;
}) {
  return (
    <li
      data-row-placeholder={index}
      style={{ height }}
      aria-hidden
      className={placeholderClass}
    >
      <span ref={hideUntilFound}>{text}</span>
    </li>
  );
});
