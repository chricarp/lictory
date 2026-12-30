import { Link } from "@lictory/platform/lib/navigation";
import { memo, type ReactNode } from "react";
import { CircleAlert } from "lucide-react";
import { cn } from "@lictory/core/lib/utils";
import { paths } from "@lictory/core/lib/paths";
import {
  identifier,
  refinementMeta,
  typeOf,
  type Delivery,
  type Project,
} from "@lictory/core/lib/work-items";
import {
  estimateOptions,
  type WorkItem,
} from "@lictory/core/contracts/protocol";
import type { ClaimEntity } from "@lictory/core/claims/contracts";
import type { CodePullRequestEntity } from "@lictory/core/code/entities";
import { PullRequestChip } from "@lictory/platform/components/code/parts";
import {
  ClaimBadge,
  ClaimOwner,
} from "@lictory/platform/components/claims/claim-badge";
import {
  Actor,
  type AgentIdentity,
} from "@lictory/platform/components/identity/actor";
import {
  PriorityIcon,
  TypeIcon,
} from "@lictory/platform/components/items/icons";
import { WorkLine } from "@lictory/platform/components/items/work-line";
import type { RowWork } from "@lictory/platform/components/items/work-states";
import {
  RefinementIcon,
  StatusIcon,
} from "@lictory/platform/components/items/status";
import {
  ItemMenuArea,
  type ItemMenu,
  type ItemMenuTarget,
} from "@lictory/platform/components/items/item-context-menu";
import { tr } from "@lictory/core/i18n/text";

// How an estimate is read aloud: "5 points", "Estimate M".
export function estimateSpoken(
  project: Pick<Project, "estimateScale"> | undefined,
  label: string,
) {
  return project?.estimateScale === "tshirt"
    ? tr("Estimate {estimate}", { estimate: label })
    : tr(
        { one: "{points} point", other: "{points} points" },
        { points: label, count: Number(label) },
      );
}

export function estimateLabel(
  project: Pick<Project, "estimateScale"> | undefined,
  value: number | null,
) {
  if (value === null || !project || project.estimateScale === "none")
    return null;
  return (
    estimateOptions[project.estimateScale].find((o) => o.value === value)
      ?.label ?? String(value)
  );
}

// Why a spec-backed item may not start yet, according to the project's
// policy. The server enforces the same rule; the client explains it before a
// drag.
export function startBlocker(
  delivery: Delivery,
  project: Pick<Project, "readinessPolicy">,
  item: WorkItem,
  statusId: string,
) {
  const to = delivery.statuses.get(statusId);
  const from = delivery.statuses.get(item.statusId);
  if (
    to?.category !== "started" ||
    from?.category === "started" ||
    !typeOf(delivery, item).hasSpecification ||
    item.refinementState === "ready" ||
    project.readinessPolicy === "off"
  )
    return undefined;
  return {
    policy: project.readinessPolicy,
    detail: [
      tr("{passed}/{total} readiness checks pass", {
        passed: item.readinessPassed,
        total: item.readinessTotal,
      }),
      item.blockingThreads > 0 &&
        tr(
          {
            one: "{count} blocking discussion",
            other: "{count} blocking discussions",
          },
          { count: item.blockingThreads },
        ),
    ]
      .filter(Boolean)
      .join(", "),
  };
}

