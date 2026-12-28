import { useId } from "react";
import {
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
} from "@ui-sdk/react/collapsible";
import {
  BookOpenCheck,
  ChevronRight,
  ChevronsUpDown,
  CircleCheckBig,
  FilePenLine,
  FolderKanban,
  FolderOpen,
  GitPullRequest,
  History,
  KanbanSquare,
  Layers,
  Lightbulb,
  ListOrdered,
  MessageSquareMore,
  OctagonAlert,
  Settings2,
} from "lucide-react";
import { cn } from "@lictory/core/lib/utils";
import { paths } from "@lictory/core/lib/paths";
import {
  projectTeams,
  views,
  type Project,
  type ViewId,
} from "@lictory/core/lib/work-items";
import { Popover, Picker } from "@lictory/ui/popover";
import {
  Link,
  useParams,
  usePathname,
  useRouter,
  useSearchParams,
} from "@lictory/platform/lib/navigation";
import { usePanelCollapsed } from "@lictory/platform/lib/panel-preference";
import {
  useParts,
  useWorkspace,
} from "@lictory/platform/components/workspace/provider";
import { useShell } from "@lictory/platform/components/workspace/shell";
import { itemOrigin } from "@lictory/platform/components/items/queues";
import {
  SavedViewIcon,
  useSavedViewHref,
  useSavedViews,
  type SavedView,
} from "@lictory/platform/components/items/saved-views";
import {
  SidebarGroup,
  SidebarLink,
  SidebarNote,
  useCompactSidebar,
  useNavActive,
} from "@lictory/platform/components/shell/sidebar-parts";
import type { NavSection } from "@lictory/platform/components/shell/nav-registry";
import { tr, msg } from "@lictory/core/i18n/text";

// Work: the project in context (named by the route, or the last one
// visited) with its queues, delivery, teams and saved views; its spaces are
// listed under Spaces. The project is a clear switcher, with its settings
// one click away. Outside the project's pages (Home, a channel, a space) its
// pages fold under the switcher so the conversations below stay in view; a
// person who wants them listed everywhere unfolds them once, and this
// browser remembers it like the other folding groups.
function ProjectsSection() {
  const { projects, organization } = useWorkspace();
  const parts = useParts();
  const { project } = useShell();
  const params = useParams<{ project?: string }>();
  const router = useRouter();
  const compact = useCompactSidebar();
  const [unfolded, toggle] = usePanelCollapsed(
    organization.id,
    "sidebar-section:project-pages",
  );
  const inProject =
    !!project && params.project?.toUpperCase() === project.key.toUpperCase();
  // Without Work & Spaces the pages are three, with nothing below them.
  const short = !parts.work;
  const open = compact || inProject || unfolded || short;
  const navId = useId();
  return (
    <SidebarGroup id="projects" label={tr("Projects")}>
      <ProjectSwitcher
        project={project}
        projects={projects}
        onSelect={(key) => router.push(paths.project(organization.slug, key))}
        fold={
          project && !compact && !inProject && !short
            ? { open, onToggle: toggle, controls: navId }
            : undefined
        }
      />
      {project ? (
        open && (
          <div
            id={navId}
            className={cn(!compact && "ml-[15px] border-l pl-1.5")}
          >
            <ProjectNav project={project} />
          </div>
        )
      ) : (
        <SidebarNote>
          {projects.length ? tr("Choose a project.") : tr("No projects yet.")}
        </SidebarNote>
      )}
    </SidebarGroup>
  );
}

