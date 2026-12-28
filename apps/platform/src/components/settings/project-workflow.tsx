import { useState } from "react";
import { Link } from "@lictory/platform/lib/navigation";
import {
  Archive,
  ArrowDown,
  ArrowUp,
  Plus,
  Shapes,
  Workflow,
} from "lucide-react";
import { paths } from "@lictory/core/lib/paths";
import {
  activeStatuses,
  categoryMeta,
  categoryOrder,
  type Project,
} from "@lictory/core/lib/work-items";
import {
  labelColors,
  type LabelColor,
  type StatusCategory,
  type WorkflowStatus,
} from "@lictory/core/contracts/protocol";
import { Button } from "@lictory/ui/button";
import { Checkbox } from "@lictory/ui/checkbox";
import { Input } from "@lictory/ui/input";
import { Popover, Picker } from "@lictory/ui/popover";
import { Tooltip } from "@lictory/ui/tooltip";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import {
  SettingsList,
  SettingsSection,
} from "@lictory/platform/components/workspace/settings-section";
import { StatusIcon } from "@lictory/platform/components/items/status";
import { TypeIcon } from "@lictory/platform/components/items/icons";
import { ColorDot } from "@lictory/platform/components/items/labels";
import {
  colorNames,
  SectionError,
  useCommand,
} from "@lictory/platform/components/settings/project-shared";
import { tr } from "@lictory/core/i18n/text";
import { rich } from "@lictory/core/i18n/rich";

type Run = ReturnType<typeof useCommand>["run"];

const capitalized = (text: string) => text[0]!.toUpperCase() + text.slice(1);

export function ProjectWorkflow({
  project,
  canEdit,
}: {
  project: Project;
  canEdit: boolean;
}) {
  return (
    <>
      <StatusesSection project={project} canEdit={canEdit} />
      <TypesSection project={project} canEdit={canEdit} />
    </>
  );
}

function StatusesSection({
  project,
  canEdit,
}: {
  project: Project;
  canEdit: boolean;
}) {
  const { delivery } = useWorkspace();
  const { run, error } = useCommand();
  const statuses = activeStatuses(delivery, project.id);
  const [adding, setAdding] = useState<StatusCategory>();
  const [name, setName] = useState("");
  return (
    <SettingsSection id="workflow" icon={<Workflow />} title={tr("Workflow")}>
      <div className="divide-y">
        {categoryOrder.map((category) => {
          const rows = statuses.filter((s) => s.category === category);
          return (
            <div key={category} className="px-5 py-3">
              <div className="mb-1.5 flex items-center gap-2">
                <p className="text-xs font-medium text-muted-foreground">
                  {tr(categoryMeta[category].label)}
                </p>
                {canEdit && (
                  <button
                    type="button"
                    className="ml-auto text-xs text-muted-foreground hover:text-foreground"
                    onClick={() => {
                      setAdding(category);
                      setName("");
                    }}
                  >
                    <Plus className="inline size-3" /> {tr("Add")}
                  </button>
                )}
              </div>
              {rows.length === 0 && adding !== category && (
                <p className="text-xs text-muted-foreground">{tr("None")}</p>
              )}
              <ul className="space-y-1">
                {rows.map((s) => (
                  <StatusRow
                    key={s.id}
                    projectId={project.id}
                    status={s}
                    canEdit={canEdit}
                    run={run}
                    index={statuses.indexOf(s)}
                    statuses={statuses}
                  />
                ))}
              </ul>
              {adding === category && (
                <form
                  className="mt-2 flex items-center gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!name.trim()) return;
                    void run({
                      type: "createStatus",
                      projectId: project.id,
                      statusId: crypto.randomUUID(),
                      name: name.trim(),
                      color: category === "done" ? "green" : "gray",
                      category,
                    });
                    setAdding(undefined);
                  }}
                >
                  <Input
                    autoFocus
                    className="h-8 max-w-xs text-sm"
                    placeholder={tr("Status name")}
                    maxLength={40}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    aria-label={tr("New status name")}
                  />
                  <Button size="sm" type="submit" disabled={!name.trim()}>
                    {tr("Add")}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    type="button"
                    onClick={() => setAdding(undefined)}
                  >
                    {tr("Cancel")}
                  </Button>
                </form>
              )}
            </div>
          );
        })}
      </div>
      <SectionError error={error} />
    </SettingsSection>
  );
}

const iconButton =
  "grid size-7 place-items-center rounded hover:bg-muted disabled:opacity-30";

