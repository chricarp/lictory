import {
  DropdownSelect,
  DropdownSelectOption,
} from "@lictory/ui/dropdown-select";
import { useId, useMemo, useRef, useState } from "react";
import { Input } from "@ui-sdk/react/input";
import {
  ArrowDown,
  ArrowUp,
  BookOpen,
  FilePlus2,
  FileText,
  Plus,
  X,
} from "lucide-react";
import { paths } from "@lictory/core/lib/paths";
import { cn } from "@lictory/core/lib/utils";
import type { Project } from "@lictory/core/lib/work-items";
import {
  iterationLabel,
  PROTOCOL,
  type Command,
  type Iteration,
} from "@lictory/core/contracts/protocol";
import { Button } from "@lictory/ui/button";
import { Popover, usePopover } from "@lictory/ui/popover";
import { toast } from "@lictory/ui/toast";
import { Link, useRouter } from "@lictory/platform/lib/navigation";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import { MutationRejected } from "@lictory/platform/data/mutations";
import { useSpaces } from "@lictory/platform/components/spaces/store";
import {
  contextStep,
  type ContextLink,
  type ContextScope,
} from "@lictory/platform/data/knowledge";
import { templatePageContent } from "@lictory/core/spaces/templates";
import { useProjectContext } from "@lictory/platform/components/knowledge/store";
import { PagePicker } from "@lictory/platform/components/knowledge/page-picker";
import { errorText, listText, tr } from "@lictory/core/i18n/text";

// Context pages of delivery surfaces (docs/internals/delivery.md, Context
// pages): the few pages a project, a team or an iteration keeps at hand
// (goals, designs, runbooks, retrospectives). Only pages I can read are
// listed or counted. Project administrators and people whose discipline
// changes item properties manage the lists; the controls here only mirror
// that, the server decides.

export type ContextList = ContextScope & {
  // "Project", "Platform team", "Sprint 3".
  label: string;
  iteration?: Iteration;
};

const refusalText = (e: unknown) =>
  errorText(e, tr("The change was not saved."));

function useCanManageContext(projectId: string) {
  const { canManage, capabilitiesIn } = useWorkspace();
  return canManage(projectId) || capabilitiesIn(projectId).changeProperties;
}

// A slim "Context" control for a delivery surface's header: the context
// pages of each list in view, in one popover.
export function ContextControl({
  project,
  lists,
  compact = false,
}: {
  project: Project;
  lists: ContextList[];
  // An icon with the count (iteration rows).
  compact?: boolean;
}) {
  const { listOf } = useProjectContext(project.id);
  const canManage = useCanManageContext(project.id);
  const count = lists.reduce((n, l) => n + listOf(l).length, 0);
  const [adding, setAdding] = useState<ContextList>();
  const [notes, setNotes] = useState<ContextList>();
  if (compact && !count && !canManage) return null;
  const name = listText(lists.map((l) => l.label));
  return (
    <Popover
      width={360}
      align={compact ? "end" : "start"}
      onOpenChange={(open) => {
        if (open) return;
        setAdding(undefined);
        setNotes(undefined);
      }}
      trigger={(props) => (
        <Button
          {...props}
          variant="ghost"
          size="sm"
          aria-label={
            count
              ? tr("Context pages of {name}: {count}", { name, count })
              : tr("Context pages of {name}", { name })
          }
          title={tr("Context pages of {name}", { name })}
        >
          <BookOpen className="size-3.5" aria-hidden />
          {!compact && <span className="max-sm:hidden">{tr("Context")}</span>}
          {count > 0 && (
            <span className="text-muted-foreground tabular-nums">{count}</span>
          )}
        </Button>
      )}
    >
      {(close) =>
        adding ? (
          <AddContextPage
            project={project}
            list={adding}
            exclude={new Set(listOf(adding).map((l) => l.pageId))}
            onDone={close}
          />
        ) : notes?.iteration ? (
          <IterationNotesForm
            project={project}
            iteration={notes.iteration}
            onBack={() => setNotes(undefined)}
            onDone={close}
          />
        ) : (
          <div className="max-h-[70vh] overflow-y-auto p-1">
            {lists.map((list) => (
              <ContextSection
                key={`${list.teamId ?? ""}:${list.iterationId ?? ""}`}
                project={project}
                list={list}
                links={listOf(list)}
                canManage={canManage}
                onAdd={() => setAdding(list)}
                onCreateNotes={
                  list.iteration ? () => setNotes(list) : undefined
                }
                heading
              />
            ))}
          </div>
        )
      }
    </Popover>
  );
}

