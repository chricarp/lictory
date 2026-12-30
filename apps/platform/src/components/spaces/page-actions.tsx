import {
  DropdownSelect,
  DropdownSelectOption,
} from "@lictory/ui/dropdown-select";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { Radio, RadioGroup } from "@ui-sdk/react/radio";
import { toast } from "@lictory/ui/toast";
import { Button } from "@lictory/ui/button";
import { Input } from "@lictory/ui/input";
import { paths } from "@lictory/core/lib/paths";
import {
  iterationLabel,
  spaceLevelAtLeast,
} from "@lictory/core/contracts/protocol";
import {
  usePathname,
  useRouter,
  useSearchParams,
} from "@lictory/platform/lib/navigation";
import {
  isWithin,
  pageTree,
  placeUnder,
  readingOrder,
  type Placement,
  type Space,
  type SpacePage,
} from "@lictory/platform/data/spaces";
import {
  useCanWrite,
  useWorkspace,
} from "@lictory/platform/components/workspace/provider";
import {
  useSpacePages,
  useSpaces,
} from "@lictory/platform/components/spaces/store";
import {
  Dialog,
  Field,
  RadioCards,
  RadioDot,
  radioClass,
} from "@lictory/platform/components/spaces/dialog";
import {
  pageTemplateKinds,
  pageTemplates,
  type PageTemplateContext,
  type PageTemplateKind,
} from "@lictory/core/spaces/template-catalog";
import { tr, trc } from "@lictory/core/i18n/text";

// Page tree actions of one space, shared by the tree, the space home and the
// page header so each action has one implementation and one dialog. Page
// structure is predicted locally (createPage, movePage, archivePage); a
// refused change is rolled back and reported like any other.

type PageActions = {
  space: Space;
  canEdit: boolean;
  createPage: (parentId: string | null) => void;
  movePage: (page: SpacePage) => void;
  moveTo: (page: SpacePage, to: Placement, announce: string) => void;
  archivePage: (page: SpacePage) => void;
  restorePage: (page: SpacePage) => void;
  // The latest polite announcement of a structural change.
  announcement: string;
};
// A page just created here opens in the editor, the first time it is shown.
export const startsInEditor = new Set<string>();

const PageActionsContext = createContext<PageActions | null>(null);

export function usePageActions() {
  const value = useContext(PageActionsContext);
  if (!value) throw new Error("usePageActions requires PageActionsProvider.");
  return value;
}

export function PageActionsProvider({
  space,
  children,
}: {
  space: Space;
  children: ReactNode;
}) {
  const { organization, mutate } = useWorkspace();
  const { levelOf } = useSpaces();
  const online = useCanWrite();
  const pages = useSpacePages(space.id);
  const router = useRouter();
  const canEdit =
    spaceLevelAtLeast(levelOf(space.id), "edit") && !space.archivedAt;
  const [creating, setCreating] = useState<{ parentId: string | null }>();
  // `?new=page` (the command palette's "New page in …") opens the new page
  // dialog once the space is editable here, then leaves the address.
  const pathname = usePathname();
  const wantsNewPage = useSearchParams().get("new") === "page";
  const [askedNewPage, setAskedNewPage] = useState(false);
  if (wantsNewPage && canEdit && online && !askedNewPage) {
    setAskedNewPage(true);
    setCreating({ parentId: null });
  } else if (!wantsNewPage && askedNewPage) setAskedNewPage(false);
  useEffect(() => {
    if (askedNewPage && wantsNewPage) router.replace(pathname);
  }, [askedNewPage, wantsNewPage, router, pathname]);
  const [moving, setMoving] = useState<SpacePage>();
  const [announcement, setAnnouncement] = useState("");
  const titleOf = useCallback(
    (id: string | null) =>
      id ? (pages.find((p) => p.id === id)?.title ?? tr("a page")) : space.name,
    [pages, space.name],
  );
  const moveTo = useCallback(
    (page: SpacePage, to: Placement, announce: string) => {
      void mutate({ type: "movePage", pageId: page.id, ...to });
      setAnnouncement(announce);
    },
    [mutate],
  );
  const restorePage = useCallback(
    (page: SpacePage) => {
      void mutate({ type: "archivePage", pageId: page.id, archived: false });
      setAnnouncement(tr("Restored “{page}”.", { page: page.title }));
    },
    [mutate],
  );
  const archivePage = useCallback(
    (page: SpacePage) => {
      const byId = new Map(pages.map((p) => [p.id, p]));
      const subpages = pages.filter(
        (p) =>
          p.id !== page.id && !p.archivedAt && isWithin(byId, p.id, page.id),
      ).length;
      void mutate({ type: "archivePage", pageId: page.id, archived: true });
      const title =
        subpages > 0
          ? tr(
              {
                one: "Archived “{page}” and {count} subpage",
                other: "Archived “{page}” and {count} subpages",
              },
              { page: page.title, count: subpages },
            )
          : tr("Archived “{page}”", { page: page.title });
      setAnnouncement(`${title}.`);
      const id = toast({
        title,
        duration: 8000,
        action: {
          label: tr("Undo"),
          onAction: () => {
            toast.dismiss(id);
            restorePage(page);
          },
        },
      });
    },
    [mutate, pages, restorePage],
  );
  const value = useMemo<PageActions>(
    () => ({
      space,
      canEdit: canEdit && online,
      createPage: (parentId) => setCreating({ parentId }),
      movePage: setMoving,
      moveTo,
      archivePage,
      restorePage,
      announcement,
    }),
    [space, canEdit, online, moveTo, archivePage, restorePage, announcement],
  );
  return (
    <PageActionsContext.Provider value={value}>
      {children}
      {creating && (
        <NewPageDialog
          parentTitle={
            creating.parentId ? titleOf(creating.parentId) : undefined
          }
          onClose={() => setCreating(undefined)}
          projectId={space.projectId}
          onCreate={async (title, template, context) => {
            const pageId = crypto.randomUUID();
            // A template is the page's first version; blank stays empty.
            // The document engine loads only when a template is chosen (a
            // failed load throws: the dialog stays open to try again).
            const content =
              template === "blank"
                ? undefined
                : (
                    await import("@lictory/core/spaces/templates")
                  ).templatePageContent(template, context);
            void mutate({
              type: "createPage",
              spaceId: space.id,
              pageId,
              parentId: creating.parentId,
              title,
              ...(content ? { content } : {}),
            });
            setCreating(undefined);
            setAnnouncement(tr("Created “{title}”.", { title }));
            startsInEditor.add(pageId);
            router.push(paths.spacePage(organization.slug, space.slug, pageId));
          }}
        />
      )}
      {moving && (
        <MovePageDialog
          space={space}
          page={moving}
          pages={pages}
          onClose={() => setMoving(undefined)}
          onMove={(to) => {
            moveTo(
              moving,
              to,
              to.parentId
                ? tr("Moved “{page}” into “{parent}”.", {
                    page: moving.title,
                    parent: titleOf(to.parentId),
                  })
                : tr("Moved “{page}” to the top level of {space}.", {
                    page: moving.title,
                    space: space.name,
                  }),
            );
            setMoving(undefined);
          }}
        />
      )}
    </PageActionsContext.Provider>
  );
}

