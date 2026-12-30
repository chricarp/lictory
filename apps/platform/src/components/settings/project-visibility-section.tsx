import { useState } from "react";
import { Eye } from "lucide-react";
import type { Project } from "@lictory/core/lib/work-items";
import {
  projectRoleOf,
  type ProjectVisibility,
} from "@lictory/core/contracts/protocol";
import { Button } from "@lictory/ui/button";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import { VisibilityChoice } from "@lictory/platform/components/workspace/project-visibility";
import {
  SettingsBody,
  SettingsSection,
} from "@lictory/platform/components/workspace/settings-section";
import {
  SectionError,
  useCommand,
} from "@lictory/platform/components/settings/project-shared";
import { tr } from "@lictory/core/i18n/text";

export function ProjectVisibilitySection({
  project,
  canEdit,
}: {
  project: Project;
  canEdit: boolean;
}) {
  const { directory, userId, organization } = useWorkspace();
  const { run, error } = useCommand();
  const [chosen, setChosen] = useState<ProjectVisibility>();
  const next = chosen === project.visibility ? undefined : chosen;
  const joins =
    projectRoleOf(directory.projectMembers, userId, project.id) === null;
  const apply = async (visibility: ProjectVisibility) => {
    await run({
      type: "setProjectVisibility",
      projectId: project.id,
      visibility,
    });
    setChosen(undefined);
  };
  return (
    <SettingsSection
      id="visibility"
      icon={<Eye />}
      title={tr("Who can see this project")}
    >
      <SettingsBody className="space-y-3">
        <VisibilityChoice
          value={next ?? project.visibility}
          disabled={!canEdit}
          onChange={setChosen}
        />
        {next && (
          <div
            role="group"
            aria-label={tr("Confirm the change")}
            className="flex flex-wrap items-center gap-3 rounded-lg bg-muted/50 px-3 py-2.5 text-[13px]"
          >
            <p className="min-w-0 flex-1 basis-60 text-muted-foreground">
              {next === "organization"
                ? tr(
                    "Everyone in {organization} will see this project and everything in it, past work included.",
                    { organization: organization.name },
                  )
                : tr(
                    "For everyone else the project will no longer exist, organization administrators included. What was already said in other channels stays there.",
                  )}
              {next === "members" &&
                joins &&
                ` ${tr("You join it as an administrator.")}`}
            </p>
            <div className="flex gap-1.5">
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setChosen(undefined)}
              >
                {tr("Cancel")}
              </Button>
              <Button size="sm" onClick={() => void apply(next)}>
                {next === "organization"
                  ? tr("Open to everyone")
                  : tr("Limit to members")}
              </Button>
            </div>
          </div>
        )}
      </SettingsBody>
      <SectionError error={error} />
    </SettingsSection>
  );
}
