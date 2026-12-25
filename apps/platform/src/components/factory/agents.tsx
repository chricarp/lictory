import { useId, useMemo, useState, type ReactNode } from "react";
import { useSearchParams } from "@lictory/platform/lib/navigation";
import { Archive, Check, Pencil, Play, Plus, RotateCcw } from "lucide-react";
import { Textarea } from "@ui-sdk/react/textarea";
import { callCapability } from "@lictory/core/capabilities/client";
import {
  isFleet,
  SESSION_LIMITS,
  type AgentEntity,
  type RunnerEntity,
} from "@lictory/core/factory/entities";
import {
  AgentModel,
  ToolOptions,
  useAgentModel,
  machineTools,
} from "./agent-model";
import { useShell } from "@lictory/platform/components/workspace/shell";
import { cn } from "@lictory/core/lib/utils";
import { Button } from "@lictory/ui/button";
import { Dialog } from "@lictory/ui/dialog";
import {
  DropdownSelect,
  DropdownSelectOption,
} from "@lictory/ui/dropdown-select";
import { Input, inputClass } from "@lictory/ui/input";
import { Segmented, SegmentedItem } from "@lictory/ui/segmented";
import { Switch } from "@lictory/ui/switch";
import { toast } from "@lictory/ui/toast";
import {
  useParts,
  useWorkspace,
} from "@lictory/platform/components/workspace/provider";
import { fleetAgentDetail } from "@lictory/platform/components/factory/fleet";
import { engineLabel } from "@lictory/platform/components/factory/labels";
import {
  WORKS_IN_LICTORY,
  WorkplaceChoice,
  type Workplace,
} from "@lictory/platform/components/factory/agent-workplace";
import { AgentsPage } from "@lictory/platform/components/factory/parts";
import { agentActivity } from "@lictory/platform/components/factory/overview-blocks";
import { ComingUp } from "@lictory/platform/components/factory/agent-responsibilities";
import { AgentStateChip } from "@lictory/platform/components/factory/agent-directory";
import { factoryPaths } from "@lictory/platform/components/factory/paths";
import { absoluteTime, relativeTime } from "@lictory/core/lib/work-items";
import { Tooltip } from "@lictory/ui/tooltip";
import { Panel } from "@lictory/platform/components/shell/panel";
import { ListRow } from "@lictory/platform/components/shell/list-row";
import {
  Actor,
  AgentAvatar,
} from "@lictory/platform/components/identity/actor";
import { StartSessionDialog } from "@lictory/platform/components/factory/start-session";
import { useFactory } from "@lictory/platform/components/factory/store";
import { handOverSecret } from "@lictory/platform/components/factory/agent-connection";
import { useRouter } from "@lictory/platform/lib/navigation";
import {
  HomeSelect,
  homeLabel,
} from "@lictory/platform/components/factory/agent-profile";
import {
  draftMissing,
  draftsFor,
  draftsToInput,
  HireResponsibilities,
  HireFirstAgent,
  RolePicker,
  useFreeHandle,
  type ResponsibilityDraft,
} from "@lictory/platform/components/factory/agent-hire";
import { roleTemplate, type RoleTemplate } from "@lictory/core/factory/roles";

