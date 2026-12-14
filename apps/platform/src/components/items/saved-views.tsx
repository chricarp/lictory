import { useCallback, useId, useMemo, useState } from "react";
import { useQuery } from "@rocicorp/zero/react";
import { Bookmark, MoreHorizontal, Plus, Users } from "lucide-react";
import { queries } from "@lictory/zero/queries";
import { canCurateProjectLists } from "@lictory/core/contracts/protocol";
import { paths } from "@lictory/core/lib/paths";
import type { Project } from "@lictory/core/lib/work-items";
import { Button } from "@lictory/ui/button";
import { Dialog } from "@lictory/ui/dialog";
import { Input } from "@lictory/ui/input";
import {
  Menu,
  MenuContent,
  MenuItem,
  MenuSeparator,
  MenuTrigger,
} from "@lictory/ui/menu";
import { StatusChip } from "@lictory/ui/status-chip";
import { toast } from "@lictory/ui/toast";
import { useRouter, useSearchParams } from "@lictory/platform/lib/navigation";
import {
  canonicalListQuery,
  type KnownListValues,
} from "@lictory/platform/lib/saved-view-query";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";

// Saved views of the project item list (docs/internals/saved-views.md): a
// name and the list's query string, personal or shared with the project.
// Opening one navigates to the list with its query, parsed by the list's
// own URL reader; `view` names the open view.

export type SavedView = {
  id: string;
  projectId: string;
  ownerId: string;
  name: string;
  query: string;
  shared: boolean;
};

// The list a view belongs to groups by default (the full page).
const DEFAULT_GROUP = true;

export function useSavedViews(projectId?: string): SavedView[] {
  const { organization } = useWorkspace();
  const [rows] = useQuery(
    queries.savedViews({ organizationId: organization.id }),
    { ttl: "5m" },
  );
  return useMemo(
    () =>
      rows
        .filter((r) => !projectId || r.projectId === projectId)
        .map((r) => ({
          id: r.id,
          projectId: r.projectId,
          ownerId: r.ownerId,
          name: r.name,
          query: r.query,
          shared: r.shared,
        })),
    [rows, projectId],
  );
}

// Where a view opens: the item list with its stored query, keeping only
// what the list reads today and ids the project still has.
export function useSavedViewHref() {
  const { organization, projects, delivery, labels, milestones } =
    useWorkspace();
  return useCallback(
    (view: SavedView) => {
      const project = projects.find((p) => p.id === view.projectId);
      if (!project) return undefined;
      const ids = (list: { id: string; projectId?: string | null }[]) =>
        new Set([
          "none",
          ...list.filter((x) => x.projectId === project.id).map((x) => x.id),
        ]);
      const known: KnownListValues = {
        type: new Set(delivery.types.keys()),
        team: ids([...delivery.teams.values()]),
        label: ids(labels),
        milestone: ids(milestones),
      };
      const params = new URLSearchParams(
        canonicalListQuery(view.query, DEFAULT_GROUP, known),
      );
      params.set("view", view.id);
      return paths.items(organization.slug, project.key, params);
    },
    [organization.slug, projects, delivery, labels, milestones],
  );
}

// The view open on this page: named by `view`, in this project, and one I
// can see.
export function useOpenView(project: Project) {
  const params = useSearchParams();
  const views = useSavedViews(project.id);
  const id = params.get("view");
  return id ? views.find((v) => v.id === id) : undefined;
}

function useCanEdit() {
  const { directory, userId, isAdmin } = useWorkspace();
  const canCurate = useCallback(
    (projectId: string) =>
      canCurateProjectLists(directory, userId, isAdmin, projectId),
    [directory, userId, isAdmin],
  );
  return { canCurate, userId };
}

const failed = (title: string) => (e: unknown) =>
  toast({
    title,
    type: "error",
    description: e instanceof Error ? e.message : undefined,
    duration: 8000,
  });

// Beside the list's own controls: "Save view" while the list shows
// something other than its default or the open view, and the open view's
// menu.
export function SavedViewActions({ project }: { project: Project }) {
  const params = useSearchParams();
  const view = useOpenView(project);
  const current = canonicalListQuery(params.toString(), DEFAULT_GROUP);
  const saved = view ? canonicalListQuery(view.query, DEFAULT_GROUP) : "";
  const [dialog, setDialog] = useState<"save" | "rename" | "delete" | null>(
    null,
  );
  return (
    <>
      {current !== saved && (
        <Button
          variant="ghost"
          size="sm"
          aria-label="Save view"
          onClick={() => setDialog("save")}
        >
          <Plus className="size-3.5" />
          <span className="max-sm:hidden">Save view</span>
        </Button>
      )}
      {view && (
        <ViewMenu
          view={view}
          onRename={() => setDialog("rename")}
          onDelete={() => setDialog("delete")}
        />
      )}
      {dialog === "save" && (
        <NameDialog
          title="Save view"
          initial=""
          onClose={() => setDialog(null)}
          project={project}
          query={current}
        />
      )}
      {dialog === "rename" && view && (
        <NameDialog
          title="Rename view"
          initial={view.name}
          onClose={() => setDialog(null)}
          project={project}
          view={view}
        />
      )}
      {dialog === "delete" && view && (
        <DeleteDialog
          view={view}
          project={project}
          onClose={() => setDialog(null)}
        />
      )}
    </>
  );
}

