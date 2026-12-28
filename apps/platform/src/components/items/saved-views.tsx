import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { useQuery } from "@rocicorp/zero/react";
import {
  Bookmark,
  BookmarkPlus,
  MoreHorizontal,
  RotateCcw,
  Users,
} from "lucide-react";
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
import { tr, errorText, trc } from "@lictory/core/i18n/text";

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

// The ids a project's list can still filter by (types, and the project's
// teams, labels and milestones, with "none").
function useKnownListValues() {
  const { delivery, labels, milestones } = useWorkspace();
  return useCallback(
    (projectId: string): KnownListValues => {
      const ids = (list: { id: string; projectId?: string | null }[]) =>
        list.filter((x) => x.projectId === projectId).map((x) => x.id);
      return {
        type: new Set(delivery.types.keys()),
        team: new Set(["none", ...ids([...delivery.teams.values()])]),
        label: new Set(ids(labels)),
        milestone: new Set(["none", ...ids(milestones)]),
      };
    },
    [delivery, labels, milestones],
  );
}

// A view's query as it opens today: what the list reads, and ids the
// project still has.
function useOpenedQuery() {
  const known = useKnownListValues();
  return useCallback(
    (view: SavedView) =>
      canonicalListQuery(view.query, DEFAULT_GROUP, known(view.projectId)),
    [known],
  );
}

// Where a view opens: the item list with its query and `view` naming it.
export function useSavedViewHref() {
  const { organization, projects } = useWorkspace();
  const opened = useOpenedQuery();
  return useCallback(
    (view: SavedView) => {
      const project = projects.find((p) => p.id === view.projectId);
      if (!project) return undefined;
      const params = new URLSearchParams(opened(view));
      params.set("view", view.id);
      return paths.items(organization.slug, project.key, params);
    },
    [organization.slug, projects, opened],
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
    description: errorText(e, "") || undefined,
    duration: 8000,
  });

// Beside the list's own controls: "Save view" while the list shows
// something other than its default or the open view, and the open view's
// menu.
// The open view, the list's query as it would be saved, and whether the
// list differs from the open view (or, with none open, from the default).
function useListAgainstView(project: Project) {
  const params = useSearchParams();
  const view = useOpenView(project);
  const known = useKnownListValues();
  const opened = useOpenedQuery();
  // Both sides read the same way, so only a real difference counts.
  const current = canonicalListQuery(
    params.toString(),
    DEFAULT_GROUP,
    known(project.id),
  );
  const saved = view ? opened(view) : "";
  return {
    view,
    current,
    saved,
    // Without a view, the default list (no query) is not worth saving.
    changed: view ? current !== saved : Boolean(current),
  };
}

export function SavedViewActions({ project }: { project: Project }) {
  const { organization } = useWorkspace();
  const router = useRouter();
  const params = useSearchParams();
  const { view, current, saved, changed } = useListAgainstView(project);
  // Back to the open view's own filters, in place like a filter change.
  const reset = () => {
    const next = new URLSearchParams(saved);
    if (view) next.set("view", view.id);
    router.replace(paths.items(organization.slug, project.key, next), {
      scroll: false,
    });
  };
  const [dialog, setDialog] = useState<"save" | "rename" | "delete" | null>(
    null,
  );
  // Saving hides "Save view", deleting or unsharing another person's view
  // removes the menu, and a dialog opened from the menu closes after it: focus
  // moves to the control that takes their place once it is there.
  const saveId = useId();
  const menuId = useId();
  const focusNext = useRef<
    { to: "save" } | { to: "menu"; viewId: string } | null
  >(null);
  useEffect(() => {
    const next = focusNext.current;
    if (!next) return;
    if (next.to === "menu" && view?.id !== next.viewId) return;
    const target = document.getElementById(
      next.to === "save" ? saveId : menuId,
    );
    target?.focus();
    // Nothing to save after a deleted view whose list is the default.
    if (target || next.to === "menu" || !view) focusNext.current = null;
  });
  const backToMenu = (viewId: string) => {
    focusNext.current = { to: "menu", viewId };
    setDialog(null);
  };
  // The view left this person's views: the list stays, unnamed.
  const leave = () => {
    const next = new URLSearchParams(params);
    next.delete("view");
    focusNext.current = { to: "save" };
    router.replace(paths.items(organization.slug, project.key, next), {
      scroll: false,
    });
  };
  return (
    <>
      {view && changed && (
        <Button
          variant="ghost"
          size="sm"
          aria-label={tr("Reset view")}
          onClick={() => {
            focusNext.current = { to: "menu", viewId: view.id };
            reset();
          }}
        >
          <RotateCcw className="size-3.5" aria-hidden />
          <span className="max-sm:hidden">{tr("Reset")}</span>
        </Button>
      )}
      {changed && current && (
        <Button
          id={saveId}
          variant="ghost"
          size="sm"
          aria-label={tr("Save view")}
          onClick={() => setDialog("save")}
        >
          <BookmarkPlus className="size-3.5" aria-hidden />
          <span className="max-sm:hidden">{tr("Save view")}</span>
        </Button>
      )}
      {view && (
        <ViewMenu
          id={menuId}
          view={view}
          onRename={() => setDialog("rename")}
          onDelete={() => setDialog("delete")}
          onLeave={leave}
        />
      )}
      {dialog === "save" && (
        <NameDialog
          title={tr("Save view")}
          initial=""
          onClose={() => setDialog(null)}
          onSaved={(viewId) => (focusNext.current = { to: "menu", viewId })}
          project={project}
          query={current}
        />
      )}
      {dialog === "rename" && view && (
        <NameDialog
          title={tr("Rename view")}
          initial={view.name}
          onClose={() => backToMenu(view.id)}
          project={project}
          view={view}
        />
      )}
      {dialog === "delete" && view && (
        <DeleteDialog
          view={view}
          project={project}
          onClose={() => backToMenu(view.id)}
          onDeleted={() => (focusNext.current = { to: "save" })}
        />
      )}
    </>
  );
}

