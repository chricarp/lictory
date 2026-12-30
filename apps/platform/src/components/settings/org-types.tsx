import { useState } from "react";
import { Radio, RadioGroup } from "@ui-sdk/react/radio";
import { Archive, ArchiveRestore, Plus, Shapes } from "lucide-react";
import { cn } from "@lictory/core/lib/utils";
import { labelColorClasses, typeLevels } from "@lictory/core/lib/work-items";
import {
  labelColors,
  type Command,
  type LabelColor,
  type WorkItemType,
} from "@lictory/core/contracts/protocol";
import {
  DropdownSelect,
  DropdownSelectOption,
} from "@lictory/ui/dropdown-select";
import { Button } from "@lictory/ui/button";
import { Checkbox } from "@lictory/ui/checkbox";
import { Input } from "@lictory/ui/input";
import { Popover } from "@lictory/ui/popover";
import { Tooltip } from "@lictory/ui/tooltip";
import { TypeIcon } from "@lictory/platform/components/items/icons";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import {
  InlineError,
  ReadOnlyNotice,
  SettingsList,
  SettingsSection,
} from "@lictory/platform/components/workspace/settings-section";
import { colorNames } from "./project-shared";
import { errorText, msg, tr, type Message } from "@lictory/core/i18n/text";

const icons: Record<WorkItemType["icon"], Message> = {
  epic: msg("epic"),
  story: msg("story"),
  task: msg("task"),
  bug: msg("bug"),
  subtask: msg("subtask"),
  spike: msg("spike"),
  chore: msg("chore"),
};
const iconIds = Object.keys(icons) as WorkItemType["icon"][];
// Indexed by level (`typeLevels`): a parent sits strictly above its children.
const levelLabel = [
  msg("Subtask level"),
  msg("Task level"),
  msg("Story level"),
  msg("Epic level"),
  msg("Initiative level"),
];

