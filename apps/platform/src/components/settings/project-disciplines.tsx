import { useState } from "react";
import { Input as InputPrimitive } from "@ui-sdk/react/input";
import { Link } from "@lictory/platform/lib/navigation";
import {
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
} from "@ui-sdk/react/collapsible";
import {
  Archive,
  ArchiveRestore,
  ChevronRight,
  Plus,
  ShieldCheck,
} from "lucide-react";
import { cn } from "@lictory/core/lib/utils";
import { paths } from "@lictory/core/lib/paths";
import type { Project } from "@lictory/core/lib/work-items";
import {
  capabilityKeys,
  noCapabilities,
  type Capabilities,
  type Discipline,
} from "@lictory/core/contracts/protocol";
import { Button } from "@lictory/ui/button";
import { Checkbox } from "@lictory/ui/checkbox";
import { Input } from "@lictory/ui/input";
import { Badge } from "@lictory/ui/primitives";
import { Tooltip } from "@lictory/ui/tooltip";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import {
  SettingsList,
  SettingsSection,
} from "@lictory/platform/components/workspace/settings-section";
import {
  SectionError,
  useCommand,
} from "@lictory/platform/components/settings/project-shared";
import { msg, tr, trc, type Message } from "@lictory/core/i18n/text";
import { rich } from "@lictory/core/i18n/rich";

export const capabilityMeta: Record<
  keyof Capabilities,
  { label: Message; description: Message }
> = {
  editSpecifications: {
    label: msg("Edit specifications"),
    description: msg(
      "Create spec-backed items, revise the main specification, restore revisions and merge suggestions.",
    ),
  },
  changeProperties: {
    label: msg("Change properties"),
    description: msg(
      "Status, priority, owner, parent, labels, milestones, sprints, ordering and archiving.",
    ),
  },
  requestReviews: {
    label: msg("Request reviews", "ability"),
    description: msg(
      "Ask a discipline to review a revision, or cancel a request.",
    ),
  },
  review: {
    label: msg("Can be asked to review"),
    description: msg("Reviews can be requested from this discipline."),
  },
};

export function ProjectDisciplines({
  project,
  canEdit,
}: {
  project: Project;
  canEdit: boolean;
}) {
  const { directory, organization } = useWorkspace();
  const { run, error } = useCommand();
  const [creating, setCreating] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const all = directory.disciplines.filter((d) => d.projectId === project.id);
  const archived = all.filter((d) => d.archivedAt);
  const shown = all.filter((d) => showArchived || !d.archivedAt);
  return (
    <SettingsSection
      id="disciplines"
      icon={<ShieldCheck />}
      title={tr("Disciplines")}
      description={
        <>
          {rich(
            "People get the combined abilities of their disciplines. <link>Assign people</link>",
            {
              link: (text) => (
                <Link
                  href={paths.projectSettings(
                    organization.slug,
                    project.key,
                    "members",
                  )}
                  className="underline underline-offset-2 hover:text-foreground"
                >
                  {text}
                </Link>
              ),
            },
          )}
        </>
      }
      action={
        canEdit && !creating ? (
          <Button
            size="sm"
            variant="secondary"
            onClick={() => setCreating(true)}
          >
            <Plus className="size-3.5" /> {tr("Add discipline")}
          </Button>
        ) : undefined
      }
    >
      {creating && (
        <NewDiscipline
          onCancel={() => setCreating(false)}
          onCreate={async (draft) => {
            const ok = await run({
              type: "createDiscipline",
              projectId: project.id,
              disciplineId: crypto.randomUUID(),
              ...draft,
            });
            if (ok) setCreating(false);
          }}
        />
      )}
      {shown.length > 0 && <AbilityLegend />}
      <SettingsList isEmpty={shown.length === 0} empty={tr("No disciplines")}>
        {shown.map((d) => (
          <DisciplineRow
            key={d.id}
            discipline={d}
            canEdit={canEdit}
            update={(patch) =>
              void run({
                type: "updateDiscipline",
                projectId: project.id,
                disciplineId: d.id,
                ...patch,
              })
            }
          />
        ))}
      </SettingsList>
      {archived.length > 0 && (
        <div className="border-t px-5 py-2">
          <Button
            size="sm"
            variant="ghost"
            onClick={() => setShowArchived((v) => !v)}
          >
            {showArchived
              ? trc("feminine", "Hide archived ({count})", {
                  count: archived.length,
                })
              : trc("feminine", "Show archived ({count})", {
                  count: archived.length,
                })}
          </Button>
        </div>
      )}
      <SectionError error={error} />
    </SettingsSection>
  );
}

