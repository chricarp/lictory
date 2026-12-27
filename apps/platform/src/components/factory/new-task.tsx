import { Dialog } from "@lictory/ui/dialog";
import { TaskComposer } from "@lictory/platform/components/factory/task-composer";

// New task from anywhere: the New button, its shortcut and the palette.
export function NewTaskDialog({ onClose }: { onClose: () => void }) {
  return (
    <Dialog title="New task" onClose={onClose} width="max-w-xl">
      <TaskComposer
        label="What should be done?"
        placeholder="What should be done?"
        large
        autoFocus
        onLeave={onClose}
      />
    </Dialog>
  );
}
