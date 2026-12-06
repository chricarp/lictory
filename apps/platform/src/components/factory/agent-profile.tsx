import { useCallback, useEffect, useId, useState } from "react";
import { Brain, Compass, History, Pencil, Plus, RotateCcw } from "lucide-react";
import { Textarea } from "@ui-sdk/react/textarea";
import { callCapability } from "@lictory/core/capabilities/client";
import type {
  AgentEntity,
  MemoryNote,
  SteeringVersion,
} from "@lictory/core/factory/entities";
import type { Directory } from "@lictory/core/contracts/protocol";
import { cn } from "@lictory/core/lib/utils";
import { absoluteTime, relativeTime } from "@lictory/core/lib/work-items";
import { Button } from "@lictory/ui/button";
import {
  DropdownSelect,
  DropdownSelectOption,
} from "@lictory/ui/dropdown-select";
import { inputClass } from "@lictory/ui/input";
import { StatusChip } from "@lictory/ui/status-chip";
import { toast } from "@lictory/ui/toast";
import { Link } from "@lictory/platform/lib/navigation";
import { Panel } from "@lictory/platform/components/shell/panel";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import { factoryPaths } from "@lictory/platform/components/factory/paths";
import { useFactory } from "@lictory/platform/components/factory/store";
import {
  Actor,
  AgentAvatar,
} from "@lictory/platform/components/identity/actor";
import { SettingsSubheading } from "@lictory/platform/components/workspace/settings-section";

// An agent's profile beyond what it is (docs/internals/agents-at-work.md):
// its home, its versioned steering and its private memory, as sections of
// the agent's page.

// "Payments · Checkout", "Payments" or "Organization".
export function homeLabel(
  agent: Pick<AgentEntity, "homeProjectId" | "homeTeamId">,
  directory: Pick<Directory, "projects" | "teams">,
) {
  const project = agent.homeProjectId
    ? directory.projects.find((p) => p.id === agent.homeProjectId)
    : undefined;
  const team = agent.homeTeamId
    ? directory.teams.find((t) => t.id === agent.homeTeamId)
    : undefined;
  if (team) return `${project?.name ?? "Project"} · ${team.name}`;
  if (project) return project.name;
  return "Organization";
}

// The home picker of the agent form: the organization, or a project or a
// team inside the agent's projects (all projects when it has no list).
export function HomeSelect({
  id,
  projectIds,
  value,
  onChange,
}: {
  id: string;
  projectIds: readonly string[];
  value: { projectId: string | null; teamId: string | null };
  onChange: (home: { projectId: string | null; teamId: string | null }) => void;
}) {
  const { directory } = useWorkspace();
  const projects = directory.projects.filter(
    (p) => !p.archivedAt && (!projectIds.length || projectIds.includes(p.id)),
  );
  const current = value.teamId
    ? `t:${value.teamId}`
    : value.projectId
      ? `p:${value.projectId}`
      : "org";
  return (
    <DropdownSelect
      id={id}
      value={current}
      size="lg"
      className="w-full"
      onValueChange={(v) => {
        if (v.startsWith("t:")) {
          const team = directory.teams.find((t) => t.id === v.slice(2));
          onChange({ projectId: team?.projectId ?? null, teamId: v.slice(2) });
        } else if (v.startsWith("p:"))
          onChange({ projectId: v.slice(2), teamId: null });
        else onChange({ projectId: null, teamId: null });
      }}
    >
      <DropdownSelectOption value="org">Organization</DropdownSelectOption>
      {projects.flatMap((project) => [
        <DropdownSelectOption key={project.id} value={`p:${project.id}`}>
          {project.name}
        </DropdownSelectOption>,
        ...directory.teams
          .filter((t) => t.projectId === project.id && !t.archivedAt)
          .map((team) => (
            <DropdownSelectOption key={team.id} value={`t:${team.id}`}>
              {project.name} · {team.name}
            </DropdownSelectOption>
          )),
      ])}
    </DropdownSelect>
  );
}

