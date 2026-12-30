import { useState } from "react";
import { Input as InputPrimitive } from "@ui-sdk/react/input";
import { Link } from "@lictory/platform/lib/navigation";
import {
  Archive,
  ArchiveRestore,
  ArrowUpRight,
  Plus,
  UserPlus,
  UsersRound,
} from "lucide-react";
import { cn } from "@lictory/core/lib/utils";
import { paths } from "@lictory/core/lib/paths";
import { projectTeams, type Project } from "@lictory/core/lib/work-items";
import type { Team } from "@lictory/core/contracts/protocol";
import { Button } from "@lictory/ui/button";
import { Input } from "@lictory/ui/input";
import { Popover } from "@lictory/ui/popover";
import { PeoplePicker } from "@lictory/platform/components/ui/people-picker";
import { Avatar, Badge } from "@lictory/ui/primitives";
import { Tooltip } from "@lictory/ui/tooltip";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import { AgentAvatar } from "@lictory/platform/components/identity/actor";
import { useHomedAgents } from "@lictory/platform/components/factory/agent-directory";
import { factoryPaths } from "@lictory/platform/components/factory/paths";
import {
  SettingsList,
  SettingsSection,
} from "@lictory/platform/components/workspace/settings-section";
import {
  SectionError,
  useCommand,
} from "@lictory/platform/components/settings/project-shared";
import { tr } from "@lictory/core/i18n/text";

export function ProjectTeams({
  project,
  canEdit,
}: {
  project: Project;
  canEdit: boolean;
}) {
  const { delivery } = useWorkspace();
  const { run, error } = useCommand();
  const [creating, setCreating] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const all = projectTeams(delivery, project.id).sort((a, b) =>
    a.name.localeCompare(b.name),
  );
  const archived = all.filter((t) => t.archivedAt);
  const shown = all.filter((t) => showArchived || !t.archivedAt);
  return (
    <SettingsSection
      id="teams"
      icon={<UsersRound />}
      title={tr("Teams")}
      action={
        canEdit && !creating ? (
          <Button
            size="sm"
            variant="secondary"
            onClick={() => setCreating(true)}
          >
            <Plus className="size-3.5" /> {tr("Add team")}
          </Button>
        ) : undefined
      }
      footer={tr("Archiving a team keeps its items and history.")}
    >
      {creating && (
        <NewTeam
          onCancel={() => setCreating(false)}
          onCreate={async (draft) => {
            const ok = await run({
              type: "createTeam",
              projectId: project.id,
              teamId: crypto.randomUUID(),
              ...draft,
            });
            if (ok) setCreating(false);
          }}
        />
      )}
      <SettingsList isEmpty={shown.length === 0} empty={tr("No teams")}>
        {shown.map((t) => (
          <TeamRow
            key={t.id}
            team={t}
            project={project}
            canEdit={canEdit}
            run={run}
          />
        ))}
      </SettingsList>
      {archived.length > 0 && (
        <div className="border-t px-5 py-2">
          <Button
            size="sm"
            variant="ghost"
            onClick={() => setShowArchived((v) => !v)}
          >
            {showArchived
              ? tr("Hide archived ({count})", { count: archived.length })
              : tr("Show archived ({count})", { count: archived.length })}
          </Button>
        </div>
      )}
      <SectionError error={error} />
    </SettingsSection>
  );
}