function ProjectSwitcher({
  project,
  projects,
  onSelect,
  fold,
}: {
  project?: Project;
  projects: Project[];
  onSelect: (key: string) => void;
  // Outside the project's pages: shows or hides them under the switcher.
  fold?: { open: boolean; onToggle: () => void; controls: string };
}) {
  const { organization } = useWorkspace();
  const compact = useCompactSidebar();
  const pathname = usePathname();
  const settings = project
    ? paths.projectSettings(organization.slug, project.key)
    : undefined;
  return (
    <div className="group/project flex items-center gap-0.5">
      <Popover
        width={240}
        side={compact ? "right" : "bottom"}
        trigger={(props) => (
          <button
            {...props}
            aria-label={tr("Switch project: {project}", {
              project: project?.name ?? tr("none"),
            })}
            title={
              compact ? (project?.name ?? tr("Choose project")) : undefined
            }
            className={cn(
              "flex min-w-0 items-center gap-2 rounded-lg text-left text-[13px] focus-ring outline-none hover:bg-sidebar-accent/70",
              compact
                ? "size-8 justify-center"
                : "h-7 flex-1 px-1.5 [@media(pointer:coarse)]:h-8",
            )}
          >
            {project ? (
              // A visual aid drawn as generated content: the button is named
              // after the project, and the key as text would not match that
              // name (WCAG 2.5.3).
              <span
                aria-hidden
                data-key={project.key.slice(0, compact ? 2 : 4)}
                className="grid h-5 min-w-5 shrink-0 place-items-center rounded-md bg-background px-1 font-mono text-[10px] font-semibold text-muted-foreground shadow-(--shadow-border) before:content-[attr(data-key)]"
              />
            ) : (
              <FolderOpen
                className="size-4 text-muted-foreground"
                aria-hidden
              />
            )}
            {!compact && (
              <>
                {/* The whole row switches projects; the name gets the room. */}
                <span className="min-w-0 flex-1 truncate font-medium">
                  {project?.name ?? tr("Choose project")}
                </span>
                {projects.length > 1 && (
                  <ChevronsUpDown
                    aria-hidden
                    className="size-3.5 shrink-0 text-muted-foreground"
                  />
                )}
              </>
            )}
          </button>
        )}
      >
        <Picker
          title={tr("Projects")}
          options={projects.map((p) => ({
            value: p.key,
            label: p.name,
            hint: p.key,
          }))}
          value={project?.key ?? null}
          onSelect={onSelect}
        />
      </Popover>
      {fold && project && (
        <button
          type="button"
          aria-expanded={fold.open}
          aria-controls={fold.open ? fold.controls : undefined}
          aria-label={tr("{project} pages", { project: project.name })}
          title={
            fold.open ? tr("Hide project pages") : tr("Show project pages")
          }
          onClick={fold.onToggle}
          className="grid h-[30px] w-6 shrink-0 place-items-center rounded-lg text-muted-foreground focus-ring outline-none hover:bg-sidebar-accent hover:text-foreground"
        >
          <ChevronRight
            aria-hidden
            className={cn(
              "size-4 transition-transform duration-150 motion-reduce:transition-none",
              fold.open && "rotate-90",
            )}
          />
        </button>
      )}
      {settings && !compact && (
        <Link
          href={settings}
          aria-label={tr("Project settings")}
          title={tr("Project settings")}
          aria-current={pathname.startsWith(settings) ? "page" : undefined}
          className={cn(
            "grid size-[30px] shrink-0 place-items-center rounded-lg text-muted-foreground focus-ring outline-none hover:bg-sidebar-accent hover:text-foreground",
            pathname.startsWith(settings) &&
              "bg-sidebar-accent text-foreground shadow-(--shadow-border)",
          )}
        >
          <Settings2 className="size-4" aria-hidden />
        </Link>
      )}
    </div>
  );
}

// The code changes page, narrowed to one project.
const projectCode = (org: string, projectId: string) =>
  `${paths.code(org)}?project=${encodeURIComponent(projectId)}`;

// A project's pages: its work, the teams doing it, and saved views one
// click away without crowding the rest.
function ProjectNav({ project }: { project: Project }) {
  const { delivery, organization, userId } = useWorkspace();
  const parts = useParts();
  const active = useNavActive();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const org = organization.slug;
  const key = project.key;
  const teamParam = searchParams.get("team");
  // An opened item keeps the queue it came from highlighted.
  const origin = pathname.startsWith(`${paths.items(org, key)}/`)
    ? itemOrigin(searchParams)
    : undefined;
  const [viewsOpen, toggleViews] = usePanelCollapsed(
    organization.id,
    "sidebar-views",
  );
  // Teams I belong to first; membership is not access.
  const teams = projectTeams(delivery, project.id)
    .filter((t) => !t.archivedAt)
    .sort(
      (a, b) =>
        Number(b.memberIds.includes(userId)) -
          Number(a.memberIds.includes(userId)) || a.name.localeCompare(b.name),
    );
  const board = paths.board(org, key);
  const backlog = paths.backlog(org, key);
  const catalog = paths.items(org, key);
  // A saved view opens All items with `view` naming it.
  const savedViews = useSavedViews(project.id);
  // An item opened from the view keeps it highlighted.
  const openViewId = active(catalog) ? searchParams.get("view") : null;
  const savedActive = savedViews.some((v) => v.id === openViewId);
  const viewActive =
    savedActive ||
    views.some((v) => v.id !== "all" && active(paths.view(org, key, v.id)));
  const codeChanges = parts.factory && (
    <SidebarLink
      href={projectCode(org, project.id)}
      active={
        active(paths.code(org)) &&
        (pathname !== paths.code(org) ||
          searchParams.get("project") === project.id)
      }
      icon={<GitPullRequest />}
    >
      {tr("Changes")}
    </SidebarLink>
  );
  const boardLink = (
    <SidebarLink
      href={board}
      active={pathname === board && !teamParam}
      icon={<KanbanSquare />}
    >
      {tr("Board")}
    </SidebarLink>
  );
  if (!parts.work)
    return (
      <div className="space-y-0.5 pt-0.5">
        <SidebarLink href={catalog} active={active(catalog)} icon={<Layers />}>
          {tr("Tasks")}
        </SidebarLink>
        {boardLink}
        {codeChanges}
      </div>
    );
  // The rows follow the work: agree on what to build, plan and build it,
  // then everything there is.
  return (
    <div className="space-y-0.5 pt-0.5">
      <SidebarLink
        href={paths.proposals(org, key)}
        active={active(paths.proposals(org, key)) || origin === "proposals"}
        icon={<Lightbulb />}
      >
        {tr("Proposals")}
      </SidebarLink>
      <SidebarLink
        href={paths.refinement(org, key)}
        active={
          active(paths.refinement(org, key)) ||
          active(paths.view(org, key, "all")) ||
          origin === "refinement"
        }
        icon={<FilePenLine />}
      >
        {tr("Refinement")}
      </SidebarLink>
      <SidebarLink
        href={paths.reviews(org, key)}
        active={active(paths.reviews(org, key)) || origin === "reviews"}
        icon={<BookOpenCheck />}
      >
        {/* Reviews asked of you, not every review in the project (those
            are under Refinement → In review). */}
        {tr("My reviews")}
      </SidebarLink>
      <div aria-hidden className="h-1.5" />
      {boardLink}
      <SidebarLink
        href={backlog}
        active={
          (pathname === backlog && !teamParam) ||
          active(`/${org}/${key.toLowerCase()}/iterations`)
        }
        icon={<ListOrdered />}
      >
        {project.iterationMode === "manual"
          ? tr("Backlog & sprints")
          : project.iterationMode === "automatic"
            ? tr("Backlog & cycles")
            : tr("Backlog")}
      </SidebarLink>
      {codeChanges}
      <SidebarLink
        href={catalog}
        active={active(catalog) && !origin && !savedActive}
        icon={<Layers />}
      >
        {tr("All items")}
      </SidebarLink>
      {teams.length > 0 && (
        <SidebarGroup id="project-teams" label={tr("Teams")} className="pt-2">
          {teams.map((t) => {
            const href = paths.team(org, key, t.id);
            return (
              <SidebarLink
                key={t.id}
                href={href}
                active={active(href) || teamParam === t.id}
                icon={
                  <span className="grid size-4 place-items-center rounded bg-background text-[9px] font-semibold text-foreground/70 shadow-(--shadow-border)">
                    {t.name.slice(0, 1).toUpperCase()}
                  </span>
                }
              >
                {t.name}
              </SidebarLink>
            );
          })}
        </SidebarGroup>
      )}
      <ViewsGroup
        open={viewsOpen || viewActive}
        onToggle={toggleViews}
        project={project}
        saved={savedViews}
        openViewId={openViewId}
      />
    </div>
  );
}

