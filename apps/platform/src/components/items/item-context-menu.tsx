"use client";

import {
  useRef,
  useState,
  useSyncExternalStore,
  type ElementType,
  type HTMLAttributes,
  type MouseEvent,
  type ReactElement,
} from "react";
import {
  createMenuController,
  MenuContextTrigger,
  type MenuController,
} from "@ui-sdk/react/menu";
import {
  Archive,
  ArchiveRestore,
  ArrowDownUp,
  Bot,
  CircleDashed,
  Hash,
  Link2,
  Repeat,
  SignalHigh,
  UserRound,
  UserRoundCheck,
} from "lucide-react";
import {
  Menu,
  MenuContent,
  MenuItem,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuSub,
  MenuSubContent,
  MenuSubTrigger,
} from "@lictory/ui/menu";
import { toast } from "@lictory/ui/toast";
import { paths } from "@lictory/core/lib/paths";
import {
  activeStatuses,
  identifier,
  priorityMeta,
  priorityOrder,
} from "@lictory/core/lib/work-items";
import {
  iterationLabel,
  iterationNoun,
  type WorkItem,
} from "@lictory/core/contracts/protocol";
import type { Project } from "@lictory/core/lib/work-items";
import { peopleIn } from "@lictory/platform/components/workspace/readers";
import {
  useCanWrite,
  useWorkspace,
} from "@lictory/platform/components/workspace/provider";
import { useShell } from "@lictory/platform/components/workspace/shell";
import { useAgents } from "@lictory/platform/components/claims/claims";
import { startableAgents } from "@lictory/platform/components/factory/start-session";
import { PriorityIcon } from "@lictory/platform/components/items/icons";
import { StatusIcon } from "@lictory/platform/components/items/status";
import type { BulkRun } from "@lictory/platform/components/items/bulk-action-bar";
import { noIterationLabel } from "@lictory/platform/components/items/delivery-properties";
import type { RankMove } from "@lictory/platform/components/delivery/move";
import { tr } from "@lictory/core/i18n/text";

// The row or card a right-click (or Shift+F10, or the menu key) opened the
// menu on, with what its surface adds.
export type ItemMenuTarget = {
  itemId: string;
  // Where the surface keeps an order (board columns, backlog sections).
  rank?: { index: number; count: number; onRank: (to: RankMove) => void };
  // Where a status change follows the surface's rules (the board's lanes and
  // the readiness policy), as its Move menu does.
  onStatus?: (statusId: string) => void;
};

export type ItemMenu = MenuController<ItemMenuTarget>;

// A list's selection of several items (bulk actions). A menu opened on a
// selected row acts on the whole selection, through the bulk bar's own
// commands; on a row outside it, on that row alone.
export type ItemMenuSelection = {
  items: WorkItem[];
  project: Project;
  busy: boolean;
  onRun: BulkRun;
};

// The items a menu opened on `itemId` acts on: the selection when the row
// is one of several selected, else the row alone.
export function menuScope(
  itemId: string,
  selection: Pick<ItemMenuSelection, "items"> | undefined,
) {
  return selection &&
    selection.items.length > 1 &&
    selection.items.some((i) => i.id === itemId)
    ? selection.items.map((i) => i.id)
    : [itemId];
}

// One menu per surface; each row connects to it with `ItemMenuArea`.
export function useItemMenu(): ItemMenu {
  const [menu] = useState(() => createMenuController<ItemMenuTarget>());
  return menu;
}

const area = (itemId: string | undefined) =>
  itemId
    ? document.querySelector<HTMLElement>(
        `[data-item-menu="${CSS.escape(itemId)}"]`,
      )
    : null;
// The row's link: where focus goes back to.
const rowLink = (itemId: string | undefined) =>
  area(itemId)?.querySelector<HTMLElement>("a[href]") ?? null;

