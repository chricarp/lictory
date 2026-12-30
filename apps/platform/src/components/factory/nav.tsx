import { agentActions } from "@lictory/platform/components/factory/agent-stop";
import { useShell } from "@lictory/platform/components/workspace/shell";
import { useMemo } from "react";
import { Bot, Plus, Server } from "lucide-react";
import { sessionTitle } from "@lictory/core/factory/entities";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import {
  SidebarLink,
  useNavActive,
} from "@lictory/platform/components/shell/sidebar-parts";
import type {
  NavSection,
  NavSectionProps,
  PaletteEntry,
  PaletteProvider,
} from "@lictory/platform/components/shell/nav-registry";
import { factoryPaths } from "@lictory/platform/components/factory/paths";
import { activeStatuses } from "@lictory/platform/components/factory/labels";
import {
  useSessionHref,
  useSessionStateOf,
} from "@lictory/platform/components/factory/parts";
import { SessionStateChip } from "@lictory/platform/components/shell/session-chip";
import { useFactory } from "@lictory/platform/components/factory/store";
import { agentsWaitingLabel } from "@lictory/platform/components/factory/overview-blocks";
import { useWaitingOnYou } from "@lictory/platform/components/workspace/inbox";
import { waitingGroup } from "@lictory/platform/components/shell/home/derive";
import { msg, tr } from "@lictory/core/i18n/text";

// The Factory in the shell (components/shell/nav-registry.tsx): who does the
// work and where, and its palette entries. What the agents are doing is on
// Home and on each work item. Everything reads the Factory's synchronized
// queries (one subscription, shared by Zero).

function AgentsSection({ badge }: NavSectionProps) {
  const { organization } = useWorkspace();
  const active = useNavActive();
  const org = organization.slug;
  return (
    <SidebarLink
      href={factoryPaths.agents(org)}
      active={
        active(factoryPaths.agents(org)) || active(factoryPaths.sessions(org))
      }
      icon={<Bot />}
      badge={badge}
    >
      {tr("Agents")}
    </SidebarLink>
  );
}

export const agentsSection: NavSection = {
  id: "agents",
  label: msg("Agents"),
  icon: Bot,
  href: factoryPaths.agents,
  part: "factory",
  // What agents ask me (a decision or my next message), as a dot: the
  // Inbox's count already holds it (one number for what waits on me,
  // everywhere), so this only says which part of that number is here.
  useBadge: () => {
    const waiting = useWaitingOnYou();
    const agents = waiting.filter(
      (row) => waitingGroup(row) === "agents",
    ).length;
    const dot = agentsWaitingLabel(agents, waiting.length);
    return dot ? { count: 0, label: "", dot, tone: "quiet" } : null;
  },
  Section: AgentsSection,
};

function MachinesSection() {
  const { organization } = useWorkspace();
  const active = useNavActive();
  const href = factoryPaths.machines(organization.slug);
  return (
    <SidebarLink href={href} active={active(href)} icon={<Server />}>
      {tr("Machines")}
    </SidebarLink>
  );
}

export const machinesSection: NavSection = {
  id: "machines",
  label: msg("Machines"),
  icon: Server,
  href: factoryPaths.machines,
  part: "factory",
  follows: true,
  Section: MachinesSection,
};

// Jump to what an agent works on (active first) or to an agent, or set up
// another agent or machine.
export const factoryPalette: PaletteProvider = {
  id: "factory",
  part: "factory",
  group: msg("Agents"),
  useEntries: () => {
    const { organization, isAdmin, directory } = useWorkspace();
    const { confirmAgentAction } = useShell();
    const action = directory.agentsStopped ? "resumeAgents" : "stopAllAgents";
    const { sessions, agents, agentById } = useFactory();
    const stateOf = useSessionStateOf();
    const sessionHref = useSessionHref();
    return useMemo(() => {
      const org = organization.slug;
      const active = new Set(activeStatuses);
      const ordered = [...sessions].sort(
        (a, b) =>
          Number(active.has(b.status)) - Number(active.has(a.status)) ||
          b.updatedAt.localeCompare(a.updatedAt),
      );
      const entries: PaletteEntry[] = ordered.map((s) => ({
        id: `session-${s.id}`,
        label: sessionTitle(s.title),
        hint: agentById.get(s.agentId)?.name ?? tr("Agent"),
        chip: <SessionStateChip state={stateOf(s, agentById.get(s.agentId))} />,
        icon: <Bot className="size-4" />,
        keywords: `agent task ${agentById.get(s.agentId)?.name ?? ""}`,
        href: sessionHref(s),
      }));
      for (const agent of agents)
        if (!agent.archivedAt)
          entries.push({
            id: `agent-${agent.id}`,
            label: agent.name,
            hint: tr("Agent"),
            icon: <Bot className="size-4" />,
            keywords: "agent",
            href: factoryPaths.agent(org, agent.id),
          });
      entries.push(
        {
          id: "coding-tools",
          label: tr("Coding tools"),
          icon: <Server className="size-4" />,
          keywords: "machines versions update",
          href: factoryPaths.codingTools(org),
        },
        {
          id: "add-machine",
          label: tr("Connect a machine"),
          icon: <Server className="size-4" />,
          keywords: "add new machine computer server install",
          href: factoryPaths.addMachine(org),
        },
        {
          id: "new-agent",
          label: tr("New agent"),
          icon: <Plus className="size-4" />,
          keywords: "create add agent",
          href: factoryPaths.newAgent(org),
        },
      );
      if (isAdmin) {
        const { title, icon: Icon } = agentActions[action];
        entries.push({
          id: action,
          label: tr(title),
          icon: <Icon className="size-4" />,
          keywords: "emergency stop pause resume agents",
          run: () => confirmAgentAction(action),
        });
      }
      return entries;
    }, [
      sessions,
      agents,
      agentById,
      organization.slug,
      stateOf,
      sessionHref,
      isAdmin,
      action,
      confirmAgentAction,
    ]);
  },
};
