import { Link } from "@lictory/platform/lib/navigation";
import { useMemo, useState } from "react";
import { Plus, Repeat, Users, X } from "lucide-react";
import { cn } from "@lictory/core/lib/utils";
import { paths } from "@lictory/core/lib/paths";
import {
  canParent,
  enabledTypes,
  identifier,
  projectTeams,
  typeOf,
  type Project,
} from "@lictory/core/lib/work-items";
import {
  estimateOptions,
  iterationLabel,
  type RelationKind,
  type WorkItem,
} from "@lictory/core/contracts/protocol";
import { Popover, Picker } from "@lictory/ui/popover";
import { SectionLabel } from "@lictory/ui/primitives";
import { Button } from "@lictory/ui/button";
import { mayName } from "@lictory/platform/components/workspace/readers";
import {
  useDelivery,
  useWorkspace,
} from "@lictory/platform/components/workspace/provider";
import { TypeIcon } from "@lictory/platform/components/items/icons";
import { IssueStatus } from "@lictory/platform/components/items/status";
import { tr, intlLocale, trc } from "@lictory/core/i18n/text";

const trigger =
  "inline-flex h-7 max-w-full items-center gap-1.5 truncate rounded-md px-1.5 text-[13px] outline-none hover:bg-muted focus-ring disabled:pointer-events-none";

export function TypePicker({
  item,
  onChange,
}: {
  item: WorkItem;
  onChange?: (typeId: string) => void;
}) {
  const delivery = useDelivery();
  const { items, organization } = useWorkspace();
  const type = typeOf(delivery, item);
  const parent = item.parentId
    ? items.find((i) => i.id === item.parentId)
    : undefined;
  const childLevels = items
    .filter((i) => i.parentId === item.id && !i.archivedAt)
    .map((i) => typeOf(delivery, i).level);
  // Only offer types that keep the hierarchy valid; the server enforces it too.
  const options = enabledTypes(delivery, item.projectId).filter(
    (t) =>
      (organization.parts.work || !t.hasSpecification) &&
      (!parent || canParent(typeOf(delivery, parent), t)) &&
      childLevels.every((level) => level < t.level),
  );
  const content = (
    <>
      <TypeIcon type={type} />
      <span className="truncate">{type.name}</span>
    </>
  );
  if (!onChange) return <span className={trigger}>{content}</span>;
  return (
    <Popover
      width={220}
      trigger={(props) => (
        <button
          {...props}
          aria-label={tr("Type: {type}", { type: type.name })}
          className={trigger}
        >
          {content}
        </button>
      )}
    >
      <Picker
        title={tr("Type")}
        options={options.map((t) => ({
          value: t.id,
          label: t.name,
          icon: <TypeIcon type={t} />,
          hint: t.hasSpecification ? tr("Specification") : undefined,
        }))}
        value={item.typeId}
        onSelect={onChange}
      />
    </Popover>
  );
}

export function TeamPicker({
  teamId,
  projectId,
  onChange,
}: {
  teamId: string | null;
  projectId: string;
  onChange?: (teamId: string | null) => void;
}) {
  const delivery = useDelivery();
  const team = teamId ? delivery.teams.get(teamId) : undefined;
  const content = (
    <>
      <Users className="size-3.5 text-muted-foreground" />
      <span className={cn("truncate", !team && "text-muted-foreground")}>
        {team?.name ?? tr("No team")}
      </span>
    </>
  );
  if (!onChange) return <span className={trigger}>{content}</span>;
  return (
    <Popover
      width={220}
      trigger={(props) => (
        <button
          {...props}
          aria-label={tr("Team: {team}", { team: team?.name ?? tr("No team") })}
          className={trigger}
        >
          {content}
        </button>
      )}
    >
      <Picker
        title={tr("Team")}
        options={[
          { value: "none", label: tr("No team") },
          ...projectTeams(delivery, projectId)
            .filter((t) => !t.archivedAt)
            .map((t) => ({ value: t.id, label: t.name })),
        ]}
        value={teamId ?? "none"}
        onSelect={(v) => onChange(v === "none" ? null : v)}
      />
    </Popover>
  );
}

// "No sprint", like "No priority": "Backlog" is also a workflow status, and
// the two sat two rows apart meaning different things.
export function noIterationLabel(mode: Project["iterationMode"]) {
  return mode === "automatic" ? tr("No cycle") : tr("No sprint");
}

