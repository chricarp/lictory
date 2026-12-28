import { EpicPicker } from "@lictory/platform/components/items/epic-picker";
import { PriorityIcon } from "@lictory/platform/components/items/icons";
export { PriorityIcon } from "@lictory/platform/components/items/icons";
export { AssigneePicker } from "@lictory/platform/components/ui/people-picker";
import { cn } from "@lictory/core/lib/utils";
import {
  type Project,
  priorityMeta,
  priorityOrder,
  typeOf,
} from "@lictory/core/lib/work-items";
import type { WorkItemPriority } from "@lictory/core/contracts/protocol";
import { Popover, Picker } from "@lictory/ui/popover";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import { tr } from "@lictory/core/i18n/text";

export function IssuePriority({
  priority,
  onChange,
  compact = false,
}: {
  priority: WorkItemPriority;
  onChange?: (priority: WorkItemPriority) => void;
  compact?: boolean;
}) {
  const content = (
    <>
      <PriorityIcon priority={priority} />
      {!compact && <span>{tr(priorityMeta[priority].label)}</span>}
    </>
  );
  if (!onChange)
    return (
      <span
        className="inline-flex items-center gap-1.5 text-[13px]"
        title={tr(priorityMeta[priority].label)}
      >
        {content}
      </span>
    );
  return (
    <Popover
      width={200}
      trigger={(props) => (
        <button
          {...props}

          aria-label={tr("Priority: {label}", {
            label: tr(priorityMeta[priority].label),
          })}
          className={cn(
            "inline-flex h-7 items-center gap-1.5 rounded-md text-[13px] focus-ring outline-none hover:bg-muted",
            compact ? "w-7 justify-center" : "px-1.5",
          )}
        >
          {content}
        </button>
      )}
    >
      <Picker
        title={tr("Set priority")}
        options={priorityOrder.map((p) => ({
          value: p,
          label: tr(priorityMeta[p].label),
          icon: <PriorityIcon priority={p} />,
        }))}
        value={priority}
        onSelect={onChange}
      />
    </Popover>
  );
}

export function ParentPicker({
  parentId,
  projectId,
  childTypeId,
  onChange,
  project,
}: {
  parentId: string | null;
  projectId: string;
  childTypeId: string;
  project?: Project;
  onChange: (parentId: string | null) => void;
}) {
  const { items, delivery } = useWorkspace();
  const childType = delivery.types.get(childTypeId);
  const parents = items.filter(
    (i) =>
      childType &&
      typeOf(delivery, i).level > childType.level &&
      i.projectId === projectId &&
      !i.archivedAt,
  );
  const parent = parents.find((e) => e.id === parentId);
  return (
    <EpicPicker
      parentId={parentId}
      projectId={projectId}
      childTypeId={childTypeId}
      projectKey={project?.key}
      selected={
        parent
          ? {
              id: parent.id,
              projectId: parent.projectId,
              number: parent.number,
              title: parent.title,
              typeId: parent.typeId,
            }
          : undefined
      }
      onChange={onChange}
      className="h-7 border-transparent bg-transparent px-1.5 focus-within:bg-muted focus-within:ring-ring hover:border-transparent hover:bg-muted"
    />
  );
}
