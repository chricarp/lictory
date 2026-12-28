import { useState } from "react";
import { Textarea } from "@ui-sdk/react/textarea";
import { useRouter } from "@lictory/platform/lib/navigation";
import { Archive, ArchiveRestore, FolderKanban } from "lucide-react";
import { paths } from "@lictory/core/lib/paths";
import { canArchiveProject } from "@lictory/core/contracts/protocol";
import type { Project } from "@lictory/core/lib/work-items";
import { Button } from "@lictory/ui/button";
import { Input } from "@lictory/ui/input";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import {
  InlineError,
  SettingsBody,
  SettingsSection,
} from "@lictory/platform/components/workspace/settings-section";
import { useCommand } from "@lictory/platform/components/settings/project-shared";
import { tr } from "@lictory/core/i18n/text";

export function ProjectGeneral({
  project,
  canEdit,
}: {
  project: Project;
  canEdit: boolean;
}) {
  const { run, error } = useCommand();
  return (
    <>
      <SettingsSection
        id="general"
        icon={<FolderKanban />}
        title={tr("General")}
      >
        <SettingsBody className="flex flex-col gap-4">
          <label className="flex flex-col gap-1 text-[13px]">
            <span className="font-medium">{tr("Name")}</span>
            <Input
              key={project.name}
              aria-label={tr("Project name")}
              className="h-9 text-[13px]"
              defaultValue={project.name}
              disabled={!canEdit}
              maxLength={120}
              onBlur={(e) => {
                const name = e.currentTarget.value.trim();
                if (name && name !== project.name)
                  void run({
                    type: "updateProject",
                    projectId: project.id,
                    name,
                  });
              }}
              onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
            />
          </label>
          <label
            htmlFor="project-description"
            className="flex flex-col gap-1 text-[13px]"
          >
            <span className="font-medium">{tr("Description")}</span>
            <Textarea
              id="project-description"
              key={project.description ?? ""}
              aria-label={tr("Project description")}
              rows={3}
              maxLength={2000}
              defaultValue={project.description ?? ""}
              disabled={!canEdit}
              placeholder={tr("e.g. Checkout, payments and refunds")}
              className="w-full resize-y rounded-lg border border-input bg-card px-3 py-2 text-[13px] shadow-xs outline-none placeholder:text-placeholder focus:border-primary/60 focus:ring-3 focus:ring-primary/10 disabled:cursor-not-allowed disabled:opacity-60 touch:text-base"
              onBlur={(e) => {
                const description = e.currentTarget.value.trim() || null;
                if (description !== (project.description ?? null))
                  void run({
                    type: "updateProject",
                    projectId: project.id,
                    description,
                  });
              }}
            />
          </label>
          <div className="flex flex-col gap-1 text-[13px]">
            <span className="font-medium">{tr("Key")}</span>
            <span className="flex items-center gap-2">
              <span className="rounded-md bg-muted px-2 py-1 font-mono text-xs font-semibold">
                {project.key}
              </span>
              <span className="text-xs text-muted-foreground">
                {tr(
                  "Items are numbered {projectKey}-1, {projectKey}-2… Cannot be changed.",
                  { projectKey: project.key },
                )}
              </span>
            </span>
          </div>
          <InlineError>{error}</InlineError>
        </SettingsBody>
      </SettingsSection>
      <ArchiveProject project={project} />
    </>
  );
}

function ArchiveProject({ project }: { project: Project }) {
  const { isAdmin, organization, directory, userId } = useWorkspace();
  const allowed = canArchiveProject(directory, userId, isAdmin, project.id);
  const router = useRouter();
  const { run, error } = useCommand();
  const [confirming, setConfirming] = useState(false);
  const archived = !!project.archivedAt;
  return (
    <SettingsSection
      id="archive"
      icon={archived ? <ArchiveRestore /> : <Archive />}
      title={archived ? tr("Restore project") : tr("Archive project")}
      description={
        archived
          ? tr("This project is archived.")
          : tr(
              "Hides the project and stops new work. Everything is kept and can be restored.",
            )
      }
      action={
        !allowed ? undefined : archived ? (
          <Button
            size="sm"
            variant="secondary"
            onClick={() =>
              void run({
                type: "archiveProject",
                projectId: project.id,
                archived: false,
              })
            }
          >
            <ArchiveRestore className="size-3.5" /> {tr("Restore")}
          </Button>
        ) : confirming ? (
          <div className="flex gap-1.5">
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setConfirming(false)}
            >
              {tr("Cancel")}
            </Button>
            <Button
              size="sm"
              variant="danger"
              onClick={async () => {
                const ok = await run({
                  type: "archiveProject",
                  projectId: project.id,
                  archived: true,
                });
                if (ok)
                  router.push(paths.settings(organization.slug, "projects"));
              }}
            >
              {tr("Archive {projectKey}", { projectKey: project.key })}
            </Button>
          </div>
        ) : (
          <Button
            size="sm"
            variant="secondary"
            onClick={() => setConfirming(true)}
          >
            <Archive className="size-3.5" /> {tr("Archive…")}
          </Button>
        )
      }
      footer={
        allowed
          ? undefined
          : project.visibility === "members"
            ? tr(
                "Only this project’s administrators can archive or restore it.",
              )
            : tr(
                "Only organization administrators can archive or restore this project.",
              )
      }
    >
      {error ? (
        <SettingsBody>
          <InlineError>{error}</InlineError>
        </SettingsBody>
      ) : null}
    </SettingsSection>
  );
}
