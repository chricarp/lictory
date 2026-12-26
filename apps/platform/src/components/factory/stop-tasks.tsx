import { useState } from "react";
import { CircleStop, ListTree } from "lucide-react";
import { callCapability } from "@lictory/core/capabilities/client";
import type { SessionEntity } from "@lictory/core/factory/entities";
import { cn } from "@lictory/core/lib/utils";
import { Button } from "@lictory/ui/button";
import { toast } from "@lictory/ui/toast";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import { canDecide } from "@lictory/platform/components/shell/approval-request";
import { useFactoryDirectory } from "./store";
import { Checkbox } from "@lictory/ui/checkbox";

export function StopTasks({
  open,
  stopTasks,
  onChange,
}: {
  open: number;
  stopTasks: boolean;
  onChange: (stop: boolean) => void;
}) {
  return (
    <label className="flex items-center gap-2">
      <Checkbox
        checked={stopTasks}
        onCheckedChange={(checked) => onChange(checked === true)}
      />
      Stop its {open} open {open === 1 ? "task" : "tasks"} too
    </label>
  );
}

export function RemainingTasks({ session }: { session: SessionEntity }) {
  const { organization, userId, isAdmin } = useWorkspace();
  const { agentById } = useFactoryDirectory();
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const canStop =
    isAdmin || canDecide(session, agentById.get(session.agentId), userId);
  const n = session.openTaskCount;
  if (!n || (session.status !== "completed" && session.status !== "failed"))
    return null;
  async function stop() {
    setBusy(true);
    try {
      await callCapability("cancelAgentSession", {
        organizationId: organization.id,
        sessionId: session.id,
      });
      setConfirm(false);
    } catch (error) {
      toast({
        type: "error",
        title: "Could not stop tasks",
        description: (error as Error).message,
      });
    } finally {
      setBusy(false);
    }
  }
  return (
    <div
      role={confirm ? "alert" : "status"}
      className={cn(
        "flex shrink-0 flex-wrap items-center gap-2 border-b px-4 py-2 text-[13px] sm:px-6",
        confirm ? "bg-destructive/5" : "bg-muted/30",
      )}
    >
      <span className="mr-auto flex min-w-0 items-center gap-2">
        <ListTree
          aria-hidden
          className="size-4 shrink-0 text-muted-foreground"
        />
        {confirm
          ? `Stop ${n === 1 ? "the last open task" : "all " + n + " open tasks"}? This leaves the lead’s result unchanged.`
          : n === 1
            ? "1 task is still open on another machine."
            : `${n} tasks are still open on other machines.`}
      </span>
      {canStop &&
        (confirm ? (
          <>
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() => setConfirm(false)}
            >
              {n === 1 ? "Keep it running" : "Keep them running"}
            </Button>
            <Button
              size="sm"
              variant="danger"
              disabled={busy}
              onClick={() => void stop()}
            >
              Stop tasks
            </Button>
          </>
        ) : (
          <Button
            size="sm"
            variant="secondary"
            onClick={() => setConfirm(true)}
          >
            <CircleStop aria-hidden className="size-3.5" />
            Stop tasks
          </Button>
        ))}
    </div>
  );
}
