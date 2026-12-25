import { AgentCrew, canLead } from "./crew-picker";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  Activity,
  Archive,
  Hand,
  History,
  Info,
  MoreHorizontal,
  Pencil,
  Play,
  RotateCcw,
} from "lucide-react";
import {
  withoutAsking,
  type AgentEntity,
} from "@lictory/core/factory/entities";
import { optionFacts } from "./agent-model";
import { harnessLabels } from "@lictory/core/factory/protocol";
import { Button } from "@lictory/ui/button";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@lictory/ui/menu";
import { EmptyState } from "@lictory/ui/primitives";
import { LoadingState } from "@lictory/ui/spinner";
import { StatusChip } from "@lictory/ui/status-chip";
import { Link, useParams } from "@lictory/platform/lib/navigation";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import { identifier } from "@lictory/core/lib/work-items";
import { paths } from "@lictory/core/lib/paths";
import { PageHeader } from "@lictory/platform/components/shell/page-header";
import { Panel } from "@lictory/platform/components/shell/panel";
import { ListRow } from "@lictory/platform/components/shell/list-row";
import { callCapability } from "@lictory/core/capabilities/client";
import { USAGE_DAYS, type SessionUsage } from "@lictory/core/factory/protocol";
import { formatUsage } from "@lictory/platform/components/factory/overview-blocks";
import {
  Actor,
  AgentAvatar,
} from "@lictory/platform/components/identity/actor";
import { SessionRow } from "@lictory/platform/components/factory/parts";
import { useLiveClaims } from "@lictory/platform/components/claims/claims";
import { ClaimBadge } from "@lictory/platform/components/claims/claim-badge";
import { factoryPaths } from "@lictory/platform/components/factory/paths";
import { useFactory } from "@lictory/platform/components/factory/store";
import { useChannels } from "@lictory/platform/components/channels/store";
import { channelLabel } from "@lictory/platform/components/channels/data";
import { StartSessionDialog } from "@lictory/platform/components/factory/start-session";
import { AgentResponsibilities } from "@lictory/platform/components/factory/agent-responsibilities";
import {
  AgentDialog,
  agentKindLabel,
  toggleArchived,
} from "@lictory/platform/components/factory/agents";
import {
  AgentConnection,
  AgentWakeUps,
  hasHandedOverSecret,
} from "@lictory/platform/components/factory/agent-connection";
import {
  AgentMemory,
  AgentSteering,
  homeLabel,
} from "@lictory/platform/components/factory/agent-profile";
import { AgentConnectors } from "@lictory/platform/components/factory/agent-connectors";
import { HiredNextSteps } from "@lictory/platform/components/factory/agent-hire";
import { agentUsesConnectors } from "@lictory/core/connectors/rules";

