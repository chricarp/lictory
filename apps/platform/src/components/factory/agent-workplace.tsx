import { Sparkles } from "lucide-react";
import {
  takesSlot,
  type RunnerEntity,
  type SessionEntity,
} from "@lictory/core/factory/entities";
import { ListRow } from "@lictory/platform/components/shell/list-row";
import { Panel } from "@lictory/platform/components/shell/panel";
import { RadioCards } from "@lictory/platform/components/spaces/dialog";
import { msg, tr, type Message } from "@lictory/core/i18n/text";

// Where an agent works (docs/internals/agents-at-work.md#workplaces): in
// Lictory itself, run by Lictory's worker with the organization's model and
// nothing to install, or on a machine the team connects, where a coding
// harness can change code. A hosted agent has no repository.

export type Workplace = "hosted" | "runner" | "external";

export const WORKS_IN_LICTORY = msg("In Lictory");

const workplaces: {
  value: Workplace;
  label: Message;
  description: Message;
}[] = [
  {
    value: "hosted",
    label: WORKS_IN_LICTORY,
    description: msg("Items, specifications, pages, channels. No setup."),
  },
  {
    value: "runner",
    label: msg("On a machine"),
    description: msg("Changes code and opens pull requests."),
  },
  {
    value: "external",
    label: msg("Own client (MCP)"),
    description: msg("Claude Desktop, Cursor… connected with a token."),
  },
];

// One choice for where a new agent works. An existing agent moves between
// Lictory and a runner; an external client stays one.
export function WorkplaceChoice({
  value,
  onValueChange,
  external = true,
  hosted = true,
}: {
  value: Workplace;
  onValueChange: (value: Workplace) => void;
  external?: boolean;
  // Agents that work inside Lictory need something there to work on
  // (specifications, pages, channels).
  hosted?: boolean;
}) {
  const options = workplaces.filter(
    (w) =>
      (external || w.value !== "external") && (hosted || w.value !== "hosted"),
  );
  if (options.length < 2) return null;
  return (
    <RadioCards
      legend={tr("Where it works")}
      name="agent-workplace"
      value={value}
      onChange={onValueChange}
      columns={options.length === 3 ? 3 : 2}
      options={options.map((w) => ({
        value: w.value,
        label: tr(w.label),
        description: tr(w.description),
      }))}
    />
  );
}

// Lictory itself on the Machines page: the built-in runner that runs hosted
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
    <Panel title="Lictory">
      <ListRow
        leading={
          <Sparkles className="size-4 text-muted-foreground" aria-hidden />
        }
        title={hosted.name}
        meta={tr("Runs agents that work in Lictory")}
        chips={
          <span className="text-xs text-muted-foreground tabular-nums">
            {tr(
              {
                one: "{busy} of {count} session",
                other: "{busy} of {count} sessions",
              },
              { busy, count: hosted.maxSessions },
            )}
          </span>
        }
      />
    </Panel>
  );
}
