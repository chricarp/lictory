import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  Command,
  CommandGroup,
  CommandGroupLabel,
  CommandInput,
  CommandItem,
  CommandList,
} from "@ui-sdk/react/command";
import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
} from "@ui-sdk/react/dialog";
import { usePathname, useRouter } from "@lictory/platform/lib/navigation";
import {
  ArrowRight,
  BadgeCheck,
  Bell,
  Bot,
  BookOpen,
  BookOpenCheck,
  FilePlus,
  FileText,
  FolderKanban,
  GitPullRequest,
  KanbanSquare,
  Keyboard,
  Library,
  ListOrdered,
  Monitor,
  Moon,
  Search,
  Settings,
  Settings2,
  Sun,
  UserRound,
  X,
} from "lucide-react";
import type { Part } from "@lictory/core/contracts/parts";
import type { Appearance } from "@lictory/core/lib/appearance";
import { spaceLevelAtLeast } from "@lictory/core/contracts/protocol";
import { toast } from "@lictory/ui/toast";
import { dialogBackdropClass, dialogPanelClass } from "@lictory/ui/dialog";
import { IntelligenceMark } from "@lictory/ui/intelligence-mark";
import { popupContainer } from "@lictory/ui/popup";
import { cn } from "@lictory/core/lib/utils";
import { track } from "@lictory/core/lib/analytics/client";
import { paths } from "@lictory/core/lib/paths";
import {
  activeStatuses,
  identifier,
  enabledTypes,
  parseIdentifier,
  typeOf,
  views,
} from "@lictory/core/lib/work-items";
import { Kbd } from "@lictory/ui/primitives";
import { OrganizationMark } from "@lictory/platform/components/workspace/organization-logo";
import { useAppearance } from "@lictory/platform/components/app/appearance-provider";
import { saveAppearance } from "@lictory/platform/lib/appearance-save";
import {
  navSections,
  paletteProviders,
  type PaletteEntry,
} from "@lictory/platform/components/shell/nav-registry";
import { StatusIcon } from "@lictory/platform/components/items/status";
import { TypeIcon, storyGlyph } from "@lictory/platform/components/items/icons";
import {
  SavedViewIcon,
  useSavedViewHref,
  useSavedViews,
} from "@lictory/platform/components/items/saved-views";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import { useShell } from "@lictory/platform/components/workspace/shell";
import { useAgents } from "@lictory/platform/components/claims/claims";
import { startableAgents } from "@lictory/platform/components/factory/start-session-defaults";
import { factoryPaths } from "@lictory/platform/components/factory/paths";
import {
  organizationSettingsSections,
  sectionInUse,
} from "@lictory/platform/components/settings/organization-sections";
import { useDock } from "@lictory/platform/components/intelligence/dock/store";
import { useSpaces } from "@lictory/platform/components/spaces/store";
import { SpaceIcon } from "@lictory/platform/components/spaces/space-meta";
import {
  Highlighted,
  MIN_CONTENT_QUERY,
  StaleNotice,
  useContentSearch,
} from "@lictory/platform/components/workspace/content-search";
import type { KnowledgeResult } from "@lictory/core/capabilities/product-knowledge";
import { searchWords } from "@lictory/core/knowledge/snippet";
import {
  holdsWords,
  recentFirst,
} from "@lictory/platform/components/shell/palette-match";
import { sourceText, tr, msg, type Message } from "@lictory/core/i18n/text";

type Item = {
  id: string;
  label: string;
  // Right-aligned detail in words: a space, "approved r1", an agent.
  hint?: string;
  // A key before the hint, in mono: "PAY-5".
  identifier?: string;
  // A state, as a `StatusChip`.
  chip?: ReactNode;
  icon?: ReactNode;
  group: Message;
  keywords?: string;
  // Content results: the title with its matches marked and an excerpt
  // around the match, on a second line.
  title?: ReactNode;
  excerpt?: ReactNode;
  // Offered only where the organization uses this part of Lictory.
  part?: Part;
  run: () => void;
};

const groups = {
  current: msg("Current item"),
  create: msg("Create"),
  navigate: msg("Navigate"),
  help: msg("Help"),
  preferences: msg("Preferences"),
  organizations: msg("Organizations"),
  projects: msg("Projects"),
  spaces: msg("Spaces"),
  views: msg("Views"),
  items: msg("Items"),
  pages: msg("Pages"),
  search: msg("Search"),
  litto: msg("Litto"),
};
const inSpecifications = msg("In specifications");
const contentGroups = {
  page: msg("In pages"),
  item: inSpecifications,
  approved: inSpecifications,
  delivered: inSpecifications,

  decision: msg("Decisions"),
} as const;

