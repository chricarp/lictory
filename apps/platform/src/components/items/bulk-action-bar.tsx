import { useMemo } from "react";
import {
  Archive,
  ArchiveRestore,
  CircleDot,
  Repeat,
  UserRound,
  X,
} from "lucide-react";
import {
  iterationLabel,
  iterationNoun,
  type Command,
  type WorkItem,
  type WorkItemPriority,
} from "@lictory/core/contracts/protocol";
import {
  activeStatuses,
  categoryMeta,
  priorityMeta,
  priorityOrder,
  type Project,
} from "@lictory/core/lib/work-items";
import { Button } from "@lictory/ui/button";
import { Picker, Popover } from "@lictory/ui/popover";
import {
  useCanWrite,
  useWorkspace,
} from "@lictory/platform/components/workspace/provider";
import type { BulkActionKind } from "@lictory/platform/components/items/bulk-selection";
import { StatusIcon } from "@lictory/platform/components/items/status";
import { PriorityIcon } from "@lictory/platform/components/items/properties";
import { PeoplePicker } from "@lictory/platform/components/ui/people-picker";
import {
  noIterationLabel,
  shortRange,
} from "@lictory/platform/components/items/delivery-properties";
import { tr } from "@lictory/core/i18n/text";

function sharedValue<T>(
  items: readonly WorkItem[],
  read: (item: WorkItem) => T,
) {
  if (items.length === 0) return undefined;
  const first = read(items[0]!);
  return items.every((item) => read(item) === first) ? first : undefined;
}

export type BulkRun = (
  targets: WorkItem[],
  action: BulkActionKind,
  commandFor: (item: WorkItem) => Command,
) => void;

