import { Sparkles } from "lucide-react";
import {
  takesSlot,
  type RunnerEntity,
  type SessionEntity,
} from "@lictory/core/factory/entities";
import { ListRow } from "@lictory/platform/components/shell/list-row";
import { Panel } from "@lictory/platform/components/shell/panel";
import { Segmented, SegmentedItem } from "@lictory/ui/segmented";

// Where an agent works (docs/internals/agents-at-work.md#workplaces): in
// Lictory itself, run by Lictory's worker with the organization's model and
// nothing to install, or on a runner the team connects, where a coding
// harness can change code. A hosted agent has no repository.

export type Workplace = "hosted" | "runner";

export const WORKS_IN_LICTORY = "Works in Lictory";

export function WorkplaceChoice({
  value,
  onValueChange,
}: {
  value: Workplace;
  onValueChange: (value: Workplace) => void;
}) {
  return (
    <fieldset className="space-y-1.5">
      <legend className="text-[13px] font-medium">Where it works</legend>
      <Segmented
        value={value}
        onValueChange={onValueChange}
        aria-label="Where it works"
      >
        <SegmentedItem value="hosted">In Lictory</SegmentedItem>
        <SegmentedItem value="runner">On a runner</SegmentedItem>
      </Segmented>
      <p className="text-xs text-muted-foreground">
        {value === "hosted"
          ? "No setup: Lictory runs it with Lictory Intelligence. It works with work items, specifications, pages and channels, not code."
          : "A coding harness on a machine you connect. It can change code and open pull requests."}
      </p>
    </fieldset>
  );
}

// Lictory itself on the Runners page: the built-in runner that runs hosted
// agents' sessions, created with the organization's first hosted agent. It
// is no machine: no address, harness or version to show, nothing to revoke,
// and never counted where the page counts machines.
export function HostedRunnerPanel({
  runners,
  sessions,
}: {
  runners: readonly RunnerEntity[];
  sessions: readonly SessionEntity[];
}) {
  const hosted = runners.find((r) => r.hosted);
  if (!hosted) return null;
  const busy = sessions.filter(
    (s) => s.runnerId === hosted.id && takesSlot(s.status),
  ).length;
  return (
    <Panel title="Lictory" count={1}>
      <ListRow
        leading={
          <Sparkles className="size-4 text-muted-foreground" aria-hidden />
        }
        title={hosted.name}
        meta="Runs agents that work in Lictory. Nothing to install."
        chips={
          <span className="text-xs text-muted-foreground tabular-nums">
            {busy} of {hosted.maxSessions} sessions
          </span>
        }
      />
    </Panel>
  );
}