// "Shared" beside the item count of a shared view.
export function SavedViewMeta({ project }: { project: Project }) {
  const view = useOpenView(project);
  if (!view?.shared) return null;
  return (
    <StatusChip tone="neutral" icon={<Users />}>
      Shared
    </StatusChip>
  );
}

export function SavedViewIcon({
  view,
  className,
}: {
  view: SavedView;
  className?: string;
}) {
  const Icon = view.shared ? Users : Bookmark;
  return <Icon aria-hidden className={className} />;
}

function ViewMenu({
  view,
  onRename,
  onDelete,
}: {
  view: SavedView;
  onRename: () => void;
  onDelete: () => void;
}) {
  const { mutateConfirmed } = useWorkspace();
  const { canCurate, userId } = useCanEdit();
  const curator = canCurate(view.projectId);
  // Personal views are their author's; shared views are the project's.
  const canEdit = view.shared ? curator : view.ownerId === userId;
  const canShare = curator && (view.shared || view.ownerId === userId);
  if (!canEdit && !canShare) return null;
  const setShared = (shared: boolean) =>
    mutateConfirmed({ type: "setViewShared", viewId: view.id, shared }).catch(
      failed(shared ? "View not shared" : "View still shared"),
    );
  return (
    <Menu>
      <MenuTrigger
        render={
          <Button
            variant="ghost"
            size="sm"
            aria-label={`View options: ${view.name}`}
          />
        }
      >
        <MoreHorizontal className="size-3.5" />
      </MenuTrigger>
      <MenuContent align="end" width={180}>
        {canEdit && <MenuItem onSelect={onRename}>Rename…</MenuItem>}
        {canShare && (
          <MenuItem onSelect={() => void setShared(!view.shared)}>
            {view.shared ? "Stop sharing" : "Share with project"}
          </MenuItem>
        )}
        {canEdit && (
          <>
            <MenuSeparator className="mx-0" />
            <MenuItem destructive onSelect={onDelete}>
              Delete…
            </MenuItem>
          </>
        )}
      </MenuContent>
    </Menu>
  );
}

function NameDialog({
  title,
  initial,
  onClose,
  project,
  query,
  view,
}: {
  title: string;
  initial: string;
  onClose: () => void;
  project: Project;
  // Saving a new view: the list's current query.
  query?: string;
  // Renaming this view.
  view?: SavedView;
}) {
  const { mutateConfirmed, organization } = useWorkspace();
  const router = useRouter();
  const params = useSearchParams();
  const inputId = useId();
  const [name, setName] = useState(initial);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const trimmed = name.trim();
  const submit = () => {
    if (!trimmed || busy) return;
    setBusy(true);
    setError("");
    const viewId = view?.id ?? crypto.randomUUID();
    mutateConfirmed(
      view
        ? { type: "renameView", viewId, name: trimmed }
        : {
            type: "saveView",
            viewId,
            projectId: project.id,
            name: trimmed,
            query: query ?? "",
          },
    )
      .then(() => {
        onClose();
        if (view) return;
        const next = new URLSearchParams(params);
        next.set("view", viewId);
        router.replace(paths.items(organization.slug, project.key, next), {
          scroll: false,
        });
      })
      .catch((e: unknown) => {
        setBusy(false);
        setError(e instanceof Error ? e.message : "Not saved. Try again.");
      });
  };
  return (
    <Dialog
      title={title}
      onClose={onClose}
      onSubmit={submit}
      width="max-w-sm"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={!trimmed || busy}>
            Save
          </Button>
        </>
      }
    >
      <div className="space-y-1.5">
        <label htmlFor={inputId} className="block text-xs font-medium">
          Name
        </label>
        <Input
          id={inputId}
          value={name}
          maxLength={80}
          onChange={(e) => setName(e.target.value)}
          data-autofocus
        />
        {error && (
          <p role="alert" className="text-[13px] text-destructive">
            {error}
          </p>
        )}
      </div>
    </Dialog>
  );
}

function DeleteDialog({
  view,
  project,
  onClose,
}: {
  view: SavedView;
  project: Project;
  onClose: () => void;
}) {
  const { mutateConfirmed, organization } = useWorkspace();
  const router = useRouter();
  const params = useSearchParams();
  const [busy, setBusy] = useState(false);
  const remove = () => {
    setBusy(true);
    mutateConfirmed({ type: "deleteView", viewId: view.id })
      .then(() => {
        onClose();
        // The list stays as it was, no longer named.
        const next = new URLSearchParams(params);
        next.delete("view");
        router.replace(paths.items(organization.slug, project.key, next), {
          scroll: false,
        });
      })
      .catch((e: unknown) => {
        setBusy(false);
        failed("View not deleted")(e);
      });
  };
  return (
    <Dialog
      title={`Delete “${view.name}”?`}
      description={
        view.shared ? `Removes it for everyone in ${project.name}.` : undefined
      }
      onClose={onClose}
      width="max-w-sm"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} data-autofocus>
            Cancel
          </Button>
          <Button variant="danger" onClick={remove} disabled={busy}>
            Delete
          </Button>
        </>
      }
    >
      {null}
    </Dialog>
  );
}