// One list of context pages, for a popover or inline (the iteration
// report).
export function ContextSection({
  project,
  list,
  links,
  canManage,
  onAdd,
  onCreateNotes,
  actions,
  heading = false,
  flush = false,
}: {
  project: Project;
  list: ContextList;
  links: ContextLink[];
  canManage: boolean;
  onAdd?: () => void;
  onCreateNotes?: () => void;
  // Replaces the add buttons (inline lists open their own popovers).
  actions?: React.ReactNode;
  heading?: boolean;
  // On a page: the words stand on the section's edge, the highlight past it.
  flush?: boolean;
}) {
  const { organization, mutateConfirmed } = useWorkspace();
  const headingId = useId();
  const fail = (title: string) => (e: unknown) =>
    toast({
      title,
      type: "error",
      description: refusalText(e),
      duration: 8000,
    });
  const move = (link: ContextLink, direction: -1 | 1) => {
    const step = contextStep(links, link.id, direction);
    if (!step) return;
    mutateConfirmed({
      type: "moveContextPage",
      projectId: project.id,
      linkId: link.id,
      ...step,
    }).catch(fail(tr("Page not moved")));
  };
  const unlink = (link: ContextLink, index: number) => {
    mutateConfirmed({
      type: "unlinkContextPage",
      projectId: project.id,
      linkId: link.id,
    })
      .then(() => {
        const id = toast({
          title: tr("Removed “{title}” from {list}", {
            title: link.page.title,
            list: list.label,
          }),
          duration: 8000,
          action: {
            label: tr("Undo"),
            onAction: () => {
              toast.dismiss(id);
              // Back where it was, between its former neighbours.
              mutateConfirmed({
                type: "linkContextPage",
                projectId: project.id,
                linkId: crypto.randomUUID(),
                pageId: link.pageId,
                teamId: list.teamId ?? null,
                iterationId: list.iterationId ?? null,
                afterId: links[index - 1]?.id ?? null,
                beforeId: links[index + 1]?.id ?? null,
              }).catch(fail(tr("Page not added back")));
            },
          },
        });
      })
      .catch(fail(tr("Page not removed")));
  };
  return (
    <section
      aria-labelledby={heading ? headingId : undefined}
      className={cn(flush && "-mx-2")}
    >
      {heading && (
        <h3
          id={headingId}
          className="px-2 pt-2 pb-1 text-xs font-medium text-muted-foreground"
        >
          {list.label}
        </h3>
      )}
      {links.length === 0 ? (
        <p className="px-2 py-1.5 text-xs text-muted-foreground">
          {tr("No pages")}
        </p>
      ) : (
        <ul>
          {links.map((link, index) => (
            <li
              key={link.id}
              className="group relative flex min-h-8 items-center gap-2 rounded-md px-2 text-[13px] hover:bg-muted"
            >
              <FileText
                className="size-3.5 shrink-0 text-muted-foreground"
                aria-hidden
              />
              <Link
                href={paths.spacePage(
                  organization.slug,
                  link.space.slug,
                  link.page.id,
                )}
                className="min-w-0 flex-1 truncate py-1.5 outline-none after:absolute after:inset-0 focus-visible:underline"
              >
                {link.page.title || tr("Untitled")}
              </Link>
              <span className="max-w-[40%] shrink-0 truncate text-xs text-muted-foreground group-focus-within:hidden group-hover:hidden">
                {link.space.name}
              </span>
              {canManage && (
                <span className="relative z-10 hidden items-center group-focus-within:flex group-hover:flex touch:flex">
                  <IconButton
                    label={tr("Move “{title}” up", { title: link.page.title })}
                    disabled={index === 0}
                    onClick={() => move(link, -1)}
                  >
                    <ArrowUp className="size-3.5" />
                  </IconButton>
                  <IconButton
                    label={tr("Move “{title}” down", {
                      title: link.page.title,
                    })}
                    disabled={index === links.length - 1}
                    onClick={() => move(link, 1)}
                  >
                    <ArrowDown className="size-3.5" />
                  </IconButton>
                  <IconButton
                    label={tr("Remove “{title}” from {list}", {
                      title: link.page.title,
                      list: list.label,
                    })}
                    onClick={() => unlink(link, index)}
                  >
                    <X className="size-3.5" />
                  </IconButton>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {canManage && (
        <div className="flex flex-wrap gap-1 px-1 pt-1 pb-1.5">
          {actions ?? (
            <>
              <Button
                variant="ghost"
                size="sm"
                onClick={onAdd}
                aria-label={tr("Add a page to {list}", {
                  list: list.label,
                })}
              >
                <Plus className="size-3.5" aria-hidden /> {tr("Add page")}
              </Button>
              {onCreateNotes && (
                <Button variant="ghost" size="sm" onClick={onCreateNotes}>
                  <FilePlus2 className="size-3.5" aria-hidden />{" "}
                  {tr("Create sprint notes")}
                </Button>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
}

function IconButton({
  label,
  disabled,
  onClick,
  children,
}: {
  label: string;
  disabled?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className="grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-background hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40"
    >
      {children}
    </button>
  );
}

export function AddContextPage({
  project,
  list,
  exclude,
  onDone,
}: {
  project: Project;
  list: ContextList;
  exclude: ReadonlySet<string>;
  onDone: () => void;
}) {
  const { mutateConfirmed } = useWorkspace();
  return (
    <PagePicker
      title={tr("Add a page to {list}", { list: list.label })}
      exclude={exclude}
      onSelect={({ page }) => {
        onDone();
        mutateConfirmed({
          type: "linkContextPage",
          projectId: project.id,
          linkId: crypto.randomUUID(),
          pageId: page.id,
          teamId: list.teamId ?? null,
          iterationId: list.iterationId ?? null,
        }).catch((e: unknown) =>
          toast({
            title: tr("Page not added"),
            type: "error",
            description: refusalText(e),
            duration: 8000,
          }),
        );
      }}
    />
  );
}

// Spaces where I may create the notes page, the project's own first.
function useNotesSpaces(project: Project) {
  const { index, levelOf } = useSpaces();
  return useMemo(() => {
    const editable = index.spaces.filter(
      (s) => !s.archivedAt && levelOf(s.id) === "edit",
    );
    const rank = (s: (typeof editable)[number]) =>
      s.projectId === project.id ? (s.teamId ? 1 : 0) : s.projectId ? 3 : 2;
    return editable.sort(
      (a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name),
    );
  }, [index.spaces, levelOf, project.id]);
}

// Creates a new page from the iteration notes template in a space I edit
// (its goal and a live list of the iteration's work), links it to the
// iteration and opens it. Creating a page publishes its first version, as
// "New page" does in the space; Work never changes existing pages itself.
// Creating and linking are one command (`createPage` with `contextLink`):
// both happen or neither does. A retry of the same form sends the same
// mutation, so an answer lost on the way creates one page, never two.
export function IterationNotesForm({
  project,
  iteration,
  onBack,
  onDone,
}: {
  project: Project;
  iteration: Iteration;
  onBack?: () => void;
  onDone: () => void;
}) {
  const labelId = usePopover()?.labelId;
  const router = useRouter();
  const { organization, applyConfirmed } = useWorkspace();
  const spaces = useNotesSpaces(project);
  const label = iterationLabel(iteration, project.iterationMode);
  const [spaceId, setSpaceId] = useState(spaces[0]?.id ?? "");
  const [title, setTitle] = useState(tr("{label} notes", { label }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const spaceField = useId();
  const titleField = useId();
  // Spaces arrive after the first render (and can change); until the person
  // picks one the form uses the first editable space, as the select shows.
  const space = spaces.find((s) => s.id === spaceId) ?? spaces[0];
  // The attempt for what the form says now: kept while space and title stay
  // the same, so "Create and open" after a failure retries it.
  const attempt = useRef<{
    id: string;
    pageId: string;
    spaceId: string;
    title: string;
    command: Command;
  } | null>(null);
  const create = async () => {
    if (!space || !title.trim()) return;
    setBusy(true);
    setError(undefined);
    let current = attempt.current;
    if (current?.spaceId !== space.id || current.title !== title.trim()) {
      const pageId = crypto.randomUUID();
      current = {
        id: crypto.randomUUID(),
        pageId,
        spaceId: space.id,
        title: title.trim(),
        command: {
          type: "createPage",
          spaceId: space.id,
          pageId,
          title: title.trim(),
          content: templatePageContent("iteration-notes", {
            projectId: project.id,
            iterationId: iteration.id,
            goal: iteration.goal,
          }),
          contextLink: {
            projectId: project.id,
            linkId: crypto.randomUUID(),
            iterationId: iteration.id,
          },
        },
      };
      attempt.current = current;
    }
    try {
      await applyConfirmed({
        protocol: PROTOCOL,
        id: current.id,
        organizationId: organization.id,
        command: current.command,
      });
    } catch (e) {
      // A refusal rolled everything back; a lost answer may have created
      // the page, which the same mutation then returns.
      setError(
        e instanceof MutationRejected && e.details.category !== "unavailable"
          ? tr("{problem} No page was created.", { problem: refusalText(e) })
          : tr("{problem} Try again.", { problem: refusalText(e) }),
      );
      setBusy(false);
      return;
    }
    attempt.current = null;
    onDone();
    router.push(paths.spacePage(organization.slug, space.slug, current.pageId));
  };
  return (
    <form
      className="flex flex-col gap-2.5 p-3 text-[13px]"
      onSubmit={(e) => {
        e.preventDefault();
        if (!busy) void create();
      }}
    >
      <h2 id={labelId} className="type-column">
        {tr("Notes for {label}", { label })}
      </h2>
      {spaces.length === 0 ? (
        <p role="alert" className="text-xs text-destructive">
          {tr("No space you can edit. Ask for edit access or create a space.")}
        </p>
      ) : (
        <>
          <label htmlFor={spaceField} className="text-xs font-medium">
            {tr("Space")}
          </label>
          <DropdownSelect
            id={spaceField}
            value={space?.id ?? ""}
            onValueChange={(value) => setSpaceId(value)}
            className="w-full"
          >
            {spaces.map((s) => (
              <DropdownSelectOption key={s.id} value={s.id}>
                {s.name}
              </DropdownSelectOption>
            ))}
          </DropdownSelect>
          <label htmlFor={titleField} className="text-xs font-medium">
            {tr("Title")}
          </label>
          <Input
            id={titleField}
            autoFocus
            value={title}
            maxLength={200}
            onValueChange={setTitle}
            className="h-8 rounded-md border border-input bg-background px-2 text-[13px] focus-ring outline-none touch:text-base"
          />
        </>
      )}
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
      <div className="flex items-center justify-end gap-2">
        {onBack && (
          <Button type="button" variant="ghost" size="sm" onClick={onBack}>
            {tr("Back")}
          </Button>
        )}
        <Button
          type="submit"
          size="sm"
          disabled={busy || !space || !title.trim()}
        >
          {busy ? tr("Creating…") : tr("Create and open")}
        </Button>
      </div>
    </form>
  );
}

// The iteration report's context pages, listed inline.
export function IterationContext({
  project,
  iteration,
}: {
  project: Project;
  iteration: Iteration;
}) {
  const { listOf } = useProjectContext(project.id);
  const canManage = useCanManageContext(project.id);
  const list: ContextList = {
    label: iterationLabel(iteration, project.iterationMode),
    iterationId: iteration.id,
    iteration,
  };
  const links = listOf(list);
  return (
    <section
      aria-labelledby="iteration-pages"
      className="border-t border-foreground/24"
    >
      <h2 id="iteration-pages" className="flex h-11 items-center type-section">
        {tr("Pages")}
      </h2>
      <ContextSection
        flush
        project={project}
        list={list}
        links={links}
        canManage={canManage}
        actions={
          <>
            <Popover
              width={360}
              trigger={(props) => (
                <Button {...props} variant="ghost" size="sm">
                  <Plus className="size-3.5" aria-hidden /> {tr("Add page")}
                </Button>
              )}
            >
              {(close) => (
                <AddContextPage
                  project={project}
                  list={list}
                  exclude={new Set(links.map((l) => l.pageId))}
                  onDone={close}
                />
              )}
            </Popover>
            <Popover
              width={360}
              trigger={(props) => (
                <Button {...props} variant="ghost" size="sm">
                  <FilePlus2 className="size-3.5" aria-hidden />{" "}
                  {tr("Create sprint notes")}
                </Button>
              )}
            >
              {(close) => (
                <IterationNotesForm
                  project={project}
                  iteration={iteration}
                  onDone={close}
                />
              )}
            </Popover>
          </>
        }
      />
    </section>
  );
}
