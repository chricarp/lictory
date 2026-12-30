import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  Drawer,
  DrawerBackdrop,
  DrawerContent,
  DrawerTitle,
} from "@ui-sdk/react/drawer";
import {
  Bot,
  Lightbulb,
  Menu as MenuIcon,
  Search,
  SquarePen,
} from "lucide-react";
import { toast as toastManager } from "@lictory/ui/toast";
import { popupContainer } from "@lictory/ui/popup";
import { Button } from "@lictory/ui/button";
import { track } from "@lictory/core/lib/analytics/client";
import { cn } from "@lictory/core/lib/utils";
import { scrimClass } from "@lictory/ui/dialog";
import { enabledTypes } from "@lictory/core/lib/work-items";
import type { WorkItem } from "@lictory/core/contracts/protocol";
import {
  useParams,
  usePathname,
  useRouter,
} from "@lictory/platform/lib/navigation";
import { signOut } from "@lictory/platform/lib/account";
import { useSingleKeyShortcuts } from "@lictory/platform/lib/session";
import {
  matchShellShortcut,
  type ShortcutPrefix,
} from "@lictory/platform/lib/shortcuts";
import { workspaceTitle } from "@lictory/platform/lib/document-title";
import {
  rememberProject,
  useLastProjectKey,
} from "@lictory/platform/lib/last-project";
import { usePanelCollapsed } from "@lictory/platform/lib/panel-preference";
import {
  AgentStopBanner,
  ConfirmAgentAction,
  type AgentAction,
} from "@lictory/platform/components/factory/agent-stop";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import {
  ShellContext,
  type ShellContextValue,
} from "@lictory/platform/components/workspace/shell";
import type { QuickCreateOptions } from "@lictory/platform/components/workspace/quick-create";
import {
  PaneResizer,
  usePaneResize,
} from "@lictory/platform/components/workspace/pane-resizer";
import { DockProvider } from "@lictory/platform/components/intelligence/dock/store";
import {
  LittoLauncher,
  LittoShortcut,
} from "@lictory/platform/components/intelligence/dock/launcher";
import { OrganizationBrand } from "@lictory/platform/components/workspace/organization-brand";
import { PhoneSyncNotice } from "@lictory/platform/components/workspace/sync-status";
import {
  SkipLinkSlot,
  skipLinkClass,
} from "@lictory/platform/components/shell/skip-links";
import {
  useSpaceBySlug,
  useSpaces,
} from "@lictory/platform/components/spaces/store";
import { SpaceIcon } from "@lictory/platform/components/spaces/space-meta";
import { OrganizationRail } from "@lictory/platform/components/shell/org-rail";
import {
  Sidebar,
  type SidebarUser,
} from "@lictory/platform/components/shell/sidebar";
import {
  PhoneNew,
  type NewAction,
} from "@lictory/platform/components/shell/new-menu";
import { UnreadProvider } from "@lictory/platform/components/shell/unread";
import { AnnouncerProvider } from "@lictory/platform/components/shell/announcer";
import {
  NavBadgesProvider,
  useNavBadges,
} from "@lictory/platform/components/shell/nav-badges";
import {
  PhoneChromeContext,
  type PhoneChrome,
} from "@lictory/platform/components/shell/page-header";
import { tr, msg } from "@lictory/core/i18n/text";

// Overlays open on demand. They carry the Markdown editor and search, so they
// load after the workspace is interactive instead of with every page.
const loadCommandPalette = () =>
  import("@lictory/platform/components/shell/command-palette").then(
    (m) => m.CommandPalette,
  );
const loadQuickCreate = () =>
  import("@lictory/platform/components/workspace/quick-create").then(
    (m) => m.QuickCreate,
  );
const loadShortcutsDialog = () =>
  import("@lictory/platform/components/shell/shortcuts-dialog").then(
    (m) => m.ShortcutsDialog,
  );
const loadStartSession = () =>
  import("@lictory/platform/components/factory/start-session").then(
    (m) => m.StartSessionDialog,
  );
const loadNewTask = () =>
  import("@lictory/platform/components/factory/new-task").then(
    (m) => m.NewTaskDialog,
  );
const loadIntelligenceDock = () =>
  import("@lictory/platform/components/intelligence/dock/dock").then(
    (m) => m.IntelligenceDock,
  );