// What each ability allows, said once for the page rather than under every
// discipline's checkboxes.
function AbilityLegend() {
  return (
    <Collapsible className="border-b px-5 py-2.5 text-[13px]">
      <CollapsibleTrigger className="group inline-flex cursor-pointer items-center gap-1 text-muted-foreground select-none hover:text-foreground">
        <ChevronRight
          aria-hidden
          className="size-3.5 transition-transform duration-150 group-data-open:rotate-90"
        />
        {tr("What each ability allows")}
      </CollapsibleTrigger>
      <CollapsiblePanel>
        <dl className="mt-2 grid gap-x-4 gap-y-1.5 sm:grid-cols-[auto_1fr]">
          {capabilityKeys.map((key) => (
            <div key={key} className="contents">
              <dt className="font-medium">
                {trc("ability", capabilityMeta[key].label)}
              </dt>
              <dd className="text-muted-foreground">
                {tr(capabilityMeta[key].description)}
              </dd>
            </div>
          ))}
        </dl>
      </CollapsiblePanel>
    </Collapsible>
  );
}

function CapabilityToggles({
  value,
  disabled,
  onChange,
  name,
  detailed = false,
}: {
  value: Capabilities;
  disabled: boolean;
  onChange: (next: Capabilities) => void;
  name: string;
  /** Each ability's description under its label (when creating one). */
  detailed?: boolean;
}) {
  if (!detailed)
    // One line of abilities per discipline, so "can QA review?" is read
    // from QA's row; the legend above says what each one allows.
    return (
      <div className="flex flex-wrap gap-x-5 gap-y-2">
        {capabilityKeys.map((key) => (
          <label
            key={key}
            title={tr(capabilityMeta[key].description)}
            className={cn(
              "flex items-center gap-2 text-[13px]",
              disabled && "cursor-default",
              !value[key] && "text-muted-foreground",
            )}
          >
            <Checkbox
              disabled={disabled}
              checked={value[key]}
              aria-label={`${name}: ${trc("ability", capabilityMeta[key].label)}`}
              onCheckedChange={(checked) =>
                onChange({ ...value, [key]: checked === true })
              }
            />
            {trc("ability", capabilityMeta[key].label)}
          </label>
        ))}
      </div>
    );
  return (
    <div className="grid gap-x-4 gap-y-1.5 sm:grid-cols-2">
      {capabilityKeys.map((key) => (
        <label
          key={key}
          title={tr(capabilityMeta[key].description)}
          className={cn(
            "flex items-start gap-2 text-[13px]",
            disabled && "cursor-default",
          )}
        >
          <Checkbox
            className="mt-0.5"
            disabled={disabled}
            checked={value[key]}
            aria-label={`${name}: ${trc("ability", capabilityMeta[key].label)}`}
            onCheckedChange={(checked) =>
              onChange({ ...value, [key]: checked === true })
            }
          />
          <span>
            {trc("ability", capabilityMeta[key].label)}
            <span className="block text-xs text-muted-foreground">
              {tr(capabilityMeta[key].description)}
            </span>
          </span>
        </label>
      ))}
    </div>
  );
}