// Before typing: what I can do with the open item, a few ways to create,
// then the modules.
function suggested(commands: Item[]) {
  const current = commands.filter((c) => c.group === groups.current);
  const create = commands.filter((c) => c.group === groups.create).slice(0, 3);
  const navigate = commands.filter((c) => c.id.startsWith("nav-"));
  return [...current.slice(0, 4), ...create, ...navigate];
}

const navKeywords: Record<string, string> = {
  home: "home dashboard overview start waiting",
  inbox: "inbox notifications updates to do reviews",
  channels: "channels chat messages conversations team",
  "direct-messages": "direct messages dm chat people",
  litto: "ai assistant chat history lictory intelligence",
  agents: "agents factory team automation",
  machines: "machines servers computers runners factory",
  usage: "usage tokens cost money spend coding plans models",
  spaces: "spaces pages knowledge handbook docs wiki",
};

const appearanceLabels: Record<Appearance, Message> = {
  light: msg("Switch to light appearance"),
  dark: msg("Switch to dark appearance"),
  system: msg("Match the system appearance"),
};

const versionLabel = (r: KnowledgeResult) =>
  r.kind === "page"
    ? `v${r.version}`
    : r.kind === "approved"
      ? tr("approved r{number}", { number: r.revisionNumber })
      : r.kind === "delivered"
        ? tr("delivered r{number}", { number: r.revisionNumber })
        : r.kind === "item" && r.revisionNumber
          ? `r${r.revisionNumber}`
          : null;

