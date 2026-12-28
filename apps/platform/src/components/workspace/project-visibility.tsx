import { LockKeyhole } from "lucide-react";
import type { ProjectVisibility } from "@lictory/core/contracts/protocol";
import { Choice } from "@lictory/platform/components/settings/project-shared";
import { msg, tr, type Message } from "@lictory/core/i18n/text";

export const visibilityLabels: Record<ProjectVisibility, Message> = {
  members: msg("Members only"),
  organization: msg("Everyone in the organization"),
};

export function VisibilityChoice({
  value,
  onChange,
  disabled,
}: {
  value: ProjectVisibility;
  onChange: (value: ProjectVisibility) => void;
  disabled?: boolean;
}) {
  return (
    <Choice<ProjectVisibility>
      label={tr("Who can see the project")}
      columns={2}
      value={value}
      disabled={disabled}
      onChange={onChange}
      options={[
        {
          value: "members",
          label: tr(visibilityLabels.members),
          description: tr("Nobody else knows it exists."),
        },
        {
          value: "organization",
          label: tr(visibilityLabels.organization),
          description: tr("Members do the work; everyone can read it."),
        },
      ]}
    />
  );
}

export function MembersOnlyMark() {
  return (
    <span className="inline-flex items-center gap-1">
      <LockKeyhole className="size-3" aria-hidden />
      {tr(visibilityLabels.members)}
    </span>
  );
}
