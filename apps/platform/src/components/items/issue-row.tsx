import { Actor } from "@lictory/platform/components/identity/actor";
import { Checkbox } from "@lictory/ui/checkbox";
import { Link } from "@lictory/platform/lib/navigation";
import { memo } from "react";
import type { Measure } from "@lictory/ui/row-window";
import { cn } from "@lictory/core/lib/utils";
import {
  absoluteTime,
  identifier,
  isTopLevel,
  relativeTime,
  type Project,
  typeOf,
} from "@lictory/core/lib/work-items";
import { useDelivery } from "@lictory/platform/components/workspace/provider";
import type { WorkItem } from "@lictory/core/contracts/protocol";
import { IssueStatus } from "@lictory/platform/components/items/status";
import {
  AssigneePicker,
  IssuePriority,
} from "@lictory/platform/components/items/properties";
import { IssueIdentifier } from "@lictory/platform/components/items/identifier";
import {
  ReadinessBar,
  ReviewSignal,
  hasReviewSignal,
} from "@lictory/platform/components/items/signals";
import { WorkLine } from "@lictory/platform/components/items/work-line";
import type { RowWork } from "@lictory/platform/components/items/work-states";
import { TypeIcon, epicGlyph } from "@lictory/platform/components/items/icons";
import {
  LabelChip,
  MilestoneBadge,
} from "@lictory/platform/components/items/labels";
import type { Label, Milestone } from "@lictory/core/lib/work-items";
import { PageCount } from "@lictory/platform/components/knowledge/page-count";
import type { ItemPreviewTarget } from "@lictory/platform/components/items/item-preview";
import {
  ItemMenuArea,
  type ItemMenu,
} from "@lictory/platform/components/items/item-context-menu";
import { tr } from "@lictory/core/i18n/text";

export type IssueRowPatch = {
  statusId?: string;
  priority?: WorkItem["priority"];
  assigneeId?: string | null;
};

