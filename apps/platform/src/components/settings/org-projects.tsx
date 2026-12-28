import { useState } from "react";
import {
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
} from "@ui-sdk/react/collapsible";
import { Link } from "@lictory/platform/lib/navigation";
import {
  Archive,
  ArchiveRestore,
  ChevronDown,
  FolderKanban,
  Plus,
  Settings2,
} from "lucide-react";
import { cn } from "@lictory/core/lib/utils";
import { paths } from "@lictory/core/lib/paths";
import { canArchiveProject } from "@lictory/core/contracts/protocol";
import { byType, type Project } from "@lictory/core/lib/work-items";
import { Button } from "@lictory/ui/button";
import { Tooltip } from "@lictory/ui/tooltip";
import { Badge } from "@lictory/ui/primitives";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import { MembersOnlyMark } from "@lictory/platform/components/workspace/project-visibility";
import { CreateProject } from "@lictory/platform/components/workspace/create-project";
import {
  InlineError,
  ReadOnlyNotice,
  SettingsList,
  SettingsSection,
} from "@lictory/platform/components/workspace/settings-section";
import { errorText, tr } from "@lictory/core/i18n/text";

// Active and archived projects. Live entities win over the directory so an
// archive or rename shows up without waiting for the next directory refresh.
function useAllProjects() {
  const { view, directory } = useWorkspace();
  const byId = new Map<string, Project>(
    directory.projects.map((p) => [p.id, p]),
  );
  for (const p of byType(Object.values(view.entities), "project"))
    byId.set(p.id, p);
  return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export function OrganizationProjects() {
  const { isAdmin, organization } = useWorkspace();
  const all = useAllProjects();
  const active = all.filter((p) => !p.archivedAt);
  const archived = all.filter((p) => p.archivedAt);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string>();
  return (
    <>
      <SettingsSection
        id="projects"
        icon={<FolderKanban />}
        title={tr("Projects")}
        action={
          isAdmin && !creating ? (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => setCreating(true)}
            >
              <Plus className="size-3.5" /> {tr("New project")}
            </Button>
          ) : undefined
        }
      >
        <SettingsList
          isEmpty={active.length === 0}
          empty={tr("No active projects")}
        >
          {active.map((p) => (
            <ProjectRow key={p.id} project={p} onError={setError} />
          ))}
        </SettingsList>
        {archived.length > 0 && (
          <Collapsible className="border-t border-border">
            <CollapsibleTrigger className="group inline-flex items-center gap-1 px-5 py-3 text-xs text-muted-foreground transition-colors duration-100 hover:text-foreground">
              <ChevronDown className="size-3 transition-transform duration-150 group-data-open:rotate-180" />
              {tr(
                {
                  one: "{count} archived project",
                  other: "{count} archived projects",
                },
                { count: archived.length },
              )}
            </CollapsibleTrigger>
            <CollapsiblePanel className="divide-y divide-border border-t border-border text-[length:inherit] leading-[inherit] text-inherit">
              {archived.map((p) => (
                <ProjectRow key={p.id} project={p} onError={setError} />
              ))}
            </CollapsiblePanel>
          </Collapsible>
        )}
        {error && (
          <div className="border-t border-border px-5 py-3">
            <InlineError>{error}</InlineError>
          </div>
        )}
        {isAdmin && creating && (
          <div className="border-t border-border bg-muted/40 px-5 pb-5">
            <div className="flex items-center justify-between pt-4">
              <p className="text-[13px] font-medium">{tr("New project")}</p>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setCreating(false)}
              >
                {tr("Cancel")}
              </Button>
            </div>
            <div className="[&>form]:mt-4 [&>form]:max-w-md">
              <CreateProject
                withDescription
                onDone={() => setCreating(false)}
                destination={(key) =>
                  paths.projectSettings(organization.slug, key)
                }
              />
            </div>
          </div>
        )}
      </SettingsSection>
      {!isAdmin && (
        <ReadOnlyNotice>
          {tr("Only organization administrators create projects.")}
        </ReadOnlyNotice>
      )}
    </>
  );
}

function ProjectRow({
  project,
  onError,
}: {
  project: Project;
  onError: (error: string | undefined) => void;
}) {
  const {
    organization,
    directory,
    userId,
    isAdmin,
    canManage,
    mutate,
    memberName,
  } = useWorkspace();
  const [pending, setPending] = useState(false);
  const members = directory.projectMembers.filter(
    (m) => m.projectId === project.id,
  );
  const admins = members.filter((m) => m.role === "admin");
  const archived = Boolean(project.archivedAt);
  const toggleArchive = async () => {
    onError(undefined);
    setPending(true);
    try {
      await mutate({
        type: "archiveProject",
        projectId: project.id,
        archived: !archived,
      });
    } catch (e) {
      onError(
        errorText(
          e,
          archived
            ? tr("{project} was not restored.", { project: project.name })
            : tr("{project} was not archived.", { project: project.name }),
        ),
      );
    } finally {
      setPending(false);
    }
  };
  return (
    <div
      className={cn(
        "flex items-center gap-3 px-5 py-2.5 text-[13px]",
        archived && "opacity-70",
      )}
    >
      <span className="inline-flex h-5 min-w-12 items-center justify-center rounded bg-muted px-1.5 font-mono text-[11px] font-medium text-muted-foreground">
        {project.key}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="truncate font-medium">{project.name}</span>
          {archived && <Badge>{tr("Archived")}</Badge>}
        </div>
        <p className="truncate text-xs text-muted-foreground">
          {project.visibility === "members" && (
            <>
              <MembersOnlyMark />
              <span className="mx-1.5 text-muted-foreground/50">·</span>
            </>
          )}
          {tr(
            { one: "{count} member", other: "{count} members" },
            { count: members.length },
          )}
          <span className="mx-1.5 text-muted-foreground/50">·</span>
          {admins.length
            ? tr("Admins: {names}", {
                names: admins.map((a) => memberName(a.userId)).join(", "),
              })
            : tr("No project admins")}
        </p>
      </div>
      {!archived && (
        <Tooltip
          label={
            canManage(project.id) ? tr("Project settings") : tr("View settings")
          }
        >
          <Link
            href={paths.projectSettings(organization.slug, project.key)}
            aria-label={tr("{project} settings", { project: project.name })}
            className="grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <Settings2 className="size-3.5" />
          </Link>
        </Tooltip>
      )}
      {canArchiveProject(directory, userId, isAdmin, project.id) && (
        <Tooltip label={archived ? tr("Restore") : tr("Archive")}>
          <Button
            size="icon"
            variant="ghost"
            disabled={pending}
            aria-label={
              archived
                ? tr("Restore project {project}", { project: project.name })
                : tr("Archive project {project}", { project: project.name })
            }
            onClick={() => void toggleArchive()}
          >
            {archived ? (
              <ArchiveRestore className="size-3.5" />
            ) : (
              <Archive className="size-3.5" />
            )}
          </Button>
        </Tooltip>
      )}
    </div>
  );
}
