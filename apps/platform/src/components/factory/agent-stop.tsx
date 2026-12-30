import { useState } from "react";
import { CircleStop, Play } from "lucide-react";
import { callCapability } from "@lictory/core/capabilities/client";
import { absoluteTime } from "@lictory/core/lib/work-items";
import { Button } from "@lictory/ui/button";
import { Dialog } from "@lictory/ui/dialog";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import { useShell } from "@lictory/platform/components/workspace/shell";
import { errorText, msg, tr } from "@lictory/core/i18n/text";
import { rich } from "@lictory/core/i18n/rich";

export type AgentAction = "stopAllAgents" | "resumeAgents";
export const agentActions = {
  stopAllAgents: {
    title: msg("Stop all agents"),
    question: msg("Stop all agents?"),
    icon: CircleStop,
    detail: msg(
      "Agents stop now. Machines save their work and return tasks to the queue. Questions stay open. No new sessions or automatic merges start until an administrator lets agents work again.",
    ),
  },
  resumeAgents: {
    title: msg("Let agents work again"),
    question: msg("Let agents work again?"),
    icon: Play,
    detail: msg(
      "Queued tasks can continue from their last save. Agents can start new work and Autopilot can merge again. Budgets and approval rules still apply.",
    ),
  },
};
export function AgentStopButton() {
  const { isAdmin, directory } = useWorkspace();
  const { confirmAgentAction } = useShell();
  const action = directory.agentsStopped ? "resumeAgents" : "stopAllAgents";
  const { title, icon: Icon } = agentActions[action];
  if (!isAdmin) return null;
  return (
    <Button
      size="sm"
      variant="ghost"
      aria-label={tr(title)}
      title={tr(title)}
      onClick={() => confirmAgentAction(action)}
    >
      <Icon aria-hidden className="size-3.5" />
      <span className="max-lg:hidden">{tr(title)}</span>
    </Button>
  );
}
export function AgentStopBanner() {
  const { directory, memberName } = useWorkspace();
  const stop = directory.agentsStopped;
  if (!stop) return null;
  return (
    <div
      role="status"
      className="flex shrink-0 items-center justify-center gap-2 border-b border-warning/25 bg-warning/10 px-4 py-2 text-[13px]"
    >
      <CircleStop aria-hidden className="size-4 shrink-0 text-warning" />
      <span className="min-w-0 [overflow-wrap:anywhere]">
        {rich("{name} stopped all agents on {time}.", {
          name: stop.byId ? memberName(stop.byId) : tr("An administrator"),
          time: <time dateTime={stop.at}>{absoluteTime(stop.at)}</time>,
        })}
      </span>
    </div>
  );
}
export function ConfirmAgentAction({
  action,
  onClose,
}: {
  action: AgentAction;
  onClose: () => void;
}) {
  const { organization } = useWorkspace();
  const { title, question, detail } = agentActions[action];
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  const submit = async () => {
    setPending(true);
    try {
      await callCapability(action, { organizationId: organization.id });
      onClose();
    } catch (e) {
      setError(errorText(e, tr("The change was not saved.")));
      setPending(false);
    }
  };
  return (
    <Dialog
      title={tr(question)}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" disabled={pending} onClick={onClose}>
            {tr("Cancel")}
          </Button>
          <Button
            variant={action === "stopAllAgents" ? "danger" : "primary"}
            disabled={pending}
            onClick={submit}
          >
            {tr(title)}
          </Button>
        </>
      }
    >
      <p className="text-sm leading-6">{tr(detail)}</p>
      {error && (
        <p role="alert" className="mt-2 text-sm text-destructive">
          {error}
        </p>
      )}
    </Dialog>
  );
}