// One agent: what it is (owner, kind, scope), its recent sessions and, for
// its owner, everything that connects it (Connection and Wake-ups). It is
// the one place for an agent: Account settings only points here.
export function AgentPage() {
  const { agent: agentId = "" } = useParams<{ agent: string }>();
  const { organization, userId, isAdmin } = useWorkspace();
  const { agentById, sessions, runners, complete } = useFactory();
  const [editing, setEditing] = useState(false);
  const [starting, setStarting] = useState(false);
  const agent = agentById.get(agentId);
  const org = organization.slug;
  const back = { label: "Back to agents", href: factoryPaths.agents(org) };
  const own = useMemo(
    () => sessions.filter((s) => s.agentId === agentId).slice(0, 10),
    [sessions, agentId],
  );
  // Changes when one of the agent's synchronized sessions moves or reports
  // usage, so the week's totals are read again then (never polled).
  const usageVersion = useMemo(
    () =>
      sessions
        .filter((s) => s.agentId === agentId)
        .map(
          (s) =>
            `${s.id}:${s.status}:${s.usage ? s.usage.inputTokens + s.usage.outputTokens : 0}`,
        )
        .join(),
    [sessions, agentId],
  );

  // Open on the section the address names (#connection, #wake-ups), once
  // the agent is there to draw it.
  const ready = Boolean(agent);
  useEffect(() => {
    if (!ready) return;
    const id = decodeURIComponent(window.location.hash.slice(1));
    if (id) document.getElementById(id)?.scrollIntoView({ block: "start" });
  }, [ready]);

  if (!agent)
    return (
      <div className="flex h-full min-h-0 flex-col">
        <PageHeader title="Agent" back={back} />
        {/* A just-created agent arrives through sync a moment later. */}
        {complete && !hasHandedOverSecret(agentId) ? (
          <EmptyState title="This agent does not exist">
            <Link href={back.href} className="underline">
              Back to agents
            </Link>
          </EmptyState>
        ) : (
          <LoadingState label="Loading the agent" />
        )}
      </div>
    );

  const mine = agent.ownerId === userId;
  const archived = Boolean(agent.archivedAt);
  const canStart =
    (agent.kind === "runner" || agent.kind === "hosted") &&
    !archived &&
    (mine || agent.shared);
  const canArchive = (mine || isAdmin) && agent.kind !== "intelligence";

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PageHeader
        back={back}
        icon={<AgentAvatar agent={agent} size={20} />}
        title={agent.name}
        meta={
          <span className="flex min-w-0 items-center gap-1.5">
            <span className="font-mono">@{agent.handle}</span>
            {agent.role && (
              <>
                <span aria-hidden>·</span>
                <span className="truncate">{agent.role}</span>
              </>
            )}
            <span aria-hidden>·</span>
            <span className="truncate">{agentKindLabel(agent, runners)}</span>
          </span>
        }
        actions={
          <>
            {archived && (
              <StatusChip tone="neutral" icon={<Archive />}>
                Archived
              </StatusChip>
            )}
            {canStart && (
              <Button variant="secondary" onClick={() => setStarting(true)}>
                <Play className="size-3.5" aria-hidden /> Start
              </Button>
            )}
            {mine && !archived && (
              <Button
                variant="ghost"
                aria-label={`Edit ${agent.name}`}
                className="max-sm:hidden"
                onClick={() => setEditing(true)}
              >
                <Pencil className="size-3.5" aria-hidden />
                Edit
              </Button>
            )}
            {canArchive && (
              <Button
                variant="ghost"
                aria-label={
                  archived ? `Restore ${agent.name}` : `Archive ${agent.name}`
                }
                className="max-sm:hidden"
                onClick={() => void toggleArchived(organization.id, agent)}
              >
                {archived ? (
                  <RotateCcw className="size-3.5" aria-hidden />
                ) : (
                  <Archive className="size-3.5" aria-hidden />
                )}
                {archived ? "Restore" : "Archive"}
              </Button>
            )}
            {/* On phones Edit and Archive are words in one menu, not two
                unlabelled glyphs side by side where Archive is a mis-tap
                away from Edit. */}
            {((mine && !archived) || canArchive) && (
              <Menu>
                <MenuTrigger
                  render={
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`More actions for ${agent.name}`}
                      className="sm:hidden"
                    >
                      <MoreHorizontal className="size-4" aria-hidden />
                    </Button>
                  }
                />
                <MenuContent align="end">
                  {mine && !archived && (
                    <MenuItem onSelect={() => setEditing(true)}>
                      <Pencil className="size-3.5" aria-hidden /> Edit
                    </MenuItem>
                  )}
                  {canArchive && (
                    <MenuItem
                      onSelect={() =>
                        void toggleArchived(organization.id, agent)
                      }
                    >
                      {archived ? (
                        <RotateCcw className="size-3.5" aria-hidden />
                      ) : (
                        <Archive className="size-3.5" aria-hidden />
                      )}
                      {archived ? "Restore" : "Archive"}
                    </MenuItem>
                  )}
                </MenuContent>
              </Menu>
            )}
          </>
        }
      />
      <div className="min-h-0 flex-1 overflow-y-auto">
        {/* What the agent does and did, first; who is accountable and
            what it may reach, in a rail beside it (under it on phones). */}
        <div className="mx-auto grid w-full max-w-5xl gap-6 px-4 pt-6 pb-16 sm:px-8 lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start">
          <div className="min-w-0 space-y-6">
            <HiredNextSteps agent={agent} />
            <AgentResponsibilities agent={agent} />
            {canLead(agent) && (
              <AgentCrew agent={agent} editable={mine && !archived} />
            )}
            <Panel
              title="Recent sessions"
              icon={<History />}
              count={own.length}
            >
              {own.map((session) => (
                <SessionRow key={session.id} session={session} agent={agent} />
              ))}
            </Panel>
            {agent.kind !== "intelligence" && <ClaimedWork agent={agent} />}
            {/* An external agent's connection (its token, the MCP setup) is
                its working surface, so it sits with the work. */}
            {agent.kind !== "intelligence" &&
              (mine ? (
                agent.kind === "external" ? (
                  <>
                    <AgentConnection agent={agent} />
                    <AgentWakeUps agent={agent} />
                  </>
                ) : (
                  agent.kind === "runner" && (
                    <AgentConnection agent={agent} optional />
                  )
                )
              ) : (
                agent.kind === "external" && (
                  <Panel
                    title="Connection"
                    empty={
                      <>
                        Managed by <Actor userId={agent.ownerId} size={16} />
                      </>
                    }
                  />
                )
              ))}
            {/* Steering and memory reach an agent's sessions; external
                agents and Lictory Intelligence run none here. */}
            {agent.kind !== "intelligence" && agent.kind !== "external" && (
              <AgentSteering agent={agent} />
            )}
            {(mine || isAdmin) && agent.kind !== "intelligence" && (
              <AgentMemory agent={agent} />
            )}
            {mine && agent.kind !== "intelligence" && (
              <RecentActivity agent={agent} />
            )}
          </div>
          <aside
            aria-label={`About ${agent.name}`}
            className="min-w-0 space-y-6"
          >
            <About agent={agent} usageVersion={usageVersion} />
            {agentUsesConnectors(agent.kind) && (
              <AgentConnectors agent={agent} />
            )}
          </aside>
        </div>
      </div>
      {editing && (
        <AgentDialog agent={agent} onClose={() => setEditing(false)} />
      )}
      {starting && (
        <StartSessionDialog
          agentId={agent.id}
          onClose={() => setStarting(false)}
        />
      )}
    </div>
  );
}

