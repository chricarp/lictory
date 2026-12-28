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
  plural,
  useCommand,
} from "@lictory/platform/components/settings/project-shared";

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
      title="Members"
      description="With terminal access, someone can open a terminal in the workspaces of this project’s agents. A terminal can do whatever the agent can."
      action={
        canEdit ? (
          <Popover
            width={280}
            align="end"
            trigger={(props) => (
              <Button {...props} size="sm" variant="secondary">
                <Plus className="size-3.5" /> Add people
              </Button>
            )}
          >
            <PeoplePicker
              title="Add to project"
              projectId={null}
              excludeIds={[...roles.keys()]}
              onSelect={(id) => setRole(id, "member")}
            />
          </Popover>
        ) : (
          <span className="text-xs text-muted-foreground tabular-nums">
            {plural(roles.size, "member")}
          </span>
        )
      }
      footer={
        work &&
        "Removing someone also removes their disciplines and teams here."
      }
    >
      <SettingsList isEmpty={people.length === 0} empty="No members">
        {people.map((m) => {
          const role = roles.get(m.id);
          const always =
            m.role === "admin"
              ? "Organization admins always have terminal access."
              : role === "admin" &&
                "Project admins always have terminal access.";
          const holdsOn = canEdit && m.id === last;
          const terminalSwitch = (
            <Switch
              size="sm"
              aria-label={`Terminal access of ${m.name}`}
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
              Terminal access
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
                <div className="flex items-center gap-2">
                  <span className="truncate font-medium">
                    {m.name}
                    {m.id === userId && (
                      <span className="font-normal text-muted-foreground">
                        {" "}
                        (you)
                      </span>
                    )}
                  </span>
                  {m.role === "admin" && (
                    <Badge tone="info">Organization admin</Badge>
                  )}
                </div>
                <div className="truncate text-xs text-muted-foreground">
                  {m.email}
                </div>
                {holdsOn && (
                  <p className="text-xs text-muted-foreground">
                    The last administrator. Name another before changing this.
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
                      aria-label={`Disciplines of ${m.name}`}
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
                                ? `${held ? "Remove from" : "Add to"} ${d.name}`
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
                            className="h-6 rounded-full px-2 text-xs text-muted-foreground shadow-(--shadow-border) transition-colors enabled:not-data-pressed:hover:bg-muted disabled:cursor-default disabled:not-data-pressed:hidden data-pressed:bg-primary/10 data-pressed:font-medium data-pressed:text-primary data-pressed:shadow-none"
                          >
                            {d.name}
                          </Toggle>
                        );
                      })}
                      {!canEdit &&
                        !disciplines.some((d) => d.userIds.includes(m.id)) && (
                          <span className="text-xs text-muted-foreground">
                            No discipline
                          </span>
                        )}
                    </div>
                  )}
                  <DropdownSelect
                    size="sm"
                    className="w-28"
                    aria-label={`Project role of ${m.name}`}
                    disabled={!canEdit || holdsOn}
                    value={role}
                    onValueChange={(value) =>
                      setRole(m.id, value as ProjectRole)
                    }
                  >
                    <DropdownSelectOption value="admin">
                      Admin
                    </DropdownSelectOption>
                    <DropdownSelectOption value="member">
                      Member
                    </DropdownSelectOption>
                  </DropdownSelect>
                  {canEdit && !holdsOn && leaving && m.id === userId && (
                    <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                      You won’t see the project any more.
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => setLeaving(false)}
                      >
                        Cancel
                      </Button>
                      <Button
                        size="sm"
                        variant="danger"
                        onClick={() => setRole(m.id, null)}
                      >
                        Leave
                      </Button>
                    </span>
                  )}
                  {canEdit && !holdsOn && !(leaving && m.id === userId) && (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                      aria-label={`Remove ${m.name} from ${project.name}`}
                      onClick={() =>
                        m.id === userId && project.visibility === "members"
                          ? setLeaving(true)
                          : setRole(m.id, null)
                      }
                    >
                      Remove
                    </Button>
                  )}
                </>
              ) : (
                <>
                  <span className="text-xs text-muted-foreground">
                    Manages every project
                    {canEdit && (
                      <button
                        type="button"
                        className="ml-2 underline underline-offset-2 hover:text-foreground"
                        onClick={() => setRole(m.id, "member")}
                      >
                        Add as member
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