function StatusRow({
  projectId,
  status,
  statuses,
  index,
  canEdit,
  run,
}: {
  projectId: string;
  status: WorkflowStatus;
  statuses: WorkflowStatus[];
  index: number;
  canEdit: boolean;
  run: Run;
}) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(status.name);
  const others = statuses.filter((s) => s.id !== status.id);
  const update = (
    patch: Partial<Pick<WorkflowStatus, "name" | "color" | "category">> & {
      beforeId?: string | null;
    },
  ) =>
    void run({
      type: "updateStatus",
      projectId,
      statusId: status.id,
      ...patch,
    });
  return (
    <li className="group flex h-8 items-center gap-2 text-[13px] max-sm:grid max-sm:h-auto max-sm:grid-cols-[auto_minmax(0,1fr)_auto] max-sm:gap-y-1 max-sm:py-1">
      <StatusIcon category={status.category} color={status.color} />
      {editing ? (
        <form
          className="flex min-w-0 flex-1 items-center gap-2 max-sm:col-span-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim() && name.trim() !== status.name)
              update({ name: name.trim() });
            setEditing(false);
          }}
        >
          <Input
            autoFocus
            className="h-7 max-w-xs text-sm"
            maxLength={40}
            value={name}
            onChange={(e) => setName(e.target.value)}
            aria-label={tr("Status name")}
          />
          <Button size="sm" type="submit">
            {tr("Save")}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            type="button"
            onClick={() => {
              setName(status.name);
              setEditing(false);
            }}
          >
            {tr("Cancel")}
          </Button>
        </form>
      ) : (
        <span className="flex-1 truncate">{status.name}</span>
      )}
      {canEdit && !editing && (
        <>
          <div className="flex items-center gap-0.5 max-sm:col-span-3 max-sm:row-start-2 max-sm:flex-wrap max-sm:justify-between sm:opacity-0 sm:group-hover:opacity-100 sm:focus-within:opacity-100 pointer-coarse:opacity-100">
            <Popover
              width={180}
              align="end"
              trigger={(props) => (
                <button
                  {...props}
                  type="button"
                  aria-label={tr("Color of {status}", { status: status.name })}
                  className={iconButton}
                >
                  <ColorDot color={status.color} />
                </button>
              )}
            >
              <Picker
                title={tr("Color")}
                hideSearch
                options={labelColors.map((c) => ({
                  value: c,
                  label: capitalized(tr(colorNames[c])),
                  icon: <ColorDot color={c} />,
                }))}
                value={status.color}
                onSelect={(color: LabelColor) => update({ color })}
              />
            </Popover>
            <Popover
              width={200}
              align="end"
              trigger={(props) => (
                <Button {...props} size="sm" variant="ghost">
                  {tr(categoryMeta[status.category].label)}
                </Button>
              )}
            >
              <Picker
                title={tr("Category")}
                hideSearch
                options={categoryOrder.map((c) => ({
                  value: c,
                  label: tr(categoryMeta[c].label),
                }))}
                value={status.category}
                onSelect={(category: StatusCategory) =>
                  category !== status.category && update({ category })
                }
              />
            </Popover>
            <button
              type="button"
              aria-label={tr("Move {status} up", { status: status.name })}
              disabled={index === 0}
              className={iconButton}
              onClick={() => update({ beforeId: statuses[index - 1]!.id })}
            >
              <ArrowUp className="size-3.5" />
            </button>
            <button
              type="button"
              aria-label={tr("Move {status} down", { status: status.name })}
              disabled={index === statuses.length - 1}
              className={iconButton}
              onClick={() =>
                update({ beforeId: statuses[index + 2]?.id ?? null })
              }
            >
              <ArrowDown className="size-3.5" />
            </button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setName(status.name);
                setEditing(true);
              }}
            >
              {tr("Rename")}
            </Button>
          </div>
          <Popover
            width={260}
            align="end"
            disabled={others.length === 0}
            trigger={(props) => (
              <Tooltip label={tr("Archive")}>
                <Button
                  {...props}
                  size="icon"
                  variant="ghost"
                  aria-label={tr("Archive status {status}", {
                    status: status.name,
                  })}
                >
                  <Archive className="size-3.5" />
                </Button>
              </Tooltip>
            )}
          >
            {(close) => (
              <Picker
                title={tr("Move {status} items to", { status: status.name })}
                hideSearch
                options={others.map((s) => ({
                  value: s.id,
                  label: s.name,
                  icon: <StatusIcon category={s.category} color={s.color} />,
                  hint: tr(categoryMeta[s.category].label),
                }))}
                onSelect={(replacementId) => {
                  void run({
                    type: "archiveStatus",
                    projectId,
                    statusId: status.id,
                    replacementId,
                  });
                  close();
                }}
              />
            )}
          </Popover>
        </>
      )}
    </li>
  );
}

function TypesSection({
  project,
  canEdit,
}: {
  project: Project;
  canEdit: boolean;
}) {
  const { delivery, isAdmin, organization } = useWorkspace();
  const { run, error } = useCommand();
  const enabled = delivery.projectTypes.get(project.id) ?? new Set<string>();
  const types = [...delivery.types.values()]
    .filter(
      (t) => !t.archivedAt && (organization.parts.work || !t.hasSpecification),
    )
    .sort((a, b) => b.level - a.level || a.position - b.position);
  return (
    <SettingsSection
      id="types"
      icon={<Shapes />}
      title={tr("Work item types")}
      description={
        isAdmin && organization.parts.work ? (
          <>
            {rich("Managed in <link>organization settings</link>.", {
              link: (text) => (
                <Link
                  href={paths.settings(organization.slug, "types")}
                  className="underline underline-offset-2 hover:text-foreground"
                >
                  {text}
                </Link>
              ),
            })}
          </>
        ) : undefined
      }
    >
      <SettingsList isEmpty={types.length === 0} empty={tr("No types")}>
        {types.map((t) => (
          <label
            key={t.id}
            className="flex items-center gap-3 px-5 py-2.5 text-[13px]"
          >
            <Checkbox
              disabled={!canEdit}
              checked={enabled.has(t.id)}
              onCheckedChange={(checked) =>
                void run({
                  type: "setProjectType",
                  projectId: project.id,
                  typeId: t.id,
                  enabled: checked === true,
                })
              }
            />
            <TypeIcon type={t} />
            <span className="flex-1 font-medium">{t.name}</span>
            {organization.parts.work && (
              <span className="text-xs text-muted-foreground">
                {t.hasSpecification ? tr("Specification") : tr("Plain work")}
              </span>
            )}
          </label>
        ))}
      </SettingsList>
      <SectionError error={error} />
    </SettingsSection>
  );
}
