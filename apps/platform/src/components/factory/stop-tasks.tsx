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
import { errorText, tr } from "@lictory/core/i18n/text";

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
      {tr(
        {
          one: "Stop its {count} open task too",
          other: "Stop its {count} open tasks too",
        },
        { count: open },
      )}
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
        title: tr("Could not stop tasks"),
        description: errorText(error, tr("The request failed. Try again.")),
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
          ? tr(
              {
                one: "Stop the last open task? This leaves the lead’s result unchanged.",
                other:
                  "Stop all {count} open tasks? This leaves the lead’s result unchanged.",
              },
              { count: n },
            )
          : tr(
              {
                one: "{count} task is still open on another machine.",
                other: "{count} tasks are still open on other machines.",
              },
              { count: n },
            )}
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
              {tr(
                { one: "Keep it running", other: "Keep them running" },
                { count: n },
              )}
            </Button>
            <Button
              size="sm"
              variant="danger"
              disabled={busy}
              onClick={() => void stop()}
            >
              {tr("Stop tasks")}
            </Button>
          </>
        ) : (
          <Button
            size="sm"
            variant="secondary"
            onClick={() => setConfirm(true)}
          >
            <CircleStop aria-hidden className="size-3.5" />
            {tr("Stop tasks")}
          </Button>
        ))}
    </div>
  );
}