// Agents: named members with an accountable owner and a scope. Anyone can
// create agents they own; the owner changes them; the owner or an
// administrator archives them.
export function FactoryAgents() {
  const { organization, userId, isAdmin } = useWorkspace();
  const { agents } = useFactory();
  const router = useRouter();
  // `?new=1` (the command palette's "New agent") opens the form.
  const search = useSearchParams();
  const [editing, setEditing] = useState<AgentEntity | "new" | null>(() =>
    search.get("new") === "1" ? "new" : null,
  );
  // `&role=<template>` arrives with a role already picked.
  const [startRole, setStartRole] = useState(search.get("role"));
  const [starting, setStarting] = useState<AgentEntity | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const active = agents.filter((a) => !a.archivedAt);
  const archived = agents.filter((a) => a.archivedAt);
  const mine = active.filter((a) => a.ownerId === userId);
  const others = active.filter((a) => a.ownerId !== userId);
  const row = (agent: AgentEntity) => (
    <AgentRow
      key={agent.id}
      agent={agent}
      mine={agent.ownerId === userId}
      canArchive={agent.ownerId === userId || isAdmin}
      canStart={
        (agent.kind === "runner" || agent.kind === "hosted") &&
        !agent.archivedAt &&
        (agent.ownerId === userId || agent.shared)
      }
      onEdit={() => setEditing(agent)}
      onStart={() => setStarting(agent)}
    />
  );
  const create = (
    <Button onClick={() => setEditing("new")}>
      <Plus className="size-3.5" aria-hidden />
      New agent
    </Button>
  );
  return (
    <AgentsPage
      meta={
        agents.length > 0 && (
          <span>
            {active.length} {active.length === 1 ? "agent" : "agents"}
            {mine.length > 0 && ` · ${mine.length} yours`}
          </span>
        )
      }
      actions={create}
    >
      {!agents.length ? (
        <HireFirstAgent
          onPick={(template) => {
            setStartRole(template?.id ?? "scratch");
            setEditing("new");
          }}
        />
      ) : (
        <>
          <Panel title="Yours" count={mine.length}>
            {mine.map(row)}
          </Panel>
          <Panel title="Others" count={others.length}>
            {others.map(row)}
          </Panel>
          {archived.length > 0 && (
            <Panel
              title="Archived"
              count={archived.length}
              actions={
                <Button
                  size="sm"
                  variant="ghost"
                  aria-expanded={showArchived}
                  onClick={() => setShowArchived((v) => !v)}
                >
                  {showArchived ? "Hide" : "Show"}
                </Button>
              }
              empty={showArchived ? undefined : `${archived.length} archived.`}
            >
              {showArchived && archived.map(row)}
            </Panel>
          )}
          <ComingUp />
        </>
      )}
      {editing && (
        <AgentDialog
          agent={editing === "new" ? null : editing}
          role={editing === "new" ? startRole : null}
          onClose={(created) => {
            setEditing(null);
            setStartRole(null);
            if (!created && search.get("new") === "1")
              router.replace(factoryPaths.agents(organization.slug));
          }}
        />
      )}
      {starting && (
        <StartSessionDialog
          agentId={starting.id}
          onClose={() => setStarting(null)}
        />
      )}
    </AgentsPage>
  );
}

// 32px icon buttons, each named and with a tooltip.
export function IconAction({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <Tooltip label={label}>
      <Button
        size="icon"
        variant="ghost"
        aria-label={label}
        onClick={onClick}
        className="size-8"
      >
        {children}
      </Button>
    </Tooltip>
  );
}

// Archives an agent, or restores an archived one.
export async function toggleArchived(
  organizationId: string,
  agent: AgentEntity,
) {
  try {
    await callCapability("setAgentArchived", {
      organizationId,
      agentId: agent.id,
      archived: !agent.archivedAt,
    });
  } catch (error) {
    toast({
      type: "error",
      title: "The agent was not changed",
      description: (error as Error).message,
    });
  }
}

// What kind of agent, in a word or two.
export function agentKindLabel(
  agent: AgentEntity,
  runners: readonly RunnerEntity[],
) {
  return agent.kind === "runner"
    ? `On a machine · ${engineLabel(agent, runners)}`
    : agent.kind === "hosted"
      ? WORKS_IN_LICTORY
      : agent.kind === "intelligence"
        ? "Lictory Intelligence"
        : "Own client (MCP)";
}