function When({ at }: { at: string }) {
  return (
    <time dateTime={at} title={absoluteTime(at)}>
      {relativeTime(at)}
    </time>
  );
}

// The steering its owner gives it with every session, versioned: every
// change adds a version and sessions record the version they received.
// Members read it; only the owner changes it.
export function AgentSteering({ agent }: { agent: AgentEntity }) {
  const { organization, userId, memberName } = useWorkspace();
  const mine = agent.ownerId === userId && !agent.archivedAt;
  const [versions, setVersions] = useState<SteeringVersion[] | null>(null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(agent.instructions);
  const [showHistory, setShowHistory] = useState(false);
  const [viewing, setViewing] = useState<number | null>(null);
  const [pending, setPending] = useState(false);
  const fieldId = useId();
  const load = useCallback(
    () =>
      callCapability<{ versions: SteeringVersion[] }>("listAgentSteering", {
        organizationId: organization.id,
        agentId: agent.id,
      }).then(
        (result) => setVersions(result.versions),
        () => setVersions([]),
      ),
    [organization.id, agent.id],
  );
  // Reload when the version changes (here or in another tab).
  useEffect(() => {
    void load();
  }, [load, agent.steeringVersion]);
  const save = async (input: { text?: string; restoreVersion?: number }) => {
    setPending(true);
    try {
      await callCapability("setAgentSteering", {
        organizationId: organization.id,
        agentId: agent.id,
        ...input,
      });
      setEditing(false);
      setViewing(null);
      await load();
    } catch (error) {
      toast({
        type: "error",
        title: "The steering was not changed",
        description: (error as Error).message,
      });
    } finally {
      setPending(false);
    }
  };
  const current = versions?.find((v) => v.version === agent.steeringVersion);
  return (
    <Panel
      title="Steering"
      icon={<Compass />}
      actions={
        <span className="flex items-center gap-1">
          {versions && versions.length > 0 && (
            <Button
              size="sm"
              variant="ghost"
              aria-expanded={showHistory}
              onClick={() => setShowHistory((v) => !v)}
            >
              <History className="size-3.5" aria-hidden />
              History
            </Button>
          )}
          {mine && !editing && (
            <Button
              size="sm"
              variant="ghost"
              aria-label={`Edit ${agent.name}'s steering`}
              onClick={() => {
                setDraft(agent.instructions);
                setEditing(true);
              }}
            >
              <Pencil className="size-3.5" aria-hidden />
              Edit
            </Button>
          )}
        </span>
      }
    >
      <li className="space-y-2 px-3.5 py-3">
        {editing ? (
          <form
            className="space-y-2"
            onSubmit={(e) => {
              e.preventDefault();
              void save({ text: draft });
            }}
          >
            <label htmlFor={fieldId} className="sr-only">
              Steering
            </label>
            <Textarea
              id={fieldId}
              data-autofocus
              value={draft}
              rows={5}
              maxLength={8000}
              placeholder="e.g. Run the tests before you commit. Keep pull requests small."
              onChange={(e) => setDraft(e.target.value)}
              className={cn(
                inputClass,
                "h-auto resize-y py-2 text-[14px] leading-6",
              )}
            />
            <div className="flex items-center justify-end gap-2">
              <Button
                type="button"
                variant="ghost"
                onClick={() => setEditing(false)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={pending || draft.trim() === agent.instructions}
              >
                {pending ? "Saving…" : "Save as new version"}
              </Button>
            </div>
          </form>
        ) : agent.instructions ? (
          <p className="text-[13px] leading-6 whitespace-pre-wrap">
            {agent.instructions}
          </p>
        ) : (
          <p className="text-[13px] text-muted-foreground">
            {mine
              ? "No steering yet. Tell it how to work, what to prefer and what to avoid."
              : "No steering."}
          </p>
        )}
        {agent.steeringVersion > 0 && (
          <p className="text-xs text-muted-foreground">
            Version {agent.steeringVersion}
            {current && (
              <>
                {" · "}
                {memberName(current.authorId)} · <When at={current.createdAt} />
              </>
            )}
          </p>
        )}
      </li>
      {showHistory &&
        versions?.map((v) => {
          const open = viewing === v.version;
          const isCurrent = v.version === agent.steeringVersion;
          return (
            <li key={v.version} className="px-3.5 py-2.5 text-[13px]">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <button
                  type="button"
                  aria-expanded={open}
                  className="font-medium underline-offset-2 hover:underline"
                  onClick={() => setViewing(open ? null : v.version)}
                >
                  Version {v.version}
                </button>
                {isCurrent && <StatusChip tone="info">Current</StatusChip>}
                <span className="text-xs text-muted-foreground">
                  {memberName(v.authorId)} · <When at={v.createdAt} />
                  {v.restoredFrom !== null &&
                    ` · restored version ${v.restoredFrom}`}
                </span>
                {mine && !isCurrent && (
                  <Button
                    size="sm"
                    variant="ghost"
                    className="ml-auto"
                    disabled={pending}
                    aria-label={`Restore version ${v.version}`}
                    onClick={() => void save({ restoreVersion: v.version })}
                  >
                    <RotateCcw className="size-3.5" aria-hidden />
                    Restore
                  </Button>
                )}
              </div>
              {open && (
                <p className="mt-2 rounded-lg bg-muted/60 p-2.5 text-xs leading-5 whitespace-pre-wrap">
                  {v.text || (
                    <span className="text-muted-foreground">No steering</span>
                  )}
                </p>
              )}
            </li>
          );
        })}
    </Panel>
  );
}

// The agent's memory: notes it keeps for its future sessions, or that its
// owner or an administrator added. Private to them, so it is read through
// a capability that checks the reader, never from synchronized data.
export function AgentMemory({ agent }: { agent: AgentEntity }) {
  const { organization, memberName } = useWorkspace();
  const [notes, setNotes] = useState<MemoryNote[] | null>(null);
  const [showRetired, setShowRetired] = useState(false);
  const [draft, setDraft] = useState("");
  const [adding, setAdding] = useState(false);
  const [pending, setPending] = useState(false);
  const fieldId = useId();
  const load = useCallback(
    () =>
      callCapability<{ notes: MemoryNote[] }>("listAgentMemory", {
        organizationId: organization.id,
        agentId: agent.id,
        includeRetired: showRetired,
      }).then(
        (result) => setNotes(result.notes),
        () => setNotes([]),
      ),
    [organization.id, agent.id, showRetired],
  );
  useEffect(() => {
    void load();
  }, [load]);
  const act = async (name: string, input: Record<string, unknown>) => {
    setPending(true);
    try {
      await callCapability(name, { organizationId: organization.id, ...input });
      await load();
      return true;
    } catch (error) {
      toast({
        type: "error",
        title: "The memory was not changed",
        description: (error as Error).message,
      });
      return false;
    } finally {
      setPending(false);
    }
  };
  if (!notes) return null;
  const active = notes.filter((n) => !n.retiredAt);
  return (
    <Panel
      title="Memory"
      icon={<Brain />}
      // Rows are always drawn (the form, or a sentence when empty), so the
      // count shows only when there are notes.
      count={active.length || undefined}
      actions={
        <span className="flex items-center gap-1">
          <Button
            size="sm"
            variant="ghost"
            aria-pressed={showRetired}
            onClick={() => setShowRetired((v) => !v)}
          >
            {showRetired ? "Hide retired" : "Show retired"}
          </Button>
          {!agent.archivedAt && !adding && (
            <Button size="sm" variant="ghost" onClick={() => setAdding(true)}>
              <Plus className="size-3.5" aria-hidden />
              Add note
            </Button>
          )}
        </span>
      }
    >
      {adding && (
        <li className="px-3.5 py-3">
          <form
            className="space-y-2"
            onSubmit={(e) => {
              e.preventDefault();
              void act("addAgentMemoryNote", {
                agentId: agent.id,
                content: draft,
              }).then((done) => {
                if (!done) return;
                setDraft("");
                setAdding(false);
              });
            }}
          >
            <label htmlFor={fieldId} className="text-[13px] font-medium">
              New note
            </label>
            <Textarea
              id={fieldId}
              data-autofocus
              value={draft}
              rows={3}
              maxLength={2000}
              placeholder="e.g. The payments service's tests need the local ledger running."
              onChange={(e) => setDraft(e.target.value)}
              className={cn(
                inputClass,
                "h-auto resize-y py-2 text-[14px] leading-6",
              )}
            />
            <div className="flex items-center justify-end gap-2">
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  setDraft("");
                  setAdding(false);
                }}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={pending || !draft.trim()}>
                Add note
              </Button>
            </div>
          </form>
        </li>
      )}
      {notes.length === 0 && !adding ? (
        <li className="px-3.5 py-3 text-[13px] text-muted-foreground">
          No notes. {agent.name} saves what its next sessions should know; only
          you and administrators see them.
        </li>
      ) : (
        notes.map((note) => (
          <li
            key={note.id}
            className={cn(
              "group flex items-start gap-3 px-3.5 py-2.5 text-[13px]",
              note.retiredAt && "opacity-70",
            )}
          >
            <div className="min-w-0 flex-1">
              <p className="leading-5 break-words whitespace-pre-wrap">
                {note.content}
              </p>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {note.createdByAgent ? (
                  note.sessionId ? (
                    <Link
                      href={factoryPaths.session(
                        organization.slug,
                        note.sessionId,
                      )}
                      className="underline-offset-2 hover:underline"
                    >
                      {agent.name}, in a session
                    </Link>
                  ) : (
                    agent.name
                  )
                ) : (
                  `Added by ${memberName(note.createdById)}`
                )}
                {" · "}
                <When at={note.createdAt} />
                {note.retiredAt && (
                  <>
                    {" · "}retired{" "}
                    {note.retiredBySessionId
                      ? `by ${agent.name}`
                      : `by ${memberName(note.retiredById)}`}{" "}
                    <When at={note.retiredAt} />
                  </>
                )}
              </p>
            </div>
            {!note.retiredAt && (
              <Button
                size="sm"
                variant="ghost"
                disabled={pending}
                aria-label={`Retire note: ${note.content.slice(0, 40)}`}
                className="opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 touch:opacity-100"
                onClick={() => void act("forgetNote", { noteId: note.id })}
              >
                Retire
              </Button>
            )}
          </li>
        ))
      )}
    </Panel>
  );
}