// Who is accountable for the agent and what it may reach.
function About({
  agent,
  usageVersion,
}: {
  agent: AgentEntity;
  usageVersion: string;
}) {
  const { directory } = useWorkspace();
  const { runners } = useFactory();
  const works = agent.kind === "runner" || agent.kind === "hosted";
  const week = useAgentUsage(works ? agent : null, usageVersion);
  const owner = directory.members.find((m) => m.id === agent.ownerId);
  const projects = agent.projectIds
    ?.map((id) => directory.projects.find((p) => p.id === id))
    .filter(Boolean);
  const facts: [string, ReactNode][] = [
    [
      "Owner",
      <Actor
        key="owner"
        userId={agent.ownerId}
        size={16}
        className="shrink-0"
      />,
    ],
    ...(agent.role ? ([["Role", agent.role]] as [string, ReactNode][]) : []),
    ["Home", homeLabel(agent, directory)],
    ["Kind", agentKindLabel(agent, runners)],
    ...(agent.model
      ? ([
          [
            "Model",
            <span key="model" className="font-mono text-xs">
              {agent.model}
            </span>,
          ],
        ] as [string, ReactNode][])
      : []),
    ...(agent.kind === "runner" && !agent.fleetAgentId
      ? ([
          ["Time limit", agent.maxWorkMinutes + " minutes"],
          ...optionFacts(agent),
        ] as [string, ReactNode][])
      : []),
    ["Access", agent.access === "read" ? "Read only" : "Read and write"],
    [
      "Projects",
      projects?.length
        ? projects.map((p) => p!.key).join(", ")
        : "Every project",
    ],
    ...(agent.kind === "runner" || agent.kind === "hosted"
      ? ([
          ...(agent.kind === "runner"
            ? [["Without asking", <WithoutAsking key="asking" agent={agent} />]]
            : []),
          [
            "Who starts",
            agent.shared
              ? "Anyone"
              : `Only ${owner?.name.split(" ")[0] ?? "its owner"}`,
          ],
        ] as [string, ReactNode][])
      : []),
    ...(week?.usage
      ? ([
          [
            `Last ${USAGE_DAYS} days`,
            <span key="usage" className="tabular-nums">
              {formatUsage(week.usage)}
              {week.reported < week.sessions &&
                ` · ${week.reported} of ${week.sessions} sessions`}
            </span>,
          ],
        ] as [string, ReactNode][])
      : []),
  ];
  return (
    <Panel title="About" icon={<Info />}>
      {agent.description && (
        <li className="px-3.5 py-3 text-[13px] leading-5">
          {agent.description}
        </li>
      )}
      <li className="px-3.5 py-3">
        <dl className="grid grid-cols-[6rem_minmax(0,1fr)] gap-x-3 gap-y-2 text-[13px]">
          {facts.map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="min-w-0 break-words">{value}</dd>
            </div>
          ))}
        </dl>
      </li>
    </Panel>
  );
}

