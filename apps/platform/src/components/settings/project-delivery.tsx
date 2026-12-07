import { GitPullRequestArrow, Sparkles } from "lucide-react";
import type { Project } from "@lictory/core/lib/work-items";
import {
  InlineError,
  SettingsBody,
  SettingsSection,
} from "@lictory/platform/components/workspace/settings-section";
import {
  Choice,
  useCommand,
} from "@lictory/platform/components/settings/project-shared";

export function ProjectDelivery({
  project,
  canEdit,
}: {
  project: Project;
  canEdit: boolean;
}) {
  return (
    <>
      <PullRequestActions project={project} canEdit={canEdit} />
      <ReviewActions project={project} canEdit={canEdit} />
    </>
  );
}

// Deterministic Lictory Actions on pull requests; they work without AI.
function PullRequestActions({
  project,
  canEdit,
}: {
  project: Project;
  canEdit: boolean;
}) {
  const { run, error } = useCommand();
  return (
    <SettingsSection
      id="pull-request-actions"
      icon={<GitPullRequestArrow />}
      title="Pull request actions"
    >
      <SettingsBody>
        <Choice
          label="Ready to merge notice"
          columns={2}
          value={project.mergeReadyNotice ? "on" : "off"}
          disabled={!canEdit}
          onChange={(value) =>
            void run({
              type: "updateProject",
              projectId: project.id,
              mergeReadyNotice: value === "on",
            })
          }
          options={[
            {
              value: "on",
              label: "Notify when ready to merge",
              description:
                "Tells the author and collaborators when every merge requirement is met.",
            },
            {
              value: "off",
              label: "Off",
            },
          ]}
        />
        <InlineError>{error}</InlineError>
      </SettingsBody>
    </SettingsSection>
  );
}

function ReviewActions({
  project,
  canEdit,
}: {
  project: Project;
  canEdit: boolean;
}) {
  const { run, error } = useCommand();
  return (
    <SettingsSection
      id="review-actions"
      icon={<Sparkles />}
      title="Lictory Intelligence on pull requests"
    >
      <SettingsBody className="space-y-3">
        <Choice
          label="Review action policy"
          value={project.aiActionPolicy}
          disabled={!canEdit}
          onChange={(aiActionPolicy) =>
            void run({
              type: "updateProject",
              projectId: project.id,
              aiActionPolicy,
            })
          }
          options={[
            {
              value: "on_request",
              label: "On request",
              description: "Runs when someone asks.",
            },
            {
              value: "advisory",
              label: "Advisory",
              description: "Reviews every commit; findings inform.",
            },
            {
              value: "required",
              label: "Required",
              description:
                "Merge waits for a review of the latest commit; blockers open blocking discussions.",
            },
          ]}
        />
        <InlineError>{error}</InlineError>
      </SettingsBody>
    </SettingsSection>
  );
}
