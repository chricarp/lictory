import { Sparkles } from "lucide-react";
import {
  takesSlot,
  type RunnerEntity,
  type SessionEntity,
} from "@lictory/core/factory/entities";
import { ListRow } from "@lictory/platform/components/shell/list-row";
import { Panel } from "@lictory/platform/components/shell/panel";
import { RadioCards } from "@lictory/platform/components/spaces/dialog";

// Where an agent works (docs/internals/agents-at-work.md#workplaces): in
// Lictory itself, run by Lictory's worker with the organization's model and
// nothing to install, or on a runner the team connects, where a coding
// harness can change code. A hosted agent has no repository.

export type Workplace = "hosted" | "runner" | "external";

export const WORKS_IN_LICTORY = "In Lictory";

const workplaces: { value: Workplace; label: string; description: string }[] = [
  {
    value: "hosted",
    label: WORKS_IN_LICTORY,
    description: "Items, specifications, pages, channels. No setup.",
  },
  {
    value: "runner",
    label: "On a runner",
    description: "Changes code and opens pull requests.",
  },
  {
    value: "external",
    label: "Own client (MCP)",
    description: "Claude Desktop, Cursor… connected with a token.",
  },
];

// One choice for where a new agent works. An existing agent moves between
// Lictory and a runner; an external client stays one.
export function WorkplaceChoice({
  value,
  onValueChange,
  external = true,
}: {
  value: Workplace;
  onValueChange: (value: Workplace) => void;
  external?: boolean;
}) {
  const options = external
    ? workplaces
    : workplaces.filter((w) => w.value !== "external");
  return (
    <RadioCards
      legend="Where it works"
      name="agent-workplace"
      value={value}
      onChange={onValueChange}
      columns={external ? 3 : 2}
      options={options}
    />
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