export function BulkActionBar({
  items,
  project,
  busy,
  onRun,
  onClear,
}: {
  items: WorkItem[];
  project: Project;
  busy: boolean;
  onRun: BulkRun;
  onClear: () => void;
}) {
  const { delivery, memberName, organization } = useWorkspace();
  const online = useCanWrite();

  const statuses = useMemo(
    () => activeStatuses(delivery, project.id),
    [delivery, project.id],
  );
  const iterations = useMemo(
    () =>
      project.iterationMode === "off"
        ? []
        : [...delivery.iterations.values()]
            .filter(
              (iteration) =>
                iteration.projectId === project.id &&
                iteration.state !== "completed",
            )
            .sort((a, b) => a.number - b.number),
    [delivery.iterations, project.id, project.iterationMode],
  );

  const activeItems = useMemo(
    () => items.filter((item) => !item.archivedAt),
    [items],
  );
  const archivedItems = useMemo(
    () => items.filter((item) => Boolean(item.archivedAt)),
    [items],
  );

  // Archived items take no property changes until restored.
  const sharedStatusId = sharedValue(activeItems, (item) => item.statusId);
  const sharedStatus = sharedStatusId
    ? delivery.statuses.get(sharedStatusId)
    : undefined;
  const sharedPriority = sharedValue(activeItems, (item) => item.priority);
  const sharedAssignee = sharedValue(
    activeItems,
    (item) => item.assigneeId ?? "none",
  );
  const sharedIteration = sharedValue(
    activeItems,
    (item) => item.iterationId ?? "none",
  );

  const hasIterations =
    organization.parts.work && project.iterationMode !== "off";
  const iterationTitle = iterationNoun(project.iterationMode);
  const noIteration = noIterationLabel(project.iterationMode);

  const disabled = busy || !online;

  return (
    <div className="pointer-events-none absolute inset-x-3 bottom-3 z-20 flex justify-center">
      <section
        aria-label={tr("Bulk actions")}
        data-bulk-action-bar
        className="pointer-events-auto flex max-w-full flex-wrap items-center gap-1 rounded-lg border bg-card/95 px-2 py-1.5 shadow-(--shadow-panel) backdrop-blur"
      >
        <span className="px-1.5 text-xs font-medium tabular-nums">
          {tr("{count} selected", { count: items.length })}
        </span>
        <span aria-hidden className="mx-0.5 h-4 w-px bg-border" />
        {activeItems.length > 0 && (
          <>
            <Popover
              side="top"
              width={220}
              disabled={disabled}
              trigger={(props) => (
                <Button
                  {...props}
                  variant="ghost"
                  size="sm"
                  disabled={disabled}
                  focusableWhenDisabled
                >
                  {sharedStatus ? (
                    <StatusIcon
                      category={sharedStatus.category}
                      color={sharedStatus.color}
                    />
                  ) : (
                    <CircleDot className="size-3.5" aria-hidden />
                  )}
                  {tr("Status")}
                </Button>
              )}
            >
              <Picker
                title={tr("Change status")}
                options={statuses.map((status) => ({
                  value: status.id,
                  label: status.name,
                  icon: (
                    <StatusIcon
                      category={status.category}
                      color={status.color}
                    />
                  ),
                  hint: tr(categoryMeta[status.category].label),
                }))}
                value={sharedStatusId}
                onSelect={(statusId) => {
                  const status = delivery.statuses.get(statusId);
                  onRun(
                    activeItems,
                    {
                      type: "status",
                      label: status?.name ?? tr("Unknown status"),
                    },
                    (item) => ({
                      type: "updateWorkItem",
                      workItemId: item.id,
                      statusId,
                    }),
                  );
                }}
              />
            </Popover>
            <Popover
              side="top"
              width={200}
              disabled={disabled}
              trigger={(props) => (
                <Button
                  {...props}
                  variant="ghost"
                  size="sm"
                  disabled={disabled}
                  focusableWhenDisabled
                >
                  <PriorityIcon priority={sharedPriority ?? "none"} />
                  {tr("Priority")}
                </Button>
              )}
            >
              <Picker<WorkItemPriority>
                title={tr("Set priority")}
                options={priorityOrder.map((priority) => ({
                  value: priority,
                  label: tr(priorityMeta[priority].label),
                  icon: <PriorityIcon priority={priority} />,
                }))}
                value={sharedPriority}
                onSelect={(priority) => {
                  onRun(
                    activeItems,
                    {
                      type: "priority",
                      label: tr(priorityMeta[priority].label),
                    },
                    (item) => ({
                      type: "updateWorkItem",
                      workItemId: item.id,
                      priority,
                    }),
                  );
                }}
              />
            </Popover>
            <Popover
              side="top"
              width={280}
              disabled={disabled}
              trigger={(props) => (
                <Button
                  {...props}
                  variant="ghost"
                  size="sm"
                  disabled={disabled}
                  focusableWhenDisabled
                >
                  <UserRound className="size-3.5" aria-hidden />
                  {tr("Assignee")}
                </Button>
              )}
            >
              <PeoplePicker
                title={tr("Assign to")}
                value={sharedAssignee}
                none={{
                  value: "none",
                  label: tr("Unassigned"),
                  icon: <UserRound className="size-3.5" aria-hidden />,
                }}
                onSelect={(value) => {
                  const assigneeId = value === "none" ? null : value;
                  onRun(
                    activeItems,
                    {
                      type: "assignee",
                      label: assigneeId ? memberName(assigneeId) : null,
                    },
                    (item) => ({
                      type: "updateWorkItem",
                      workItemId: item.id,
                      assigneeId,
                    }),
                  );
                }}
              />
            </Popover>
            {hasIterations && (
              <Popover
                side="top"
                width={240}
                disabled={disabled}
                trigger={(props) => (
                  <Button
                    {...props}
                    variant="ghost"
                    size="sm"
                    disabled={disabled}
                    focusableWhenDisabled
                  >
                    <Repeat className="size-3.5" aria-hidden />
                    {iterationTitle}
                  </Button>
                )}
              >
                <Picker
                  title={iterationTitle}
                  options={[
                    {
                      value: "none",
                      label: noIteration,
                      hint: tr("In the backlog"),
                    },
                    ...iterations.map((iteration) => ({
                      value: iteration.id,
                      label: iterationLabel(iteration, project.iterationMode),
                      hint:
                        iteration.state === "active"
                          ? tr("Active")
                          : shortRange(iteration),
                    })),
                  ]}
                  value={sharedIteration}
                  onSelect={(value) => {
                    const iterationId = value === "none" ? null : value;
                    const iteration = iterationId
                      ? delivery.iterations.get(iterationId)
                      : undefined;
                    onRun(
                      activeItems,
                      {
                        type: "iteration",
                        label: iteration
                          ? iterationLabel(iteration, project.iterationMode)
                          : null,
                        mode: project.iterationMode,
                      },
                      (item) => ({
                        type: "updateWorkItem",
                        workItemId: item.id,
                        iterationId,
                      }),
                    );
                  }}
                />
              </Popover>
            )}
          </>
        )}
        {activeItems.length > 0 && (
          <Button
            variant="ghost"
            size="sm"
            disabled={disabled}
            focusableWhenDisabled
            onClick={() => {
              onRun(activeItems, { type: "archive" }, (item) => ({
                type: "archiveWorkItem",
                workItemId: item.id,
                archived: true,
              }));
            }}
          >
            <Archive className="size-3.5" aria-hidden />
            {tr("Archive")}
          </Button>
        )}
        {archivedItems.length > 0 && (
          <Button
            variant="ghost"
            size="sm"
            disabled={disabled}
            focusableWhenDisabled
            onClick={() => {
              onRun(archivedItems, { type: "restore" }, (item) => ({
                type: "archiveWorkItem",
                workItemId: item.id,
                archived: false,
              }));
            }}
          >
            <ArchiveRestore className="size-3.5" aria-hidden />
            {tr("Restore")}
          </Button>
        )}
        <span aria-hidden className="mx-0.5 h-4 w-px bg-border" />
        <Button
          variant="ghost"
          size="icon"
          aria-label={tr("Clear selection")}
          title={tr("Clear selection (Esc)")}
          disabled={busy}
          focusableWhenDisabled
          onClick={onClear}
        >
          <X className="size-3.5" aria-hidden />
        </Button>
      </section>
    </div>
  );
}