// The organization's type registry. Each project chooses which of these
// types it uses.
export function OrganizationTypes() {
  const { delivery, isAdmin, directory, mutate } = useWorkspace();
  const [error, setError] = useState<string>();
  const [creating, setCreating] = useState(false);
  const [draft, setDraft] = useState<
    Pick<WorkItemType, "name" | "icon" | "color" | "level" | "hasSpecification">
  >({
    name: "",
    icon: "task",
    color: "blue",
    level: typeLevels.task,
    hasSpecification: false,
  });
  const run = async (command: Command) => {
    setError(undefined);
    try {
      await mutate(command);
    } catch (e) {
      setError(errorText(e, tr("The change was not saved.")));
    }
  };
  const types = [...delivery.types.values()].sort(
    (a, b) => b.level - a.level || a.position - b.position,
  );
  const active = new Set(
    directory.projects.filter((p) => !p.archivedAt).map((p) => p.id),
  );
  const usedBy = (typeId: string) =>
    directory.projectTypes.filter(
      (t) => t.typeId === typeId && active.has(t.projectId),
    ).length;
  return (
    <>
      <SettingsSection
        id="types"
        icon={<Shapes />}
        title={tr("Work item types")}
        description={tr("Types with a specification are refined and reviewed.")}
        action={
          isAdmin && !creating ? (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => setCreating(true)}
            >
              <Plus className="size-3.5" /> {tr("Add type")}
            </Button>
          ) : undefined
        }
      >
        <SettingsList isEmpty={types.length === 0} empty={tr("No types")}>
          {types.map((t) => {
            const projects = usedBy(t.id);
            return (
              <div
                key={t.id}
                className="flex items-center gap-3 px-5 py-2.5 text-[13px]"
              >
                <TypeIcon type={t} />
                <span
                  className={cn(
                    "flex-1 font-medium",
                    t.archivedAt && "text-muted-foreground line-through",
                  )}
                >
                  {t.name}
                </span>
                <span className="text-xs text-muted-foreground tabular-nums">
                  {projects === 0
                    ? tr("No projects")
                    : tr(
                        { one: "{count} project", other: "{count} projects" },
                        { count: projects },
                      )}
                </span>
                <span className="w-24 text-xs text-muted-foreground">
                  {tr(levelLabel[t.level] ?? msg("Unknown"))}
                </span>
                <label
                  htmlFor={`type-specification-${t.id}`}
                  className="flex items-center gap-1.5 text-xs"
                >
                  <Checkbox
                    id={`type-specification-${t.id}`}
                    disabled={!isAdmin}
                    checked={t.hasSpecification}
                    onCheckedChange={(checked) =>
                      void run({
                        type: "updateType",
                        typeId: t.id,
                        hasSpecification: checked === true,
                      })
                    }
                  />
                  {tr("Specification")}
                </label>
                {isAdmin && (
                  <Tooltip label={t.archivedAt ? tr("Restore") : tr("Archive")}>
                    <Button
                      size="icon"
                      variant="ghost"
                      aria-label={
                        t.archivedAt
                          ? tr("Restore type {name}", { name: t.name })
                          : tr("Archive type {name}", { name: t.name })
                      }
                      onClick={() =>
                        void run({
                          type: "updateType",
                          typeId: t.id,
                          archived: !t.archivedAt,
                        })
                      }
                    >
                      {t.archivedAt ? (
                        <ArchiveRestore className="size-3.5" />
                      ) : (
                        <Archive className="size-3.5" />
                      )}
                    </Button>
                  </Tooltip>
                )}
              </div>
            );
          })}
        </SettingsList>
        {creating && (
          <form
            className="flex flex-wrap items-center gap-2 border-t bg-muted/40 px-5 py-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (!draft.name.trim()) return;
              void run({
                type: "createType",
                typeId: crypto.randomUUID(),
                ...draft,
                name: draft.name.trim(),
              });
              setCreating(false);
              setDraft({ ...draft, name: "" });
            }}
          >
            <Popover
              width={180}
              trigger={(props) => (
                <button
                  {...props}
                  type="button"
                  aria-label={tr("Icon and color")}
                  className="grid size-8 place-items-center rounded-md hover:bg-muted"
                >
                  <TypeIcon
                    type={{ ...draft, name: draft.name || tr("Type") }}
                  />
                </button>
              )}
            >
              <div className="space-y-1 p-2">
                <RadioGroup<WorkItemType["icon"]>
                  aria-label={tr("Icon")}
                  value={draft.icon}
                  onValueChange={(icon) => {
                    if (icon) setDraft({ ...draft, icon });
                  }}
                  className="grid grid-cols-7 gap-1"
                >
                  {iconIds.map((icon) => (
                    <Radio
                      key={icon}
                      value={icon}
                      aria-label={tr(icons[icon])}
                      className="grid size-7 cursor-default place-items-center rounded hover:bg-muted data-checked:bg-muted"
                    >
                      <TypeIcon
                        type={{
                          icon,
                          color: draft.color,
                          name: tr(icons[icon]),
                        }}
                      />
                    </Radio>
                  ))}
                </RadioGroup>
                <RadioGroup<LabelColor>
                  aria-label={tr("Color")}
                  value={draft.color}
                  onValueChange={(color) => {
                    if (color) setDraft({ ...draft, color });
                  }}
                  className="grid grid-cols-7 gap-1"
                >
                  {labelColors.map((color) => (
                    <Radio
                      key={color}
                      value={color}
                      aria-label={tr(colorNames[color])}
                      className="grid size-7 cursor-default place-items-center rounded hover:bg-muted data-checked:bg-muted"
                    >
                      <span
                        className={cn(
                          "size-3 rounded-full",
                          labelColorClasses[color].dot,
                        )}
                      />
                    </Radio>
                  ))}
                </RadioGroup>
              </div>
            </Popover>
            <Input
              autoFocus
              className="h-8 w-44 text-sm"
              placeholder={tr("Type name, e.g. Spike")}
              value={draft.name}
              onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              aria-label={tr("Type name")}
            />
            <DropdownSelect
              className="w-36"
              value={draft.level}
              onValueChange={(value) =>
                setDraft({ ...draft, level: Number(value) })
              }
              aria-label={tr("Level")}
            >
              {levelLabel.map((l, i) => (
                <DropdownSelectOption key={i} value={i}>
                  {tr(l)}
                </DropdownSelectOption>
              ))}
            </DropdownSelect>
            <label
              htmlFor="new-type-specification"
              className="flex items-center gap-1.5 text-xs"
            >
              <Checkbox
                id="new-type-specification"
                checked={draft.hasSpecification}
                onCheckedChange={(checked) =>
                  setDraft({ ...draft, hasSpecification: checked === true })
                }
              />
              {tr("Specification")}
            </label>
            <Button size="sm" type="submit" disabled={!draft.name.trim()}>
              {tr("Create")}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              type="button"
              onClick={() => setCreating(false)}
            >
              {tr("Cancel")}
            </Button>
          </form>
        )}
        {error && (
          <div className="border-t px-5 py-3">
            <InlineError>{error}</InlineError>
          </div>
        )}
      </SettingsSection>
      {!isAdmin && (
        <ReadOnlyNotice>
          {tr("Only organization administrators can change types.")}
        </ReadOnlyNotice>
      )}
    </>
  );
}
