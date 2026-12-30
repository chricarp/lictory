import { memo, useMemo, useState } from "react";
import { paths } from "@lictory/core/lib/paths";
import { cn } from "@lictory/core/lib/utils";
import {
  identifier,
  refinementMeta,
  statusOf,
  typeOf,
  type Project,
} from "@lictory/core/lib/work-items";
import type {
  StatusCategory,
  WorkItem,
} from "@lictory/core/contracts/protocol";
import { Avatar } from "@lictory/ui/primitives";
import { Link } from "@lictory/platform/lib/navigation";
import {
  useDelivery,
  useWorkspace,
} from "@lictory/platform/components/workspace/provider";
import {
  RefinementIcon,
  StatusIcon,
} from "@lictory/platform/components/items/status";
import { estimateLabel } from "@lictory/platform/components/delivery/card";
import { tr } from "@lictory/core/i18n/text";
import { rich } from "@lictory/core/i18n/rich";

// Work items as pages show them (the "Work linked to this page" panel and work list
// blocks): read-only rows with the facts their delivery owner keeps. Only
// items synchronized to this person appear; everything else is left out,
// without a placeholder or a count.

export type WorkFact = {
  item: WorkItem;
  project: Project | undefined;
  key: string;
  href: string | undefined;
  // The workflow status.
  status: {
    label: string;
    description: string;
    category: StatusCategory | undefined;
  };
  closed: boolean;
};

export function useWorkFacts() {
  const { items, projects, delivery, organization } = useWorkspace();
  // Facts keep their identity while their item is unchanged, so a live
  // change to one item
  // re-renders only its rows, not every row of every list on the page.
  const [cache] = useState(
    () =>
      new Map<string, { item: WorkItem; context: unknown[]; fact: WorkFact }>(),
  );
  return useMemo(() => {
    const itemById = new Map(items.map((i) => [i.id, i]));
    const projectById = new Map(projects.map((p) => [p.id, p]));
    // Everything a fact derives from besides its item and its project (an
    // entity that keeps its identity while unchanged). The project list
    // itself is rebuilt on every synchronized change.
    const context = [delivery, organization.slug];
    const sameContext = (c: unknown[], project: Project | undefined) =>
      c[0] === project && c.slice(1).every((x, i) => x === context[i]);
    const fact = (item: WorkItem): WorkFact => {
      const project = projectById.get(item.projectId);
      const hit = cache.get(item.id);
      if (hit?.item === item && sameContext(hit.context, project))
        return hit.fact;
      const made = makeFact(item);
      cache.set(item.id, {
        item,
        context: [project, ...context],
        fact: made,
      });
      return made;
    };
    const makeFact = (item: WorkItem): WorkFact => {
      const project = projectById.get(item.projectId);
      const key = identifier(project, item.number);
      const current = statusOf(delivery, item);
      const status: WorkFact["status"] = {
        label: current?.name ?? tr("No status"),
        description: current?.name ?? tr("No status"),
        category: current?.category,
      };
      return {
        item,
        project,
        key,
        href: project
          ? paths.item(organization.slug, project.key, key)
          : undefined,
        status,
        closed: status.category === "done",
      };
    };
    return {
      // Visible, active items only.
      get: (id: string) => {
        const item = itemById.get(id);
        return item && !item.archivedAt ? fact(item) : undefined;
      },
      all: items.filter((i) => !i.archivedAt),
      fact,
      projectById,
    };
  }, [items, projects, delivery, organization.slug, cache]);
}

// "3 of 5 done": canceled work counts toward neither number.
export function rollup(facts: readonly WorkFact[]) {
  const counted = facts.filter((f) => f.status.category !== "canceled");
  return {
    total: counted.length,
    done: counted.filter((f) => f.closed).length,
  };
}

type WorkRowProps = {
  fact: WorkFact;
  // What links the item to the page ("Mentioned", "Created here"…).
  detail?: string;
  showOwner?: boolean;
  compact?: boolean;
};

// The assignee's name, the only part of a row read from the workspace
// (which changes with every synchronized change).
function OwnerName({ id }: { id: string }) {
  return <>{useWorkspace().memberName(id)}</>;
}
function OwnerAvatar({ id }: { id: string }) {
  const { memberName } = useWorkspace();
  return <Avatar name={memberName(id)} userId={id} size="xs" />;
}

