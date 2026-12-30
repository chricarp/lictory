import { useMemo } from "react";
import { Archive, Bot, Moon, Plus } from "lucide-react";
import type { AgentEntity } from "@lictory/core/factory/entities";
import { cn } from "@lictory/core/lib/utils";
import { StatusChip, StatusDot } from "@lictory/ui/status-chip";
import { Link } from "@lictory/platform/lib/navigation";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import {
  Actor,
  AgentAvatar,
  Facepile,
  type Person,
} from "@lictory/platform/components/identity/actor";
import { Popover } from "@lictory/ui/popover";
import { SessionStateChip } from "@lictory/platform/components/shell/session-chip";
import { agentActivity } from "@lictory/platform/components/factory/overview-blocks";
import {
  useItemKey,
  useSessionStateOf,
} from "@lictory/platform/components/factory/parts";
import { factoryPaths } from "@lictory/platform/components/factory/paths";
import { homeLabel } from "@lictory/platform/components/factory/agent-profile";
import { useFactory } from "@lictory/platform/components/factory/store";
import {
  SettingsList,
  SettingsSection,
  SettingsSubheading,
} from "@lictory/platform/components/workspace/settings-section";
import { Button } from "@lictory/ui/button";
import { tr } from "@lictory/core/i18n/text";
import { rich } from "@lictory/core/i18n/rich";

// Agents beside people (docs/internals/agents-at-work.md#role-and-home):
// the organization's, a project's and a team's people pages list the
// agents that work there with their role, the person they act via, and
// what they are doing now, so a manager sees who, human or not, works
// here. Listing grants nothing; scope does.

// What the agent is doing now: working on an item, waiting on a person,
// idle, or archived.
export function AgentStateChip({ agent }: { agent: AgentEntity }) {
  const { sessions } = useFactory();
  const stateOf = useSessionStateOf();
  const itemKey = useItemKey();
  const current = useMemo(
    () => agentActivity(agent.id, sessions).current,
    [agent.id, sessions],
  );
  if (agent.archivedAt)
    return (
      <StatusChip tone="neutral" icon={<Archive />}>
        {tr("Archived")}
      </StatusChip>
    );
  if (!current)
    return (
      <StatusChip tone="neutral" icon={<Moon />}>
        {tr("Idle")}
      </StatusChip>
    );
  if (current.status === "running" || current.status === "assigned") {
    const key = itemKey(current.workItemId);
    return (
      <StatusChip tone="info" icon={<StatusDot pulse />}>
        {key ? tr("Working on {key}", { key }) : tr("Working")}
      </StatusChip>
    );
  }
  return <SessionStateChip state={stateOf(current, agent)} />;
}

// The agents at home in a project (or one of its teams). Home is where an
// agent belongs, not what it may do; its scope says that.
export function useHomedAgents(projectId: string, teamId?: string) {
  const { agents } = useFactory();
  return agents.filter(
    (a) =>
      !a.archivedAt &&
      a.homeProjectId === projectId &&
      (teamId === undefined || a.homeTeamId === teamId),
  );
}

// The project's agents, under its members.
export function HomedAgents({ projectId }: { projectId: string }) {
  const agents = useHomedAgents(projectId);
  if (!agents.length) return null;
  return (
    <>
      <SettingsSubheading>{tr("Agents")}</SettingsSubheading>
      <AgentDirectory agents={agents} />
    </>
  );
}

