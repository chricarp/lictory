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
import { errorText, tr } from "@lictory/core/i18n/text";
import { rich } from "@lictory/core/i18n/rich";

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
  if (team) return `${project?.name ?? tr("Project")} · ${team.name}`;
  if (project) return project.name;
  return tr("Organization");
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
  const { directory, organization } = useWorkspace();
  const projects = directory.projects.filter(
    (p) => !p.archivedAt && (!projectIds.length || projectIds.includes(p.id)),
  );
  const current =
    organization.parts.work && value.teamId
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
      <DropdownSelectOption value="org">
        {tr("Organization")}
      </DropdownSelectOption>
      {projects.flatMap((project) => [
        <DropdownSelectOption key={project.id} value={`p:${project.id}`}>
          {project.name}
        </DropdownSelectOption>,
        ...directory.teams
          .filter(
            (t) =>
              organization.parts.work &&
              t.projectId === project.id &&
              !t.archivedAt,
          )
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
        title: tr("The steering was not changed"),
        description: errorText(error, tr("The request failed. Try again.")),
      });
    } finally {
      setPending(false);
    }
  };
  const current = versions?.find((v) => v.version === agent.steeringVersion);
  // Nothing to read and nothing to do: no panel.
  if (!mine && !agent.instructions && !agent.steeringVersion) return null;
  return (
    <Panel
      title={tr("Steering")}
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
              {tr("History")}
            </Button>
          )}
          {mine && !editing && (
            <Button
              size="sm"
              variant="ghost"
              aria-label={tr("Edit {agent}'s steering", { agent: agent.name })}
              onClick={() => {
                setDraft(agent.instructions);
                setEditing(true);
              }}
            >
              <Pencil className="size-3.5" aria-hidden />
              {tr("Edit")}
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
              {tr("Steering")}
            </label>
            <Textarea
              id={fieldId}
              data-autofocus
              value={draft}
              rows={5}
              maxLength={8000}
              placeholder={tr(
                "e.g. Run the tests before you commit. Keep pull requests small.",
              )}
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
                {tr("Cancel")}
              </Button>
              <Button
                type="submit"
                disabled={pending || draft.trim() === agent.instructions}
              >
                {pending ? tr("Saving…") : tr("Save as new version")}
              </Button>
            </div>
          </form>
        ) : agent.instructions ? (
          <p className="text-[13px] leading-6 whitespace-pre-wrap">
            {agent.instructions}
          </p>
        ) : (
          <p className="text-[13px] text-muted-foreground">
            {tr("No steering")}
          </p>
        )}
        {agent.steeringVersion > 0 && (
          <p className="text-xs text-muted-foreground">
            {tr("Version {version}", { version: agent.steeringVersion })}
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
                  {tr("Version {version}", { version: v.version })}
                </button>
                {isCurrent && (
                  <StatusChip tone="info">{tr("Current")}</StatusChip>
                )}
                <span className="text-xs text-muted-foreground">
                  {memberName(v.authorId)} · <When at={v.createdAt} />
                  {v.restoredFrom !== null && (
                    <>
                      {" · "}
                      {tr("restored version {version}", {
                        version: v.restoredFrom,
                      })}
                    </>
                  )}
                </span>
                {mine && !isCurrent && (
                  <Button
                    size="sm"
                    variant="ghost"
                    className="ml-auto"
                    disabled={pending}
                    aria-label={tr("Restore version {version}", {
                      version: v.version,
                    })}
                    onClick={() => void save({ restoreVersion: v.version })}
                  >
                    <RotateCcw className="size-3.5" aria-hidden />
                    {tr("Restore")}
                  </Button>
                )}
              </div>
              {open && (
                <p className="mt-2 rounded-lg bg-muted/60 p-2.5 text-xs leading-5 whitespace-pre-wrap">
                  {v.text || (
                    <span className="text-muted-foreground">
                      {tr("No steering")}
                    </span>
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
        title: tr("The memory was not changed"),
        description: errorText(error, tr("The request failed. Try again.")),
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
      title={tr("Memory")}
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
            {showRetired ? tr("Hide retired") : tr("Show retired")}
          </Button>
          {!agent.archivedAt && !adding && (
            <Button size="sm" variant="ghost" onClick={() => setAdding(true)}>
              <Plus className="size-3.5" aria-hidden />
              {tr("Add note")}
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
              {tr("New note")}
            </label>
            <Textarea
              id={fieldId}
              data-autofocus
              value={draft}
              rows={3}
              maxLength={2000}
              placeholder={tr(
                "e.g. The payments service's tests need the local ledger running.",
              )}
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
                {tr("Cancel")}
              </Button>
              <Button type="submit" disabled={pending || !draft.trim()}>
                {tr("Add note")}
              </Button>
            </div>
          </form>
        </li>
      )}
      {notes.length === 0 && !adding ? (
        <li className="px-3.5 py-3 text-[13px] text-muted-foreground">
          {tr("No notes. Only its owner and administrators see them.")}
        </li>
      ) : (
        notes.map((note) => (
          <li
            key={note.id}
            className="group flex items-start gap-3 px-3.5 py-2.5 text-[13px]"
          >
            <div className="min-w-0 flex-1">
              {/* A retired note reads muted, at full contrast for its
                  size, not faded. */}
              <p
                className={cn(
                  "leading-5 break-words whitespace-pre-wrap",
                  note.retiredAt && "text-muted-foreground",
                )}
              >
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
                      {tr("{agent}, in a session", { agent: agent.name })}
                    </Link>
                  ) : (
                    agent.name
                  )
                ) : (
                  tr("Added by {name}", { name: memberName(note.createdById) })
                )}
                {" · "}
                <When at={note.createdAt} />
                {note.retiredAt && (
                  <>
                    {" · "}
                    {rich("retired by {name} {time}", {
                      name: note.retiredBySessionId
                        ? agent.name
                        : memberName(note.retiredById),
                      time: <When at={note.retiredAt} />,
                    })}
                  </>
                )}
              </p>
            </div>
            {!note.retiredAt && (
              <Button
                size="sm"
                variant="ghost"
                disabled={pending}
                aria-label={tr("Retire note: {note}", {
                  note: note.content.slice(0, 40),
                })}
                className="opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 touch:opacity-100"
                onClick={() => void act("forgetNote", { noteId: note.id })}
              >
                {tr("Retire")}
              </Button>
            )}
          </li>
        ))
      )}
    </Panel>
  );
}