function AgentRow({
  agent,
  mine,
  canArchive,
  canStart,
  onEdit,
  onStart,
}: {
  agent: AgentEntity;
  mine: boolean;
  canArchive: boolean;
  canStart: boolean;
  onEdit: () => void;
  onStart: () => void;
}) {
  const { organization, directory } = useWorkspace();
  const { sessions, runners } = useFactory();
  const activity = useMemo(
    () => agentActivity(agent.id, sessions),
    [agent.id, sessions],
  );
  const projects = agent.projectIds
    ?.map((id) => directory.projects.find((p) => p.id === id)?.key)
    .filter(Boolean);
  const archive = () => toggleArchived(organization.id, agent);
  const status = <AgentStateChip agent={agent} />;
  const lastActive = activity.lastActive;
  const actions = (
    <>
      {canStart && (
        <Button size="md" variant="secondary" onClick={onStart}>
          <Play className="size-3.5" aria-hidden /> Start
        </Button>
      )}
      {mine && !agent.archivedAt && (
        <IconAction label={`Edit ${agent.name}`} onClick={onEdit}>
          <Pencil className="size-3.5" aria-hidden />
        </IconAction>
      )}
      {canArchive && (
        <IconAction
          label={
            agent.archivedAt ? `Restore ${agent.name}` : `Archive ${agent.name}`
          }
          onClick={() => void archive()}
        >
          {agent.archivedAt ? (
            <RotateCcw className="size-3.5" aria-hidden />
          ) : (
            <Archive className="size-3.5" aria-hidden />
          )}
        </IconAction>
      )}
    </>
  );
  return (
    <ListRow
      // The agent's page: what it is doing, its sessions and, for its
      // owner, its connection and wake-ups.
      href={factoryPaths.agent(organization.slug, agent.id)}
      leading={<AgentAvatar agent={agent} size={24} />}
      title={
        <>
          <span className="font-medium">{agent.name}</span>
          <span className="ml-1.5 font-mono text-xs text-muted-foreground">
            @{agent.handle}
          </span>
        </>
      }
      meta={
        <>
          <Actor
            userId={agent.ownerId}
            size={16}
            label="first"
            className="shrink-0"
          />
          {agent.role && <span className="shrink-0">{agent.role}</span>}
          <span className="flex min-w-0 items-center gap-1">
            <span className="shrink-0">{agentKindLabel(agent, runners)}</span>
            {agent.model && (
              <span className="truncate font-mono">{agent.model}</span>
            )}
          </span>
          <span className="shrink-0">
            {agent.access === "read" ? "Read only" : "Read and write"}
          </span>
          <span className="truncate">
            {projects?.length ? projects.join(", ") : "Every project"}
            {agent.homeProjectId && ` · Home ${homeLabel(agent, directory)}`}
            {agent.shared && " · Shared"}
          </span>
        </>
      }
      // The row's actions (on hover or focus), then one fixed column for
      // the state and the last activity, so every row's state lines up. On
      // phones the actions stay on the agent's page, so the name keeps the
      // row's width.
      chips={
        <>
          {/* Phones keep the agent's name: its actions are on its page. */}
          <span className="relative z-10 flex items-center gap-1 opacity-0 transition-opacity duration-100 group-focus-within/row:opacity-100 group-hover/row:opacity-100 motion-reduce:transition-none max-sm:hidden touch:opacity-100">
            {actions}
          </span>
          <span className="flex items-center justify-end gap-3 sm:w-60">
            {status}
            <span className="w-24 text-right text-xs text-muted-foreground tabular-nums max-sm:hidden">
              {lastActive && (
                <time dateTime={lastActive} title={absoluteTime(lastActive)}>
                  Active {relativeTime(lastActive)}
                </time>
              )}
            </span>
          </span>
        </>
      }
    />
  );
}

const handleOf = (name: string) =>
  name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^[^a-z]+/, "")
    .replace(/_+$/, "")
    .slice(0, 30);