// Beside the item count: "Shared" for a shared view, and "Modified" while
// the list's filters differ from the open view's.
export function SavedViewMeta({ project }: { project: Project }) {
  const { view, changed } = useListAgainstView(project);
  if (!view) return null;
  return (
    <>
      {view.shared && (
        <StatusChip tone="neutral" icon={<Users />}>
          {trc("feminine", "Shared")}
        </StatusChip>
      )}
      {changed && (
        <StatusChip tone="neutral">{trc("feminine", "Modified")}</StatusChip>
      )}
    </>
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
  id,
  view,
  onRename,
  onDelete,
  onLeave,
}: {
  id: string;
  view: SavedView;
  onRename: () => void;
  onDelete: () => void;
  // Unsharing another person's view takes it out of my views.
  onLeave: () => void;
}) {
  const { mutateConfirmed } = useWorkspace();
  const { canCurate, userId } = useCanEdit();
  const curator = canCurate(view.projectId);
  // Personal views are their author's; shared views are the project's.
  const canEdit = view.shared ? curator : view.ownerId === userId;
  const canShare = curator && (view.shared || view.ownerId === userId);
  if (!canEdit && !canShare) return null;
  const setShared = (shared: boolean) =>
    mutateConfirmed({ type: "setViewShared", viewId: view.id, shared })
      .then(() => {
        if (!shared && view.ownerId !== userId) onLeave();
      })
      .catch(failed(shared ? tr("View not shared") : tr("View still shared")));
  return (
    <Menu>
      <MenuTrigger
        render={
          <Button
            id={id}
            variant="ghost"
            size="sm"
            aria-label={tr("View options: {name}", { name: view.name })}
          />
        }
      >
        <MoreHorizontal className="size-3.5" aria-hidden />
      </MenuTrigger>
      <MenuContent align="end" width={180}>
        {canEdit && <MenuItem onSelect={onRename}>{tr("Rename…")}</MenuItem>}
        {canShare && (
          <MenuItem onSelect={() => void setShared(!view.shared)}>
            {view.shared ? tr("Stop sharing") : tr("Share with project")}
          </MenuItem>
        )}
        {canEdit && (
          <>
            <MenuSeparator className="mx-0" />
            <MenuItem destructive onSelect={onDelete}>
              {tr("Delete…")}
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
  onSaved,
  project,
  query,
  view,
}: {
  title: string;
  initial: string;
  onClose: () => void;
  onSaved?: (viewId: string) => void;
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
  const errorId = useId();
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
        onSaved?.(viewId);
        const next = new URLSearchParams(params);
        next.set("view", viewId);
        router.replace(paths.items(organization.slug, project.key, next), {
          scroll: false,
        });
      })
      .catch((e: unknown) => {
        setBusy(false);
        setError(errorText(e, tr("Not saved. Try again.")));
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
            {tr("Cancel")}
          </Button>
          <Button type="submit" disabled={!trimmed || busy}>
            {tr("Save")}
          </Button>
        </>
      }
    >
      <div className="space-y-1.5">
        <label htmlFor={inputId} className="block text-xs font-medium">
          {tr("Name")}
        </label>
        <Input
          id={inputId}
          value={name}
          maxLength={80}
          onChange={(e) => setName(e.target.value)}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          data-autofocus
        />
        {error && (
          <p id={errorId} role="alert" className="text-[13px] text-destructive">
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
  onDeleted,
}: {
  view: SavedView;
  project: Project;
  onClose: () => void;
  onDeleted: () => void;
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
        onDeleted();
        // The list stays as it was, no longer named.
        const next = new URLSearchParams(params);
        next.delete("view");
        router.replace(paths.items(organization.slug, project.key, next), {
          scroll: false,
        });
      })
      .catch((e: unknown) => {
        setBusy(false);
        failed(tr("View not deleted"))(e);
      });
  };
  return (
    <Dialog
      title={tr("Delete “{name}”?", { name: view.name })}
      description={
        view.shared
          ? tr("Removes it for everyone in {project}.", {
              project: project.name,
            })
          : undefined
      }
      onClose={onClose}
      width="max-w-sm"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} data-autofocus>
            {tr("Cancel")}
          </Button>
          <Button variant="danger" onClick={remove} disabled={busy}>
            {tr("Delete")}
          </Button>
        </>
      }
    >
      {null}
    </Dialog>
  );
}