// Opens the menu on a row from code: the list's keyboard cursor, which is
// not where the browser's focus is.
export function openItemMenu(menu: ItemMenu, itemId: string) {
  const anchor = area(itemId);
  if (!anchor) return;
  // The browser's own contextmenu event for the same key press (not a
  // right-click) would reopen the menu on the focused element.
  const stop = () =>
    window.removeEventListener("contextmenu", swallow, { capture: true });
  const swallow = (event: globalThis.MouseEvent) => {
    if (event.button === 2) return;
    event.preventDefault();
    event.stopPropagation();
    stop();
  };
  window.addEventListener("contextmenu", swallow, { capture: true });
  setTimeout(stop, 500);
  void menu.open({ payload: { itemId }, anchor, focus: "first" });
}

// Touch keeps the row's own controls: a long press would compete with
// scrolling and with dragging cards. One query for every row.
let finePointer: MediaQueryList | undefined;
const fineQuery = () =>
  (finePointer ??= window.matchMedia("(any-pointer: fine)"));
function subscribePointer(onChange: () => void) {
  const query = fineQuery();
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}
function useFinePointer() {
  return useSyncExternalStore(
    subscribePointer,
    () => fineQuery().matches,
    () => false,
  );
}

// Shift with a right-click keeps the browser's own menu (open in a new tab,
// copy the selection), as Firefox does.
function keepNativeMenu(event: MouseEvent) {
  if (event.shiftKey && event.button === 2) event.stopPropagation();
}

// Renders `render` (the row's element) as the area that opens the item menu.
// Without a menu it renders the element as it is.
export function ItemMenuArea({
  menu,
  target,
  render,
  measure,
  ...props
}: {
  menu?: ItemMenu;
  target: ItemMenuTarget;
  render: ReactElement<Record<string, unknown>>;
  // A windowed list measures the row's height through the area's element.
  measure?: (node: HTMLElement | null) => void;
} & HTMLAttributes<HTMLElement> &
  Record<`data-${string}`, unknown>) {
  const fine = useFinePointer();
  if (!menu) {
    const Area = render.type as ElementType;
    return <Area {...render.props} {...props} ref={measure} />;
  }
  return (
    <MenuContextTrigger
      ref={measure}
      controller={menu}
      payload={target}
      disabled={!fine}
      data-item-menu={target.itemId}
      onContextMenuCapture={keepNativeMenu}
      render={render}
      {...props}
    />
  );
}

// The item menu of a list, board or backlog: the item's own properties and
// actions, as its page offers them to the person. In a list with several
// items selected, a selected row's menu changes them all. `onOpen` hears the
// row the menu is open on (null once it closes), so the list can highlight
// what the menu acts on.
export function ItemContextMenu({
  menu,
  selection,
  onOpen,
}: {
  menu: ItemMenu;
  selection?: ItemMenuSelection;
  onOpen?: (itemId: string | null) => void;
}) {
  const { items, projects } = useWorkspace();
  // Loaded with the surface, so "Start agent…" is there when the menu opens.
  const agents = useAgents();
  // What had focus in the row when the menu opened (the row link, or a
  // control in it), to return to.
  const opener = useRef<Element | null>(null);
  const label = (target: ItemMenuTarget | undefined) => {
    if (target && menuScope(target.itemId, selection).length > 1)
      return tr("Actions for {count} selected items", {
        count: selection!.items.length,
      });
    const item = target && items.find((i) => i.id === target.itemId);
    if (!item) return tr("Item actions");
    const project = projects.find((p) => p.id === item.projectId);
    return tr("Actions for {name}", {
      name: identifier(project, item.number),
    });
  };
  return (
    <>
      <Menu
        controller={menu}
        onOpenChange={(open) => {
          if (open) opener.current = document.activeElement;
          onOpen?.(open ? (menu.getPayload()?.itemId ?? null) : null);
        }}
        onPayloadChange={(payload) => {
          const itemId = (payload as ItemMenuTarget | undefined)?.itemId;
          if (itemId) onOpen?.(itemId);
        }}
      >
        <MenuContent
          width={224}
          finalFocus={() => {
            const itemId = menu.getPayload()?.itemId;
            const from = opener.current;
            return from instanceof HTMLElement &&
              from.isConnected &&
              area(itemId)?.contains(from)
              ? from
              : rowLink(itemId);
          }}
          render={(props, state) => (
            <div
              {...props}
              aria-labelledby={undefined}
              aria-label={label(state.payload as ItemMenuTarget | undefined)}
            />
          )}
        >
          {(state) => {
            const target = state.payload as ItemMenuTarget | undefined;
            if (!target) return null;
            return selection &&
              menuScope(target.itemId, selection).length > 1 ? (
              <SelectionMenuItems selection={selection} />
            ) : (
              <ItemMenuItems target={target} agents={agents} />
            );
          }}
        </MenuContent>
      </Menu>
    </>
  );
}