export const ItemCard = memo(function ItemCard({
  item,
  project,
  teamName,
  planned = true,
  delivery,
  orgSlug,
  showStatus,
  dragging,
  draggable,
  selected,
  onOpen,
  onDragStart,
  onDragEnd,
  claim,
  claimAgent,
  work,
  pullRequests,
  move,
  menu,
  cardIndex,
}: {
  item: WorkItem;
  project: Project | undefined;
  // Shown when the board is not narrowed to one team.
  teamName?: string;
  planned?: boolean;
  delivery: Delivery;
  orgSlug: string;
  showStatus?: boolean;
  dragging?: boolean;
  draggable: boolean;
  // The card is open in the item preview.
  selected?: boolean;
  // Plain clicks preview the item instead of following the link.
  onOpen?: (event: React.MouseEvent, id: string) => void;
  onDragStart?: (e: React.DragEvent) => void;
  onDragEnd?: () => void;
  // The agent claim holding the item, and the agent's identity.
  claim?: ClaimEntity;
  claimAgent?: AgentIdentity;
  // Where the work an agent does on it stands; it names the agent, so the
  // claim is not said beside it.
  work?: RowWork;
  // Its open pull requests, newest first.
  pullRequests?: readonly CodePullRequestEntity[];
  // "Move" without dragging, where the person may move it.
  move?: ReactNode;
  // The board's item menu, with what the board adds to it.
  menu?: { menu: ItemMenu } & Omit<ItemMenuTarget, "itemId">;
  // Its place in a board column that draws only the cards in view.
  cardIndex?: number;
}) {
  const type = typeOf(delivery, item);
  const id = identifier(project, item.number);
  const status = delivery.statuses.get(item.statusId);
  const estimate = estimateLabel(project, item.estimate);
  return (
    <ItemMenuArea
      menu={menu?.menu}
      target={{ itemId: item.id, rank: menu?.rank, onStatus: menu?.onStatus }}
      render={<div />}
      data-card={item.id}
      data-card-index={cardIndex}
      data-peek-item
      draggable={draggable}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      className={cn(
        "group relative rounded-lg bg-card p-3 text-[13px] shadow-(--shadow-border) transition-shadow hover:shadow-(--shadow-border-hover)",
        draggable && "cursor-grab active:cursor-grabbing",
        dragging && "opacity-40",
        selected && "ring-2 ring-brand",
      )}
    >
      <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <TypeIcon type={type} className="size-3.5 rounded-[3px]" />
        <span className="shrink-0 font-mono">{id}</span>
        {showStatus && status && (
          <span className="ml-1 inline-flex items-center gap-1">
            <StatusIcon category={status.category} color={status.color} />
            {status.name}
          </span>
        )}
        {/* One owner: an agent holding the item replaces the assignee's
            avatar with its own line below the title. */}
        {item.assigneeId && !claim && (
          <span className="ml-auto">
            <PersonAvatarById userId={item.assigneeId} />
          </span>
        )}
      </div>
      {project && (
        <Link
          href={paths.item(orgSlug, project.key, id)}
          draggable={false}
          aria-current={selected ? true : undefined}
          onClick={onOpen ? (e) => onOpen(e, id) : undefined}
          className="mt-1 line-clamp-3 block font-medium outline-none after:absolute after:inset-0 after:rounded-lg focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-ring"
        >
          {item.title}
        </Link>
      )}
      {work ? (
        <WorkLine work={work} className="mt-1.5 max-w-full" />
      ) : claim ? (
        // Who holds it and its state on one line that wraps, so the state
        // ("Waiting on Amara") is never cut beside a long key.
        <div className="mt-1.5 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <ClaimOwner
            claim={claim}
            agent={claimAgent}
            assigneeId={item.assigneeId}
            className="max-w-full"
          />
          <ClaimBadge
            claim={claim}
            assigneeId={item.assigneeId}
            withAgent={false}
          />
        </div>
      ) : null}
      <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
        {item.priority !== "none" && <PriorityIcon priority={item.priority} />}
        {teamName && (
          <span className="max-w-28 truncate rounded-sm bg-muted px-1.5 leading-5">
            {teamName}
          </span>
        )}
        {planned && estimate && (
          <span
            title={estimateSpoken(project, estimate)}
            className="rounded-sm bg-muted px-1.5 leading-5 tabular-nums"
          >
            {/* A unit, so an estimate is not read as a count. */}
            <span aria-hidden>
              {project?.estimateScale === "tshirt"
                ? estimate
                : tr("{points} pts", { points: estimate })}
            </span>
            <span className="sr-only">{estimateSpoken(project, estimate)}</span>
          </span>
        )}
        {planned && item.refinementState && (
          <span
            className={cn(
              "inline-flex h-5 max-w-full items-center gap-1 rounded-sm px-1.5 ring-1 ring-inset",
              // Color only when it needs attention: blockers carry it.
              item.refinementState === "ready"
                ? "bg-success/8 text-success-ink ring-success/20"
                : "bg-muted text-foreground/80 ring-foreground/8",
            )}
            title={
              item.refinementState !== "ready"
                ? tr("Specification not ready: {passed}/{total} checks pass", {
                    passed: item.readinessPassed,
                    total: item.readinessTotal,
                  })
                : tr("Specification ready")
            }
          >
            <RefinementIcon state={item.refinementState} />
            {/* "Spec" keeps refinement apart from the delivery column. */}
            <span className="truncate">
              {[
                tr("Spec: {state}", {
                  state: tr(
                    refinementMeta[item.refinementState].label,
                  ).toLowerCase(),
                }),
                item.refinementState !== "ready" &&
                  tr("{passed}/{total} checks", {
                    passed: item.readinessPassed,
                    total: item.readinessTotal,
                  }),
              ]
                .filter(Boolean)
                .join(" · ")}
            </span>
          </span>
        )}
        {planned && item.blockingThreads > 0 && (
          <span
            className="inline-flex h-5 items-center gap-1 rounded-sm bg-destructive/8 px-1.5 text-destructive-ink ring-1 ring-destructive/20 ring-inset"
            title={tr("Open blocking discussions")}
          >
            <CircleAlert className="size-3" />
            {tr(
              { one: "{count} blocker", other: "{count} blockers" },
              { count: item.blockingThreads },
            )}
          </span>
        )}
        {pullRequests && <PullRequestChip pullRequests={pullRequests} />}
        {item.childCount > 0 && (
          <span className="tabular-nums" title={tr("Children done")}>
            {tr("{done}/{total} done", {
              done: item.childDoneCount,
              total: item.childCount,
            })}
          </span>
        )}
        {move && <span className="-my-1 ml-auto">{move}</span>}
      </div>
    </ItemMenuArea>
  );
});

// The assignee's avatar on a card: their color or photo, named on hover.
function PersonAvatarById({ userId }: { userId: string }) {
  return <Actor userId={userId} label="none" size={20} />;
}
