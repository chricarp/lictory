import { useMemo, useState } from "react";
import { Bot, Hand, History, Play, Server, Users, Zap } from "lucide-react";
import { paths } from "@lictory/core/lib/paths";
import { runnerOnline, waitsForRunner } from "@lictory/core/factory/entities";
import { Button } from "@lictory/ui/button";
import { LoadingState } from "@lictory/ui/spinner";
import { StatusChip } from "@lictory/ui/status-chip";
import {
  Link,
  useRouter,
  useSearchParams,
} from "@lictory/platform/lib/navigation";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import { Panel } from "@lictory/platform/components/shell/panel";
import { ListRow } from "@lictory/platform/components/shell/list-row";
import {
  Actor,
  AgentAvatar,
} from "@lictory/platform/components/identity/actor";
import { waitingGroup } from "@lictory/platform/components/shell/home/derive";
import { factoryPaths } from "@lictory/platform/components/factory/paths";
import {
  FactoryPage,
  SessionRow,
} from "@lictory/platform/components/factory/parts";
import { StartSessionDialog } from "@lictory/platform/components/factory/start-session";
import { harnessLabel } from "@lictory/platform/components/factory/labels";
import { useFactory } from "@lictory/platform/components/factory/store";
import { ComingUp } from "@lictory/platform/components/factory/agent-responsibilities";
import { AgentStateChip } from "@lictory/platform/components/factory/agent-directory";
import { HireFirstAgent } from "@lictory/platform/components/factory/agent-hire";
import { overviewBlocks } from "@lictory/platform/components/factory/overview-blocks";
import {
  WaitingRowView,
  useWaitingOnYou,
} from "@lictory/platform/components/workspace/inbox";

// What the factory is doing, in blocks, each session in exactly one: what
// needs me (an agent's request, reviewed with its context), what waits on a
// teammate, the agents and what each is doing, what is running, and what
// finished recently with what it changed. A block with nothing in it is not
// drawn. The counts sit in the header; a new organization sees the roles to
// hire from instead.

const RECENT = 20;