// A change can move the row (another group, another column) or remove it
// (archived, filtered out): focus follows it, or goes to the row that took
// its place, instead of falling to the page.
function refocus(itemId: string) {
  const rows = [
    ...document.querySelectorAll<HTMLElement>("[data-item-menu]"),
  ].map((row) => row.dataset.itemMenu);
  const at = rows.indexOf(itemId);
  const fallbacks = at === -1 ? [] : [rows[at + 1], rows[at - 1]];
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      const active = document.activeElement;
      if (active && active !== document.body) return;
      for (const id of [itemId, ...fallbacks]) {
        const link = rowLink(id);
        if (link) return link.focus();
      }
    }),
  );
}

function copy(text: string, done: string) {
  const failed = () =>
    toast({
      type: "error",
      title: tr("Not copied"),
      description: tr(
        "The browser blocked the clipboard. Copy it from the item page.",
      ),
    });
  if (!navigator.clipboard) return failed();
  void navigator.clipboard
    .writeText(text)
    .then(() => toast({ title: done, duration: 2500 }), failed);
}

function ItemMenuItems({
  target,
  agents,
}: {
  target: ItemMenuTarget;
  agents: ReturnType<typeof useAgents>;
}) {
  const { openStartSession } = useShell();
  const {
    items,
    projects,
    delivery,
    directory,
    organization,
    userId,
    capabilitiesIn,
    mutate,
  } = useWorkspace();
  const item = items.find((i) => i.id === target.itemId);
  if (!item) return null;
  const project = projects.find((p) => p.id === item.projectId);
  const key = identifier(project, item.number);
  // The same capability the item's panel checks; the server checks it again.
  // An archived item only restores.
  const canChange = capabilitiesIn(item.projectId).changeProperties;
  const canEdit = canChange && !item.archivedAt;
  const canStartAgent =
    organization.parts.factory &&
    !item.archivedAt &&
    startableAgents(agents.values(), userId, {
      directory,
      projectId: item.projectId,
    }).length > 0;
  const update = (
    patch: Partial<
      Pick<WorkItem, "statusId" | "priority" | "assigneeId" | "iterationId">
    >,
  ) => {
    void mutate({ type: "updateWorkItem", workItemId: item.id, ...patch });
    refocus(item.id);
  };
  const archive = (archived: boolean) => {
    void mutate({ type: "archiveWorkItem", workItemId: item.id, archived });
    refocus(item.id);
    if (!archived) return;
    const id = toast({
      title: tr("Archived {key}", { key }),
      duration: 8000,
      action: {
        label: tr("Undo"),
        onAction: () => {
          toast.dismiss(id);
          void mutate({
            type: "archiveWorkItem",
            workItemId: item.id,
            archived: false,
          });
        },
      },
    });
  };
  const iteration = item.iterationId
    ? delivery.iterations.get(item.iterationId)
    : undefined;
  // As on the item page: no change once its iteration is completed.
  const iterations =
    organization.parts.work &&
    project &&
    project.iterationMode !== "off" &&
    iteration?.state !== "completed"
      ? [...delivery.iterations.values()]
          .filter((i) => i.projectId === project.id && i.state !== "completed")
          .sort((a, b) => a.number - b.number)
      : undefined;
  const noIteration =
    project?.iterationMode === "automatic" ? tr("No cycle") : tr("No sprint");
  const people = projectPeople(
    directory,
    item.projectId,
    userId,
    new Set([item.assigneeId]),
  );
  const { rank } = target;
  return (
    <>
      {canEdit && (
        <>
          <MenuSub>
            <MenuSubTrigger>
              <CircleDashed aria-hidden />
              {tr("Status")}
            </MenuSubTrigger>
            <MenuSubContent>
              <MenuRadioGroup
                value={item.statusId}
                onValueChange={(statusId) => {
                  if (statusId === item.statusId) return;
                  if (target.onStatus) {
                    target.onStatus(statusId);
                    refocus(item.id);
                  } else update({ statusId });
                }}
              >
                {activeStatuses(delivery, item.projectId).map((s) => (
                  <MenuRadioItem key={s.id} value={s.id}>
                    <StatusIcon category={s.category} color={s.color} />
                    {s.name}
                  </MenuRadioItem>
                ))}
              </MenuRadioGroup>
            </MenuSubContent>
          </MenuSub>
          <MenuSub>
            <MenuSubTrigger>
              <UserRound aria-hidden />
              {tr("Assignee")}
            </MenuSubTrigger>
            <MenuSubContent>
              <MenuRadioGroup
                value={item.assigneeId ?? "none"}
                onValueChange={(value) => {
                  const assigneeId = value === "none" ? null : value;
                  if (assigneeId !== item.assigneeId) update({ assigneeId });
                }}
              >
                <MenuRadioItem value="none">{tr("Unassigned")}</MenuRadioItem>
                {people.map((m) => (
                  <MenuRadioItem key={m.id} value={m.id}>
                    {m.id === userId ? `${m.name} ${tr("(you)")}` : m.name}
                  </MenuRadioItem>
                ))}
              </MenuRadioGroup>
            </MenuSubContent>
          </MenuSub>
          {item.assigneeId !== userId && (
            <MenuItem onSelect={() => update({ assigneeId: userId })}>
              <UserRoundCheck aria-hidden />
              {tr("Assign to me")}
            </MenuItem>
          )}
          <MenuSub>
            <MenuSubTrigger>
              <SignalHigh aria-hidden />
              {tr("Priority")}
            </MenuSubTrigger>
            <MenuSubContent>
              <MenuRadioGroup
                value={item.priority}
                onValueChange={(priority) => {
                  if (priority !== item.priority) update({ priority });
                }}
              >
                {priorityOrder.map((p) => (
                  <MenuRadioItem key={p} value={p}>
                    <PriorityIcon priority={p} />
                    {tr(priorityMeta[p].label)}
                  </MenuRadioItem>
                ))}
              </MenuRadioGroup>
            </MenuSubContent>
          </MenuSub>
          {iterations && project && (
            <MenuSub>
              <MenuSubTrigger>
                <Repeat aria-hidden />
                {project.iterationMode === "automatic"
                  ? tr("Cycle")
                  : tr("Sprint")}
              </MenuSubTrigger>
              <MenuSubContent>
                <MenuRadioGroup
                  value={item.iterationId ?? "none"}
                  onValueChange={(value) => {
                    const iterationId = value === "none" ? null : value;
                    if (iterationId !== item.iterationId)
                      update({ iterationId });
                  }}
                >
                  <MenuRadioItem value="none">{noIteration}</MenuRadioItem>
                  {iterations.map((i) => (
                    <MenuRadioItem key={i.id} value={i.id}>
                      {iterationLabel(i, project.iterationMode)}
                    </MenuRadioItem>
                  ))}
                </MenuRadioGroup>
              </MenuSubContent>
            </MenuSub>
          )}
          {rank && (
            <MenuSub>
              <MenuSubTrigger>
                <ArrowDownUp aria-hidden />
                {tr("Move")}
              </MenuSubTrigger>
              <MenuSubContent>
                {(
                  [
                    ["top", tr("Move to top")],
                    ["up", tr("Move up")],
                    ["down", tr("Move down")],
                    ["bottom", tr("Move to bottom")],
                  ] as const
                ).map(([to, text]) => (
                  <MenuItem
                    key={to}
                    disabled={
                      to === "top" || to === "up"
                        ? rank.index === 0
                        : rank.index === rank.count - 1
                    }
                    onSelect={() => rank.onRank(to)}
                  >
                    {text}
                  </MenuItem>
                ))}
              </MenuSubContent>
            </MenuSub>
          )}
          <MenuSeparator />
        </>
      )}
      <MenuItem onSelect={() => copy(key, tr("{key} copied", { key }))}>
        <Hash aria-hidden />
        {tr("Copy ID")}
      </MenuItem>
      {project && (
        <MenuItem
          onSelect={() =>
            copy(
              new URL(
                paths.item(organization.slug, project.key, key),
                location.origin,
              ).href,
              tr("Link copied"),
            )
          }
        >
          <Link2 aria-hidden />
          {tr("Copy link")}
        </MenuItem>
      )}
      {canStartAgent && (
        <MenuItem
          onSelect={() => {
            // The shell's dialog (as from the item page) hands focus back
            // to the row when it closes.
            rowLink(item.id)?.focus({ preventScroll: true });
            openStartSession(item.id);
          }}
        >
          <Bot aria-hidden />
          {tr("Start agent…")}
        </MenuItem>
      )}
      {canChange && (
        <>
          <MenuSeparator />
          <MenuItem onSelect={() => archive(!item.archivedAt)}>
            {item.archivedAt ? (
              <ArchiveRestore aria-hidden />
            ) : (
              <Archive aria-hidden />
            )}
            {item.archivedAt ? tr("Restore") : tr("Archive")}
          </MenuItem>
        </>
      )}
    </>
  );
}

