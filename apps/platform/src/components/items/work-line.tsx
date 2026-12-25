import { CrewFaces } from "@lictory/platform/components/factory/crew-rail";
import { cn } from "@lictory/core/lib/utils";
import { StatusDot, type statusToneClass } from "@lictory/ui/status-chip";
import { AgentAvatar } from "@lictory/platform/components/identity/actor";
import type { RowWork } from "@lictory/platform/components/items/work-states";

export const workDotTone = {
  neutral: "text-muted-foreground",
  info: "text-ring",
  attention: "text-warning",
  success: "text-success",
  danger: "text-destructive",
  merged: "text-merged",
} satisfies Record<keyof typeof statusToneClass, string>;

// Where the work stands, in one line of a row or a card, with the agent
// that does it.
export function WorkLine({
  work: { label, tone, agent, crew },
  className,
}: {
  work: RowWork;
  className?: string;
}) {
  return (
    <span
      data-work-line={tone}
      title={label}
      className={cn(
        "inline-flex min-w-0 items-center gap-1.5 text-xs text-foreground/80",
        className,
      )}
    >
      {crew ? (
        <CrewFaces session={crew} />
      ) : (
        agent && (
          <span aria-hidden className="flex shrink-0">
            <AgentAvatar agent={agent} size={16} />
          </span>
        )
      )}
      <span aria-hidden className={cn("flex shrink-0", workDotTone[tone])}>
        <StatusDot />
      </span>
      <span className="min-w-0 truncate">{label}</span>
    </span>
  );
}