function NewPageDialog({
  parentTitle,
  projectId,
  onClose,
  onCreate,
}: {
  parentTitle?: string;
  // The project homing the space: iteration notes can list an iteration.
  projectId: string | null;
  onClose: () => void;
  onCreate: (
    title: string,
    template: PageTemplateKind,
    context: PageTemplateContext,
  ) => Promise<void>;
}) {
  const id = useId();
  const iterationFieldId = useId();
  const { projects, delivery } = useWorkspace();
  const [title, setTitle] = useState("");
  const [template, setTemplate] = useState<PageTemplateKind>("blank");
  const project = projects.find((p) => p.id === projectId);
  const iterations = [...delivery.iterations.values()]
    .filter((i) => i.projectId === projectId && i.state !== "completed")
    .sort((a, b) => a.number - b.number);
  const [iterationId, setIterationId] = useState<string>(
    iterations.find((i) => i.state === "active")?.id ?? "",
  );
  const listsIteration =
    template === "iteration-notes" || template === "retrospective";
  // Creating waits for the template to load: one page per submit, and a
  // failure stays in the dialog with what to do next.
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const submit = async () => {
    const trimmed = title.trim();
    if (!trimmed || pending) return;
    setPending(true);
    setError("");
    try {
      await onCreate(trimmed, template, {
        projectId,
        iterationId: listsIteration ? iterationId || null : null,
      });
    } catch {
      setError(
        template === "blank"
          ? tr("The page was not created. Check your connection and try again.")
          : tr(
              "The {name} template did not load, so no page was created. Try again or start from a blank page.",
              { name: tr(pageTemplates[template].name) },
            ),
      );
      setPending(false);
    }
  };
  return (
    <Dialog
      title={parentTitle ? tr("New subpage") : tr("New page")}
      description={
        parentTitle ? tr("Under “{page}”", { page: parentTitle }) : undefined
      }
      onClose={onClose}
      onSubmit={() => void submit()}
      width="max-w-xl"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {tr("Cancel")}
          </Button>
          <Button type="submit" disabled={!title.trim() || pending}>
            {pending ? tr("Creating…") : tr("Create page")}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label={tr("Title")} htmlFor={id}>
          <Input
            id={id}
            data-autofocus
            value={title}
            maxLength={200}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={tr("e.g. Refund runbook")}
            autoComplete="off"
          />
        </Field>
        <RadioCards
          legend={tr("Start from")}
          name="page-template"
          value={template}
          onChange={setTemplate}
          options={pageTemplateKinds.map((kind) => ({
            value: kind,
            label: tr(pageTemplates[kind].name),
            description: tr(pageTemplates[kind].description),
          }))}
        />
        {listsIteration && project && iterations.length > 0 && (
          <Field
            label={tr("Sprint")}
            htmlFor={iterationFieldId}
            optional
            hint={tr("The page lists this sprint’s work, live.")}
          >
            <DropdownSelect
              id={iterationFieldId}
              value={iterationId}
              onValueChange={(value) => setIterationId(value)}
              className="w-full"
            >
              <DropdownSelectOption value="">
                {tr("No live list")}
              </DropdownSelectOption>
              {iterations.map((i) => (
                <DropdownSelectOption key={i.id} value={i.id}>
                  {i.state === "active"
                    ? tr("{iteration} (active)", {
                        iteration: `${project.key} ${iterationLabel(i, project.iterationMode)}`,
                      })
                    : `${project.key} ${iterationLabel(i, project.iterationMode)}`}
                </DropdownSelectOption>
              ))}
            </DropdownSelect>
          </Field>
        )}
        {error && (
          <p role="alert" className="text-xs text-destructive">
            {error}
          </p>
        )}
      </div>
    </Dialog>
  );
}

