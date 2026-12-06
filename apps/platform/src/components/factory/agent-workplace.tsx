import { Link } from "@lictory/platform/lib/navigation";
import { paths } from "@lictory/core/lib/paths";
import { Sparkles } from "lucide-react";
import {
  takesSlot,
  type AgentEntity,
  type RunnerEntity,
  type SessionEntity,
} from "@lictory/core/factory/entities";
import { ListRow } from "@lictory/platform/components/shell/list-row";
import { Panel } from "@lictory/platform/components/shell/panel";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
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
      {value === "hosted" && <IntelligenceOff />}
    </fieldset>
  );
}

// Said where a hosted agent and its sessions are shown: without Lictory
// Intelligence nothing runs it. Administrators get the way to turn it on.
export function HostedIntelligenceNotice({ agent }: { agent: AgentEntity }) {
  if (agent.kind !== "hosted") return null;
  return <IntelligenceOff />;
}

function IntelligenceOff() {
  const { directory, isAdmin, organization } = useWorkspace();
  if (directory.ai.enabled && directory.ai.available) return null;
  return (
    <p
      role="status"
      className="rounded-lg bg-muted px-3 py-2 text-[13px] text-muted-foreground"
    >
      {directory.ai.available
        ? "Lictory Intelligence is off for this organization, so agents that work in Lictory cannot run."
        : "This server has no AI provider, so agents that work in Lictory cannot run. An instance administrator can set one up."}
      {isAdmin && directory.ai.available && (
        <>
          {" "}
          <Link
            href={paths.settings(organization.slug, "intelligence")}
            className="underline underline-offset-2 hover:text-foreground"
          >
            Intelligence settings
          </Link>
        </>
      )}
    </p>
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
  const { directory } = useWorkspace();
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
      {!(directory.ai.enabled && directory.ai.available) && (
        <li className="px-3.5 py-3">
          <IntelligenceOff />
        </li>
      )}
    </Panel>
  );
}