export function FactoryOverview() {
  const { organization, userId } = useWorkspace();
  const { agents, agentById, runners, sessions, complete } = useFactory();
  // `?start=<work item id>` opens the dialog for that item (an item's page
  // links here); `?start=new` opens it empty.
  const search = useSearchParams();
  const router = useRouter();
  const startParam = search.get("start");
  const [starting, setStarting] = useState(Boolean(startParam));
  const close = () => {
    setStarting(false);
    if (startParam) router.replace(factoryPaths.overview(organization.slug));
  };
  const org = organization.slug;
  const blocks = useMemo(
    () => overviewBlocks(sessions, agentById, userId),
    [sessions, agentById, userId],
  );
  // What agents ask me: one row per question, one for a session waiting for
  // my next message, one for a session of mine that failed.
  const waiting = useWaitingOnYou();
  // The Inbox's "Agents waiting on you" group, counted the same way (a
  // failed session of mine is under "Your work" there and in Recent here).
  const asks = useMemo(
    () => waiting.filter((row) => waitingGroup(row) === "agents"),
    [waiting],
  );
  // Machines: Lictory's own hosted runner is not one.
  const machines = runners.filter((r) => !r.revokedAt && !r.hosted);
  const online = machines.filter((r) => runnerOnline(r)).length;
  const active = machines.length;
  const runnable = agents.filter(
    (a) => (a.kind === "runner" || a.kind === "hosted") && !a.archivedAt,
  );
  // An agent that works in Lictory needs no machine.
  const hostedAgents = runnable.some((a) => a.kind === "hosted");
  const start = (
    <Button onClick={() => setStarting(true)} disabled={!runnable.length}>
      <Play className="size-3.5" aria-hidden />
      Start session
    </Button>
  );

  if (!complete && !sessions.length && !agents.length)
    return (
      <FactoryPage>
        <LoadingState label="Loading the factory" />
      </FactoryPage>
    );
  // The first run: hire an agent. An agent in Lictory needs nothing else.
  if (!sessions.length && !agents.some((a) => !a.archivedAt))
    return (
      <FactoryPage>
        <HireFirstAgent />
      </FactoryPage>
    );

  const staff = agents.filter((a) => !a.archivedAt).length;
  const counts = [
    `${staff} ${staff === 1 ? "agent" : "agents"}`,
    // The agents' part of the queue Home and the Inbox count: the same rows
    // as the panel below.
    asks.length > 0 && `${asks.length} waiting on you`,
    blocks.waitingOnOthers.length > 0 &&
      `${blocks.waitingOnOthers.length} waiting on teammates`,
    `${blocks.running.filter((s) => s.status !== "queued").length} running`,
    blocks.queued > 0 && `${blocks.queued} queued`,
    (active > 0 || !hostedAgents) &&
      `${online} of ${active} ${active === 1 ? "runner" : "runners"} online`,
  ].filter(Boolean);
  const recent = blocks.recent.slice(0, RECENT);
  // Queued work no online runner can take waits silently otherwise.
  const stranded = blocks.running.filter((s) =>
    waitsForRunner(s, agentById.get(s.agentId), runners),
  );
  const strandedAgents = [
    ...new Set(
      stranded.map((s) => {
        const agent = agentById.get(s.agentId);
        return agent
          ? `${agent.name} (${harnessLabel(agent.harness)})`
          : "its agent";
      }),
    ),
  ];
  return (
    <FactoryPage
      meta={<span data-factory-counts>{counts.join(" · ")}</span>}
      actions={start}
    >
      {stranded.length > 0 && (
        <div
          role="status"
          data-no-runner
          className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl bg-warning/8 px-4 py-3 text-[13px] ring-1 ring-warning/25 ring-inset"
        >
          <Server
            className="size-4 shrink-0 text-[color-mix(in_oklab,var(--warning)_70%,var(--foreground))]"
            aria-hidden
          />
          <span className="min-w-0 flex-1">
            {stranded.length === 1
              ? "1 queued session waits for a runner"
              : `${stranded.length} queued sessions wait for a runner`}
            : none online can run {strandedAgents.join(", ")}.
          </span>
          <Button
            size="sm"
            variant="secondary"
            render={<Link href={factoryPaths.runners(org)} />}
          >
            Runners
          </Button>
        </div>
      )}
      {/* One queue: the agents' rows of the Inbox's Waiting on you and Home's
          "Waiting on you", answered the same way here, so the Factory,
          Home and the Inbox never disagree. Nothing waiting, no box. */}
      <Panel
        title="Waiting on you"
        icon={<Hand />}
        count={asks.length}
        more={{
          label:
            waiting.length > asks.length
              ? `All ${waiting.length} in Inbox`
              : "Inbox",
          href: paths.inbox(org, "waiting"),
        }}
      >
        {asks.map((row) => (
          <WaitingRowView key={row.key} row={row} />
        ))}
      </Panel>
      {/* The team's view: agents held up by someone else, and by whom. */}
      <Panel
        title="Waiting on teammates"
        icon={<Users />}
        count={blocks.waitingOnOthers.length}
      >
        {blocks.waitingOnOthers.map((session) => (
          <SessionRow
            key={session.id}
            session={session}
            agent={agentById.get(session.agentId)}
          />
        ))}
      </Panel>
      <AgentRoster online={online} />
      <Panel title="Running" icon={<Zap />} count={blocks.running.length}>
        {blocks.running.map((session) => (
          <SessionRow
            key={session.id}
            session={session}
            agent={agentById.get(session.agentId)}
          />
        ))}
      </Panel>
      <ComingUp />
      <Panel
        title="Recent"
        icon={<History />}
        count={blocks.recent.length}
        empty="No finished sessions"
      >
        {recent.map((session) => (
          <SessionRow
            key={session.id}
            session={session}
            agent={agentById.get(session.agentId)}
            showOutcome
          />
        ))}
      </Panel>
      {starting && (
        <StartSessionDialog
          onClose={close}
          workItemId={
            startParam && startParam !== "new" ? startParam : undefined
          }
        />
      )}
    </FactoryPage>
  );
}

// The AI employees at a glance: who they are, who is accountable for each,
// and what each is doing now. A coding agent with no runner online says so.
function AgentRoster({ online }: { online: number }) {
  const { organization } = useWorkspace();
  const { agents } = useFactory();
  const active = agents.filter((a) => !a.archivedAt);
  return (
    <Panel
      title="Agents"
      icon={<Bot />}
      count={active.length}
      more={{
        label: "All agents",
        href: factoryPaths.agents(organization.slug),
      }}
    >
      {active.map((agent) => (
        <ListRow
          key={agent.id}
          href={factoryPaths.agent(organization.slug, agent.id)}
          leading={<AgentAvatar agent={agent} size={20} />}
          title={<span className="font-medium">{agent.name}</span>}
          meta={
            <>
              {agent.role && <span className="shrink-0">{agent.role}</span>}
              <span className="flex min-w-0 items-center gap-1">
                via
                <Actor
                  userId={agent.ownerId}
                  size={16}
                  label="first"
                  className="shrink-0"
                />
              </span>
            </>
          }
          chips={
            agent.kind === "runner" && !online ? (
              <StatusChip tone="attention" icon={<Server />}>
                No runner online
              </StatusChip>
            ) : (
              <AgentStateChip agent={agent} />
            )
          }
        />
      ))}
    </Panel>
  );
}