function TeamRow({
  team: t,
  project,
  canEdit,
  run,
}: {
  team: Team;
  project: Project;
  canEdit: boolean;
  run: ReturnType<typeof useCommand>["run"];
}) {
  const { organization, memberName, items } = useWorkspace();
  const editable = canEdit && !t.archivedAt;
  const count = items.filter((i) => i.teamId === t.id && !i.archivedAt).length;
  const update = (patch: {
    name?: string;
    description?: string | null;
    archived?: boolean;
  }) =>
    void run({
      type: "updateTeam",
      projectId: project.id,
      teamId: t.id,
      ...patch,
    });
  const linkClass =
    "inline-flex items-center gap-0.5 text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline";
  return (
    <div className={cn("space-y-2 px-5 py-3", t.archivedAt && "opacity-70")}>
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <InputPrimitive
              key={t.name}
              defaultValue={t.name}
              disabled={!editable}
              maxLength={60}
              aria-label={tr("Team name {name}", { name: t.name })}
              className="h-7 min-w-0 flex-1 rounded-md bg-transparent px-1 text-[13px] font-semibold outline-none focus:bg-muted enabled:hover:bg-muted touch:text-base"
              onBlur={(e) => {
                const name = e.currentTarget.value.trim();
                if (name && name !== t.name) update({ name });
                else e.currentTarget.value = t.name;
              }}
              onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
            />
            {t.archivedAt && <Badge>{tr("Archived")}</Badge>}
          </div>
          <InputPrimitive
            key={t.description ?? ""}
            defaultValue={t.description ?? ""}
            disabled={!editable}
            maxLength={500}
            placeholder={
              editable ? tr("What this team works on") : tr("No description")
            }
            aria-label={tr("Description of {name}", { name: t.name })}
            className="h-7 w-full rounded-md bg-transparent px-1 text-xs text-muted-foreground outline-none placeholder:text-placeholder focus:bg-muted enabled:hover:bg-muted touch:text-base"
            onBlur={(e) => {
              const description = e.currentTarget.value.trim() || null;
              if (description !== (t.description ?? null))
                update({ description });
            }}
            onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
          />
        </div>
        {canEdit && (
          <Tooltip label={t.archivedAt ? tr("Restore") : tr("Archive")}>
            <Button
              size="icon"
              variant="ghost"
              aria-label={
                t.archivedAt
                  ? tr("Restore team {name}", { name: t.name })
                  : tr("Archive team {name}", { name: t.name })
              }
              onClick={() => update({ archived: !t.archivedAt })}
            >
              {t.archivedAt ? (
                <ArchiveRestore className="size-3.5" />
              ) : (
                <Archive className="size-3.5" />
              )}
            </Button>
          </Tooltip>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pl-1">
        <div className="flex items-center gap-1.5">
          <div className="flex -space-x-1">
            {t.memberIds.slice(0, 8).map((id) => (
              <Avatar
                key={id}
                userId={id}
                name={memberName(id)}
                size="md"
                className="ring-2 ring-card"
              />
            ))}
          </div>
          <span className="text-xs text-muted-foreground">
            {t.memberIds.length
              ? tr(
                  { one: "{count} member", other: "{count} members" },
                  { count: t.memberIds.length },
                )
              : tr("No members")}
          </span>
          <TeamAgents projectId={project.id} teamId={t.id} />
          {editable && (
            <Popover
              width={260}
              trigger={(props) => (
                <Button
                  {...props}
                  size="sm"
                  variant="ghost"
                  aria-label={tr("Manage members of {name}", { name: t.name })}
                >
                  <UserPlus className="size-3.5" /> {tr("Members")}
                </Button>
              )}
            >
              <PeoplePicker
                multiple
                title={tr("{name} members", { name: t.name })}
                value={t.memberIds}
                onSelect={(userId) =>
                  void run({
                    type: "setTeamMembership",
                    projectId: project.id,
                    teamId: t.id,
                    userId,
                    member: !t.memberIds.includes(userId),
                  })
                }
              />
            </Popover>
          )}
        </div>
        <div className="ml-auto flex items-center gap-3">
          <Link
            href={paths.board(organization.slug, project.key, t.id)}
            className={linkClass}
          >
            {tr("Board")} <ArrowUpRight className="size-3" />
          </Link>
          <Link
            href={paths.backlog(organization.slug, project.key, t.id)}
            className={linkClass}
          >
            {tr("Backlog")} <ArrowUpRight className="size-3" />
          </Link>
          <Link
            href={paths.items(
              organization.slug,
              project.key,
              new URLSearchParams({ team: t.id }),
            )}
            className={linkClass}
          >
            {tr({ one: "{count} item", other: "{count} items" }, { count })}{" "}
            <ArrowUpRight className="size-3" />
          </Link>
        </div>
      </div>
    </div>
  );
}

function NewTeam({
  onCreate,
  onCancel,
}: {
  onCreate: (draft: { name: string; description?: string }) => Promise<void>;
  onCancel: () => void;
}) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  return (
    <form
      className="flex flex-wrap items-center gap-2 border-b bg-muted/40 px-5 py-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (!name.trim()) return;
        void onCreate({
          name: name.trim(),
          description: description.trim() || undefined,
        });
      }}
    >
      <Input
        autoFocus
        className="h-8 w-44 text-sm"
        placeholder={tr("Team name, e.g. Checkout")}
        maxLength={60}
        value={name}
        onChange={(e) => setName(e.target.value)}
        aria-label={tr("Team name")}
      />
      <Input
        className="h-8 min-w-0 flex-1 text-sm"
        placeholder={tr("What it works on (optional)")}
        maxLength={500}
        value={description}
        onChange={(e) => setDescription(e.target.value)}
        aria-label={tr("Team description")}
      />
      <Button size="sm" type="submit" disabled={!name.trim()}>
        {tr("Create")}
      </Button>
      <Button size="sm" variant="ghost" type="button" onClick={onCancel}>
        {tr("Cancel")}
      </Button>
    </form>
  );
}

// The agents at home in the team, beside its members.
function TeamAgents({
  projectId,
  teamId,
}: {
  projectId: string;
  teamId: string;
}) {
  const { organization } = useWorkspace();
  const agents = useHomedAgents(projectId, teamId);
  if (!agents.length) return null;
  return (
    <span className="flex items-center gap-1.5">
      <span className="flex -space-x-1">
        {agents.slice(0, 4).map((agent) => (
          <Link
            key={agent.id}
            href={factoryPaths.agent(organization.slug, agent.id)}
            aria-label={`${agent.name}${agent.role ? `, ${agent.role}` : ""}`}
            title={`${agent.name}${agent.role ? ` · ${agent.role}` : ""}`}
            className="rounded-md focus-ring outline-none"
          >
            <AgentAvatar agent={agent} size={20} ring />
          </Link>
        ))}
      </span>
      <span className="text-xs text-muted-foreground">
        {tr(
          { one: "{count} agent", other: "{count} agents" },
          { count: agents.length },
        )}
      </span>
    </span>
  );
}