// The agents of a people page, one row each.
export function AgentDirectory({
  agents,
  show = "team",
  compact = false,
}: {
  agents: readonly AgentEntity[];
  // In a popover: tighter rows.
  compact?: boolean;
  // What the meta line says about where it belongs: its whole home (on
  // the organization's page) or only its team (on a project's).
  show?: "home" | "team";
}) {
  const { organization, directory } = useWorkspace();
  if (!agents.length) return null;
  return (
    <ul className="divide-y divide-border">
      {agents.map((agent) => {
        const team = agent.homeTeamId
          ? directory.teams.find((t) => t.id === agent.homeTeamId)
          : undefined;
        const where =
          show === "home" ? homeLabel(agent, directory) : (team?.name ?? null);
        return (
          <li
            key={agent.id}
            className={cn(
              "flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px]",
              compact ? "px-3 py-1.5" : "px-5 py-2.5",
            )}
          >
            <AgentAvatar agent={agent} size={24} />
            <div className="min-w-0 flex-1">
              <Link
                href={factoryPaths.agent(organization.slug, agent.id)}
                className="font-medium underline-offset-2 hover:underline"
              >
                {agent.name}
              </Link>
              <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
                {[agent.role || `@${agent.handle}`, where]
                  .filter(Boolean)
                  .map((part) => (
                    <span key={part} className="truncate">
                      {part}
                      <span
                        aria-hidden
                        className="ml-1.5 text-muted-foreground/50"
                      >
                        ·
                      </span>
                    </span>
                  ))}
                <span className="inline-flex items-center gap-1">
                  {rich("via {person}", {
                    person: (
                      <Actor userId={agent.ownerId} size={16} label="first" />
                    ),
                  })}
                </span>
              </div>
            </div>
            <AgentStateChip agent={agent} />
          </li>
        );
      })}
    </ul>
  );
}

// Every agent of the organization, on its Members page beside its people:
// who acts via whom, where each belongs and what it is doing.
export function OrganizationAgents() {
  const { organization } = useWorkspace();
  const { agents } = useFactory();
  const active = agents.filter((a) => !a.archivedAt);
  return (
    <SettingsSection
      id="agents"
      icon={<Bot />}
      title={tr("Agents")}
      action={
        <Button
          size="sm"
          variant="ghost"
          render={
            <Link href={`${factoryPaths.agents(organization.slug)}?new=1`} />
          }
        >
          <Plus className="size-3.5" aria-hidden />
          {tr("New agent")}
        </Button>
      }
    >
      <SettingsList isEmpty={!active.length} empty={tr("No agents yet.")}>
        <AgentDirectory agents={active} show="home" />
      </SettingsList>
    </SettingsSection>
  );
}

// A team's people, on the team's page: its members and the agents at home
// in it, as one pile that opens the list with what each agent is doing.
export function TeamPeople({
  projectId,
  teamId,
  members,
}: {
  projectId: string;
  teamId: string;
  members: readonly Person[];
}) {
  const agents = useHomedAgents(projectId, teamId);
  if (!members.length && !agents.length) return null;
  const label = [
    members.length
      ? tr(
          { one: "{count} member", other: "{count} members" },
          { count: members.length },
        )
      : null,
    agents.length
      ? tr(
          { one: "{count} agent", other: "{count} agents" },
          { count: agents.length },
        )
      : null,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <Popover
      width={320}
      trigger={(props) => (
        <button
          {...props}
          type="button"
          aria-label={tr("People: {label}", { label })}
          className="inline-flex items-center gap-2 rounded-md px-1 py-0.5 text-xs text-muted-foreground focus-ring outline-none hover:bg-muted hover:text-foreground"
        >
          <Facepile
            people={[
              ...members,
              ...agents.map((a) => ({ ...a, agent: true as const })),
            ]}
            max={6}
            label={label}
          />
          <span className="max-sm:hidden">{label}</span>
        </button>
      )}
    >
      <div className="max-h-96 overflow-y-auto py-1">
        {members.length > 0 && (
          <ul aria-label={tr("Members")} className="py-1">
            {members.map((m) => (
              <li
                key={m.id}
                className="flex items-center gap-2.5 px-3 py-1.5 text-[13px]"
              >
                <Actor userId={m.id} size={20} />
              </li>
            ))}
          </ul>
        )}
        {agents.length > 0 && (
          <div className="border-t border-border pt-1 first:border-t-0">
            <p className="px-3 pt-1.5 text-xs font-medium text-muted-foreground">
              {tr("Agents")}
            </p>
            <AgentDirectory agents={agents} compact />
          </div>
        )}
      </div>
    </Popover>
  );
}