const CommandPalette = lazy(() =>
  loadCommandPalette().then((m) => ({ default: m })),
);
const QuickCreate = lazy(() => loadQuickCreate().then((m) => ({ default: m })));
const ShortcutsDialog = lazy(() =>
  loadShortcutsDialog().then((m) => ({ default: m })),
);
const StartSessionDialog = lazy(() =>
  loadStartSession().then((m) => ({ default: m })),
);
const NewTaskDialog = lazy(() => loadNewTask().then((m) => ({ default: m })));
// Always present, but never needed for the first paint.
const IntelligenceDock = lazy(() =>
  loadIntelligenceDock().then((m) => ({ default: m })),
);

// While the palette's code is still loading (a shortcut in the first seconds,
// before the idle warm-up), keys typed into it are kept for its search instead
// of reaching the page or its single-key shortcuts. Draws nothing.
function PaletteKeys({
  edit,
  onClose,
}: {
  edit: (change: (query: string) => string) => void;
  onClose: () => void;
}) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.isComposing || event.ctrlKey || event.metaKey || event.altKey)
        return;
      const key = event.key;
      if (key === "Escape") onClose();
      else if (key === "Backspace") edit((query) => query.slice(0, -1));
      else if (key.length === 1) edit((query) => query + key);
      else return;
      event.preventDefault();
      event.stopPropagation();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [edit, onClose]);
  return null;
}

const SIDEBAR_DEFAULT = 232;

// The workspace around every organization page: the organization rail, the
// sidebar (full, compact, or a drawer on phones), the framed page, Litto's
// sheet beside it, and the overlays (command palette, quick create).
export function Shell({
  user,
  children,
}: {
  user: SidebarUser;
  children: ReactNode;
}) {
  const { organization } = useWorkspace();
  return (
    <AnnouncerProvider>
      <UnreadProvider organizationId={organization.id}>
        <NavBadgesProvider>
          <ShellFrame user={user}>{children}</ShellFrame>
        </NavBadgesProvider>
      </UnreadProvider>
    </AnnouncerProvider>
  );
}

