import { useEffect, useRef, useState } from "react";
import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
} from "@ui-sdk/react/dialog";
import { Input } from "@ui-sdk/react/input";
import { useRouter } from "@lictory/platform/lib/navigation";
import { X } from "lucide-react";
import { EpicPicker } from "@lictory/platform/components/items/epic-picker";
import { TypeIcon } from "@lictory/platform/components/items/icons";
import { Button } from "@lictory/ui/button";
import { dialogBackdropClass, dialogPanelClass } from "@lictory/ui/dialog";
import { popupContainer } from "@lictory/ui/popup";
import { MarkdownEditor } from "@lictory/platform/components/editor/markdown-editor";
import { Kbd } from "@lictory/ui/primitives";
import { Popover, Picker } from "@lictory/ui/popover";
import { cn } from "@lictory/core/lib/utils";
import { paths } from "@lictory/core/lib/paths";
import {
  enabledTypes,
  isTopLevel,
  projectTeams,
  typeLevels,
  typeOf,
} from "@lictory/core/lib/work-items";
import { Place } from "@lictory/platform/components/workspace/place";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import { useShell } from "@lictory/platform/components/workspace/shell";
import { tr, errorText } from "@lictory/core/i18n/text";
import { rich } from "@lictory/core/i18n/rich";

export type QuickCreateOptions = {
  // A proposal starts refinement; work defaults to a lightweight delivery type.
  intent?: "proposal" | "work";
  // Legacy list context remains compatible with existing links.
  kind?: "epic" | "story";
  typeId?: string;
  parentId?: string | null;
  projectId?: string;
  // Optional team of the project; null or absent creates without a team.
  teamId?: string | null;
  statusId?: string;
  iterationId?: string | null;
};

