"use client";

import {
  cloneElement,
  useRef,
  useState,
  useSyncExternalStore,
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
  type WorkItem,
} from "@lictory/core/contracts/protocol";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import { useAgents } from "@lictory/platform/components/claims/claims";
import {
  StartSessionDialog,
  startableAgents,
} from "@lictory/platform/components/factory/start-session";
import { PriorityIcon } from "@lictory/platform/components/items/icons";
import { StatusIcon } from "@lictory/platform/components/items/status";
import type { RankMove } from "@lictory/platform/components/delivery/move";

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

// Touch keeps the row's own controls: a long press would compete with
// scrolling and with dragging cards.
const finePointer = "(any-pointer: fine)";
function subscribePointer(onChange: () => void) {
  const query = window.matchMedia(finePointer);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}
function useFinePointer() {
  return useSyncExternalStore(
    subscribePointer,
    () => window.matchMedia(finePointer).matches,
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
  ...props
}: {
  menu?: ItemMenu;
  target: ItemMenuTarget;
  render: ReactElement<Record<string, unknown>>;
} & HTMLAttributes<HTMLElement> &
  Record<`data-${string}`, unknown>) {
  const fine = useFinePointer();
  if (!menu) return cloneElement(render, props);
  return (
    <MenuContextTrigger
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
// actions, as its page offers them to the person.
export function ItemContextMenu({ menu }: { menu: ItemMenu }) {
  const { items, projects } = useWorkspace();
  const [startingAgent, setStartingAgent] = useState<string>();
  // What had focus in the row when the menu opened (the row link, or a
  // control in it), to return to.
  const opener = useRef<Element | null>(null);
  const label = (target: ItemMenuTarget | undefined) => {
    const item = target && items.find((i) => i.id === target.itemId);
    if (!item) return "Item actions";
    const project = projects.find((p) => p.id === item.projectId);
    return `Actions for ${identifier(project, item.number)}`;
  };
  return (
    <>
      <Menu
        controller={menu}
        onOpenChange={(open) => {
          if (open) opener.current = document.activeElement;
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
              aria-label={label(state.payload as ItemMenuTarget | undefined)}
            />
          )}
        >
          {(state) =>
            state.payload ? (
              <ItemMenuItems
                target={state.payload as ItemMenuTarget}
                onStartAgent={setStartingAgent}
              />
            ) : null
          }
        </MenuContent>
      </Menu>
      {startingAgent && (
        <StartSessionDialog
          workItemId={startingAgent}
          onClose={() => setStartingAgent(undefined)}
        />
      )}
    </>
  );
}

// A change can move the row (another group, another column): focus follows
// it there instead of falling to the page.
function refocus(itemId: string) {
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      const active = document.activeElement;
      if (active && active !== document.body) return;
      rowLink(itemId)?.focus();
    }),
  );
}

function copy(text: string, done: string) {
  const failed = () =>
    toast({
      type: "error",
      title: "Not copied",
      description:
        "The browser blocked the clipboard. Copy it from the item page.",
    });
  if (!navigator.clipboard) return failed();
  void navigator.clipboard
    .writeText(text)
    .then(() => toast({ title: done, duration: 2500 }), failed);
}

function ItemMenuItems({
  target,
  onStartAgent,
}: {
  target: ItemMenuTarget;
  onStartAgent: (itemId: string) => void;
}) {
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
  const agents = useAgents();
  const item = items.find((i) => i.id === target.itemId);
  if (!item) return null;
  const project = projects.find((p) => p.id === item.projectId);
  const key = identifier(project, item.number);
  // The same capability the item's panel checks; the server checks it again.
  const canChange = capabilitiesIn(item.projectId).changeProperties;
  const canStartAgent =
    !item.archivedAt && startableAgents(agents.values(), userId).length > 0;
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
      title: `Archived ${key}`,
      duration: 8000,
      action: {
        label: "Undo",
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
    project &&
    project.iterationMode !== "off" &&
    iteration?.state !== "completed"
      ? [...delivery.iterations.values()]
          .filter((i) => i.projectId === project.id && i.state !== "completed")
          .sort((a, b) => a.number - b.number)
      : undefined;
  const noIteration =
    project?.iterationMode === "automatic" ? "No cycle" : "No sprint";
  const people = [...directory.members].sort((a, b) =>
    a.id === userId ? -1 : b.id === userId ? 1 : a.name.localeCompare(b.name),
  );
  const { rank } = target;
  return (
    <>
      {canChange && (
        <>
          <MenuSub>
            <MenuSubTrigger>
              <CircleDashed aria-hidden />
              Status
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
              Assignee
            </MenuSubTrigger>
            <MenuSubContent>
              <MenuRadioGroup
                value={item.assigneeId ?? "none"}
                onValueChange={(value) => {
                  const assigneeId = value === "none" ? null : value;
                  if (assigneeId !== item.assigneeId) update({ assigneeId });
                }}
              >
                <MenuRadioItem value="none">Unassigned</MenuRadioItem>
                {people.map((m) => (
                  <MenuRadioItem key={m.id} value={m.id}>
                    {m.id === userId ? `${m.name} (you)` : m.name}
                  </MenuRadioItem>
                ))}
              </MenuRadioGroup>
            </MenuSubContent>
          </MenuSub>
          {item.assigneeId !== userId && (
            <MenuItem onSelect={() => update({ assigneeId: userId })}>
              <UserRoundCheck aria-hidden />
              Assign to me
            </MenuItem>
          )}
          <MenuSub>
            <MenuSubTrigger>
              <SignalHigh aria-hidden />
              Priority
            </MenuSubTrigger>
            <MenuSubContent>
              <MenuRadioGroup
                value={item.priority}
                onValueChange={(priority) => {
                  if (priority !== item.priority)
                    update({ priority });
                }}
              >
                {priorityOrder.map((p) => (
                  <MenuRadioItem key={p} value={p}>
                    <PriorityIcon priority={p} />
                    {priorityMeta[p].label}
                  </MenuRadioItem>
                ))}
              </MenuRadioGroup>
            </MenuSubContent>
          </MenuSub>
          {iterations && project && (
            <MenuSub>
              <MenuSubTrigger>
                <Repeat aria-hidden />
                {project.iterationMode === "automatic" ? "Cycle" : "Sprint"}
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
                Move
              </MenuSubTrigger>
              <MenuSubContent>
                {(
                  [
                    ["top", "Move to top"],
                    ["up", "Move up"],
                    ["down", "Move down"],
                    ["bottom", "Move to bottom"],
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
      <MenuItem onSelect={() => copy(key, `${key} copied`)}>
        <Hash aria-hidden />
        Copy ID
      </MenuItem>
      {project && (
        <MenuItem
          onSelect={() =>
            copy(
              new URL(
                paths.item(organization.slug, project.key, key),
                location.origin,
              ).href,
              "Link copied",
            )
          }
        >
          <Link2 aria-hidden />
          Copy link
        </MenuItem>
      )}
      {canStartAgent && (
        <MenuItem onSelect={() => onStartAgent(item.id)}>
          <Bot aria-hidden />
          Start agent…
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
            {item.archivedAt ? "Restore" : "Archive"}
          </MenuItem>
        </>
      )}
    </>
  );
}