function ShellFrame({
  user,
  children,
}: {
  user: SidebarUser;
  children: ReactNode;
}) {
  const {
    organization,
    projects,
    userId,
    delivery,
    directory,
    capabilitiesIn,
  } = useWorkspace();
  const parts = organization.parts;
  const pathname = usePathname();
  const router = useRouter();
  const [palette, setPalette] = useState<{ open: boolean; query: string }>({
    open: false,
    query: "",
  });
  const [create, setCreate] = useState<QuickCreateOptions | null>(null);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [startSession, setStartSession] = useState<{
    workItemId?: string;
  } | null>(null);
  const [agentAction, confirmAgentAction] = useState<AgentAction>();
  const [newTask, setNewTask] = useState(false);
  // The overlays unmount to close, before their dialog can hand focus back.
  const overlayOpener = useRef<Element | null>(null);
  const overlayOpen =
    palette.open ||
    create !== null ||
    shortcutsOpen ||
    !!agentAction ||
    startSession !== null ||
    newTask;
  useEffect(() => {
    if (overlayOpen) return;
    const opener = overlayOpener.current;
    overlayOpener.current = null;
    if (
      opener instanceof HTMLElement &&
      // Whatever closing moved on to (the next overlay, Litto) keeps focus.
      (!document.activeElement || document.activeElement === document.body)
    )
      // A started session replaces the page part that held its button.
      (opener.isConnected ? opener : document.getElementById("main"))?.focus({
        preventScroll: true,
      });
  }, [overlayOpen]);
  const [currentItem, setCurrentItem] = useState<WorkItem>();
  const [drawer, setDrawer] = useState(false);
  // Page headers mounted now. While one is, it carries the phone's top bar.
  const [headers, setHeaders] = useState(0);
  const [sidebarCollapsed, toggleSidebarPreference, setSidebarCollapsed] =
    usePanelCollapsed(organization.id, "sidebar");
  const sidebarRef = useRef<HTMLElement | null>(null);
  const [dockReady, setDockReady] = useState(false);
  const showDock = useCallback(() => setDockReady(true), []);
  const restoreSidebarFocus = useRef(false);
  // Warm the on-demand overlays once the workspace is idle, so the first
  // shortcut opens them without a visible load.
  useEffect(() => {
    const preload = () => {
      void loadCommandPalette();
      void loadQuickCreate();
      void loadShortcutsDialog();
      if (parts.factory) {
        void loadStartSession();
        void loadNewTask();
      }
      setDockReady(true);
    };
    if (typeof requestIdleCallback === "function") {
      const id = requestIdleCallback(preload, { timeout: 3000 });
      return () => cancelIdleCallback(id);
    }
    const timer = setTimeout(preload, 1500);
    return () => clearTimeout(timer);
  }, [parts.factory]);
  const toggleSidebar = useCallback(() => {
    restoreSidebarFocus.current = true;
    toggleSidebarPreference();
  }, [toggleSidebarPreference]);
  useEffect(() => {
    if (!restoreSidebarFocus.current) return;
    restoreSidebarFocus.current = false;
    sidebarRef.current
      ?.querySelector<HTMLButtonElement>("[data-sidebar-toggle]")
      ?.focus();
  }, [sidebarCollapsed]);
  // The sidebar's width follows the person's drag; dragging well past its
  // narrowest folds it into the compact sidebar.
  const resize = usePaneResize<HTMLElement>(
    {
      pane: "sidebar",
      label: msg("sidebar"),
      edge: "end",
      min: 200,
      max: 360,
      share: { fraction: 0.28, floor: SIDEBAR_DEFAULT, of: "viewport" },
      preferred: () => SIDEBAR_DEFAULT,
      neighbour: () => document.querySelector<HTMLElement>("[data-app-frame]"),
      keep: 560,
    },
    {
      collapse: {
        collapsed: sidebarCollapsed,
        setCollapsed: setSidebarCollapsed,
      },
    },
  );
  // The resizer and the collapse toggle both control the sidebar by its id.
  const sidebarId = resize.pane.id;
  const attachSidebar = resize.pane.attach;
  const sidebarElement = useCallback(
    (element: HTMLElement | null) => {
      sidebarRef.current = element;
      attachSidebar(element);
    },
    [attachSidebar],
  );
  const toast = useCallback(
    (text: string, action?: { label: string; href: string }) => {
      toastManager({
        title: text,
        duration: 6000,
        action: action && {
          label: action.label,
          onAction: () => router.push(action.href),
        },
      });
    },
    [router],
  );
  // The route names the project while browsing it. Organization-level surfaces
  // (Home, Inbox, settings) keep the last project in context instead of
  // dropping the person out of it.
  const params = useParams<{
    project?: string;
    space?: string;
    page?: string;
  }>();
  const routeKey = params.project?.toUpperCase();
  const lastKey = useLastProjectKey(organization.id);
  const routeProject = projects.find((p) => p.key === routeKey);
  const project =
    routeProject ?? projects.find((p) => p.key === lastKey) ?? projects[0];
  useEffect(() => {
    if (routeProject) rememberProject(organization.id, routeProject.key);
  }, [routeProject, organization.id]);
  const canCreateIn = useCallback(
    (projectId: string | undefined) => {
      const capabilities = capabilitiesIn(projectId);
      return capabilities.editSpecifications || capabilities.changeProperties;
    },
    [capabilitiesIn],
  );
  const creatableProject = useMemo(
    () =>
      (project && canCreateIn(project.id) ? project : undefined) ??
      projects.find((p) => canCreateIn(p.id)),
    [project, projects, canCreateIn],
  );
  // The shell owns the document title: it stays mounted across in-workspace
  // navigations, so React updates the hoisted <title> in place instead of the
  // route metadata swapping the node on every page change.
  const routeSpace = useSpaceBySlug(params.space);
  const { index: spaceIndex } = useSpaces();
  const title = workspaceTitle(pathname, {
    organization,
    project: routeProject,
    item: currentItem,
    space: routeSpace,
    page: params.page ? spaceIndex.pageById.get(params.page) : undefined,
  });
  // Creation is authoring: every entry point (button, shortcut, palette)
  // funnels here so a person without the capability gets one clear message.
  const openNewTask = useCallback(() => {
    // On Home the field is already on the page.
    const field = document.querySelector<HTMLElement>(
      "[data-task-composer] :is(textarea, [data-markdown-editor])",
    );
    if (field) return field.focus();
    overlayOpener.current ??= document.activeElement;
    setShortcutsOpen(false);
    setNewTask(true);
  }, []);
  const openCreate = useCallback(
    (options?: QuickCreateOptions) => {
      // Without Work, everything new is a task an agent starts on.
      if (!parts.work) return openNewTask();
      const projectId = options?.projectId ?? project?.id;
      if (!canCreateIn(projectId))
        return toast(
          tr(
            "Your disciplines here can’t create work items. Ask a project administrator for one that can.",
          ),
        );
      track("work_item_create_opened", {
        organization_id: organization.id,
        project_id: projectId ?? null,
      });
      // A board or backlog narrowed to a team creates work for that team.
      const team =
        options?.teamId === undefined &&
        projectId === routeProject?.id &&
        /\/(board|backlog)$/.test(window.location.pathname)
          ? new URLSearchParams(window.location.search).get("team")
          : null;
      overlayOpener.current ??= document.activeElement;
      setShortcutsOpen(false);
      setCreate({
        kind: "story",
        intent:
          capabilitiesIn(projectId).editSpecifications &&
          enabledTypes(delivery, projectId).some(
            (type) => type.hasSpecification,
          ) &&
          /\/(proposals|refinement)$/.test(window.location.pathname)
            ? "proposal"
            : /\/(board|backlog)$/.test(window.location.pathname)
              ? "work"
              : undefined,
        ...options,
        projectId,
        teamId: options?.teamId ?? (team && team !== "none" ? team : null),
      });
    },
    [
      parts.work,
      openNewTask,
      project?.id,
      routeProject?.id,
      canCreateIn,
      capabilitiesIn,
      delivery,
      toast,
      organization.id,
    ],
  );
  const closeNewTask = useCallback(() => setNewTask(false), []);
  const openStartSession = useCallback((workItemId?: string) => {
    overlayOpener.current ??= document.activeElement;
    setStartSession({ workItemId });
  }, []);
  const openPalette = useCallback(
    (query = "") => {
      track("command_palette_opened", { organization_id: organization.id });
      overlayOpener.current ??= document.activeElement;
      setShortcutsOpen(false);
      setPalette({ open: true, query });
    },
    [organization.id],
  );
  const editPaletteQuery = useCallback(
    (change: (query: string) => string) =>
      setPalette((p) => ({ ...p, query: change(p.query) })),
    [],
  );
  const closePalette = useCallback(() => {
    setPalette({ open: false, query: "" });
  }, []);
  const openShortcuts = useCallback(() => {
    overlayOpener.current ??= document.activeElement;
    setPalette({ open: false, query: "" });
    setShortcutsOpen(true);
  }, []);
  const closeShortcuts = useCallback(() => {
    setShortcutsOpen(false);
  }, []);
  const chordPrefix = useRef<ShortcutPrefix | null>(null);
  const singleKeyShortcuts = useSingleKeyShortcuts();
  const [drawerPath, setDrawerPath] = useState(pathname);
  if (drawerPath !== pathname) {
    setDrawerPath(pathname);
    setDrawer(false);
  }
  const shortcutContext = useRef({
    paletteOpen: palette.open,
    shortcutsOpen,
    singleKeyShortcuts,
    creatableProjectId: creatableProject?.id,
    organizationSlug: organization.slug,
    parts,
    router,
    openNewTask,
    openCreate,
    openPalette,
    closePalette,
    openShortcuts,
    closeShortcuts,
    toggleSidebar,
    overlayOpen: false,
  });
  useEffect(() => {
    shortcutContext.current = {
      paletteOpen: palette.open,
      shortcutsOpen,
      singleKeyShortcuts,
      creatableProjectId: creatableProject?.id,
      organizationSlug: organization.slug,
      parts,
      router,
      openNewTask,
      openCreate,
      openPalette,
      closePalette,
      openShortcuts,
      closeShortcuts,
      toggleSidebar,
      overlayOpen,
    };
  });
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const ctx = shortcutContext.current;
      const match = matchShellShortcut(event, {
        singleKey: ctx.singleKeyShortcuts,
        parts: ctx.parts,
        prefix: chordPrefix.current,
        now: Date.now(),
        // A dialog still on its way already owns what is typed.
        hasOpenDialog:
          ctx.overlayOpen ||
          !!document.querySelector('[role="dialog"], [role="alertdialog"]'),
        shortcutsOpen: ctx.shortcutsOpen,
      });
      if (match.kind === "prefix") {
        chordPrefix.current = { key: match.key, at: Date.now() };
        return;
      }
      if (match.clearPrefix) chordPrefix.current = null;
      if (match.kind !== "action") return;
      switch (match.action.type) {
        case "toggle-palette":
          event.preventDefault();
          if (ctx.paletteOpen) ctx.closePalette();
          else ctx.openPalette();
          return;
        case "open-palette":
          event.preventDefault();
          ctx.openPalette("");
          return;
        case "new-task":
          event.preventDefault();
          ctx.openNewTask();
          return;
        case "create-item":
          if (!ctx.creatableProjectId) return;
          event.preventDefault();
          ctx.openCreate({
            projectId: ctx.creatableProjectId,
            ...(ctx.parts.factory && { intent: "work" }),
          });
          return;
        case "toggle-sidebar":
          if (!window.matchMedia("(min-width: 64rem)").matches) return;
          event.preventDefault();
          ctx.toggleSidebar();
          return;
        case "toggle-shortcuts":
          event.preventDefault();
          if (ctx.shortcutsOpen) ctx.closeShortcuts();
          else ctx.openShortcuts();
          return;
        case "navigate":
          event.preventDefault();
          ctx.router.push(match.action.href(ctx.organizationSlug));
          return;
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const shell = useMemo<ShellContextValue>(
    () => ({
      toast,
      openPalette,
      openCreate,
      openNewTask,
      openStartSession,
      confirmAgentAction,
      setCurrentItem,
      currentItem,
      project,
    }),
    [
      toast,
      openPalette,
      openCreate,
      openNewTask,
      openStartSession,
      currentItem,
      project,
    ],
  );
  // In a Factory alone everything new is a task.
  const canPropose =
    parts.work &&
    !!creatableProject &&
    capabilitiesIn(creatableProject.id).editSpecifications &&
    enabledTypes(delivery, creatableProject.id).some(
      (type) => type.hasSpecification,
    );
  const creatableId = creatableProject?.id;
  const canAddItem =
    !!creatableId &&
    enabledTypes(delivery, creatableId).some((type) => !type.hasSpecification);
  const newActions = useMemo<NewAction[]>(
    () => [
      ...(parts.factory
        ? [
            {
              id: "task",
              label: tr("New task"),
              description: tr("An agent starts on it now"),
              icon: <Bot />,
              shortcut: "N",
              run: openNewTask,
            },
          ]
        : []),
      ...(parts.factory && canPropose && creatableId
        ? [
            {
              id: "proposal",
              label: tr("New proposal"),
              description: tr("Agree on a specification"),
              icon: <Lightbulb />,
              run: () =>
                openCreate({ projectId: creatableId, intent: "proposal" }),
            },
          ]
        : []),
      ...(parts.work && creatableId && (!parts.factory || canAddItem)
        ? [
            {
              id: "item",
              label: tr("New item"),
              description: tr("Add work for people"),
              icon: <SquarePen />,
              shortcut: "C",
              run: () =>
                openCreate({
                  projectId: creatableId,
                  ...(parts.factory && { intent: "work" as const }),
                }),
            },
          ]
        : []),
    ],
    [
      parts.factory,
      parts.work,
      creatableId,
      canPropose,
      canAddItem,
      openNewTask,
      openCreate,
    ],
  );
  const phoneChrome = useMemo<PhoneChrome>(
    () => ({
      claim: () => {
        setHeaders((n) => n + 1);
        return () => setHeaders((n) => n - 1);
      },
      leading: <PhoneMenuButton onMenu={() => setDrawer(true)} />,
      search: <PhoneSearch onSearch={() => openPalette()} />,
      trailing: <PhoneNew actions={newActions} />,
    }),
    [openPalette, newActions],
  );
  const me = directory.members.find((m) => m.id === userId);
  const sidebarUser = { ...user, image: me ? me.image : user.image };
  const sidebar = (compact: boolean, inDrawer = false) => (
    <Sidebar
      compact={compact}
      user={sidebarUser}
      newActions={newActions}
      onSearch={() => openPalette()}
      onCollapse={inDrawer ? undefined : toggleSidebar}
      sidebarId={sidebarId}
      onSignOut={async () => {
        await signOut();
      }}
    />
  );
  return (
    <ShellContext value={shell}>
      <DockProvider enabled={parts.work && directory.ai.connected}>
        <LittoShortcut onUse={showDock} />
        <title>{title}</title>
        <OrganizationBrand organization={organization} />
        <div className="flex h-dvh overflow-clip bg-sidebar text-foreground">
          {/* The first Tab stop skips the rail and sidebar (dozens of
              links) to the page. Hidden until focused. */}
          <a
            href="#main"
            onClick={(event) => {
              event.preventDefault();
              document.getElementById("main")?.focus();
            }}
            className={skipLinkClass}
          >
            {tr("Skip to content")}
          </a>
          <SkipLinkSlot />
          {/* The left column: the organization rail and the sidebar. */}
          <div className="relative hidden shrink-0 lg:flex">
            {/* Wide windows only: on laptops the room goes to the work,
                and the organization menu switches. */}
            {!sidebarCollapsed && (
              <div className="hidden min-[96rem]:flex">
                <OrganizationRail />
              </div>
            )}
            {/* Named, so it stays apart from a page's own complementary
                parts (an item's details). Its resizer sits inside it, on
                its edge, so every control belongs to a landmark. */}
            <aside
              id={sidebarId}
              ref={sidebarElement}
              aria-label={tr("Sidebar")}
              style={sidebarCollapsed ? undefined : resize.pane.style}
              data-sidebar={sidebarCollapsed ? "compact" : "full"}
              className={cn(
                "relative flex shrink-0 flex-col bg-sidebar",
                sidebarCollapsed
                  ? "w-12"
                  : resize.pane.sized
                    ? "w-(--pane-w)"
                    : "w-[232px]",
              )}
            >
              {sidebar(sidebarCollapsed)}
              {!sidebarCollapsed && (
                <PaneResizer
                  resize={resize.handle}
                  className="absolute inset-y-0 right-0"
                />
              )}
            </aside>
          </div>
          <Drawer
            open={drawer}
            onOpenChange={setDrawer}
            side="left"
            container={popupContainer()}
          >
            <DrawerBackdrop
              className={cn("fixed inset-0 z-40 lg:hidden", scrimClass)}
            />
            <DrawerContent
              aria-label={tr("Navigation")}
              className="z-50 flex h-dvh max-h-none w-[300px] max-w-[88vw] flex-row gap-0 overflow-hidden border-0 border-r bg-sidebar p-0 text-foreground shadow-xl lg:hidden"
            >
              <DrawerTitle className="sr-only">{tr("Navigation")}</DrawerTitle>
              <OrganizationRail />
              <div className="flex min-h-0 min-w-0 flex-1 flex-col">
                {sidebar(false, true)}
              </div>
            </DrawerContent>
          </Drawer>
          {/* The work sits in one framed surface on the shell; Litto's side
              sheet, when open, is a second surface beside it. Panes inside
              the frame size to the frame (a named container), not to the
              window, so opening Litto only folds what no longer fits. */}
          <div className="flex min-w-0 flex-1 min-[1440px]:gap-3 min-[1440px]:py-3 min-[1440px]:pr-3 lg:gap-2 lg:py-2 lg:pr-2">
            <div
              data-app-frame
              className="@container/frame relative flex min-w-0 flex-1 flex-col overflow-clip bg-background min-[1440px]:rounded-[20px] lg:rounded-2xl lg:shadow-(--shadow-border)"
            >
              {headers === 0 && (
                <PhoneBar
                  onMenu={() => setDrawer(true)}
                  onSearch={() => openPalette()}
                  newActions={newActions}
                  place={
                    // Name where the person is: a space's pages belong to the
                    // space, not to the project the sidebar remembers.
                    routeSpace ? (
                      <span className="flex min-w-0 items-center gap-2 text-sm font-medium">
                        <SpaceIcon space={routeSpace} />
                        <span className="truncate">{routeSpace.name}</span>
                      </span>
                    ) : (
                      <span className="truncate text-sm font-medium">
                        {phonePlace(pathname, routeProject?.name) ??
                          project?.name ??
                          organization.name}
                      </span>
                    )
                  }
                />
              )}
              <PhoneSyncNotice />
              {parts.factory && <AgentStopBanner />}
              {/* Pinned: `overflow-clip`, unlike `hidden`, is not a scroll
                  container, so focusing or scrolling to a field deep in a
                  page never shifts the frame and cuts its top bar. Pages
                  scroll inside themselves. */}
              <main
                id="main"
                tabIndex={-1}
                className="min-h-0 flex-1 overflow-clip outline-none"
              >
                <PhoneChromeContext value={phoneChrome}>
                  {children}
                </PhoneChromeContext>
              </main>
            </div>
            {dockReady && parts.work && directory.ai.connected && (
              <Suspense fallback={null}>
                <IntelligenceDock />
              </Suspense>
            )}
          </div>
        </div>
        {palette.open && (
          <Suspense
            fallback={
              <PaletteKeys edit={editPaletteQuery} onClose={closePalette} />
            }
          >
            <CommandPalette
              initialQuery={palette.query}
              onClose={closePalette}
              onOpenShortcuts={openShortcuts}
            />
          </Suspense>
        )}
        <Suspense fallback={null}>
          {create && (
            <QuickCreate options={create} onClose={() => setCreate(null)} />
          )}
          {shortcutsOpen && <ShortcutsDialog onClose={closeShortcuts} />}
          {agentAction && parts.factory && (
            <ConfirmAgentAction
              action={agentAction}
              onClose={() => confirmAgentAction(undefined)}
            />
          )}
          {newTask && <NewTaskDialog onClose={closeNewTask} />}
          {startSession && (
            <StartSessionDialog
              key={startSession.workItemId ?? "none"}
              workItemId={startSession.workItemId}
              onClose={() => setStartSession(null)}
            />
          )}
        </Suspense>
      </DockProvider>
    </ShellContext>
  );
}

// Organization-wide pages are named by their module on phones, not by the
// project the sidebar remembers.
function phonePlace(pathname: string, routeProject: string | undefined) {
  if (routeProject) return routeProject;
  const segment = pathname.split("/")[2];
  switch (segment) {
    case undefined:
    case "":
      return tr("Home");
    case "inbox":
      return tr("Inbox");
    case "spaces":
      return tr("Spaces");
    case "channels":
      return tr("Channels");
    case "factory":
      return pathname.split("/")[3] === "machines"
        ? tr("Machines")
        : tr("Agents");
    case "code":
      return tr("Changes");
    case "intelligence":
      return "Litto";
    case "search":
      return tr("Search");
    case "settings":
      return tr("Settings");
    default:
      return undefined;
  }
}

// The phone's top bar on pages without a `PageHeader`: navigation, where I
// am, search, create and Litto. Pages with a header carry these themselves.
function PhoneBar({
  onMenu,
  onSearch,
  newActions,
  place,
}: {
  onMenu: () => void;
  onSearch: () => void;
  newActions: readonly NewAction[];
  place: ReactNode;
}) {
  return (
    <div className="flex h-12 shrink-0 items-center gap-2 border-b px-2 lg:hidden">
      <PhoneMenuButton onMenu={onMenu} />
      {place}
      <div className="ml-auto flex items-center gap-1">
        <PhoneSearch onSearch={onSearch} />
        <PhoneNew actions={newActions} />
        <LittoLauncher compact />
      </div>
    </div>
  );
}

// Opens the navigation drawer; a dot says something addressed to me waits
// behind it.
function PhoneMenuButton({ onMenu }: { onMenu: () => void }) {
  const badges = useNavBadges();
  const waitingId = useId();
  const waiting = [...badges.values()].some((b) => b.tone === "strong");
  return (
    <Button
      variant="ghost"
      size="icon"
      aria-label={tr("Open navigation")}
      aria-describedby={waiting ? waitingId : undefined}
      // The dot's meaning in words, for a pointer that hovers.
      title={waiting ? tr("Something waits on you") : undefined}
      className="relative size-8 shrink-0"
      onClick={onMenu}
    >
      <MenuIcon className="size-4" />
      {waiting && (
        // Hidden from the button's name, referenced as its description.
        <span
          id={waitingId}
          aria-hidden
          className="absolute top-1.5 right-1.5 size-2 rounded-full bg-primary ring-2 ring-background"
        >
          <span className="sr-only">{tr("Something waits on you")}</span>
        </span>
      )}
    </Button>
  );
}

function PhoneSearch({ onSearch }: { onSearch: () => void }) {
  return (
    <Button
      variant="ghost"
      size="icon"
      aria-label={tr("Search")}
      className="size-8"
      onClick={onSearch}
    >
      <Search className="size-4" />
    </Button>
  );
}