export function IterationPicker({
  item,
  onChange,
}: {
  item: WorkItem;
  onChange?: (iterationId: string | null) => void;
}) {
  const delivery = useDelivery();
  const { projects } = useWorkspace();
  const project = projects.find((p) => p.id === item.projectId);
  const current = item.iterationId
    ? delivery.iterations.get(item.iterationId)
    : undefined;
  if (!project || project.iterationMode === "off") return null;
  const options = [...delivery.iterations.values()]
    .filter((i) => i.projectId === project.id && i.state !== "completed")
    .sort((a, b) => a.number - b.number);
  const none = noIterationLabel(project.iterationMode);
  const content = (
    <>
      <Repeat className="size-3.5 text-muted-foreground" />
      <span className={cn("truncate", !current && "text-muted-foreground")}>
        {current ? iterationLabel(current, project?.iterationMode) : none}
      </span>
    </>
  );
  if (!onChange || current?.state === "completed")
    return <span className={trigger}>{content}</span>;
  return (
    <Popover
      width={240}
      trigger={(props) => (
        <button
          {...props}
          aria-label={tr("Sprint: {name}", {
            name: current
              ? iterationLabel(current, project?.iterationMode)
              : none,
          })}
          className={trigger}
        >
          {content}
        </button>
      )}
    >
      <Picker
        title={
          project.iterationMode === "automatic" ? tr("Cycle") : tr("Sprint")
        }
        options={[
          { value: "none", label: none, hint: tr("In the backlog") },
          ...options.map((i) => ({
            value: i.id,
            label: iterationLabel(i, project?.iterationMode),
            hint: i.state === "active" ? tr("Active") : shortRange(i),
          })),
        ]}
        value={item.iterationId ?? "none"}
        onSelect={(v) => onChange(v === "none" ? null : v)}
      />
    </Popover>
  );
}

export function EstimatePicker({
  item,
  onChange,
}: {
  item: WorkItem;
  onChange?: (estimate: number | null) => void;
}) {
  const { projects } = useWorkspace();
  const project = projects.find((p) => p.id === item.projectId);
  const scale = project?.estimateScale ?? "none";
  if (scale === "none") return null;
  const options = estimateOptions[scale];
  const label =
    item.estimate === null
      ? tr("No estimate")
      : (options.find((o) => o.value === item.estimate)?.label ??
        String(item.estimate));
  // What the control shows is also what it is called (voice control users
  // say what they see): "5 pts", named "Estimate: 5 pts".
  const shown =
    item.estimate !== null && scale !== "tshirt"
      ? tr("{points} pts", { points: label })
      : label;
  const content = (
    <span className={cn(item.estimate === null && "text-muted-foreground")}>
      {shown}
    </span>
  );
  if (!onChange) return <span className={trigger}>{content}</span>;
  return (
    <Popover
      width={180}
      trigger={(props) => (
        <button
          {...props}
          aria-label={tr("Estimate: {estimate}", { estimate: shown })}
          className={trigger}
        >
          {content}
        </button>
      )}
    >
      <Picker
        title={tr("Estimate")}
        hideSearch
        options={[
          { value: "none", label: tr("No estimate") },
          ...options.map((o) => ({ value: String(o.value), label: o.label })),
        ]}
        value={item.estimate === null ? "none" : String(item.estimate)}
        onSelect={(v) => onChange(v === "none" ? null : Number(v))}
      />
    </Popover>
  );
}

export function shortRange(i: { startsAt: string; endsAt: string }) {
  const f = (iso: string) =>
    new Date(iso).toLocaleDateString(intlLocale(), {
      month: "short",
      day: "numeric",
      timeZone: "UTC",
    });
  // Iterations end at the start of `endsAt`; show the last working day.
  return `${f(i.startsAt)} – ${f(new Date(new Date(i.endsAt).getTime() - 86_400_000).toISOString())}`;
}

const relationLabel = (kind: RelationKind, outgoing: boolean) =>
  kind === "blocks"
    ? outgoing
      ? tr("Blocks")
      : tr("Blocked by")
    : kind === "duplicates"
      ? outgoing
        ? tr("Duplicates")
        : tr("Duplicated by")
      : tr("Related to");

