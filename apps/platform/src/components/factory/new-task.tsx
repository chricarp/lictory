import { Dialog } from "@lictory/ui/dialog";
import { TaskComposer } from "@lictory/platform/components/factory/task-composer";
import { tr } from "@lictory/core/i18n/text";

// New task from anywhere: the New button, its shortcut and the palette.
export function NewTaskDialog({ onClose }: { onClose: () => void }) {
  return (
    <Dialog title={tr("New task")} onClose={onClose} width="max-w-xl">
      <TaskComposer
        label={tr("What should be done?")}
        placeholder={tr("What should be done?")}
        large
        autoFocus
        onLeave={onClose}
      />
    </Dialog>
  );
}