export const IssueRow = memo(function IssueRow({
  item,
  project,
  parent,
  labels,
  milestone,
  href,
  selected,
  checked = false,
  selectionActive = false,
  focused,
  compact,
  onUpdate,
  onToggleSelect,
  onFocus,
  onBlur,
  hint,
  preview,
  pages,
  showEstimate = true,
  planned = true,
  showWork = false,
  work,
  menu,
  menuTarget = false,
  measure,
}: {
  item: WorkItem;
  project: Project | undefined;
  parent?: WorkItem;
  labels: Label[];
  milestone?: Milestone;
  href: string;
  selected: boolean;
  checked?: boolean;
  selectionActive?: boolean;
  focused: boolean;
  compact: boolean;
  // Kept for callers; avatars look people up themselves.
  memberName?: (id: string | null) => string;
  // Absent when the viewer's roles cannot change properties.
  onUpdate?: (itemId: string, patch: IssueRowPatch) => void;
  // Absent when the viewer cannot perform bulk property edits.
  onToggleSelect?: (itemId: string, shiftKey: boolean) => void;
  // Pointer entering and leaving the row moves and hides the list's cursor.
  onFocus: (itemId: string) => void;
  onBlur: (itemId: string) => void;
  hint?: string;
  // Compact rows preview the item on hover and keyboard focus.
  preview?: ItemPreviewTarget;
  // Readable pages about the item (knowledge links).
  pages?: number;
  // The list shows an estimate column (some item in it is estimated).
  showEstimate?: boolean;
  // Off for a Factory's tasks: they have no reviews or readiness checks.
  planned?: boolean;
  // An agent works on something in the list: every row keeps the place.
  showWork?: boolean;
  // Where the work an agent does on it stands.
  work?: RowWork;
  // The list's item menu (right-click, Shift+F10).
  menu?: ItemMenu;
  // The open item menu acts on this row (it, or the selection it is in).
  menuTarget?: boolean;
  // Measures the row in a windowed list.
  measure?: Measure;
}) {
  const delivery = useDelivery();
  const update =
    onUpdate &&
    ((patch: IssueRowPatch) => {
      onUpdate(item.id, patch);
    });
  const enter = () => onFocus(item.id);
  const leave = () => onBlur(item.id);
  const type = typeOf(delivery, item);
  const itemKey = identifier(project, item.number);
  const checkbox = onToggleSelect ? (
    <span
      className={cn(
        "relative z-10 inline-flex shrink-0 items-center justify-center",
        checked || selectionActive
          ? "opacity-100"
          : "opacity-0 group-hover:opacity-100 focus-within:opacity-100 touch:opacity-100",
      )}
    >
      <Checkbox
        checked={checked}
        aria-label={tr("Select {key} {title}", {
          key: itemKey,
          title: item.title,
        })}
        onMouseDown={(event) => {
          if (event.shiftKey) event.preventDefault();
        }}
        onCheckedChange={(_next, details) => {
          const shiftKey = Boolean(
            details.event &&
            "shiftKey" in details.event &&
            details.event.shiftKey,
          );
          onToggleSelect(item.id, shiftKey);
        }}
        className="relative after:absolute after:-inset-1.5 after:content-['']"
      />
    </span>
  ) : null;
  if (compact)
    // Beside an open item the list is narrow: the title gets the whole first
    // line (and a second when it needs one), the identifier and signals sit
    // underneath, and hovering previews the rest.
    return (
      <ItemMenuArea
        menu={menu}
        target={{ itemId: item.id }}
        render={<li />}
        data-item-row
        data-item-id={item.id}
        data-focused={focused || undefined}
        data-selected={checked || undefined}
        data-menu-target={menuTarget || undefined}
        measure={measure}
        className={cn(
          "group relative border-b px-3 py-1.5 text-[13px] last:border-b-0",
          menuTarget && "ring-2 ring-brand ring-inset",
          selected
            ? "bg-card shadow-(--shadow-border) before:absolute before:inset-y-0 before:left-0 before:w-[2.5px] before:bg-brand before:content-['']"
            : checked && focused
              ? "bg-accent"
              : checked
                ? "bg-accent/60"
                : focused
                  ? "bg-muted/70"
                  : "hover:bg-muted/50",
        )}
        onMouseEnter={enter}
        onMouseLeave={leave}
        onPointerEnter={
          preview &&
          ((event) => {
            if (event.pointerType === "mouse" && !selected)
              preview.show(item.id, event.currentTarget);
          })
        }
        onPointerLeave={preview?.hide}
        onPointerDown={preview?.hide}
      >
        <Link
          href={href}
          className="line-clamp-2 leading-snug font-medium break-words outline-none after:absolute after:inset-0 after:content-[''] focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-ring"
          aria-current={selected ? "page" : undefined}
          onFocus={
            preview &&
            ((event) => {
              const row = event.currentTarget.closest("li");
              if (
                !selected &&
                row &&
                event.currentTarget.matches(":focus-visible")
              )
                preview.show(item.id, row);
            })
          }
          onBlur={preview?.hide}
        >
          {item.title}
        </Link>
        <div className="mt-0.5 flex h-6 items-center gap-1.5">
          {checkbox}
          {/* Above the row link's hit area, so the status stays a control.
              What an agent does on a task says more, and needs the room. */}
          {(planned || !work) && (
            <span
              className={cn(
                "relative inline-flex",
                !onToggleSelect && "-ml-1.5",
              )}
            >
              <IssueStatus
                projectId={item.projectId}
                statusId={item.statusId}
                compact
                onChange={update && ((statusId) => update({ statusId }))}
              />
            </span>
          )}
          {planned && <TypeIcon type={type} />}
          <IssueIdentifier project={project} number={item.number} />
          {/* A phone's row (no preview card) says the next step here. */}
          {work && <WorkLine work={work} className="ml-1" />}
          {hint && !preview && !work && (
            <span className="min-w-0 truncate text-xs text-muted-foreground">
              {hint}
            </span>
          )}
          {planned && (
            <ReviewSignal item={item} compact className="ml-auto shrink-0" />
          )}
          {item.assigneeId && !(work && preview && planned) && (
            // Initials, not a bare dot: the owner is told apart by more
            // than color. Beside an item there is room for one: the agent.
            <Actor userId={item.assigneeId} label="none" size={20} />
          )}
        </div>
      </ItemMenuArea>
    );
  return (
    <ItemMenuArea
      menu={menu}
      target={{ itemId: item.id }}
      render={<li />}
      data-item-row
      data-item-id={item.id}
      data-focused={focused || undefined}
      data-selected={checked || undefined}
      data-menu-target={menuTarget || undefined}
      measure={measure}
      className={cn(
        "group relative flex items-center gap-2 border-b px-3 text-[13px] last:border-b-0",
        menuTarget && "ring-2 ring-brand ring-inset",
        hint ? "min-h-14" : "h-10",
        selected
          ? "bg-card shadow-(--shadow-border) before:absolute before:inset-y-0 before:left-0 before:w-[2.5px] before:bg-brand before:content-['']"
          : checked && focused
            ? "bg-accent"
            : checked
              ? "bg-accent/60"
              : focused
                ? "bg-muted/70"
                : "hover:bg-muted/50",
      )}
      onMouseEnter={enter}
      onMouseLeave={leave}
    >
      {checkbox}
      <IssuePriority
        priority={item.priority}
        compact
        onChange={update && ((priority) => update({ priority }))}
      />
      <IssueStatus
        projectId={item.projectId}
        statusId={item.statusId}
        compact
        onChange={update && ((statusId) => update({ statusId }))}
      />
      {planned && <TypeIcon type={type} />}
      <IssueIdentifier
        project={project}
        number={item.number}
        className="w-18"
      />
      <Link
        href={href}
        className="min-w-0 flex-1 truncate py-2 font-medium outline-none after:absolute after:inset-0 after:content-[''] focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-ring"
        aria-current={selected ? "page" : undefined}
      >
        <span className="block truncate">{item.title}</span>
        {hint && (
          <span className="block truncate text-xs font-normal text-muted-foreground">
            {hint}
          </span>
        )}
      </Link>
      {planned && showWork && (
        // The title needs the room first: labels and milestone wait for a
        // wider list while this column is there.
        <span className="flex w-40 shrink-0 @min-[81rem]/frame:w-52">
          {work && <WorkLine work={work} />}
        </span>
      )}
      {labels.length > 0 && (
        <span
          className={cn(
            "hidden items-center gap-1",
            planned && showWork
              ? "@min-[81rem]/frame:inline-flex"
              : "lg:inline-flex",
          )}
        >
          {labels.slice(0, 3).map((l) => (
            <LabelChip key={l.id} label={l} />
          ))}
          {labels.length > 3 && (
            <span className="text-[11px] text-muted-foreground">
              +{labels.length - 3}
            </span>
          )}
        </span>
      )}
      {planned && milestone && (
        <span
          className={cn(
            "hidden",
            showWork
              ? "@min-[81rem]/frame:inline-flex"
              : "@min-[65rem]/frame:inline-flex",
          )}
        >
          <MilestoneBadge milestone={milestone} />
        </span>
      )}
      {parent && (
        <span
          className="hidden max-w-45 items-center gap-1 truncate rounded bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground @min-[81rem]/frame:inline-flex"
          title={parent.title}
        >
          <TypeIcon
            type={delivery.types.get(parent.typeId) ?? epicGlyph}
            className="size-3 rounded-[3px]"
          />
          <span className="truncate">{identifier(project, parent.number)}</span>
        </span>
      )}
      {planned && isTopLevel(type) && item.childCount > 0 && (
        <span
          className="text-xs text-muted-foreground tabular-nums"
          title={tr(
            "{done} of {total} children done, {ready} specifications ready",
            {
              done: item.childDoneCount,
              total: item.childCount,
              ready: item.childReadyCount,
            },
          )}
        >
          {tr("{done}/{total} done", {
            done: item.childDoneCount,
            total: item.childCount,
          })}
        </span>
      )}
      <PageCount
        count={pages}
        itemHref={href}
        className="hidden sm:inline-flex"
      />
      {planned && showEstimate && (
        <span className="inline-flex shrink-0 justify-center md:w-7">
          {item.estimate !== null && (
            <span
              className="rounded bg-muted px-1.5 text-[11px] text-muted-foreground tabular-nums"
              title={tr("Estimate: {estimate}", { estimate: item.estimate })}
            >
              <span aria-hidden>{item.estimate}</span>
              <span className="sr-only">
                {tr("Estimate {estimate}", { estimate: item.estimate })}
              </span>
            </span>
          )}
        </span>
      )}
      {!planned ? (
        <span className="mr-3 flex w-40 shrink-0 @min-[65rem]/frame:w-60">
          {work && <WorkLine work={work} />}
        </span>
      ) : hasReviewSignal(item) ? (
        <ReviewSignal
          item={item}
          className="md:mr-3 md:w-36 md:shrink-0 md:justify-start md:whitespace-nowrap @min-[65rem]/frame:w-52"
        />
      ) : (
        // No review and no discussion: the slot stays empty and aligned.
        <span
          aria-hidden
          className="hidden md:mr-3 md:inline md:w-36 md:shrink-0 @min-[65rem]/frame:w-52"
        />
      )}
      {/* A fixed slot keeps assignee and time aligned on rows without checks. */}
      {planned && (
        <span className="hidden w-16 shrink-0 md:inline-flex @min-[65rem]/frame:w-24">
          <ReadinessBar item={item} labelled />
        </span>
      )}
      {/* Nobody assigned: no placeholder face on every row; the picker
          shows on hover and focus for people who assign. */}
      <span
        className={cn(
          "inline-flex",
          !item.assigneeId &&
            (onUpdate
              ? "opacity-0 group-hover:opacity-100 focus-within:opacity-100 touch:opacity-100"
              : "invisible"),
        )}
      >
        <AssigneePicker
          assigneeId={item.assigneeId}
          projectId={item.projectId}
          compact
          onChange={update && ((assigneeId) => update({ assigneeId }))}
        />
      </span>
      <time
        className="hidden w-14 text-right text-xs text-muted-foreground tabular-nums sm:block"
        dateTime={item.updatedAt}
        title={absoluteTime(item.updatedAt)}
      >
        {relativeTime(item.updatedAt)}
      </time>
    </ItemMenuArea>
  );
});
