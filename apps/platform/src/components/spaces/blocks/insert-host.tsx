import { useId, useState, useSyncExternalStore } from "react";
import { iterationLabel } from "@lictory/core/contracts/protocol";
import { identifier, isTopLevel, typeOf } from "@lictory/core/lib/work-items";
import type { WorkListFilter } from "@lictory/core/spaces/document/schema";
import type { WorkListAttrs } from "@lictory/core/spaces/document/blocks";
import { Button } from "@lictory/ui/button";
import { Input } from "@lictory/ui/input";
import { toast } from "@lictory/ui/toast";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@lictory/ui/select";
import { mayName } from "@lictory/platform/components/workspace/readers";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import {
  Dialog,
  Field,
  RadioCards,
} from "@lictory/platform/components/spaces/dialog";
import {
  blockRequests,
  insertBlockAt,
  type BlockRequest,
} from "@lictory/platform/components/spaces/blocks/insert-store";
import { findBlock } from "@lictory/platform/components/spaces/blocks/anchor";
import { msg, tr, type Message } from "@lictory/core/i18n/text";

// The dialog behind "/" → Work list. Mounted once beside
// the page; they insert into the editor that asked, as an ordinary edit of
// its draft (undo removes it).

export function BlockInsertHost({
  defaultProjectId,
}: {
  defaultProjectId: string | null;
}) {
  const request = useSyncExternalStore(
    blockRequests.subscribe,
    blockRequests.get,
    () => null,
  );
  if (!request) return null;
  const close = () => {
    blockRequests.close();
    if (!request.editor.isDestroyed) request.editor.commands.focus();
  };
  return (
    <WorkListDialog
      request={request}
      defaultProjectId={defaultProjectId}
      onClose={close}
    />
  );
}

const filterOptions: { value: WorkListFilter; label: Message }[] = [
  { value: "epic-children", label: msg("An epic’s work") },
  { value: "iteration", label: msg("A sprint") },
  { value: "label", label: msg("A label") },
  { value: "referenced", label: msg("Work this page mentions") },
];

function WorkListDialog({
  request,
  defaultProjectId,
  onClose,
}: {
  request: BlockRequest;
  defaultProjectId: string | null;
  onClose: () => void;
}) {
  const { projects, items, delivery, labels, directory } = useWorkspace();
  const existing = request.existing?.attrs;
  const active = projects.filter(
    (p) => !p.archivedAt && mayName(directory, defaultProjectId, p.id),
  );
  const [filter, setFilter] = useState<WorkListFilter>(
    existing?.filter ?? "epic-children",
  );
  const [projectId, setProjectId] = useState<string>(
    existing?.projectId ??
      (active.some((p) => p.id === defaultProjectId)
        ? defaultProjectId!
        : (active[0]?.id ?? "")),
  );
  const [filterId, setFilterId] = useState<string>(existing?.filterId ?? "");
  const [title, setTitle] = useState(existing?.title ?? "");
  const titleId = useId();
  const project = active.find((p) => p.id === projectId);
  const choices = (() => {
    if (filter === "epic-children")
      return items
        .filter(
          (i) =>
            i.projectId === projectId &&
            !i.archivedAt &&
            isTopLevel(typeOf(delivery, i)),
        )
        .map((i) => ({
          value: i.id,
          label: `${identifier(project, i.number)} ${i.title}`,
        }));
    if (filter === "iteration")
      return [...delivery.iterations.values()]
        .filter((i) => i.projectId === projectId)
        .sort((a, b) => b.number - a.number)
        .map((i) => ({
          value: i.id,
          label: [
            iterationLabel(i, project?.iterationMode),
            i.state === "active"
              ? tr("active")
              : i.state === "completed"
                ? tr("completed")
                : null,
          ]
            .filter(Boolean)
            .join(" · "),
        }));
    if (filter === "label")
      return labels
        .filter((l) => l.projectId === projectId && !l.archivedAt)
        .map((l) => ({ value: l.id, label: l.name }));
    return [];
  })();
  const needsTarget = filter !== "referenced";
  const ready =
    !needsTarget || (projectId && choices.some((c) => c.value === filterId));
  const submit = () => {
    if (!ready) return;
    const attrs: WorkListAttrs = {
      projectId: needsTarget ? projectId : null,
      filter,
      filterId: needsTarget ? filterId : null,
      title: title.trim() || null,
    };
    const { editor } = request;
    blockRequests.close();
    if (editor.isDestroyed) return;
    const { existing } = request;
    if (existing) {
      const changed = editor
        .chain()
        .focus()
        .command(({ tr }) => {
          // The list as it is now: by its id, since others may have moved
          // it (or deleted it) while the dialog was open.
          const pos = existing.id
            ? findBlock(tr.doc, existing.id, "workList")
            : existing.pos;
          const node = pos === undefined ? null : tr.doc.nodeAt(pos);
          if (pos === undefined || node?.type.name !== "workList") return false;
          tr.setNodeMarkup(pos, undefined, { ...node.attrs, ...attrs });
          return true;
        })
        .run();
      if (!changed)
        toast({
          title: tr("The work list was not changed"),
          description: tr("Someone removed it from the draft meanwhile."),
          type: "error",
        });
    } else insertBlockAt(editor, request.anchor, { type: "workList", attrs });
  };
  const target =
    filter === "epic-children"
      ? {
          label: tr("Epic"),
          choose: tr("Choose epic"),
          none: tr("No epics in this project"),
        }
      : filter === "iteration"
        ? {
            label: tr("Sprint"),
            choose: tr("Choose sprint"),
            none: tr("No sprints in this project"),
          }
        : {
            label: tr("Label"),
            choose: tr("Choose label"),
            none: tr("No labels in this project"),
          };
  return (
    <Dialog
      title={existing ? tr("Change work list") : tr("Insert a work list")}
      description={tr("Each reader sees only the items they can access.")}
      onClose={onClose}
      onSubmit={submit}
      width="max-w-lg"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {tr("Cancel")}
          </Button>
          <Button type="submit" disabled={!ready}>
            {existing ? tr("Save") : tr("Insert list")}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <RadioCards
          legend={tr("Show")}
          name="work-list-filter"
          value={filter}
          options={filterOptions.map((o) => ({ ...o, label: tr(o.label) }))}
          onChange={(value) => {
            setFilter(value);
            setFilterId("");
          }}
        />
        {needsTarget && (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={tr("Project")}>
              <Select
                value={projectId}
                onValueChange={(value) => {
                  setProjectId(value);
                  setFilterId("");
                }}
              >
                <SelectTrigger aria-label={tr("Project")} className="w-full">
                  <SelectValue placeholder={tr("Choose a project")} />
                </SelectTrigger>
                <SelectContent>
                  {active.map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      {p.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field label={target.label}>
              <Select value={filterId} onValueChange={setFilterId}>
                <SelectTrigger
                  aria-label={target.label}
                  className="w-full"
                  disabled={!choices.length}
                >
                  <SelectValue
                    placeholder={choices.length ? target.choose : target.none}
                  />
                </SelectTrigger>
                <SelectContent>
                  {choices.map((c) => (
                    <SelectItem key={c.value} value={c.value}>
                      {c.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          </div>
        )}
        <Field label={tr("Title")} htmlFor={titleId} optional>
          <Input
            id={titleId}
            value={title}
            maxLength={200}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={tr("Named after what it lists")}
            autoComplete="off"
          />
        </Field>
      </div>
    </Dialog>
  );
}
