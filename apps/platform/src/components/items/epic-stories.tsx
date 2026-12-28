import { Input } from "@ui-sdk/react/input";
import { Link } from "@lictory/platform/lib/navigation";
import { useMemo, useState } from "react";
import { GripVertical, ListTree, Plus } from "lucide-react";
import { cn } from "@lictory/core/lib/utils";
import { paths } from "@lictory/core/lib/paths";
import {
  byPosition,
  enabledTypes,
  identifier,
  isClosedCategory,
  categoryOf,
  typeOf,
} from "@lictory/core/lib/work-items";
import { Popover, Picker } from "@lictory/ui/popover";
import { Button } from "@lictory/ui/button";
import { SectionLabel } from "@lictory/ui/primitives";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import { IssueStatus } from "@lictory/platform/components/items/status";
import { IssueIdentifier } from "@lictory/platform/components/items/identifier";
import { ReviewSignal } from "@lictory/platform/components/items/signals";
import { AssigneePicker } from "@lictory/platform/components/items/properties";
import { TypeIcon } from "@lictory/platform/components/items/icons";
import { useItem } from "@lictory/platform/components/items/item-context";
import { tr } from "@lictory/core/i18n/text";

// Children of an item (Stories in an Epic, Subtasks in a Task): compact,
// editable in place, and creatable without leaving the parent. Order is manual:
// drag the handle, or use Alt+↑/↓ on a focused row. Decomposing a
// specification records the revision each child was derived from.
export function EpicStories({ onPropose }: { onPropose?: () => void }) {
  const { item, project, readOnly, capabilities, canChangeProperties } =
    useItem();
  const { items, organization, mutate, delivery } = useWorkspace();
  const parentType = typeOf(delivery, item);
  const childTypes = enabledTypes(delivery, item.projectId).filter(
    (t) =>
      t.level < parentType.level &&
      (t.hasSpecification
        ? capabilities.editSpecifications
        : capabilities.editSpecifications || capabilities.changeProperties),
  );
  // Default to the richest child type one level down (Story under Epic,
  // Task under Story).
  const [childTypeId, setChildTypeId] = useState<string>();
  const childType =
    childTypes.find((t) => t.id === childTypeId) ??
    childTypes.find((t) => t.level === parentType.level - 1) ??
    childTypes[0];
  const [title, setTitle] = useState("");
  const [composing, setComposing] = useState(false);
  const stories = useMemo(
    () =>
      items
        .filter((i) => i.parentId === item.id && !i.archivedAt)
        .sort(byPosition),
    [items, item.id],
  );
  const [dragging, setDragging] = useState<string>();
  const [over, setOver] = useState<{
    id: string | null;
    edge: "before" | "after";
  }>();
  const move = (storyId: string, beforeId: string | null) => {
    const index = stories.findIndex((s) => s.id === storyId);
    const target = beforeId
      ? stories.findIndex((s) => s.id === beforeId)
      : stories.length;
    if (index === -1 || target === index || target === index + 1) return;
    void mutate({ type: "reorderWorkItem", workItemId: storyId, beforeId });
  };
  const nudge = (storyId: string, direction: -1 | 1) => {
    const index = stories.findIndex((s) => s.id === storyId);
    const swap = stories[index + direction];
    if (!swap) return;
    move(
      storyId,
      direction === -1 ? swap.id : (stories[index + 2]?.id ?? null),
    );
  };
  const done = stories.filter((s) =>
    isClosedCategory(categoryOf(delivery, s)),
  ).length;
  const specs = stories.filter((s) => s.refinementState !== null);
  const ready = specs.filter((s) => s.refinementState === "ready").length;
  const stale = stories.filter(
    (s) =>
      s.sourceRevisionId &&
      item.revisionId &&
      s.sourceRevisionId !== item.revisionId,
  ).length;
  const create = async () => {
    const trimmed = title.trim();
    if (!trimmed || !childType) return;
    // Clear before awaiting so a title typed meanwhile is never wiped.
    setTitle("");
    await mutate({
      type: "createWorkItem",
      projectId: item.projectId,
      workItemId: crypto.randomUUID(),
      typeId: childType.id,
      teamId: item.teamId,
      parentId: item.id,
      title: trimmed,
    });
  };
  if (
    !childTypes.length &&
    stories.length === 0 &&
    !(parentType.hasSpecification && onPropose)
  )
    return null;
  return (
    <div>
      {/* Wraps at 320px (WCAG 1.4.10): the actions take the next line
          rather than running past the edge. */}
      <div className="mb-2 flex flex-wrap items-center gap-x-2 gap-y-1">
        <SectionLabel>{tr("Children")}</SectionLabel>
        {stories.length > 0 && (
          <span className="text-xs text-muted-foreground tabular-nums">
            {[
              tr("{done}/{total} done", { done, total: stories.length }),
              specs.length > 0 &&
                tr("{ready}/{total} ready", { ready, total: specs.length }),
              item.childEstimate > 0 &&
                tr("{points} pts", { points: item.childEstimate }),
            ]
              .filter(Boolean)
              .join(" · ")}
          </span>
        )}
        {stale > 0 && (
          <span
            className="text-xs text-warning"
            title={tr("Check whether they still match the current revision")}
          >
            {tr("{count} from an earlier revision", { count: stale })}
          </span>
        )}
        {/* Proposing the breakdown for review is the step a specification
            leads to; adding one child directly is the quieter option. */}
        <div className="ml-auto flex flex-wrap items-center justify-end gap-1">
          {!readOnly && !composing && childType && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setComposing(true)}
            >
              <Plus className="size-3.5" />{" "}
              {tr("Add {type}", {
                type: childType.name.toLowerCase(),
              })}
            </Button>
          )}
          {!readOnly && parentType.hasSpecification && onPropose && (
            <Button variant="secondary" size="sm" onClick={onPropose}>
              <ListTree className="size-3.5" /> {tr("Propose breakdown")}
            </Button>
          )}
        </div>
      </div>
      {/* No children: the heading's add action is the whole section. */}
      <div
        className="overflow-hidden rounded-md border"
        hidden={stories.length === 0 && !composing}
      >
        <ul className="divide-y">
          {stories.map((story) => (
            // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- mouse drag target; the row's grip button offers the same reordering with Alt+Arrow keys.
            <li
              key={story.id}
              draggable={canChangeProperties}
              onDragStart={(e) => {
                setDragging(story.id);
                e.dataTransfer.effectAllowed = "move";
                e.dataTransfer.setData("text/plain", story.id);
              }}
              onDragEnd={() => {
                setDragging(undefined);
                setOver(undefined);
              }}
              onDragOver={(e) => {
                if (!dragging || dragging === story.id) return;
                e.preventDefault();
                const rect = e.currentTarget.getBoundingClientRect();
                setOver({
                  id: story.id,
                  edge:
                    e.clientY < rect.top + rect.height / 2 ? "before" : "after",
                });
              }}
              onDrop={(e) => {
                e.preventDefault();
                if (!dragging || !over) return;
                const index = stories.findIndex((s) => s.id === story.id);
                move(
                  dragging,
                  over.edge === "before"
                    ? story.id
                    : (stories[index + 1]?.id ?? null),
                );
                setDragging(undefined);
                setOver(undefined);
              }}
              onKeyDown={(e) => {
                if (
                  e.altKey &&
                  (e.key === "ArrowUp" || e.key === "ArrowDown")
                ) {
                  e.preventDefault();
                  nudge(story.id, e.key === "ArrowUp" ? -1 : 1);
                }
              }}
              className={cn(
                "group relative flex h-9 items-center gap-2 px-2 text-[13px] hover:bg-muted/50",
                dragging === story.id && "opacity-40",
                over?.id === story.id &&
                  over.edge === "before" &&
                  "shadow-[inset_0_2px_0_0_var(--color-primary)]",
                over?.id === story.id &&
                  over.edge === "after" &&
                  "shadow-[inset_0_-2px_0_0_var(--color-primary)]",
              )}
            >
              {canChangeProperties && (
                <button
                  type="button"
                  aria-label={tr("Reorder {title} (Alt+Arrow keys)", {
                    title: story.title,
                  })}
                  title={tr("Drag to reorder · Alt+↑/↓")}
                  className="relative z-10 -ml-1 grid size-5 cursor-grab place-items-center rounded text-muted-foreground/50 opacity-0 group-hover:opacity-100 hover:bg-muted hover:text-foreground focus-visible:opacity-100 active:cursor-grabbing"
                  onKeyDown={(e) => {
                    if (
                      e.altKey &&
                      (e.key === "ArrowUp" || e.key === "ArrowDown")
                    ) {
                      e.preventDefault();
                      e.stopPropagation();
                      nudge(story.id, e.key === "ArrowUp" ? -1 : 1);
                    }
                  }}
                >
                  <GripVertical className="size-3.5" />
                </button>
              )}
              <span className="relative z-10">
                <IssueStatus
                  projectId={story.projectId}
                  statusId={story.statusId}
                  compact
                  onChange={
                    canChangeProperties
                      ? (statusId) =>
                          void mutate({
                            type: "updateWorkItem",
                            workItemId: story.id,
                            statusId,
                          })
                      : undefined
                  }
                />
              </span>
              <TypeIcon type={typeOf(delivery, story)} />
              <IssueIdentifier
                project={project}
                number={story.number}
                className="w-16"
              />
              <Link
                href={paths.item(
                  organization.slug,
                  project.key,
                  identifier(project, story.number),
                  new URLSearchParams({ epic: item.id }),
                )}
                className="min-w-0 flex-1 truncate font-medium after:absolute after:inset-0 after:content-['']"
              >
                {story.title}
              </Link>
              <ReviewSignal item={story} />
              <span className="relative z-10">
                <AssigneePicker
                  assigneeId={story.assigneeId}
                  projectId={story.projectId}
                  compact
                  onChange={
                    canChangeProperties
                      ? (assigneeId) =>
                          void mutate({
                            type: "updateWorkItem",
                            workItemId: story.id,
                            assigneeId,
                          })
                      : undefined
                  }
                />
              </span>
            </li>
          ))}
        </ul>
        {composing && (
          <form
            className="flex items-center gap-2 border-t bg-muted/30 px-2 py-1.5"
            onSubmit={(e) => {
              e.preventDefault();
              void create();
            }}
          >
            {childTypes.length > 1 && childType && (
              <Popover
                width={200}
                trigger={(props) => (
                  <button
                    {...props}
                    type="button"
                    aria-label={tr("Type: {type}", {
                      type: childType.name,
                    })}
                    className="grid size-7 place-items-center rounded-md hover:bg-muted"
                  >
                    <TypeIcon type={childType} />
                  </button>
                )}
              >
                <Picker
                  title={tr("Type")}
                  options={childTypes.map((t) => ({
                    value: t.id,
                    label: t.name,
                    icon: <TypeIcon type={t} />,
                  }))}
                  value={childType.id}
                  onSelect={setChildTypeId}
                />
              </Popover>
            )}
            <Input
              autoFocus
              value={title}
              onValueChange={setTitle}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  setComposing(false);
                  setTitle("");
                }
              }}
              placeholder={tr(
                "{type} title — Enter to add another, Esc to finish",
                { type: childType?.name ?? tr("Item") },
              )}
              aria-label={
                childType
                  ? tr("New {type} title", {
                      type: childType.name.toLowerCase(),
                    })
                  : tr("New item title")
              }
              className="h-7 flex-1 bg-transparent text-[13px] outline-none placeholder:text-placeholder touch:text-base"
            />
            <Button type="submit" size="sm" disabled={!title.trim()}>
              {tr("Add")}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => setComposing(false)}
            >
              {tr("Done")}
            </Button>
          </form>
        )}
      </div>
    </div>
  );
}
