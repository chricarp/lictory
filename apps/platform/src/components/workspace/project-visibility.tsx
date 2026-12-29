import { LockKeyhole } from "lucide-react";
import type { ProjectVisibility } from "@lictory/core/contracts/protocol";
import { Choice } from "@lictory/platform/components/settings/project-shared";

export const visibilityLabels: Record<ProjectVisibility, string> = {
  members: "Members only",
  organization: "Everyone in the organization",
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
      label="Who can see the project"
      columns={2}
      value={value}
      disabled={disabled}
      onChange={onChange}
      options={[
        {
          value: "members",
          label: visibilityLabels.members,
          description: "Nobody else knows it exists.",
        },
        {
          value: "organization",
          label: visibilityLabels.organization,
          description: "Members do the work; everyone can read it.",
        },
      ]}
    />
  );
}

export function MembersOnlyMark() {
  return (
    <span className="inline-flex items-center gap-1">
      <LockKeyhole className="size-3" aria-hidden />
      {visibilityLabels.members}
    </span>
  );
}