// Creates or edits an agent. A new agent starts from a role (or a blank
// form) and opens on its page; a new external agent gets its first token
// at once, shown there once with the setup.
export function AgentDialog({
  agent,
  role: startRole,
  onClose,
}: {
  agent: AgentEntity | null;
  // A role picked before the dialog opened (the first agent):
  // a template id, or "scratch" for a blank form.
  role?: string | null;
  onClose: (submitted?: boolean) => void;
}) {
  const { organization, directory, userId } = useWorkspace();
  const parts = useParts();
  const search = useSearchParams();
  const { openNewTask } = useShell();
  const blank: Workplace =
    parts.work && directory.ai.connected ? "hosted" : "runner";
  const { runners } = useFactory();
  const router = useRouter();
  const machines = runners.filter((r) => !r.hosted && !r.revokedAt);
  const freeHandle = useFreeHandle();
  // The role the form starts from, copied once like a pick in the dialog.
  const [seed] = useState(() => {
    if (agent || !startRole) return undefined;
    const chosen = startRole === "scratch" ? null : roleTemplate(startRole);
    return chosen === undefined ? undefined : chosen;
  });
  // A new agent works in Lictory, the choice that needs no setup, unless
  // the person picks otherwise or only the Factory is used here.
  const [kind, setKind] = useState<Workplace>(
    agent?.kind === "external" || agent?.kind === "hosted"
      ? agent.kind
      : agent
        ? "runner"
        : (seed?.workplace ?? blank),
  );
  const [name, setName] = useState(agent?.name ?? seed?.name ?? "");
  const [handle, setHandle] = useState(
    agent?.handle ?? (seed ? freeHandle(seed.handle) : ""),
  );
  const [handleEdited, setHandleEdited] = useState(Boolean(agent));
  const [avatar, setAvatar] = useState(agent?.avatar ?? seed?.avatar ?? "");
  const [description, setDescription] = useState(
    agent?.description ?? seed?.description ?? "",
  );
  const [role, setRole] = useState(agent?.role ?? seed?.title ?? "");
  const [home, setHome] = useState({
    projectId: agent?.homeProjectId ?? null,
    teamId: agent?.homeTeamId ?? null,
  });
  const own = machines.filter(
    (m) => !m.ownerId || m.ownerId === (agent?.ownerId ?? userId),
  );
  // The agents fleets offer this agent's owner.
  const offered = own.flatMap((m) =>
    (m.fleet?.agents ?? []).map((a) => ({ ...a, runner: m.name })),
  );
  const profile = useAgentModel(agent, kind === "runner" && parts.factory, own);
  const only = own.every((m) => m.fleet) ? offered[0] : undefined;
  const [picked, setEngine] = useState<string | null>(
    agent?.fleetAgentId ? "fleet:" + agent.fleetAgentId : agent ? "" : null,
  );
  const engine = (picked ?? (only ? "fleet:" + only.id : "")) || profile.engine;
  const fleetAgentId = engine.startsWith("fleet:") ? engine.slice(6) : null;
  const [model, setModel] = useState(
    agent?.kind === "hosted" ? (agent.model ?? "") : "",
  );
  const [instructions, setInstructions] = useState(
    agent?.instructions ?? seed?.steering ?? "",
  );
  const [access, setAccess] = useState<"read" | "write">(
    agent?.access ?? seed?.access ?? "write",
  );
  const [projectIds, setProjectIds] = useState<string[]>(
    agent?.projectIds ?? [],
  );
  const [shared, setShared] = useState(agent?.shared ?? false);
  const [defaultRunnerId, setDefaultRunnerId] = useState(
    agent?.defaultRunnerId ?? "",
  );
  const [maxWorkMinutes, setMaxWorkMinutes] = useState(
    String(agent?.maxWorkMinutes ?? 120),
  );
  const [maxConcurrentSessions, setMaxConcurrentSessions] = useState(
    String(agent?.maxConcurrentSessions ?? 3),
  );
  const [error, setError] = useState<string | null>(null);
  // A new agent starts on the roles; editing goes straight to the form.
  const [step, setStep] = useState<"role" | "form">(
    agent || seed !== undefined ? "form" : "role",
  );
  const [template, setTemplate] = useState<RoleTemplate | null>(seed ?? null);
  const [drafts, setDrafts] = useState<ResponsibilityDraft[]>(() =>
    seed ? draftsFor(seed) : [],
  );
  // Copies the role into the form once; picking "Start from scratch" clears
  // any earlier role pick back to the blank hosted defaults.
  const pick = (chosen: RoleTemplate | null) => {
    setTemplate(chosen);
    setStep("form");
    setError(null);
    setKind(chosen?.workplace ?? blank);
    setName(chosen?.name ?? "");
    setHandle(chosen ? freeHandle(chosen.handle) : "");
    setHandleEdited(false);
    setAvatar(chosen?.avatar ?? "");
    setDescription(chosen?.description ?? "");
    setRole(chosen?.title ?? "");
    setAccess(chosen?.access ?? "write");
    setInstructions(chosen?.steering ?? "");
    setDrafts(chosen ? draftsFor(chosen) : []);
  };
  const [pending, setPending] = useState(false);
  const [agentId] = useState(() => crypto.randomUUID());
  const ids = {
    name: useId(),
    handle: useId(),
    avatar: useId(),
    description: useId(),
    role: useId(),
    home: useId(),
    harness: useId(),
    model: useId(),
    instructions: useId(),
    runner: useId(),
    workLimit: useId(),
    concurrent: useId(),
    shared: useId(),
  };
  const fleetAgent = offered.find((a) => a.id === fleetAgentId);
  const projects = directory.projects.filter((p) => !p.archivedAt);
  const fields = {
    name,
    handle,
    avatar: avatar.trim() || null,
    description,
    role,
    homeProjectId: home.projectId,
    homeTeamId: home.teamId,
    access,
    projectIds: projectIds.length ? projectIds : null,
    shared:
      kind === "runner" && !fleetAgentId && profile.connection?.owner
        ? false
        : shared,
    ...(kind === "runner"
      ? fleetAgentId
        ? { fleetAgentId }
        : {
            harness: profile.engine,
            fleetAgentId: null,
            ...profile.fields,
            maxWorkMinutes: Number(maxWorkMinutes),
            defaultRunnerId: defaultRunnerId || null,
          }
      : kind === "hosted"
        ? { model: model.trim() || null }
        : {}),
  };
  const missingModel = kind === "runner" && !fleetAgentId && !profile.valid;
  const submit = async () => {
    if (pending || missingModel) return;
    setPending(true);
    setError(null);
    try {
      if (agent)
        await callCapability("updateAgent", {
          organizationId: organization.id,
          agentId: agent.id,
          ...(kind !== agent.kind && kind !== "external" ? { kind } : {}),
          ...fields,
          ...(kind === "runner" && !fleetAgentId
            ? {
                maxConcurrentSessions: Number(maxConcurrentSessions),
              }
            : {}),
        });
      else {
        await callCapability("createAgent", {
          organizationId: organization.id,
          agentId,
          kind,
          ...fields,
          // Its first steering; later changes are versioned on its page.
          ...(kind !== "external" && instructions.trim()
            ? { instructions }
            : {}),
          ...(template ? { roleTemplate: template.id } : {}),
          // External agents run no sessions, so they hold no
          // responsibilities.
          ...(kind !== "external" && drafts.length
            ? { responsibilities: draftsToInput(drafts, home.projectId) }
            : {}),
        });
        if (kind === "external") {
          try {
            const token = await callCapability<{ secret: string }>(
              "createAgentToken",
              { organizationId: organization.id, agentId, expiresInDays: 90 },
            );
            handOverSecret(agentId, token.secret);
          } catch (e) {
            toast({
              type: "error",
              title: "The agent has no token yet",
              description: `${(e as Error).message} Create one in its Connection section.`,
            });
          }
          router.push(
            factoryPaths.agent(organization.slug, agentId, "connection"),
          );
        } else if (search.get("firstTask") === "1" && kind === "runner") {
          router.replace(factoryPaths.agents(organization.slug));
          openNewTask();
        } else
          router.push(
            `${factoryPaths.agent(organization.slug, agentId)}${template?.needs.length ? `?hired=${template.id}` : ""}`,
          );
      }
      onClose(true);
    } catch (e) {
      setError((e as Error).message);
      setPending(false);
    }
  };
  const label = "text-[13px] font-medium";
  const homeProject = home.projectId
    ? directory.projects.find((p) => p.id === home.projectId)
    : undefined;
  const ticked = kind !== "external" ? drafts : [];
  if (step === "role")
    return (
      <Dialog
        title="New agent"
        onClose={() => onClose()}
        width="max-w-xl"
        footer={
          <Button variant="ghost" onClick={() => onClose()}>
            Cancel
          </Button>
        }
      >
        <RolePicker onPick={pick} />
      </Dialog>
    );
  return (
    <>
      <Dialog
        title={
          agent
            ? `Edit ${agent.name}`
            : template
              ? `New agent · ${template.title}`
              : "New agent"
        }
        onClose={() => onClose()}
        onSubmit={() => void submit()}
        width="max-w-xl"
        footer={
          <>
            {!agent && (
              <Button
                variant="ghost"
                className="mr-auto"
                onClick={() => setStep("role")}
              >
                All roles
              </Button>
            )}
            <Button variant="ghost" onClick={() => onClose()}>
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={
                pending ||
                missingModel ||
                !name.trim() ||
                !handle.trim() ||
                ticked.some(draftMissing)
              }
            >
              {pending ? "Saving…" : agent ? "Save" : "Create agent"}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          {search.get("firstTask") !== "1" &&
            (!agent || kind !== "external") && (
              <WorkplaceChoice
                value={kind}
                onValueChange={setKind}
                external={!agent}
                hosted={
                  (parts.work && directory.ai.connected) ||
                  agent?.kind === "hosted"
                }
              />
            )}
          <div className="grid grid-cols-[4rem_1fr] gap-3">
            <div className="space-y-1.5">
              <label htmlFor={ids.avatar} className={label}>
                Icon
              </label>
              <Input
                id={ids.avatar}
                value={avatar}
                maxLength={4}
                placeholder="🤖"
                onChange={(e) => setAvatar(e.target.value)}
                className="text-center"
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor={ids.name} className={label}>
                Name
              </label>
              <Input
                id={ids.name}
                data-autofocus
                value={name}
                maxLength={60}
                placeholder="e.g. Forge"
                onChange={(e) => {
                  setName(e.target.value);
                  if (!handleEdited) setHandle(handleOf(e.target.value));
                }}
              />
            </div>
          </div>
          {kind !== "external" && (
            <>
              <div className="grid gap-3 sm:grid-cols-2">
                {kind === "runner" && (
                  <div
                    className={cn(
                      "space-y-1.5",
                      fleetAgentId && "sm:col-span-2",
                    )}
                  >
                    <label htmlFor={ids.harness} className={label}>
                      {offered.length || fleetAgentId ? "Runs" : "Coding tool"}
                    </label>
                    <DropdownSelect
                      id={ids.harness}
                      value={engine}
                      onValueChange={(v) => {
                        setEngine(v.startsWith("fleet:") ? v : "");
                        profile.pickTool(v);
                      }}
                      size="lg"
                      className="w-full"
                    >
                      {offered.map((a) => (
                        <DropdownSelectOption
                          key={a.id}
                          value={`fleet:${a.id}`}
                          label={`${a.name} on ${a.runner}`}
                        >
                          <span className="truncate">{a.name}</span>
                          <span className="ml-auto pl-3 text-xs text-muted-foreground">
                            {a.runner}
                          </span>
                        </DropdownSelectOption>
                      ))}
                      {fleetAgentId && !fleetAgent && (
                        <DropdownSelectOption value={engine} disabled>
                          On no connected machine
                        </DropdownSelectOption>
                      )}
                      {machineTools.map(({ value, label }) => (
                        <DropdownSelectOption key={value} value={value}>
                          {label}
                        </DropdownSelectOption>
                      ))}
                    </DropdownSelect>
                    {fleetAgent && (
                      <p className="text-xs text-muted-foreground">
                        {fleetAgentDetail(fleetAgent)}. Set in{" "}
                        {fleetAgent.runner}.
                      </p>
                    )}
                  </div>
                )}
                {kind === "runner" && !fleetAgentId && (
                  <AgentModel profile={profile} />
                )}
                {kind === "hosted" && (
                  <div className="space-y-1.5">
                    <label htmlFor={ids.model} className={label}>
                      Model{" "}
                      <span className="font-normal text-muted-foreground">
                        (optional)
                      </span>
                    </label>
                    <Input
                      id={ids.model}
                      value={model}
                      maxLength={120}
                      placeholder="Organization default"
                      onChange={(e) => setModel(e.target.value)}
                    />
                  </div>
                )}
              </div>
              {kind === "runner" && !fleetAgentId && (
                <details
                  open={!!agent || !!offered.length}
                  className="space-y-3"
                >
                  <summary className="cursor-pointer rounded-sm text-[13px] font-medium focus-ring outline-none">
                    Tool options and limits
                  </summary>
                  <ToolOptions profile={profile} />
                  <div className="space-y-1.5">
                    <label htmlFor={ids.runner} className={label}>
                      Machine
                    </label>
                    <DropdownSelect
                      id={ids.runner}
                      value={defaultRunnerId}
                      onValueChange={setDefaultRunnerId}
                      size="lg"
                      className="w-full"
                      placeholder="Any that can run it"
                    >
                      <DropdownSelectOption value="">
                        Any that can run it
                      </DropdownSelectOption>
                      {own
                        .filter((runner) => !isFleet(runner))
                        .map((runner) => (
                          <DropdownSelectOption
                            key={runner.id}
                            value={runner.id}
                          >
                            {runner.name}
                            {runner.personal ? " (personal)" : ""}
                          </DropdownSelectOption>
                        ))}
                    </DropdownSelect>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <label htmlFor={ids.workLimit} className={label}>
                        Time limit{" "}
                        <span className="font-normal text-muted-foreground">
                          (minutes)
                        </span>
                      </label>
                      <Input
                        id={ids.workLimit}
                        type="number"
                        inputMode="numeric"
                        required
                        min={SESSION_LIMITS.workMinutes.min}
                        max={SESSION_LIMITS.workMinutes.max}
                        step={1}
                        value={maxWorkMinutes}
                        onChange={(e) => setMaxWorkMinutes(e.target.value)}
                      />
                    </div>
                    {agent && (
                      <div className="space-y-1.5">
                        <label htmlFor={ids.concurrent} className={label}>
                          Sessions at once
                        </label>
                        <Input
                          id={ids.concurrent}
                          type="number"
                          inputMode="numeric"
                          required
                          min={SESSION_LIMITS.concurrent.min}
                          max={SESSION_LIMITS.concurrent.max}
                          step={1}
                          value={maxConcurrentSessions}
                          onChange={(e) =>
                            setMaxConcurrentSessions(e.target.value)
                          }
                        />
                      </div>
                    )}
                  </div>
                </details>
              )}
            </>
          )}
          <details
            open={!!agent || kind !== "runner" || !template}
            className="space-y-3"
          >
            <summary className="cursor-pointer rounded-sm text-[13px] font-medium focus-ring outline-none">
              Profile and instructions
            </summary>
            <div className="space-y-1.5">
              <label htmlFor={ids.handle} className={label}>
                Handle
              </label>
              <div className="relative">
                <span className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-muted-foreground">
                  @
                </span>
                <Input
                  id={ids.handle}
                  value={handle}
                  maxLength={30}
                  className="pl-7 font-mono"
                  onChange={(e) => {
                    setHandleEdited(true);
                    setHandle(e.target.value.toLowerCase());
                  }}
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <label htmlFor={ids.description} className={label}>
                What it is for{" "}
                <span className="font-normal text-muted-foreground">
                  (optional)
                </span>
              </label>
              <Input
                id={ids.description}
                value={description}
                maxLength={500}
                placeholder="e.g. Fixes payment issues"
                onChange={(e) => setDescription(e.target.value)}
              />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label htmlFor={ids.role} className={label}>
                  Role{" "}
                  <span className="font-normal text-muted-foreground">
                    (optional)
                  </span>
                </label>
                <Input
                  id={ids.role}
                  value={role}
                  maxLength={60}
                  placeholder="e.g. Developer"
                  onChange={(e) => setRole(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <label htmlFor={ids.home} className={label}>
                  Home
                </label>
                <HomeSelect
                  id={ids.home}
                  projectIds={projectIds}
                  value={home}
                  onChange={setHome}
                />
              </div>
            </div>
            {kind !== "external" && (
              <>
                {/* Steering changes later are versioned on the agent's page. */}
                {!agent && (
                  <div className="space-y-1.5">
                    <label htmlFor={ids.instructions} className={label}>
                      Steering{" "}
                      <span className="font-normal text-muted-foreground">
                        (optional)
                      </span>
                    </label>
                    <Textarea
                      id={ids.instructions}
                      value={instructions}
                      rows={template ? 7 : 3}
                      maxLength={8000}
                      placeholder={
                        kind === "hosted"
                          ? "e.g. Write acceptance criteria as Given/When/Then. Ask before changing scope."
                          : "e.g. Run the tests before you commit. Keep pull requests small."
                      }
                      onChange={(e) => setInstructions(e.target.value)}
                      className={cn(
                        inputClass,
                        "h-auto resize-y py-2 text-[14px] leading-6",
                      )}
                    />
                  </div>
                )}
              </>
            )}
          </details>
          {!agent && kind !== "external" && (
            <HireResponsibilities
              drafts={drafts}
              onChange={setDrafts}
              projectName={homeProject?.key ?? null}
            />
          )}
          <fieldset className="space-y-2">
            <legend className={label}>Scope</legend>
            <Segmented
              value={access}
              onValueChange={(v) => setAccess(v)}
              aria-label="Access"
            >
              <SegmentedItem value="write">Read and write</SegmentedItem>
              <SegmentedItem value="read">Read only</SegmentedItem>
            </Segmented>
            <div
              className="flex flex-wrap gap-1.5"
              role="group"
              aria-label="Projects"
            >
              <ProjectToggle
                label="Every project"
                pressed={!projectIds.length}
                onToggle={() => setProjectIds([])}
              />
              {projects.map((project) => (
                <ProjectToggle
                  key={project.id}
                  label={project.key}
                  title={project.name}
                  pressed={projectIds.includes(project.id)}
                  onToggle={() => {
                    const next = projectIds.includes(project.id)
                      ? projectIds.filter((id) => id !== project.id)
                      : [...projectIds, project.id];
                    setProjectIds(next);
                    // The home stays inside the scope.
                    if (
                      next.length &&
                      home.projectId &&
                      !next.includes(home.projectId)
                    )
                      setHome({ projectId: null, teamId: null });
                  }}
                />
              ))}
            </div>
          </fieldset>
          {kind === "runner" && !fleetAgentId && profile.connection?.owner ? (
            <p className="text-xs text-muted-foreground">
              Only you can start tasks with your personal connection.
            </p>
          ) : (
            <label htmlFor={ids.shared} className="flex items-start gap-3">
              <Switch
                id={ids.shared}
                checked={shared}
                onCheckedChange={setShared}
                className="mt-0.5"
              />
              <span className="text-[13px]">
                <span className="font-medium">
                  Others may start sessions with it
                </span>
                <span className="block text-xs text-muted-foreground">
                  It still acts as you
                </span>
              </span>
            </label>
          )}
          {error && (
            <p role="alert" className="text-[13px] text-destructive">
              {error}
            </p>
          )}
        </div>
      </Dialog>
      {profile.dialog}
    </>
  );
}

function ProjectToggle({
  label,
  title,
  pressed,
  onToggle,
}: {
  label: string;
  title?: string;
  pressed: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      title={title}
      aria-pressed={pressed}
      onClick={onToggle}
      // Chosen looks like the chosen segment of the access control above
      // (a raised chip with the control edge), plus a check: one "selected"
      // in the dialog.
      className={cn(
        "inline-flex h-7 items-center gap-1 rounded-lg px-2.5 text-xs font-medium focus-ring outline-none",
        pressed
          ? "bg-card text-foreground inset-ring inset-ring-input"
          : "text-muted-foreground inset-ring inset-ring-border hover:bg-muted hover:text-foreground",
      )}
    >
      {pressed && <Check aria-hidden className="size-3" />}
      {label}
    </button>
  );
}