// Search and commands in one place. Items are matched by identifier and title
// from the local store; commands depend on where the user currently is.
// What pages, specifications and decisions say comes from the server
// (searchKnowledge) a moment later, below the instant title matches.
export function CommandPalette({
  initialQuery,
  onClose,
  onOpenShortcuts,
}: {
  initialQuery: string;
  onClose: () => void;
  onOpenShortcuts: () => void;
}) {
  const router = useRouter();
  const {
    organization,
    projects,
    items,
    userId,
    mutate,
    capabilitiesIn,
    delivery,
    directory,
  } = useWorkspace();
  const parts = organization.parts;
  const {
    openCreate,
    openNewTask,
    openStartSession,
    currentItem,
    project: shellProject,
  } = useShell();
  const { spaces, index: spaceIndex, openCreateSpace, levelOf } = useSpaces();
  const { appearance, setAppearance } = useAppearance();
  // The dock is absent on the Intelligence page itself.
  const pathname = usePathname();
  const dockStore = useDock();
  const dock = pathname.startsWith(paths.intelligence(organization.slug))
    ? null
    : dockStore;
  const agents = useAgents();
  const canStartAgent =
    parts.factory &&
    startableAgents(agents.values(), userId, {
      directory,
      projectId: currentItem?.projectId,
    }).length > 0;
  const savedViews = useSavedViews();
  const savedViewHref = useSavedViewHref();
  const [query, setQuery] = useState(initialQuery);
  const inputRef = useRef<HTMLInputElement>(null);
  // Opened by a tap, the dialog would keep focus on itself to hold back the
  // on-screen keyboard; search is ready to type on a phone too.
  useEffect(() => {
    inputRef.current?.focus();
  }, []);
  const org = organization.slug;
  const go = useCallback(
    (href: string) => {
      onClose();
      router.push(href);
    },
    [onClose, router],
  );
  const projectOf = useCallback(
    (id: string) => projects.find((p) => p.id === id),
    [projects],
  );
  // The open item's project, otherwise the project in context.
  const currentProject = currentItem
    ? projectOf(currentItem.projectId)
    : shellProject;
  const commands = useMemo<Item[]>(() => {
    const list: Item[] = [];
    const capabilities = capabilitiesIn(currentProject?.id);
    if (currentItem && currentProject && capabilities.changeProperties) {
      const id = identifier(currentProject, currentItem.number);
      if (currentItem.assigneeId !== userId)
        list.push({
          id: "assign-me",
          label: tr("Assign {id} to me", { id }),
          group: groups.current,
          icon: <UserRound className="size-4" />,
          run: () => {
            onClose();
            void mutate({
              type: "updateWorkItem",
              workItemId: currentItem.id,
              assigneeId: userId,
            });
          },
        });
      for (const status of activeStatuses(delivery, currentItem.projectId))
        if (status.id !== currentItem.statusId)
          list.push({
            id: `status-${status.id}`,
            label: tr("Set status: {status}", { status: status.name }),
            group: groups.current,
            icon: (
              <StatusIcon category={status.category} color={status.color} />
            ),
            keywords: "status change move",
            run: () => {
              onClose();
              void mutate({
                type: "updateWorkItem",
                workItemId: currentItem.id,
                statusId: status.id,
              });
            },
          });
    }
    // The Factory's start dialog, with this item filled in.
    if (currentItem && !currentItem.archivedAt && canStartAgent)
      list.push({
        id: "start-agent",
        label: tr("Start agent on {item}", {
          item: identifier(currentProject, currentItem.number),
        }),
        group: groups.current,
        icon: <Bot className="size-4" />,
        keywords: "agent session factory implement run",
        run: () => {
          onClose();
          openStartSession(currentItem.id);
        },
      });
    list.push({
      id: "new-task",
      label: parts.work ? tr("New task for an agent") : tr("New task"),
      group: groups.create,
      part: "factory",
      icon: <Bot className="size-4" />,
      keywords: "agent start run build implement fix code",
      run: () => {
        onClose();
        openNewTask();
      },
    });
    // Outside a project the dialog chooses the project and its types.
    if (!currentProject)
      list.push({
        id: "create-item",
        part: "work",
        label: tr("Create item"),
        group: groups.create,
        icon: <TypeIcon type={storyGlyph} />,
        keywords: "new item proposal task",
        run: () => {
          onClose();
          openCreate(parts.factory ? { intent: "work" } : {});
        },
      });
    for (const type of currentProject
      ? enabledTypes(delivery, currentProject.id)
      : []) {
      if (
        type.hasSpecification
          ? !capabilities.editSpecifications
          : !(capabilities.editSpecifications || capabilities.changeProperties)
      )
        continue;
      // A specification-backed type starts as a proposal (the dialog it
      // opens says so), so the palette names it the same way: one entry per
      // type, no separate "New proposal" beside "Create Story".
      list.push({
        id: `create-${type.id}`,
        part: "work",
        label: type.hasSpecification
          ? tr("New {type} proposal", { type: type.name })
          : tr("New {type}", { type: type.name }),
        group: groups.create,
        icon: <TypeIcon type={type} />,
        keywords: type.hasSpecification
          ? "create new item proposal idea feature specification"
          : "new item task",
        run: () => {
          onClose();
          openCreate({
            intent: type.hasSpecification ? "proposal" : "work",
            typeId: type.id,
            projectId: currentProject?.id,
            parentId:
              currentItem && typeOf(delivery, currentItem).level > type.level
                ? currentItem.id
                : null,
          });
        },
      });
    }
    list.push(
      {
        id: "intelligence",
        part: "work",
        label: tr("Ask Litto"),
        group: groups.navigate,
        icon: <IntelligenceMark className="size-4" />,
        keywords: "ai assistant chat lictory intelligence",
        run: () => {
          if (!dock) return go(paths.intelligence(org));
          onClose();
          dock.open();
        },
      },
      {
        id: "create-space",
        part: "work",
        label: tr("Create space"),
        group: groups.create,
        icon: <Library className="size-4" />,
        keywords: "new space pages knowledge handbook docs wiki",
        run: () => {
          onClose();
          openCreateSpace(
            currentProject ? { projectId: currentProject.id } : {},
          );
        },
      },
      {
        id: "settings",
        label: tr("Organization settings"),
        group: groups.navigate,
        icon: <Settings className="size-4" />,
        keywords: "settings members projects",
        run: () => go(paths.settings(org)),
      },
      {
        id: "account-settings",
        label: tr("Account settings"),
        group: groups.navigate,
        icon: <UserRound className="size-4" />,
        keywords: "profile password security two-factor appearance theme",
        run: () => go(paths.account(pathname)),
      },
      {
        id: "notification-settings",
        label: tr("Notification settings"),
        group: groups.navigate,
        icon: <Bell className="size-4" />,
        keywords: "email notifications digest inbox",
        run: () => go(paths.notificationSettings(org)),
      },
      {
        id: "keyboard-shortcuts",
        label: tr("Keyboard shortcuts"),
        group: groups.help,
        icon: <Keyboard className="size-4" />,
        keywords: "shortcuts keys hotkeys bindings reference help ?",
        run: () => {
          onClose();
          onOpenShortcuts();
        },
      },
    );
    // Each section of organization settings, so "audit" or "code hosts" lands
    // on the page, not on its parent.
    for (const section of organizationSettingsSections.filter((s) =>
      sectionInUse(s, parts),
    ))
      list.push({
        id: `settings-${section.id}`,
        label: `${tr("Organization settings")} · ${tr(section.label)}`,
        group: groups.navigate,
        icon: <Settings className="size-4" />,
        keywords: `settings ${section.keywords}`,
        run: () => go(paths.settings(org, section.id)),
      });
    list.push({
      id: "agent-activity",
      label: `${tr("Agents")} · ${tr("Activity")}`,
      part: "factory",
      group: groups.navigate,
      icon: <Bot className="size-4" />,
      keywords: "agents sessions runs history",
      run: () => go(factoryPaths.sessions(org)),
    });
    // Every module in the sidebar, by name.
    for (const section of navSections) {
      if (section.id === "projects") continue;
      const Icon = section.icon;
      list.push({
        id: `nav-${section.id}`,
        part: section.part,
        label: tr("Go to {section}", { section: tr(section.label) }),
        group: groups.navigate,
        icon: <Icon className="size-4" />,
        keywords: navKeywords[section.id],
        run: () => go(section.href(org)),
      });
    }
    // A page in a space I may edit: the space opens with its new page dialog.
    for (const space of spaces)
      if (!space.archivedAt && spaceLevelAtLeast(levelOf(space.id), "edit"))
        list.push({
          id: `new-page-${space.id}`,
          part: "work",
          label: tr("New page in {space}", { space: space.name }),
          group: groups.create,
          icon: <FilePlus className="size-4" />,
          keywords: "create page document doc wiki write",
          run: () => go(`${paths.space(org, space.slug)}?new=page`),
        });
    for (const mode of ["light", "dark", "system"] as const)
      if (mode !== appearance)
        list.push({
          id: `appearance-${mode}`,
          label: tr(appearanceLabels[mode]),
          group: groups.preferences,
          icon:
            mode === "light" ? (
              <Sun className="size-4" />
            ) : mode === "dark" ? (
              <Moon className="size-4" />
            ) : (
              <Monitor className="size-4" />
            ),
          keywords: "theme appearance mode dark light system colors",
          run: () => {
            onClose();
            const previous = appearance;
            setAppearance(mode);
            void saveAppearance({ appearance: mode }).then((failed) => {
              if (!failed) return;
              setAppearance(previous);
              toast({ title: failed, type: "error" });
            });
          },
        });
    for (const other of directory.organizations)
      if (other.id !== organization.id)
        list.push({
          id: `organization-${other.id}`,
          label: tr("Switch to {organization}", { organization: other.name }),
          group: groups.organizations,
          icon: <OrganizationMark organization={other} className="size-4" />,
          keywords: "organization workspace switch company",
          run: () => go(paths.org(other.slug)),
        });
    for (const p of projects)
      list.push({
        id: `project-${p.id}`,
        label: p.name,
        identifier: p.key,
        group: groups.projects,
        icon: <FolderKanban className="size-4" />,
        keywords: `project open ${p.key.toLowerCase()}`,
        run: () => go(paths.project(org, p.key)),
      });
    if (currentProject) {
      const p = currentProject;
      list.push(
        {
          id: `board-${p.id}`,
          label: `${p.name} · ${tr("Board")}`,
          group: groups.navigate,
          icon: <KanbanSquare className="size-4" />,
          keywords: "kanban delivery",
          run: () => go(paths.board(org, p.key)),
        },
        {
          id: `backlog-${p.id}`,
          part: "work",
          label: `${p.name} · ${tr("Backlog")}`,
          group: groups.navigate,
          icon: <ListOrdered className="size-4" />,
          keywords: "sprints cycles iterations planning",
          run: () => go(paths.backlog(org, p.key)),
        },
        {
          id: `code-${p.id}`,
          label: `${p.name} · ${tr("Changes")}`,
          part: "factory",
          group: groups.navigate,
          icon: <GitPullRequest className="size-4" />,
          keywords:
            "code repositories pull requests branches checks github gitlab bitbucket",
          run: () =>
            go(`${paths.code(org)}?project=${encodeURIComponent(p.id)}`),
        },
        {
          id: `queue-${p.id}`,
          label: `${p.name} · ${tr("Agent queue")}`,
          part: "factory",
          group: groups.navigate,
          icon: <Bot className="size-4" />,
          keywords: "agents claims claimable autonomy dispatch",
          run: () => go(paths.factoryQueue(org, p.key)),
        },
      );
      for (const t of [...delivery.teams.values()].filter(
        (x) => x.projectId === p.id && !x.archivedAt,
      ))
        list.push({
          id: `team-${t.id}`,
          part: "work",
          label: `${t.name} · ${tr("Team backlog")}`,
          group: groups.navigate,
          icon: <ListOrdered className="size-4" />,
          keywords: `team ${p.name} backlog triage`,
          run: () => go(paths.team(org, p.key, t.id)),
        });
      list.push({
        id: `project-settings-${p.id}`,
        label: `${p.name} · ${tr("Project settings")}`,
        group: groups.navigate,
        icon: <Settings2 className="size-4" />,
        keywords: parts.work
          ? "settings workflow teams disciplines members delivery"
          : "settings workflow members",
        run: () => go(paths.projectSettings(org, p.key)),
      });
    }
    for (const space of spaces)
      if (!space.archivedAt)
        list.push({
          id: `space-${space.id}`,
          part: "work",
          label: `${space.name} · ${tr("Space")}`,
          group: groups.spaces,
          icon: <SpaceIcon space={space} />,
          keywords: `space pages ${space.slug}`,
          run: () => go(paths.space(org, space.slug)),
        });
    for (const p of projects) {
      list.push(
        {
          id: `proposals-${p.id}`,
          part: "work",
          label: `${p.name} · ${tr("Proposals")}`,
          group: groups.navigate,
          icon: <TypeIcon type={storyGlyph} />,
          keywords: "open project ideas capture",
          run: () => go(paths.proposals(org, p.key)),
        },
        {
          id: `refinement-${p.id}`,
          part: "work",
          label: `${p.name} · ${tr("Refinement")}`,
          group: groups.navigate,
          icon: <BookOpenCheck className="size-4" />,
          run: () => go(paths.refinement(org, p.key)),
        },
        {
          id: `items-${p.id}`,
          label: `${p.name} · ${parts.work ? tr("All items") : tr("Tasks")}`,
          group: groups.navigate,
          icon: <TypeIcon type={storyGlyph} />,
          run: () => go(paths.items(org, p.key)),
        },
        {
          id: `reviews-${p.id}`,
          part: "work",
          label: `${p.name} · ${tr("Needs my review")}`,
          group: groups.navigate,
          icon: <BookOpenCheck className="size-4" />,
          run: () => go(paths.reviews(org, p.key)),
        },
      );
      for (const v of views)
        if (!["needs-my-review", "all", "drafts", "ready"].includes(v.id))
          list.push({
            id: `view-${p.id}-${v.id}`,
            part: "work",
            label: `${p.name} · ${tr(v.label)}`,
            group: groups.views,
            run: () => go(paths.view(org, p.key, v.id)),
          });
    }
    for (const v of savedViews) {
      const project = projectOf(v.projectId);
      const href = savedViewHref(v);
      if (project && href)
        list.push({
          id: `saved-view-${v.id}`,
          part: "work",
          label: `${project.name} · ${v.name}`,
          group: groups.views,
          icon: <SavedViewIcon view={v} className="size-4" />,
          keywords: "saved view filter",
          run: () => go(href),
        });
    }
    return list.filter((c) => !c.part || parts[c.part]);
  }, [
    parts,
    openNewTask,
    currentItem,
    currentProject,
    canStartAgent,
    userId,
    capabilitiesIn,
    mutate,
    onClose,
    onOpenShortcuts,
    openCreate,
    openStartSession,
    projects,
    org,
    go,
    delivery,
    dock,
    spaces,
    openCreateSpace,
    levelOf,
    appearance,
    setAppearance,
    directory.organizations,
    organization.id,
    pathname,
    savedViews,
    savedViewHref,
    projectOf,
  ]);
  const q = query.trim().toLowerCase();
  const words = useMemo(() => searchWords(q), [q]);
  const parsed = useMemo(() => parseIdentifier(query), [query]);
  const content = useContentSearch(
    userId,
    organization.id,
    query,
    parts.work && !parsed,
  );
  // What a keystroke matches against, built once per item list: each
  // keystroke is then one pass over lowercase strings.
  const searchable = useMemo(
    () => ({
      entries: items.map((item) => {
        const project = projectOf(item.projectId);
        return {
          item,
          project,
          text: `${identifier(project, item.number)} ${item.title}`.toLowerCase(),
        };
      }),
      byId: new Map(items.map((i) => [i.id, i])),
    }),
    [items, projectOf],
  );
  const matched = useMemo(() => {
    const matchedItems = (
      q
        ? recentFirst(
            searchable.entries,
            // A whole key opens its item, archived or not.
            ({ item, project, text }) =>
              parsed
                ? project?.key === parsed.key && item.number === parsed.number
                : !item.archivedAt && holdsWords(words, text),
            12,
          )
        : []
    ).map<Item>(({ item, project }) => ({
      id: item.id,
      label: item.title,
      identifier: identifier(project, item.number),
      hint: item.archivedAt ? tr("Archived") : undefined,
      group: groups.items,
      icon: <TypeIcon type={typeOf(delivery, item)} />,
      run: () =>
        go(
          paths.item(org, project?.key ?? "", identifier(project, item.number)),
        ),
    }));
    // Page titles of readable, active spaces.
    const matchedPages: Item[] = [];
    if (q && !parsed && parts.work)
      for (const page of spaceIndex.pageById.values()) {
        if (matchedPages.length >= 12) break;
        if (page.archivedAt || !holdsWords(words, page.title.toLowerCase()))
          continue;
        const space = spaceIndex.spaceById.get(page.spaceId);
        if (!space || space.archivedAt) continue;
        matchedPages.push({
          id: `page-${page.id}`,
          label: page.title,
          hint: space.name,
          group: groups.pages,
          icon: <FileText className="size-4" />,
          run: () => go(paths.spacePage(org, space.slug, page.id)),
        });
      }
    // What the content says, from the server. Titles already listed above
    // are not repeated.
    const shown = new Set([
      ...matchedItems.map((i) => i.id),
      ...matchedPages.map((p) => p.id),
    ]);
    const local = searchable.byId;
    const fromContent: Item[] = [];
    for (const group of new Set(Object.values(contentGroups)))
      for (const r of content.results) {
        if (contentGroups[r.kind] !== group) continue;
        const localId = r.kind === "page" ? `page-${r.id}` : r.id;
        if (r.kind === "item" && r.matched === "title" && shown.has(localId))
          continue;
        if (r.kind === "page" && r.matched === "title" && shown.has(localId))
          continue;
        const version = versionLabel(r);
        const known = "workItemId" in r ? local.get(r.workItemId) : undefined;
        fromContent.push({
          id: `content-${r.kind}-${r.id}`,
          label: r.title,
          title: <Highlighted text={r.title} highlights={r.titleHighlights} />,
          hint:
            r.kind === "page"
              ? [r.space.name, version].filter(Boolean).join(" · ")
              : (version ?? undefined),
          identifier: r.kind === "page" ? undefined : r.key,
          excerpt: r.snippet.text ? (
            <Highlighted
              text={r.snippet.text}
              highlights={r.snippet.highlights}
            />
          ) : undefined,
          group,
          icon:
            r.kind === "page" ? (
              <FileText className="size-4" />
            ) : r.kind === "decision" ? (
              <BookOpen className="size-4" />
            ) : r.kind === "approved" || r.kind === "delivered" ? (
              <BadgeCheck className="size-4" />
            ) : known ? (
              <TypeIcon type={typeOf(delivery, known)} />
            ) : (
              <TypeIcon type={storyGlyph} />
            ),
          run: () => go(r.href),
        });
      }
    const matchedCommands = commands.filter(
      (c) =>
        !q || holdsWords(words, `${c.label} ${c.keywords ?? ""}`.toLowerCase()),
    );
    // A command whose name has a word starting with each word typed ("dark",
    // "home") is what the person is asking for: it leads the content search.
    const named = (c: Item) => {
      const name = c.label.toLowerCase().split(/[^\p{L}\p{N}]+/u);
      return words.every((typed) =>
        name.some((word) => word.startsWith(typed)),
      );
    };
    const namedCommands = q ? matchedCommands.filter(named) : [];
    const otherCommands = q
      ? matchedCommands.filter((c) => !named(c))
      : suggested(commands);
    // Everything the content says, beyond the first few, with filters.
    const seeAll: Item[] =
      parts.work && !parsed && query.trim().length >= MIN_CONTENT_QUERY
        ? [
            {
              id: "see-all-results",
              label: tr("See all results for “{query}”", {
                query: query.trim(),
              }),
              group: groups.search,
              icon: <Search className="size-4" />,
              run: () => go(paths.search(org, { q: query.trim() })),
            },
          ]
        : [];
    // Anything typed can also be a question for Litto.
    const ask: Item[] =
      q && !parsed && parts.work && dock
        ? [
            {
              id: "ask-intelligence",
              label: tr("Ask Litto: “{query}”", { query: query.trim() }),
              group: groups.litto,
              icon: <IntelligenceMark className="size-4" />,
              run: () => {
                onClose();
                dock.open({ prompt: query.trim(), send: true });
              },
            },
          ]
        : [];
    return {
      titles: [...matchedItems, ...matchedPages],
      rest: [
        ...namedCommands,
        ...fromContent,
        ...seeAll,
        ...otherCommands,
        ...ask,
      ],
    };
  }, [
    searchable,
    q,
    words,
    query,
    parsed,
    content.results,
    commands,
    go,
    org,
    delivery,
    dock,
    onClose,
    spaceIndex,
    parts.work,
  ]);
  // Results modules register (channels, agents), matched like commands.
  const provided: { group: Message; entries: readonly PaletteEntry[] }[] = [];
  for (const provider of paletteProviders) {
    const entries = provider.useEntries(query.trim());
    provided.push({
      group: provider.group,
      entries: provider.part && !parts[provider.part] ? [] : entries,
    });
  }
  const fromProviders: Item[] = parsed
    ? []
    : provided.flatMap(({ group, entries }) =>
        entries
          .filter(
            (e) =>
              !q ||
              holdsWords(words, `${e.label} ${e.keywords ?? ""}`.toLowerCase()),
          )
          .slice(0, q ? 5 : 3)
          .map<Item>((e) => ({
            id: `provider-${sourceText(group)}-${e.id}`,
            label: e.label,
            hint: e.hint,
            chip: e.chip,
            icon: e.icon,
            group,
            run: () => {
              if (e.href !== undefined) return go(e.href);
              onClose();
              e.run();
            },
          })),
      );
  const results = [...matched.titles, ...fromProviders, ...matched.rest];
  // The highlight follows the first result, also as content results arrive
  // above it, until the person moves it. Typing starts over.
  const [moved, setMoved] = useState<string | null>(null);
  const [lastQuery, setLastQuery] = useState(q);
  if (lastQuery !== q) {
    setLastQuery(q);
    setMoved(null);
  }
  const highlighted =
    (moved !== null && results.some((r) => r.id === moved)
      ? moved
      : results[0]?.id) ?? null;
  const shownGroups = [...new Set(results.map((r) => r.group))];
  const run = (entry?: Item) => {
    if (!entry) return;
    track("command_palette_result_selected", {
      organization_id: organization.id,
      result_group: sourceText(entry.group),
      has_query: Boolean(query.trim()),
      result_count: results.length,
    });
    entry.run();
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
        aria-label={tr("Command palette")}
        initialFocus={() => inputRef.current}
        className={cn(
          dialogPanelClass,
          // At most about twelve rows tall: a long result list scrolls
          // inside the palette instead of filling the screen.
          "top-[14vh] max-h-[min(calc(100dvh-14vh-1rem),34rem)] max-w-lg gap-0",
        )}
      >
        <Command
          // Results are matched and ordered here, and by the server.
          filter={false}
          loop={false}
          status={content.status === "loading" ? "loading" : "idle"}
          // The footer below is the palette's one live region.
          announcement={() => null}
          value={highlighted}
          onValueChange={(id, details) => {
            if (
              details.reason === "list-navigation" ||
              details.reason === "item-hover"
            )
              setMoved(id);
          }}
          query={query}
          onQueryChange={(next) => setQuery(next)}
          onAction={(id) => run(results.find((r) => r.id === id))}
          className="flex min-h-0 w-full flex-1 flex-col rounded-none bg-transparent"
        >
          <div className="flex shrink-0 items-center gap-2 border-b px-3">
            <CommandInput
              ref={inputRef}
              placeholder={
                parts.work
                  ? tr("Search items, pages or commands…")
                  : tr("Search tasks or commands…")
              }
              aria-label={tr("Search")}
              className="h-11 w-full bg-transparent text-sm outline-none placeholder:text-placeholder touch:text-base"
              onKeyDown={(event) => {
                // Escape closes the palette at once; left to the list, the
                // first press would only clear what was typed.
                if (event.key !== "Escape" || event.nativeEvent.isComposing)
                  return;
                event.preventDefault();
                onClose();
              }}
            />
            {/* A keyboard names its way out; a touch screen has no
                Escape key, so it gets a Close button instead. */}
            <span className="max-sm:hidden [@media(pointer:coarse)]:hidden">
              <Kbd>esc</Kbd>
            </span>
            <DialogClose
              aria-label={tr("Close")}
              className="hidden shrink-0 place-items-center rounded-md p-1 text-muted-foreground focus-ring outline-none hover:bg-muted max-sm:grid [@media(pointer:coarse)]:grid"
            >
              <X className="size-4" aria-hidden />
            </DialogClose>
          </div>
          {/* Said in words even when the way out (search everything, ask
              Litto) is still offered below. */}
          {content.status !== "loading" &&
            results.every(
              (r) => r.id === "see-all-results" || r.id === "ask-intelligence",
            ) && (
              <p className="px-3 pt-5 pb-3 text-center text-xs text-muted-foreground">
                {query.trim()
                  ? tr("Nothing matches “{query}”.", { query: query.trim() })
                  : tr("No results.")}
              </p>
            )}
          <CommandList className="max-h-none min-h-0 overflow-y-auto p-1.5">
            {shownGroups.map((group) => (
              <CommandGroup key={sourceText(group)}>
                <CommandGroupLabel className="px-2 pt-2 pb-1 text-xs font-semibold text-muted-foreground">
                  {tr(group)}{" "}
                </CommandGroupLabel>
                {results
                  .filter((r) => r.group === group)
                  .map((r) => (
                    <CommandItem
                      key={r.id}
                      value={r.id}
                      label={r.label}
                      className={cn(
                        "group flex w-full cursor-default gap-2.5 rounded-md px-2 py-1.5 text-left text-[13px] select-none data-highlighted:bg-muted",
                        r.excerpt ? "items-start" : "items-center",
                      )}
                    >
                      <span
                        className={cn(
                          "grid size-4 shrink-0 place-items-center text-muted-foreground",
                          r.excerpt && "mt-0.5",
                        )}
                      >
                        {r.icon}
                      </span>
                      {r.excerpt ? (
                        <span className="min-w-0 flex-1">
                          <span className="flex min-w-0 items-baseline gap-2">
                            <span className="min-w-0 flex-1 truncate">
                              {r.title ?? r.label}
                            </span>
                            <Detail item={r} excerpt />
                          </span>
                          <span className="mt-0.5 line-clamp-2 text-[12px] leading-[1.45] text-muted-foreground">
                            {r.excerpt}
                          </span>
                        </span>
                      ) : (
                        <>
                          {/* Phones give a title two lines, so results that
                              start alike stay tell-apart-able. */}
                          <span className="min-w-0 flex-1 max-sm:line-clamp-2 max-sm:break-words sm:truncate">
                            {r.title ?? r.label}
                          </span>
                          <Detail item={r} />
                        </>
                      )}
                      <ArrowRight
                        aria-hidden
                        className={cn(
                          "hidden size-3.5 shrink-0 text-muted-foreground group-data-highlighted:block",
                          r.excerpt && "mt-0.5",
                        )}
                      />
                    </CommandItem>
                  ))}
              </CommandGroup>
            ))}
          </CommandList>
          {/* Content results arrive after the instant title matches. */}
          <div
            role="status"
            aria-live="polite"
            className={cn(
              "flex shrink-0 flex-wrap items-center gap-x-1.5 border-t px-3 py-1.5 text-[11.5px] text-muted-foreground",
              content.status !== "loading" &&
                content.status !== "error" &&
                !(content.status === "done" && content.stale) &&
                "sr-only",
            )}
          >
            <span
              className={cn(
                content.status === "done" && content.stale && "sr-only",
              )}
            >
              {content.status === "loading"
                ? tr("Searching pages, specifications and decisions…")
                : content.status === "error"
                  ? tr("Could not search content: {error}", {
                      error: content.error,
                    })
                  : content.status === "done"
                    ? content.results.length
                      ? tr(
                          {
                            one: "{count} content match",
                            other: "{count} content matches",
                          },
                          { count: content.results.length },
                        )
                      : tr("No matches in pages, specifications or decisions")
                    : ""}
            </span>
            {content.status === "done" && content.stale && (
              <StaleNotice
                checkedAt={content.stale.checkedAt}
                onRetry={() => {
                  content.stale?.retry();
                  // Typing and the arrow keys keep working.
                  inputRef.current?.focus();
                }}
              />
            )}
          </div>
        </Command>
      </DialogContent>
    </Dialog>
  );
}

// What follows a result's title: its key in mono, then words in the
// interface's sans (a space, "approved r1", an agent), then its state.
function Detail({ item, excerpt = false }: { item: Item; excerpt?: boolean }) {
  if (!item.identifier && !item.hint && !item.chip) return null;
  return (
    <span
      className={cn(
        "flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground",
        excerpt && "max-w-[45%]",
      )}
    >
      {/* The option's name is its text: without a pause the title and the
          key are read as one word ("Refund reasonsPAY-11"). */}
      <span className="sr-only">, </span>
      {item.identifier && (
        <span className="shrink-0 font-mono text-[11px]">
          {item.identifier}
        </span>
      )}
      {item.identifier && item.hint && <span aria-hidden>·</span>}
      {item.hint && <span className="min-w-0 truncate">{item.hint}</span>}
      {item.chip}
    </span>
  );
}