// Title-first creation. Everything else is optional and can be refined later;
// the item exists as soon as the title is submitted (optimistically, then
// confirmed by the server which assigns the authoritative number).
export function QuickCreate({
  options,
  onClose,
}: {
  options: QuickCreateOptions;
  onClose: () => void;
}) {
  const { projects, items, mutate, organization, delivery, capabilitiesIn } =
    useWorkspace();
  const { toast } = useShell();
  const router = useRouter();
  const [projectId, setProjectId] = useState(
    options.projectId ?? projects[0]?.id,
  );
  const project = projects.find((p) => p.id === projectId);
  const capabilities = capabilitiesIn(projectId);
  const activeTeams = projectTeams(delivery, projectId)
    .filter((t) => organization.parts.work && !t.archivedAt)
    .sort((a, b) => a.name.localeCompare(b.name));
  const [teamId, setTeamId] = useState(options.teamId ?? null);
  const team = activeTeams.find((t) => t.id === teamId);
  // Spec-backed types need specification authoring; plain work only needs
  // property changes.
  const availableTypes = enabledTypes(delivery, projectId).filter((t) =>
    t.hasSpecification
      ? organization.parts.work && capabilities.editSpecifications
      : capabilities.editSpecifications || capabilities.changeProperties,
  );
  const types = availableTypes.filter(
    (t) => options.intent !== "proposal" || t.hasSpecification,
  );
  const [typeId, setTypeId] = useState(options.typeId);
  const type =
    types.find((t) => t.id === typeId) ??
    (options.intent === "work"
      ? (types.find(
          (t) => !t.hasSpecification && t.level === typeLevels.task,
        ) ??
        types.find((t) => !t.hasSpecification) ??
        // Without plain types, create work the board and backlog show.
        types.find((t) => !isTopLevel(t)))
      : options.kind === "epic"
        ? types.find(isTopLevel)
        : (types.find(
            (t) => t.level === typeLevels.story && t.hasSpecification,
          ) ?? types.find((t) => t.level === typeLevels.story))) ??
    types.find((t) => !isTopLevel(t)) ??
    types[0];
  const [parentId, setParentId] = useState<string | null>(
    options.parentId ?? null,
  );
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);
  const [created, setCreated] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  // Opened by a tap, the dialog would keep focus on itself to hold back the
  // on-screen keyboard; the title is ready to type on a phone too.
  useEffect(() => {
    inputRef.current?.focus();
  }, []);
  const parent = items.find(
    (item) =>
      item.id === parentId &&
      type !== undefined &&
      typeOf(delivery, item).level > type.level &&
      item.projectId === projectId &&
      !item.archivedAt,
  );
  const name = type?.name ?? tr("item");
  const hasParentTypes = Boolean(
    type && enabledTypes(delivery, projectId).some((t) => t.level > type.level),
  );
  const submit = async (open: boolean) => {
    const trimmed = title.trim();
    if (!trimmed || !project || !type || pending) return;
    const workItemId = crypto.randomUUID();
    const submittedDescription = description.trim();
    setError(undefined);
    setPending(true);
    try {
      await mutate({
        type: "createWorkItem",
        projectId: project.id,
        workItemId,
        typeId: type.id,
        teamId: team?.id ?? null,
        // The parent may have been found in a paginated server search rather
        // than the local list. The server validates its project and hierarchy.
        parentId,
        title: trimmed,
        description: submittedDescription || undefined,
        // Status and iteration only apply in the project they came from.
        ...(options.statusId && project.id === options.projectId
          ? { statusId: options.statusId }
          : {}),
        ...(options.iterationId !== undefined &&
        project.id === options.projectId
          ? { iterationId: options.iterationId }
          : {}),
      });
    } catch (e) {
      setTitle(trimmed);
      setDescription(submittedDescription);
      setError(errorText(e, tr("Could not create the item.")));
      return;
    } finally {
      setPending(false);
    }
    // A new proposal is a draft: it opens beside the Proposals queue it joins,
    // not beside every item in the project.
    const href = paths.item(
      organization.slug,
      project.key,
      workItemId,
      options.intent === "proposal" && type.hasSpecification
        ? new URLSearchParams({ from: "proposals" })
        : undefined,
    );
    if (open) {
      router.push(href);
      onClose();
      return;
    }
    toast(tr("{name} “{title}” created", { name, title: trimmed }), {
      label: tr("Open"),
      href,
    });
    setCreated((c) => c + 1);
    setTitle("");
    setDescription("");
    inputRef.current?.focus();
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      container={popupContainer()}
    >
      <DialogBackdrop className={dialogBackdropClass} />
      <DialogContent
        aria-label={tr("Create {name}", { name: name.toLowerCase() })}
        initialFocus={() => inputRef.current}
        className={cn(
          dialogPanelClass,
          "top-[12vh] max-h-[calc(100dvh-12vh-1rem)] max-w-xl gap-0",
        )}
      >
        <form
          className="flex min-h-0 flex-1 flex-col"
          onSubmit={(e) => {
            e.preventDefault();
            void submit(true);
          }}
        >
          <div className="flex shrink-0 items-start gap-3 px-4 pt-4 pb-3">
            <div className="min-w-0 flex-1">
              <h2 className="text-sm font-semibold">
                {options.intent === "proposal"
                  ? tr("New proposal")
                  : tr("New work item")}
              </h2>
            </div>
            <DialogClose
              aria-label={tr("Close")}
              className="rounded-md p-1 text-muted-foreground hover:bg-muted"
            >
              <X className="size-4" />
            </DialogClose>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b px-4 pb-3">
            {type && (
              <Popover
                width={220}
                trigger={(props) => (
                  <button
                    {...props}
                    type="button"
                    aria-label={tr("Type: {type}", { type: type.name })}
                    className="inline-flex h-7 items-center gap-1.5 rounded-md bg-muted px-2 text-xs font-medium hover:bg-muted/70"
                  >
                    <TypeIcon type={type} />
                    {type.name}
                  </button>
                )}
              >
                <Picker
                  title={tr("Type")}
                  options={types.map((t) => ({
                    value: t.id,
                    label: t.name,
                    icon: <TypeIcon type={t} />,
                    hint: t.hasSpecification ? tr("Specification") : undefined,
                  }))}
                  value={type.id}
                  onSelect={(id) => {
                    setTypeId(id);
                    setParentId(null);
                  }}
                />
              </Popover>
            )}
            {projects.length > 1 && (
              <Popover
                width={220}
                trigger={(props) => (
                  <button
                    {...props}
                    type="button"
                    aria-label={tr("Project: {project}", {
                      project: project?.name ?? tr("Choose project"),
                    })}
                    className="h-7 rounded-md px-2 text-xs text-muted-foreground hover:bg-muted"
                  >
                    {project?.name ?? tr("Project")}
                  </button>
                )}
              >
                <Picker
                  title={tr("Project")}
                  options={projects.map((p) => ({
                    value: p.id,
                    label: p.name,
                    hint: p.key,
                  }))}
                  value={projectId}
                  onSelect={(id) => {
                    setProjectId(id);
                    setTeamId(null);
                    setTypeId(undefined);
                    setParentId(null);
                  }}
                />
              </Popover>
            )}
            {activeTeams.length > 0 && (
              <Popover
                width={220}
                trigger={(props) => (
                  <button
                    {...props}
                    type="button"
                    aria-label={tr("Team: {team}", {
                      team: team?.name ?? tr("No team"),
                    })}
                    className="h-7 rounded-md px-2 text-xs text-muted-foreground hover:bg-muted"
                  >
                    {team?.name ?? tr("No team")}
                  </button>
                )}
              >
                <Picker
                  title={tr("Team")}
                  options={[
                    { value: "none", label: tr("No team") },
                    ...activeTeams.map((t) => ({ value: t.id, label: t.name })),
                  ]}
                  value={team?.id ?? "none"}
                  onSelect={(v) => setTeamId(v === "none" ? null : v)}
                />
              </Popover>
            )}
          </div>
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
            <Input
              ref={inputRef}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={tr("{name} title", { name })}
              aria-label={tr("Title")}
              className="w-full bg-transparent text-base font-medium outline-none placeholder:text-placeholder"
            />
            {type && hasParentTypes && projectId && (
              <div className="space-y-1.5 pt-1">
                <p className="text-xs font-medium">
                  {rich("Parent <span>(optional)</span>", {
                    span: (text) => (
                      <span className="font-normal text-muted-foreground">
                        {text}
                      </span>
                    ),
                  })}
                </p>
                <EpicPicker
                  key={`${projectId}:${type.id}`}
                  parentId={parentId}
                  projectId={projectId}
                  childTypeId={type.id}
                  projectKey={project?.key}
                  selected={
                    parent
                      ? {
                          id: parent.id,
                          projectId: parent.projectId,
                          typeId: parent.typeId,
                          number: parent.number,
                          title: parent.title,
                        }
                      : undefined
                  }
                  onChange={setParentId}
                />
              </div>
            )}
            <div className="space-y-1.5 pt-1">
              <p className="text-xs font-medium">
                {rich("Description <span>(optional)</span>", {
                  span: (text) => (
                    <span className="font-normal text-muted-foreground">
                      {text}
                    </span>
                  ),
                })}
              </p>
              <Place projectId={projectId}>
                <MarkdownEditor
                  value={description}
                  onValueChange={setDescription}
                  onSubmit={() => void submit(true)}
                  placeholder={
                    type?.hasSpecification
                      ? tr(
                          "What problem should this solve? Expected behavior, acceptance criteria, failure cases… (Markdown)",
                        )
                      : tr("What needs to be done… (Markdown)")
                  }
                  aria-label={tr("Description")}
                  compact
                  minHeight="6rem"
                  maxHeight="20rem"
                />
              </Place>
            </div>
            {!type && project && (
              <p className="text-xs text-muted-foreground">
                {options.intent === "proposal" && availableTypes.length
                  ? tr(
                      "No specification types are enabled for your disciplines here. Choose another project.",
                    )
                  : !organization.parts.work
                    ? tr(
                        "Enable a task type in project settings to create work here.",
                      )
                    : tr(
                        "Your disciplines in {project} can’t create work items. Ask a project administrator for one that can.",
                        { project: project.name },
                      )}
              </p>
            )}
            {error && (
              <p role="alert" className="text-xs text-destructive">
                {error}
              </p>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-2 border-t px-3 py-2 text-xs text-muted-foreground">
            {created > 0 && (
              <span>{tr("{count} created", { count: created })}</span>
            )}
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="ml-auto"
              disabled={!title.trim() || !type || pending}
              onClick={() => void submit(false)}
            >
              {tr("Create another")}
            </Button>
            <Button
              type="submit"
              size="sm"
              disabled={!title.trim() || !type || pending}
            >
              {pending ? tr("Creating…") : tr("Create & open")}{" "}
              <span aria-hidden="true">
                <Kbd>↵</Kbd>
              </span>
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