// The project's people (the item page and the bulk bar search everyone),
// you first, and anyone already assigned.
function projectPeople(
  directory: ReturnType<typeof useWorkspace>["directory"],
  projectId: string,
  userId: string,
  assigned: ReadonlySet<string | null>,
) {
  const readers = peopleIn(directory, projectId);
  const inProject = new Set(
    directory.projectMembers
      .filter((m) => m.projectId === projectId)
      .map((m) => m.userId),
  );
  return readers
    .filter(
      (m) =>
        !inProject.size ||
        inProject.has(m.id) ||
        m.id === userId ||
        assigned.has(m.id),
    )
    .sort((a, b) =>
      a.id === userId ? -1 : b.id === userId ? 1 : a.name.localeCompare(b.name),
    );
}

// What every selected item has in common, for the radio groups' checks.
function shared<T>(items: readonly WorkItem[], read: (item: WorkItem) => T) {
  const first = items[0] && read(items[0]);
  return items.every((item) => read(item) === first) ? first : undefined;
}

// A menu opened on a row of a selection: the bulk bar's changes, with the
// bar's commands and checks (the list offers the selection only to people
// who may change properties). Archived items take no property changes until
// restored, as in the bar.
function SelectionMenuItems({ selection }: { selection: ItemMenuSelection }) {
  const { organization, delivery, directory, userId, memberName } =
    useWorkspace();
  const online = useCanWrite();
  const { items, project, busy, onRun } = selection;
  const disabled = busy || !online;
  const active = items.filter((item) => !item.archivedAt);
  const archived = items.filter((item) => item.archivedAt);
  const update =
    (
      patch: Partial<
        Pick<WorkItem, "statusId" | "priority" | "assigneeId" | "iterationId">
      >,
    ) =>
    (item: WorkItem) => ({
      type: "updateWorkItem" as const,
      workItemId: item.id,
      ...patch,
    });
  const people = projectPeople(
    directory,
    project.id,
    userId,
    new Set(active.map((item) => item.assigneeId)),
  );
  const iterations =
    !organization.parts.work || project.iterationMode === "off"
      ? undefined
      : [...delivery.iterations.values()]
          .filter((i) => i.projectId === project.id && i.state !== "completed")
          .sort((a, b) => a.number - b.number);
  const iterationTitle = iterationNoun(project.iterationMode);
  const noIteration = noIterationLabel(project.iterationMode);
  return (
    <>
      {active.length > 0 && (
        <>
          <MenuSub>
            <MenuSubTrigger disabled={disabled}>
              <CircleDashed aria-hidden />
              {tr("Status")}
            </MenuSubTrigger>
            <MenuSubContent>
              <MenuRadioGroup
                value={shared(active, (item) => item.statusId) ?? ""}
                onValueChange={(statusId) =>
                  onRun(
                    active,
                    {
                      type: "status",
                      label:
                        delivery.statuses.get(statusId)?.name ??
                        tr("Unknown status"),
                    },
                    update({ statusId }),
                  )
                }
              >
                {activeStatuses(delivery, project.id).map((s) => (
                  <MenuRadioItem key={s.id} value={s.id}>
                    <StatusIcon category={s.category} color={s.color} />
                    {s.name}
                  </MenuRadioItem>
                ))}
              </MenuRadioGroup>
            </MenuSubContent>
          </MenuSub>
          <MenuSub>
            <MenuSubTrigger disabled={disabled}>
              <UserRound aria-hidden />
              {tr("Assignee")}
            </MenuSubTrigger>
            <MenuSubContent>
              <MenuRadioGroup
                value={
                  shared(active, (item) => item.assigneeId ?? "none") ?? ""
                }
                onValueChange={(value) => {
                  const assigneeId = value === "none" ? null : value;
                  onRun(
                    active,
                    {
                      type: "assignee",
                      label: assigneeId ? memberName(assigneeId) : null,
                    },
                    update({ assigneeId }),
                  );
                }}
              >
                <MenuRadioItem value="none">{tr("Unassigned")}</MenuRadioItem>
                {people.map((m) => (
                  <MenuRadioItem key={m.id} value={m.id}>
                    {m.id === userId ? `${m.name} ${tr("(you)")}` : m.name}
                  </MenuRadioItem>
                ))}
              </MenuRadioGroup>
            </MenuSubContent>
          </MenuSub>
          <MenuSub>
            <MenuSubTrigger disabled={disabled}>
              <SignalHigh aria-hidden />
              {tr("Priority")}
            </MenuSubTrigger>
            <MenuSubContent>
              <MenuRadioGroup
                value={shared(active, (item) => item.priority) ?? ""}
                onValueChange={(priority) =>
                  onRun(
                    active,
                    {
                      type: "priority",
                      label: tr(
                        priorityMeta[priority as WorkItem["priority"]].label,
                      ),
                    },
                    update({ priority: priority as WorkItem["priority"] }),
                  )
                }
              >
                {priorityOrder.map((p) => (
                  <MenuRadioItem key={p} value={p}>
                    <PriorityIcon priority={p} />
                    {tr(priorityMeta[p].label)}
                  </MenuRadioItem>
                ))}
              </MenuRadioGroup>
            </MenuSubContent>
          </MenuSub>
          {iterations && (
            <MenuSub>
              <MenuSubTrigger disabled={disabled}>
                <Repeat aria-hidden />
                {iterationTitle}
              </MenuSubTrigger>
              <MenuSubContent>
                <MenuRadioGroup
                  value={
                    shared(active, (item) => item.iterationId ?? "none") ?? ""
                  }
                  onValueChange={(value) => {
                    const iterationId = value === "none" ? null : value;
                    const iteration = iterationId
                      ? delivery.iterations.get(iterationId)
                      : undefined;
                    onRun(
                      active,
                      {
                        type: "iteration",
                        label: iteration
                          ? iterationLabel(iteration, project.iterationMode)
                          : null,
                        mode: project.iterationMode,
                      },
                      update({ iterationId }),
                    );
                  }}
                >
                  <MenuRadioItem value="none">{noIteration}</MenuRadioItem>
                  {iterations.map((i) => (
                    <MenuRadioItem key={i.id} value={i.id}>
                      {iterationLabel(i, project.iterationMode)}
                    </MenuRadioItem>
                  ))}
                </MenuRadioGroup>
              </MenuSubContent>
            </MenuSub>
          )}
          <MenuSeparator />
          <MenuItem
            disabled={disabled}
            onSelect={() =>
              onRun(active, { type: "archive" }, (item) => ({
                type: "archiveWorkItem",
                workItemId: item.id,
                archived: true,
              }))
            }
          >
            <Archive aria-hidden />
            {tr("Archive")}
          </MenuItem>
        </>
      )}
      {archived.length > 0 && (
        <MenuItem
          disabled={disabled}
          onSelect={() =>
            onRun(archived, { type: "restore" }, (item) => ({
              type: "archiveWorkItem",
              workItemId: item.id,
              archived: false,
            }))
          }
        >
          <ArchiveRestore aria-hidden />
          {tr("Restore")}
        </MenuItem>
      )}
    </>
  );
}
