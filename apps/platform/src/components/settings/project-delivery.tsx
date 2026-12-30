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
import { tr, trc } from "@lictory/core/i18n/text";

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

// Deterministic pull request actions (no model involved).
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
      title={tr("When a pull request is ready")}
    >
      <SettingsBody>
        <Choice
          label={tr("Ready to merge notice")}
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
              label: tr("Tell the author and collaborators"),
              description: tr("Once every merge requirement is met."),
            },
            {
              value: "off",
              label: tr("Do nothing"),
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
      title={tr("Lictory Intelligence on pull requests")}
    >
      <SettingsBody className="space-y-3">
        <Choice
          label={tr("When it reviews")}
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
              label: tr("On request"),
              description: tr("Runs when someone asks."),
            },
            {
              value: "advisory",
              label: tr("Advisory"),
              description: tr("Reviews every commit; findings inform."),
            },
            {
              value: "required",
              label: trc("feminine", "Required"),
              description: tr(
                "Merge waits for a review of the latest commit; blockers open blocking discussions.",
              ),
            },
          ]}
        />
        <InlineError>{error}</InlineError>
      </SettingsBody>
    </SettingsSection>
  );
}
