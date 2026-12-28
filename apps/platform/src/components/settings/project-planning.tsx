import { CalendarRange } from "lucide-react";
import type { Project } from "@lictory/core/lib/work-items";
import type { EstimateScale } from "@lictory/core/contracts/protocol";
import {
  DropdownSelect,
  DropdownSelectOption,
} from "@lictory/ui/dropdown-select";
import {
  InlineError,
  SettingsBody,
  SettingsSection,
} from "@lictory/platform/components/workspace/settings-section";
import {
  Choice,
  Field,
  useCommand,
  type UpdateProject,
} from "@lictory/platform/components/settings/project-shared";
import { msg, tr } from "@lictory/core/i18n/text";

const weekdays = [
  msg("Sunday"),
  msg("Monday"),
  msg("Tuesday"),
  msg("Wednesday"),
  msg("Thursday"),
  msg("Friday"),
  msg("Saturday"),
];

export function ProjectPlanning({
  project,
  canEdit,
}: {
  project: Project;
  canEdit: boolean;
}) {
  const { run, error } = useCommand();
  const update = (patch: UpdateProject) =>
    void run({ type: "updateProject", projectId: project.id, ...patch });
  return (
    <SettingsSection
      id="planning"
      icon={<CalendarRange />}
      title={tr("Planning")}
    >
      <SettingsBody className="space-y-5">
        <Field label={tr("Sprints or cycles")}>
          <Choice
            label={tr("Sprints or cycles")}
            value={project.iterationMode}
            disabled={!canEdit}
            onChange={(iterationMode) => update({ iterationMode })}
            options={[
              {
                value: "off",
                label: tr("None"),
                description: tr("A ranked backlog."),
              },
              {
                value: "manual",
                label: tr("Sprints"),
                description: tr("Plan, start and complete by hand."),
              },
              {
                value: "automatic",
                label: tr("Cycles"),
                description: tr("Scheduled, with automatic rollover."),
              },
            ]}
          />
        </Field>
        {project.iterationMode !== "off" && (
          <div className="flex flex-wrap gap-4">
            <label className="text-[13px]">
              <span className="font-medium">{tr("Length")}</span>
              <DropdownSelect
                disabled={!canEdit}
                className="mt-1 w-full"
                aria-label={tr("Sprint length")}
                value={project.iterationWeeks}
                onValueChange={(value) =>
                  update({ iterationWeeks: Number(value) })
                }
              >
                {[1, 2, 3, 4, 6, 8].map((w) => (
                  <DropdownSelectOption key={w} value={w}>
                    {tr(
                      { one: "{count} week", other: "{count} weeks" },
                      { count: w },
                    )}
                  </DropdownSelectOption>
                ))}
              </DropdownSelect>
            </label>
            {project.iterationMode === "automatic" && (
              <>
                <label className="text-[13px]">
                  <span className="font-medium">{tr("Starts on")}</span>
                  <DropdownSelect
                    disabled={!canEdit}
                    className="mt-1 w-full"
                    aria-label={tr("Cycle start day")}
                    value={project.iterationStartDay}
                    onValueChange={(value) =>
                      update({ iterationStartDay: Number(value) })
                    }
                  >
                    {weekdays.map((d, i) => (
                      <DropdownSelectOption key={i} value={i}>
                        {tr(d)}
                      </DropdownSelectOption>
                    ))}
                  </DropdownSelect>
                </label>
                <label className="text-[13px]">
                  <span className="font-medium">{tr("Upcoming cycles")}</span>
                  <DropdownSelect
                    disabled={!canEdit}
                    className="mt-1 w-full"
                    aria-label={tr("Upcoming cycles")}
                    value={project.upcomingIterations}
                    onValueChange={(value) =>
                      update({ upcomingIterations: Number(value) })
                    }
                  >
                    {[0, 1, 2, 3, 4, 6].map((n) => (
                      <DropdownSelectOption key={n} value={n}>
                        {n}
                      </DropdownSelectOption>
                    ))}
                  </DropdownSelect>
                </label>
              </>
            )}
          </div>
        )}
        <Field label={tr("Estimates")}>
          <DropdownSelect
            disabled={!canEdit}
            className="w-full"
            aria-label={tr("Estimate scale")}
            value={project.estimateScale}
            onValueChange={(value) =>
              update({ estimateScale: value as EstimateScale })
            }
          >
            <DropdownSelectOption value="none">
              {tr("No estimates")}
            </DropdownSelectOption>
            <DropdownSelectOption value="fibonacci">
              {tr("Points (0, 1, 2, 3, 5, 8, 13, 21)")}
            </DropdownSelectOption>
            <DropdownSelectOption value="linear">
              {tr("Points (0–8)")}
            </DropdownSelectOption>
            <DropdownSelectOption value="tshirt">
              {tr("T-shirt sizes (XS–XL)")}
            </DropdownSelectOption>
          </DropdownSelect>
        </Field>
        <InlineError>{error}</InlineError>
      </SettingsBody>
    </SettingsSection>
  );
}