function DisciplineRow({
  discipline: d,
  canEdit,
  update,
}: {
  discipline: Discipline;
  canEdit: boolean;
  update: (patch: {
    name?: string;
    description?: string | null;
    capabilities?: Capabilities;
    archived?: boolean;
  }) => void;
}) {
  const editable = canEdit && !d.archivedAt;
  return (
    <div className={cn("space-y-2 px-5 py-3", d.archivedAt && "opacity-70")}>
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex items-center gap-2">
            <InputPrimitive
              key={d.name}
              defaultValue={d.name}
              disabled={!editable}
              maxLength={60}
              aria-label={tr("Discipline name {name}", { name: d.name })}
              className="h-7 min-w-0 flex-1 rounded-md bg-transparent px-1 text-[13px] font-semibold outline-none focus:bg-muted enabled:hover:bg-muted touch:text-base"
              onBlur={(e) => {
                const name = e.currentTarget.value.trim();
                if (name && name !== d.name) update({ name });
                else e.currentTarget.value = d.name;
              }}
              onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
            />
            {d.archivedAt && <Badge>{trc("feminine", "Archived")}</Badge>}
            <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
              {tr(
                { one: "{count} member", other: "{count} members" },
                { count: d.userIds.length },
              )}
            </span>
          </div>
          <InputPrimitive
            key={d.description ?? ""}
            defaultValue={d.description ?? ""}
            disabled={!editable}
            maxLength={500}
            placeholder={
              editable ? tr("Add a description") : tr("No description")
            }
            aria-label={tr("Description of {name}", { name: d.name })}
            className="h-7 w-full rounded-md bg-transparent px-1 text-xs text-muted-foreground outline-none placeholder:text-placeholder focus:bg-muted enabled:hover:bg-muted touch:text-base"
            onBlur={(e) => {
              const description = e.currentTarget.value.trim() || null;
              if (description !== (d.description ?? null))
                update({ description });
            }}
            onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
          />
        </div>
        {canEdit && (
          <Tooltip label={d.archivedAt ? tr("Restore") : tr("Archive")}>
            <Button
              size="icon"
              variant="ghost"
              aria-label={
                d.archivedAt
                  ? tr("Restore discipline {name}", { name: d.name })
                  : tr("Archive discipline {name}", { name: d.name })
              }
              onClick={() => update({ archived: !d.archivedAt })}
            >
              {d.archivedAt ? (
                <ArchiveRestore className="size-3.5" />
              ) : (
                <Archive className="size-3.5" />
              )}
            </Button>
          </Tooltip>
        )}
      </div>
      <div className="pl-1">
        <CapabilityToggles
          name={d.name}
          value={d.capabilities}
          disabled={!editable}
          onChange={(capabilities) => update({ capabilities })}
        />
      </div>
    </div>
  );
}

function NewDiscipline({
  onCreate,
  onCancel,
}: {
  onCreate: (draft: {
    name: string;
    description?: string;
    capabilities: Capabilities;
  }) => Promise<void>;
  onCancel: () => void;
}) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [capabilities, setCapabilities] = useState<Capabilities>({
    ...noCapabilities,
    review: true,
  });
  return (
    <form
      className="space-y-3 border-b bg-muted/40 px-5 py-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (!name.trim()) return;
        void onCreate({
          name: name.trim(),
          description: description.trim() || undefined,
          capabilities,
        });
      }}
    >
      <div className="flex flex-wrap gap-2">
        <Input
          autoFocus
          className="h-8 w-48 text-sm"
          placeholder={tr("Name, e.g. Security")}
          maxLength={60}
          value={name}
          onChange={(e) => setName(e.target.value)}
          aria-label={tr("Discipline name")}
        />
        <Input
          className="h-8 min-w-0 flex-1 text-sm"
          placeholder={tr("Description (optional)")}
          maxLength={500}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          aria-label={tr("Discipline description")}
        />
      </div>
      <CapabilityToggles
        name={tr("New discipline")}
        value={capabilities}
        disabled={false}
        onChange={setCapabilities}
        detailed
      />
      <div className="flex gap-2">
        <Button size="sm" type="submit" disabled={!name.trim()}>
          {tr("Create discipline")}
        </Button>
        <Button size="sm" variant="ghost" type="button" onClick={onCancel}>
          {tr("Cancel")}
        </Button>
      </div>
    </form>
  );
}