const MAX_DESTINATIONS = 200;
// The top level as a radio's value; page ids are never empty.
const TOP_LEVEL = "top-level";

// The keyboard and touch alternative to dragging: choose a new parent (or
// the top level) and whether the page goes first or last there.
function MovePageDialog({
  space,
  page,
  pages,
  onClose,
  onMove,
}: {
  space: Space;
  page: SpacePage;
  pages: SpacePage[];
  onClose: () => void;
  onMove: (to: Placement) => void;
}) {
  const tree = useMemo(() => pageTree(pages), [pages]);
  const destinations = useMemo(
    () =>
      readingOrder(tree).filter(
        ({ page: p }) => !isWithin(tree.byId, p.id, page.id),
      ),
    [tree, page.id],
  );
  const currentParent =
    page.parentId && tree.byId.has(page.parentId) ? page.parentId : null;
  const [parentId, setParentId] = useState<string | null>(currentParent);
  const [where, setWhere] = useState<"first" | "last">("last");
  const [query, setQuery] = useState("");
  const filterId = useId();
  const parentLabelId = useId();
  const name = useId();
  const q = query.trim().toLowerCase();
  const matches = q
    ? destinations.filter((d) => d.page.title.toLowerCase().includes(q))
    : destinations;
  const shown = matches.slice(0, MAX_DESTINATIONS);
  const to = placeUnder(tree, page.id, parentId, where);
  const option = (
    value: string | null,
    label: string,
    depth: number,
    hint?: string,
  ) => (
    <label
      key={value ?? TOP_LEVEL}
      className="flex cursor-pointer items-center gap-2 rounded-md py-1.5 pr-2 text-[13px] not-has-[[data-checked]]:hover:bg-muted has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-ring has-[[data-checked]]:bg-primary/8"
      style={{ paddingLeft: 8 + depth * 16 }}
    >
      <Radio value={value ?? TOP_LEVEL} className={radioClass}>
        <RadioDot />
      </Radio>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {hint && (
        <span className="shrink-0 text-[11px] text-muted-foreground">
          {hint}
        </span>
      )}
    </label>
  );
  return (
    <Dialog
      title={tr("Move “{page}”", { page: page.title })}
      onClose={onClose}
      onSubmit={() => to && onMove(to)}
      footer={
        <>
          {!to && (
            <span className="mr-auto text-xs text-muted-foreground">
              {tr("The page is already there.")}
            </span>
          )}
          <Button variant="ghost" onClick={onClose}>
            {tr("Cancel")}
          </Button>
          <Button type="submit" disabled={!to}>
            {tr("Move page")}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label={tr("Filter pages")} htmlFor={filterId}>
          <Input
            id={filterId}
            data-autofocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={tr("Search by title")}
            autoComplete="off"
            className="h-9 text-[13px]"
          />
        </Field>
        <div>
          <div id={parentLabelId} className="mb-1.5 text-xs font-medium">
            {trc("page", "New parent")}
          </div>
          <RadioGroup<string>
            value={parentId ?? TOP_LEVEL}
            onValueChange={(next) => {
              if (next !== null) setParentId(next === TOP_LEVEL ? null : next);
            }}
            aria-labelledby={parentLabelId}
            className="block max-h-64 overflow-y-auto rounded-lg p-1 shadow-(--shadow-border)"
          >
            {!q &&
              option(
                null,
                tr("Top level of {space}", { space: space.name }),
                0,
                currentParent === null ? tr("Current") : undefined,
              )}
            {shown.map(({ page: p, depth }) =>
              option(
                p.id,
                p.title,
                q ? 0 : depth,
                p.id === currentParent ? tr("Current") : undefined,
              ),
            )}
            {matches.length > shown.length && (
              <p className="px-2 py-1.5 text-xs text-muted-foreground">
                {tr("{count} more. Type to narrow down.", {
                  count: matches.length - shown.length,
                })}
              </p>
            )}
            {q && matches.length === 0 && (
              <p className="px-2 py-3 text-center text-xs text-muted-foreground">
                {tr("No pages match.")}
              </p>
            )}
          </RadioGroup>
        </div>
        <RadioCards
          legend={tr("Position")}
          name={`${name}-position`}
          value={where}
          onChange={setWhere}
          options={[
            { value: "last", label: trc("position", "Last") },
            { value: "first", label: trc("position", "First") },
          ]}
        />
      </div>
    </Dialog>
  );
}