type AgentUsage = {
  sessions: number;
  reported: number;
  usage: SessionUsage | null;
};

// What the agent's sessions of the last days consumed, read again whenever
// `version` changes; null until read, or when it could not be.
function useAgentUsage(agent: AgentEntity | null, version: string) {
  const { organization } = useWorkspace();
  // Kept with the agent it is for, so another agent's never shows.
  const [read, setRead] = useState<{
    agentId: string;
    usage: AgentUsage | null;
  } | null>(null);
  const agentId = agent?.id;
  useEffect(() => {
    if (!agentId) return;
    let live = true;
    callCapability<AgentUsage>("getAgentUsage", {
      organizationId: organization.id,
      agentId,
    }).then(
      (usage) => live && setRead({ agentId, usage }),
      () => live && setRead({ agentId, usage: null }),
    );
    return () => {
      live = false;
    };
  }, [organization.id, agentId, version]);
  return agentId && read?.agentId === agentId ? read.usage : null;
}

// The work items the agent holds now, from the same live claims the item
// page, the board and the queue draw: a claim the dispatcher took for a
// session is the agent's as much as one it took with its own token, so it
// is listed here and never contradicts the item.
function ClaimedWork({ agent }: { agent: AgentEntity }) {
  const { organization, items, projects } = useWorkspace();
  const claims = useLiveClaims();
  const held = useMemo(
    () =>
      [...claims.values()]
        .filter((c) => c.agentId === agent.id)
        .sort((a, b) => b.claimedAt.localeCompare(a.claimedAt))
        .flatMap((claim) => {
          const item = items.find((i) => i.id === claim.workItemId);
          const project = item && projects.find((p) => p.id === item.projectId);
          return item && project ? [{ claim, item, project }] : [];
        }),
    [claims, items, projects, agent.id],
  );
  return (
    <Panel title="Claimed work" icon={<Hand />} count={held.length}>
      {held.map(({ claim, item, project }) => {
        const key = identifier(project, item.number);
        return (
          <ListRow
            key={claim.id}
            href={paths.item(organization.slug, project.key, key)}
            identifier={key}
            title={item.title}
            chips={
              <ClaimBadge
                claim={claim}
                assigneeId={item.assigneeId}
                withAgent={false}
              />
            }
            time={claim.claimedAt}
          />
        );
      })}
    </Panel>
  );
}

type AgentCall = {
  id: string;
  at: string;
  capability: string;
  outcome: string;
  durationMs: number;
  tokenName: string;
  sessionId: string | null;
  // The subject it named and, when refused, what it was told.
  detail: {
    target?: { field: string; id: string };
    message?: string;
    kind?: string;
  } | null;
};

// "Scout is an agent: “Decide review” is a person's decision, made in the
// work item's specification → Reviews (Approve or Request changes). …" →
// its first sentence. A period inside parentheses or a name does not end it.
function firstSentence(text: string) {
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "(" || c === "“") depth++;
    else if ((c === ")" || c === "”") && depth > 0) depth--;
    else if (
      c === "." &&
      depth === 0 &&
      (i + 1 === text.length || text[i + 1] === " ")
    )
      return text.slice(0, i + 1);
  }
  return text;
}

const targetNouns: Record<string, string> = {
  sessionId: "session",
  pullRequestId: "pull request",
  claimId: "claim",
  reviewId: "review",
  threadId: "discussion",
  suggestionId: "suggestion",
  specificationId: "specification",
  pageId: "page",
  channelId: "channel",
  projectId: "project",
  agentId: "agent",
  runnerId: "machine",
};