// Relations are directed rows; inverse labels are derived for display.
export function Relations({
  item,
  canChange,
}: {
  item: WorkItem;
  canChange: boolean;
}) {
  const { relations, items, projects, directory, organization, mutate } =
    useWorkspace();
  const delivery = useDelivery();
  const [adding, setAdding] = useState<RelationKind>();
  const mine = useMemo(
    () =>
      relations
        .filter((r) => r.fromId === item.id || r.toId === item.id)
        .map((r) => {
          const outgoing = r.fromId === item.id;
          const other = items.find(
            (i) => i.id === (outgoing ? r.toId : r.fromId),
          );
          return { relation: r, outgoing, other };
        })
        .filter((x) => x.other),
    [relations, items, item.id],
  );
  const groups = new Map<string, typeof mine>();
  for (const x of mine) {
    const label = relationLabel(x.relation.kind, x.outgoing);
    groups.set(label, [...(groups.get(label) ?? []), x]);
  }
  const candidates = items
    .filter(
      (i) =>
        i.id !== item.id &&
        !i.archivedAt &&
        mayName(directory, item.projectId, i.projectId) &&
        !mine.some((m) => m.other?.id === i.id),
    )
    .slice(0, 500);
  const projectOf = (i: WorkItem) => projects.find((p) => p.id === i.projectId);
  if (!mine.length && !canChange) return null;
  return (
    <div>
      <div className="mb-2 flex items-center gap-2">
        <SectionLabel>{tr("Relations")}</SectionLabel>
        {canChange && (
          <Popover
            width={300}
            align="end"
            trigger={(props) => (
              <Button {...props} variant="ghost" size="sm" className="ml-auto">
                <Plus className="size-3.5" /> {trc("verb", "Link")}
              </Button>
            )}
          >
            {(close) =>
              adding ? (
                <Picker
                  title={`${relationLabel(adding, true)}…`}
                  placeholder={tr("Search by title or identifier")}
                  options={candidates.map((i) => ({
                    value: i.id,
                    label: i.title,
                    hint: identifier(projectOf(i), i.number),
                    icon: <TypeIcon type={typeOf(delivery, i)} />,
                  }))}
                  onSelect={(toId) => {
                    void mutate({
                      type: "addRelation",
                      workItemId: item.id,
                      relationId: crypto.randomUUID(),
                      toId,
                      kind: adding,
                    });
                    setAdding(undefined);
                    close();
                  }}
                />
              ) : (
                <Picker
                  title={tr("Relation")}
                  hideSearch
                  options={(["blocks", "relates", "duplicates"] as const).map(
                    (k) => ({ value: k, label: relationLabel(k, true) }),
                  )}
                  onSelect={(k) => setAdding(k)}
                />
              )
            }
          </Popover>
        )}
      </div>
      {mine.length === 0 ? null : (
        <div className="space-y-3">
          {[...groups.entries()].map(([label, rows]) => (
            <div key={label}>
              <p className="mb-1 text-xs text-muted-foreground">{label}</p>
              <ul className="overflow-hidden rounded-md border">
                {rows.map(({ relation, other }) => {
                  const project = projectOf(other!);
                  return (
                    <li
                      key={relation.id}
                      className="group relative flex h-9 items-center gap-2 border-b px-2 text-[13px] last:border-b-0 hover:bg-muted/50"
                    >
                      <IssueStatus
                        projectId={other!.projectId}
                        statusId={other!.statusId}
                        compact
                      />
                      <TypeIcon type={typeOf(delivery, other!)} />
                      <span className="w-16 shrink-0 font-mono text-xs text-muted-foreground">
                        {identifier(project, other!.number)}
                      </span>
                      {project && (
                        <Link
                          href={paths.item(
                            organization.slug,
                            project.key,
                            identifier(project, other!.number),
                          )}
                          className="min-w-0 flex-1 truncate after:absolute after:inset-0"
                        >
                          {other!.title}
                        </Link>
                      )}
                      {canChange && (
                        <button
                          aria-label={tr("Remove relation")}
                          className="relative z-10 grid size-6 place-items-center rounded text-muted-foreground opacity-0 group-hover:opacity-100 hover:bg-muted hover:text-foreground focus-visible:opacity-100"
                          onClick={() =>
                            void mutate({
                              type: "removeRelation",
                              workItemId: item.id,
                              relationId: relation.id,
                            })
                          }
                        >
                          <X className="size-3.5" />
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
