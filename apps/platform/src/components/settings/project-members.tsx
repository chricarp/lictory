import { useState } from "react";
import { Toggle } from "@ui-sdk/react/toggle";
import { Plus, Users } from "lucide-react";
import type { Project } from "@lictory/core/lib/work-items";
import type { ProjectRole } from "@lictory/core/contracts/protocol";
import { Button } from "@lictory/ui/button";
import {
  DropdownSelect,
  DropdownSelectOption,
} from "@lictory/ui/dropdown-select";
import { Popover } from "@lictory/ui/popover";
import { PeoplePicker } from "@lictory/platform/components/ui/people-picker";
import { Avatar, Badge } from "@lictory/ui/primitives";
import { Switch } from "@lictory/ui/switch";
import { Tooltip } from "@lictory/ui/tooltip";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import {
  SettingsList,
  SettingsSection,
} from "@lictory/platform/components/workspace/settings-section";
import { HomedAgents } from "@lictory/platform/components/factory/agent-directory";
import {
  lastAdministrator,
  listedPeople,
} from "@lictory/platform/components/settings/project-rights";
import {
  SectionError,
  useCommand,
} from "@lictory/platform/components/settings/project-shared";
import { tr } from "@lictory/core/i18n/text";

export function ProjectMembers({
  project,
  canEdit,
}: {
  project: Project;
  canEdit: boolean;
}) {
  const { directory, userId, organization } = useWorkspace();
  const { work } = organization.parts;
  const { run, error } = useCommand();
  const members = directory.projectMembers.filter(
    (m) => m.projectId === project.id,
  );
  const roles = new Map(members.map((m) => [m.userId, m.role]));
  const terminals = new Set(
    members.filter((m) => m.terminalAccess).map((m) => m.userId),
  );
  const disciplines = directory.disciplines.filter(
    (d) => d.projectId === project.id && !d.archivedAt,
  );
  const people = listedPeople(directory, project.id);
  const last = lastAdministrator(directory, project.id);
  // Leaving a members-only project takes it away from the person.
  const [leaving, setLeaving] = useState(false);
  const setRole = (memberId: string, role: ProjectRole | null) =>
    void run({
      type: "setProjectMember",
      projectId: project.id,
      userId: memberId,
      role,
    });
  return (
    <SettingsSection
      id="members"
      icon={<Users />}
      title={tr("Members")}
      description={tr(
        "With terminal access, someone can open a terminal in the workspaces of this project’s agents. A terminal can do whatever the agent can.",
      )}
      action={
        canEdit ? (
          <Popover
            width={280}
            align="end"
            trigger={(props) => (
              <Button {...props} size="sm" variant="secondary">
                <Plus className="size-3.5" /> {tr("Add people")}
              </Button>
            )}
          >
            <PeoplePicker
              title={tr("Add to project")}
              projectId={null}
              excludeIds={[...roles.keys()]}
              onSelect={(id) => setRole(id, "member")}
            />
          </Popover>
        ) : (
          <span className="text-xs text-muted-foreground tabular-nums">
            {tr(
              { one: "{count} member", other: "{count} members" },
              { count: roles.size },
            )}
          </span>
        )
      }
      footer={
        work &&
        tr("Removing someone also removes their disciplines and teams here.")
      }
    >
      <SettingsList isEmpty={people.length === 0} empty={tr("No members")}>
        {people.map((m) => {
          const role = roles.get(m.id);
          const always =
            m.role === "admin"
              ? tr("Organization admins always have terminal access.")
              : role === "admin" &&
                tr("Project admins always have terminal access.");
          const holdsOn = canEdit && m.id === last;
          const terminalSwitch = (
            <Switch
              size="sm"
              aria-label={tr("Terminal access of {name}", { name: m.name })}
              checked={!!always || terminals.has(m.id)}
              // Not `disabled`: the reason has to open on keyboard focus too.
              aria-disabled={!!always}
              className={always ? "cursor-not-allowed opacity-40" : undefined}
              disabled={!always && !canEdit}
              onCheckedChange={(allowed) => {
                if (!always)
                  void run({
                    type: "setTerminalAccess",
                    projectId: project.id,
                    userId: m.id,
                    allowed,
                  });
              }}
            />
          );
          const terminalAccess = (
            <label className="flex h-7 items-center gap-2 text-xs text-muted-foreground">
              {tr("Terminal access")}
              {always ? (
                <Tooltip label={always} side="right">
                  {terminalSwitch}
                </Tooltip>
              ) : (
                terminalSwitch
              )}
            </label>
          );
          return (
            <div
              key={m.id}
              className="group flex flex-wrap items-center gap-x-3 gap-y-2 px-5 py-2.5 text-[13px]"
            >
              <Avatar userId={m.id} image={m.image} name={m.name} size="md" />
              <div className="min-w-0 flex-1 basis-40">
                <div className="flex flex-wrap items-center gap-x-2">
                  <span className="truncate font-medium">
                    {m.name}
                    {m.id === userId && (
                      <span className="font-normal text-muted-foreground">
                        {" "}
                        {tr("(you)")}
                      </span>
                    )}
                  </span>
                  {m.role === "admin" && (
                    <Badge tone="info">{tr("Organization admin")}</Badge>
                  )}
                </div>
                <div className="truncate text-xs text-muted-foreground">
                  {m.email}
                </div>
                {holdsOn && (
                  <p className="text-xs text-muted-foreground">
                    {tr(
                      "The last administrator. Name another before changing this.",
                    )}
                  </p>
                )}
                {terminalAccess}
              </div>
              {role ? (
                <>
                  {work && (
                    <div
                      role="group"
                      className="flex flex-wrap gap-1"
                      aria-label={tr("Disciplines of {name}", { name: m.name })}
                    >
                      {disciplines.map((d) => {
                        const held = d.userIds.includes(m.id);
                        return (
                          <Toggle
                            key={d.id}
                            pressed={held}
                            disabled={!canEdit}
                            title={
                              canEdit
                                ? held
                                  ? tr("Remove from {discipline}", {
                                      discipline: d.name,
                                    })
                                  : tr("Add to {discipline}", {
                                      discipline: d.name,
                                    })
                                : undefined
                            }
                            onPressedChange={(member) =>
                              void run({
                                type: "setDisciplineMember",
                                projectId: project.id,
                                disciplineId: d.id,
                                userId: m.id,
                                member,
                              })
                            }
                            className="h-6 rounded-sm px-2 text-xs text-muted-foreground shadow-(--shadow-border) transition-colors enabled:not-data-pressed:hover:bg-muted disabled:cursor-default disabled:not-data-pressed:hidden data-pressed:bg-accent data-pressed:font-medium data-pressed:text-accent-foreground data-pressed:shadow-none"
                          >
                            {d.name}
                          </Toggle>
                        );
                      })}
                      {!canEdit &&
                        !disciplines.some((d) => d.userIds.includes(m.id)) && (
                          <span className="text-xs text-muted-foreground">
                            {tr("No discipline")}
                          </span>
                        )}
                    </div>
                  )}
                  <DropdownSelect
                    size="sm"
                    className="min-w-28"
                    aria-label={tr("Project role of {name}", { name: m.name })}
                    disabled={!canEdit || holdsOn}
                    value={role}
                    onValueChange={(value) =>
                      setRole(m.id, value as ProjectRole)
                    }
                  >
                    <DropdownSelectOption value="admin">
                      {tr("Admin")}
                    </DropdownSelectOption>
                    <DropdownSelectOption value="member">
                      {tr("Member")}
                    </DropdownSelectOption>
                  </DropdownSelect>
                  {canEdit && !holdsOn && leaving && m.id === userId && (
                    <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                      {tr("You won’t see the project any more.")}
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => setLeaving(false)}
                      >
                        {tr("Cancel")}
                      </Button>
                      <Button
                        size="sm"
                        variant="danger"
                        onClick={() => setRole(m.id, null)}
                      >
                        {tr("Leave")}
                      </Button>
                    </span>
                  )}
                  {canEdit && !holdsOn && !(leaving && m.id === userId) && (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                      aria-label={tr("Remove {name} from {project}", {
                        name: m.name,
                        project: project.name,
                      })}
                      onClick={() =>
                        m.id === userId && project.visibility === "members"
                          ? setLeaving(true)
                          : setRole(m.id, null)
                      }
                    >
                      {tr("Remove")}
                    </Button>
                  )}
                </>
              ) : (
                <>
                  <span className="text-xs text-muted-foreground">
                    {tr("Manages every project")}
                    {canEdit && (
                      <button
                        type="button"
                        className="ml-2 underline underline-offset-2 hover:text-foreground"
                        onClick={() => setRole(m.id, "member")}
                      >
                        {tr("Add as member")}
                      </button>
                    )}
                  </span>
                </>
              )}
            </div>
          );
        })}
      </SettingsList>
      <HomedAgents projectId={project.id} />
      <SectionError error={error} />
    </SettingsSection>
  );
}