// The agents at home in a project (or one of its teams): listed with the
// project's people. Home is where an agent belongs, not what it may do;
// its scope says that.
export function useHomedAgents(projectId: string, teamId?: string) {
  const { agents } = useFactory();
  return agents.filter(
    (a) =>
      !a.archivedAt &&
      a.homeProjectId === projectId &&
      (teamId === undefined || a.homeTeamId === teamId),
  );
}

export function HomedAgents({ projectId }: { projectId: string }) {
  const { organization, directory } = useWorkspace();
  const agents = useHomedAgents(projectId);
  if (!agents.length) return null;
  return (
    <>
      <SettingsSubheading>Agents</SettingsSubheading>
      <div className="divide-y divide-border">
        {agents.map((agent) => {
          const team = agent.homeTeamId
            ? directory.teams.find((t) => t.id === agent.homeTeamId)
            : undefined;
          return (
            <div
              key={agent.id}
              className="flex items-center gap-3 px-5 py-2.5 text-[13px]"
            >
              <AgentAvatar agent={agent} size={28} />
              <div className="min-w-0 flex-1">
                <Link
                  href={factoryPaths.agent(organization.slug, agent.id)}
                  className="font-medium underline-offset-2 hover:underline"
                >
                  {agent.name}
                </Link>
                <div className="truncate text-xs text-muted-foreground">
                  {[agent.role, team?.name].filter(Boolean).join(" · ") ||
                    `@${agent.handle}`}
                </div>
              </div>
              <span className="shrink-0 text-xs text-muted-foreground">
                via <Actor userId={agent.ownerId} size={16} label="first" />
              </span>
            </div>
          );
        })}
      </div>
    </>
  );
}