// Memoized, with stable facts and no workspace context of its own: a live
// change re-renders only the rows of the items it changed.
export const WorkRow = memo(function WorkRow({
  fact,
  detail,
  showOwner = false,
  compact = false,
}: WorkRowProps) {
  const delivery = useDelivery();
  const { item, project, key, href, status } = fact;
  const type = typeOf(delivery, item);
  const estimate = estimateLabel(project, item.estimate);
  const refinement =
    type.hasSpecification && item.refinementState ? item.refinementState : null;
  const owner = showOwner && item.assigneeId ? item.assigneeId : null;
  return (
    <li
      className={cn(
        "group/row flex min-w-0 items-start gap-2.5 rounded-lg px-2 text-[13px] hover:bg-muted/60 has-focus-visible:bg-muted/60 md:items-center",
        compact ? "py-1" : "py-1.5",
      )}
      data-work-row={key}
    >
      <span title={status.description} className="inline-flex pt-0.5 md:pt-0">
        <StatusIcon
          category={status.category}
          color={statusOf(delivery, item)?.color}
        />
      </span>
      {/* Keys keep their column, and a longer key widens it rather than
          being cut. */}
      <span className="min-w-14 shrink-0 pt-px font-mono text-xs text-muted-foreground tabular-nums md:pt-0">
        {key}
      </span>
      <span className="min-w-0 flex-1">
        {/* The title first; how the item is linked wraps below it rather
            than being cut off. Narrow screens give the title two lines, so
            similar long titles stay apart. */}
        <span className="flex min-w-0 flex-wrap items-baseline gap-x-2">
          {href ? (
            <Link
              href={href}
              title={item.title}
              className="max-w-full min-w-0 font-medium break-words outline-none hover:underline focus-visible:underline max-md:line-clamp-2 md:truncate"
            >
              {item.title}
            </Link>
          ) : (
            <span
              title={item.title}
              className="max-w-full min-w-0 font-medium break-words max-md:line-clamp-2 md:truncate"
            >
              {item.title}
            </span>
          )}
          {detail && (
            <span aria-hidden className="text-xs text-muted-foreground">
              {detail}
            </span>
          )}
        </span>
        {/* Narrow screens: the delivery and refinement state on a second
            line instead of columns. */}
        <span
          aria-hidden
          className="block truncate text-xs text-muted-foreground md:hidden"
        >
          {status.label}
          {refinement && ` · ${tr(refinementMeta[refinement].label)}`}
        </span>
        <span className="sr-only">
          {", "}
          {[
            tr("status {status}", { status: status.label }),
            refinement && tr(refinementMeta[refinement].label),
            estimate && tr("estimate {estimate}", { estimate }),
          ]
            .filter(Boolean)
            .join(", ")}
          {owner && ", "}
          {owner &&
            rich("assigned to {name}", { name: <OwnerName id={owner} /> })}
          {detail && `, ${detail}`}
        </span>
      </span>
      <span
        aria-hidden
        className="hidden w-28 shrink-0 items-center gap-1.5 truncate text-xs text-muted-foreground md:inline-flex"
        title={status.description}
      >
        <span className="truncate">{status.label}</span>
      </span>
      {refinement ? (
        <span
          aria-hidden
          title={tr("Refinement: {state}", {
            state: tr(refinementMeta[refinement].label),
          })}
          className="hidden shrink-0 items-center gap-1 text-xs text-muted-foreground md:inline-flex"
        >
          <RefinementIcon state={refinement} />
          <span className="hidden lg:inline">
            {tr(refinementMeta[refinement].label)}
          </span>
        </span>
      ) : null}
      {estimate !== null && (
        <span
          aria-hidden
          title={tr("Estimate")}
          className="shrink-0 rounded bg-muted px-1.5 text-[11px] text-muted-foreground tabular-nums"
        >
          {estimate}
        </span>
      )}
      {owner && (
        <span aria-hidden className="shrink-0">
          <OwnerAvatar id={owner} />
        </span>
      )}
    </li>
  );
});

// Long lists grow by a page at a time instead of all at once, so a page
// with several large lists stays light.
export function MoreRows({
  total,
  visible,
  page,
  onChange,
  className = "mt-1 rounded-md px-2 py-1 text-xs font-medium text-muted-foreground outline-none hover:text-foreground focus-ring",
}: {
  total: number;
  visible: number;
  page: number;
  onChange: (visible: number) => void;
  className?: string;
}) {
  if (total <= page) return null;
  const more = Math.min(page, total - visible);
  return (
    <div className="flex flex-wrap items-center gap-1">
      {more > 0 && (
        <button
          type="button"
          onClick={() => onChange(visible + page)}
          className={className}
        >
          {tr("Show {count} more", { count: more })}
          <span className="sr-only">
            {" "}
            {tr("of {count} not shown", { count: total - visible })}
          </span>
        </button>
      )}
      {visible > page && (
        <button
          type="button"
          onClick={() => onChange(page)}
          className={className}
        >
          {tr("Show fewer")}
        </button>
      )}
    </div>
  );
}