// What the agent's harness does before a person is asked, as the runners
// that can run it report their configuration; said plainly when unknown.
// Approval requests only reach people for what the harness asks.
function WithoutAsking({ agent }: { agent: AgentEntity }) {
  const { runners } = useFactory();
  if (agent.fleetAgentId)
    return <span>Decided on the machine that offers it</span>;
  if (agent.runtimeMode)
    return (
      <span>
        {agent.access === "read"
          ? "Read files"
          : agent.runtimeMode === "full-access"
            ? "Edit files and run commands"
            : "Edit files, ask before commands"}
      </span>
    );
  const id = agent.harness;
  if (!id) return <span className="text-muted-foreground">Unknown</span>;
  const harness = harnessLabels[id];
  const able = runners.filter(
    (r) =>
      !r.revokedAt &&
      (!r.ownerId || r.ownerId === agent.ownerId) &&
      r.harnesses.some((h) => h.id === id),
  );
  if (!able.length)
    return (
      <span className="text-muted-foreground">
        Unknown until a machine with {harness} connects
      </span>
    );
  const said = able.map((r) => ({
    runner: r.name,
    text: withoutAsking(id, r.harnesses.find((h) => h.id === id)?.permissions),
  }));
  const distinct = new Set(said.map((s) => s.text));
  const unknown = "Unknown: not reported (older version)";
  if (distinct.size === 1) return <span>{said[0]!.text ?? unknown}</span>;
  return (
    <ul className="space-y-1">
      {said.map((s) => (
        <li key={s.runner}>
          <span className="font-medium">{s.runner}:</span> {s.text ?? unknown}
        </li>
      ))}
    </ul>
  );
}

// What the agent did with its tokens, as Lictory recorded it: each tool it
// called, what it named, when, and whether it worked, with the refusal it
// got (inputs are never recorded). Its owner's view; administrators see
// every agent's calls in the audit log.
function RecentActivity({ agent }: { agent: AgentEntity }) {
  const { organization, items, projects, memberName } = useWorkspace();
  const { byId: channelById } = useChannels();
  const { agentById, sessions } = useFactory();
  // What the call named, by its name: a work item by its key, a channel
  // as "#field-devices", a project, an agent or a session by name. An id
  // only for what this browser cannot name.
  const targetLabel = (target: { field: string; id: string } | undefined) => {
    if (!target) return null;
    if (target.field === "workItemId" || target.field === "key") {
      const item = items.find((i) => i.id === target.id);
      const project = item && projects.find((p) => p.id === item.projectId);
      return item && project
        ? identifier(project, item.number)
        : target.id.toUpperCase();
    }
    const channel =
      target.field === "channelId" ? channelById.get(target.id) : undefined;
    const name = channel
      ? channelLabel(
          channel,
          memberName,
          (id) => agentById.get(id)?.name ?? "agent",
        )
      : target.field === "projectId"
        ? projects.find((p) => p.id === target.id)?.key
        : target.field === "agentId"
          ? agentById.get(target.id)?.name
          : target.field === "sessionId"
            ? sessions.find((s) => s.id === target.id)?.title
            : undefined;
    if (name) return channel && channel.kind !== "direct" ? `#${name}` : name;
    return `${targetNouns[target.field] ?? "on"} ${target.id.slice(0, 8)}`;
  };
  const [calls, setCalls] = useState<AgentCall[] | null>(null);
  useEffect(() => {
    let live = true;
    callCapability<{ calls: AgentCall[] }>("listAgentActivity", {
      organizationId: organization.id,
      agentId: agent.id,
    }).then(
      (result) => live && setCalls(result.calls),
      () => live && setCalls([]),
    );
    return () => {
      live = false;
    };
  }, [organization.id, agent.id]);
  if (!calls) return null;
  return (
    <Panel
      // A runner agent works in sessions (their transcripts say what it
      // did); this lists only what it did in Lictory itself, so the title
      // says so and an empty list does not read as an idle agent.
      title={
        agent.kind === "runner" || agent.kind === "hosted"
          ? "Actions in Lictory"
          : "Recent activity"
      }
      icon={<Activity />}
      count={calls.length}
    >
      {calls.map((call) => (
        <ListRow
          key={call.id}
          identifier={targetLabel(call.detail?.target) ?? undefined}
          title={<span className="font-mono text-xs">{call.capability}</span>}
          meta={
            call.detail?.message ? (
              // One line per call: the refusal's first sentence says what
              // was refused and where a person does it; the rest (the rule
              // and what the agent may do instead) is for the agent, and
              // stays one hover or focus away.
              <span title={call.detail.message} className="truncate">
                {firstSentence(call.detail.message)}
              </span>
            ) : (
              `${call.sessionId ? "A session's token" : call.tokenName} · ${call.durationMs} ms`
            )
          }
          chips={
            call.outcome === "ok" ? undefined : (
              <StatusChip tone="danger">
                {call.outcome === "server" || call.outcome === "external"
                  ? "Failed"
                  : "Refused"}
                : {call.outcome.replaceAll("_", " ")}
              </StatusChip>
            )
          }
          time={call.at}
        />
      ))}
    </Panel>
  );
}