// Saved views fold away by default; the compact sidebar lists them.
function ViewsGroup({
  open,
  onToggle,
  project,
  saved,
  openViewId,
}: {
  open: boolean;
  onToggle: () => void;
  project: Project;
  saved: SavedView[];
  openViewId: string | null;
}) {
  const { organization } = useWorkspace();
  const compact = useCompactSidebar();
  const active = useNavActive();
  const hrefOf = useSavedViewHref();
  const org = organization.slug;
  const builtIn = views
    .filter(
      (v) =>
        v.id !== "needs-my-review" &&
        v.id !== "all" &&
        v.id !== "drafts" &&
        v.id !== "ready",
    )
    .map((v) => (
      <SidebarLink
        key={v.id}
        href={paths.view(org, project.key, v.id)}
        active={active(paths.view(org, project.key, v.id))}
        icon={<ViewIcon view={v.id} />}
      >
        {tr(v.label)}
      </SidebarLink>
    ));
  // Saved views (mine and the project's shared ones), by name.
  const links = [
    ...builtIn,
    ...saved.flatMap((v) => {
      const href = hrefOf(v);
      return href
        ? [
            <SidebarLink
              key={v.id}
              href={href}
              active={v.id === openViewId}
              icon={<SavedViewIcon view={v} />}
            >
              {v.name}
            </SidebarLink>,
          ]
        : [];
    }),
  ];
  if (compact) return <SidebarGroup label={tr("Views")}>{links}</SidebarGroup>;
  return (
    <Collapsible open={open} onOpenChange={onToggle} className="pt-2">
      <CollapsibleTrigger className="group mb-0.5 flex h-6 w-full items-center gap-1 rounded-md px-2 text-xs font-semibold text-muted-foreground focus-ring outline-none hover:text-foreground">
        {tr("Views")}
        <ChevronRight
          aria-hidden
          className="size-3 transition-transform duration-150 group-data-open:rotate-90 motion-reduce:transition-none"
        />
      </CollapsibleTrigger>
      <CollapsiblePanel className="space-y-0.5">{links}</CollapsiblePanel>
    </Collapsible>
  );
}

function ViewIcon({ view }: { view: ViewId }) {
  switch (view) {
    case "needs-review":
      return <MessageSquareMore aria-hidden />;
    case "blocked":
      return <OctagonAlert aria-hidden />;
    case "ready":
      return <CircleCheckBig aria-hidden />;
    case "drafts":
      return <FilePenLine aria-hidden />;
    case "updated":
      return <History aria-hidden />;
    case "all":
    case "needs-my-review":
      return null;
  }
}

export const projectsSection: NavSection = {
  id: "projects",
  label: msg("Projects"),
  icon: FolderKanban,
  // The organization's projects are listed in its settings; the sidebar
  // section itself follows the project in context.
  href: (org) => paths.settings(org, "projects"),
  Section: ProjectsSection,
};
