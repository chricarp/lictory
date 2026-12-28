import { useRef, useSyncExternalStore } from "react";
import {
  AppWindow,
  Check,
  ChevronsUpDown,
  LogOut,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Search,
  Server,
  Settings,
  ShieldCheck,
  ShieldUser,
  UserRound,
} from "lucide-react";
import { PrivacyPreferencesButton } from "@lictory/platform/routes/consent";
import { APP_VERSION } from "@lictory/core/lib/app-version";
import { analyticsConfigured } from "@lictory/core/lib/analytics/client";
import { cn } from "@lictory/core/lib/utils";
import { paths } from "@lictory/core/lib/paths";
import {
  Menu,
  MenuContent,
  MenuGroup,
  MenuItem,
  MenuLabel,
  MenuSeparator,
  MenuTrigger,
} from "@lictory/ui/menu";
import { PersonAvatar } from "@lictory/platform/components/identity/actor";
import { desktop } from "@lictory/platform/lib/desktop";
import { Link, usePathname, useRouter } from "@lictory/platform/lib/navigation";
import {
  useSessionState,
  useSingleKeyShortcuts,
} from "@lictory/platform/lib/session";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import { SyncStatus } from "@lictory/platform/components/workspace/sync-status";
import { OrganizationMark } from "@lictory/platform/components/workspace/organization-logo";
import { navSections } from "@lictory/platform/components/shell/nav-registry";
import {
  SidebarNew,
  type NewAction,
} from "@lictory/platform/components/shell/new-menu";
import { useNavBadges } from "@lictory/platform/components/shell/nav-badges";
import {
  CompactSidebarContext,
  SidebarLink,
} from "@lictory/platform/components/shell/sidebar-parts";
import { tr, trc } from "@lictory/core/i18n/text";

export type SidebarUser = {
  name: string;
  email: string;
  handle: string | null;
  image?: string | null;
};

const noSubscribe = () => () => undefined;
const isMac = () =>
  typeof navigator !== "undefined" &&
  /Mac|iP(hone|ad)/.test(navigator.platform);

// The sidebar: the organization, New and search, the registered sections
// in order, then settings and my account. `compact` draws icons only.
export function Sidebar({
  compact = false,
  user,
  newActions,
  onSearch,
  onCollapse,
  sidebarId,
  onSignOut,
}: {
  compact?: boolean;
  user: SidebarUser;
  newActions: readonly NewAction[];
  onSearch: () => void;
  // Absent in the phone drawer, which closes instead.
  onCollapse?: () => void;
  sidebarId: string;
  onSignOut: () => Promise<void>;
}) {
  const { organization } = useWorkspace();
  const parts = organization.parts;
  const badges = useNavBadges();
  const pathname = usePathname();
  const org = organization.slug;
  const settingsHref = paths.settings(org);
  const shortcut = useSyncExternalStore(
    noSubscribe,
    () => (isMac() ? "⌘K" : "Ctrl K"),
    () => "Ctrl K",
  );
  const singleKey = useSingleKeyShortcuts();
  return (
    <CompactSidebarContext value={compact}>
      <div
        className={cn(
          "flex shrink-0 items-center gap-1 px-2",
          compact ? "flex-col pt-2" : "h-12 pt-1",
        )}
      >
        <OrganizationMenu compact={compact} />
        {onCollapse && (
          <button
            type="button"
            className={cn(
              "grid size-8 shrink-0 place-items-center rounded-lg text-muted-foreground focus-ring outline-none hover:bg-sidebar-accent hover:text-foreground",
              !compact && "max-lg:hidden",
            )}
            data-sidebar-toggle
            aria-keyshortcuts={singleKey ? "[" : undefined}
            aria-label={
              compact ? tr("Expand app sidebar") : tr("Collapse app sidebar")
            }
            title={`${compact ? tr("Expand app sidebar") : tr("Collapse app sidebar")}${singleKey ? "  [" : ""}`}
            aria-expanded={!compact}
            aria-controls={sidebarId}
            onClick={onCollapse}
          >
            {compact ? (
              <PanelLeftOpen className="size-4" aria-hidden />
            ) : (
              <PanelLeftClose className="size-4" aria-hidden />
            )}
          </button>
        )}
      </div>
      {/* What I can start, then what I can find. */}
      <div
        className={cn(
          "flex shrink-0 items-center gap-1 px-2 pt-1 pb-3",
          compact && "flex-col",
        )}
      >
        <SidebarNew actions={newActions} compact={compact} />
        <button
          type="button"
          aria-label={tr("Search Lictory")}
          aria-keyshortcuts={
            singleKey ? "Meta+K Control+K /" : "Meta+K Control+K"
          }
          title={`${tr("Search")}  ${shortcut}`}
          onClick={onSearch}
          className={cn(
            "flex h-8 items-center gap-2 rounded-lg text-[13px] text-muted-foreground focus-ring outline-none hover:bg-sidebar-accent hover:text-foreground",
            compact || newActions.length
              ? "w-8 shrink-0 justify-center"
              : "min-w-0 flex-1 px-2",
          )}
        >
          <Search className="size-4 shrink-0" aria-hidden />
          {!compact && !newActions.length && tr("Search…")}
        </button>
      </div>
      {/* The list keeps its scroll position across navigation and never
          scrolls by itself: the groups above (Channels, Direct messages)
          stay where I left them, whichever row becomes current. */}
      <nav
        aria-label={tr("Workspace")}
        className={cn(
          "flex min-h-0 flex-1 [scrollbar-width:thin] flex-col overflow-y-auto overscroll-contain px-2 pb-2",
          compact ? "items-center gap-1.5" : "gap-3.5",
        )}
      >
        {navSections
          .filter((section) => !section.part || parts[section.part])
          .map((section) => (
            <div
              key={section.id}
              data-nav-section={section.id}
              className={cn(
                "space-y-0.5",
                compact && "flex flex-col items-center",
                // Single rows that belong together sit together.
                !compact && section.follows && "-mt-3",
              )}
            >
              <section.Section badge={badges.get(section.id) ?? null} />
            </div>
          ))}
        <div
          className={cn(
            "mt-auto pt-2",
            compact && "flex flex-col items-center",
          )}
        >
          <SidebarLink
            href={settingsHref}
            active={
              pathname === settingsHref ||
              pathname.startsWith(`${settingsHref}/`)
            }
            icon={<Settings />}
          >
            {trc("sidebar", "Organization settings")}
          </SidebarLink>
        </div>
      </nav>
      <div
        className={cn(
          "flex shrink-0 items-center gap-1 border-t border-sidebar-border py-2",
          compact ? "flex-col px-2" : "px-2",
        )}
      >
        <AccountMenu user={user} compact={compact} onSignOut={onSignOut} />
        <SyncStatus />
      </div>
    </CompactSidebarContext>
  );
}

// The organization I am in, with switching, its settings and creating
// another, and the desktop app's servers. For people in several organizations
// the rail beside the full sidebar switches with one click; this menu also
// works in the compact sidebar and on phones.
function OrganizationMenu({ compact }: { compact: boolean }) {
  const { organization, directory } = useWorkspace();
  const router = useRouter();
  const app = desktop();
  const sessionUser = useSessionState().session?.user;
  return (
    <Menu>
      <MenuTrigger
        render={
          <button
            type="button"
            aria-label={
              compact
                ? tr("Switch organization: {organization}", {
                    organization: organization.name,
                  })
                : undefined
            }
            title={compact ? organization.name : undefined}
            className={cn(
              "flex h-8 min-w-0 items-center gap-2 rounded-lg text-left text-[13px] font-semibold focus-ring outline-none hover:bg-sidebar-accent",
              compact ? "size-8 justify-center" : "flex-1 px-2",
            )}
          />
        }
      >
        {compact ? (
          <OrganizationMark organization={organization} />
        ) : !organization.logos.full ? (
          <>
            {/* Beside the rail (wide windows) the name is enough. */}
            <OrganizationMark
              organization={organization}
              className={cn(
                directory.organizations.length > 1 && "min-[96rem]:hidden",
              )}
            />
            <span className="truncate">{organization.name}</span>
          </>
        ) : (
          // The full logo already contains the name; keep it for
          // assistive technology.
          <>
            <img
              src={organization.logos.full}
              alt=""
              aria-hidden
              className="h-5 max-w-[150px] min-w-0 shrink object-contain object-left"
            />
            <span className="sr-only">{organization.name}</span>
          </>
        )}
        {!compact && (
          <ChevronsUpDown className="ml-auto size-3.5 shrink-0 text-muted-foreground" />
        )}
      </MenuTrigger>
      <MenuContent width={240} side={compact ? "right" : "bottom"}>
        <MenuGroup>
          <MenuLabel className="text-[11px] font-medium uppercase">
            {tr("Organizations")}
          </MenuLabel>
          {directory.organizations.map((o) => (
            <MenuItem
              key={o.id}
              label={o.name}
              onSelect={() => router.push(paths.org(o.slug))}
            >
              <OrganizationMark organization={o} className="size-4" />
              <span className="truncate">{o.name}</span>
              {o.id === organization.id && (
                <Check className="ml-auto size-3.5 text-primary" aria-hidden />
              )}
            </MenuItem>
          ))}
        </MenuGroup>
        <MenuSeparator className="mx-0" />
        <MenuItem render={<Link href={paths.settings(organization.slug)} />}>
          <Settings className="size-3.5" aria-hidden />
          {tr("Organization settings")}
        </MenuItem>
        {sessionUser?.canCreateOrganization && (
          <MenuItem render={<Link href={paths.newOrganization} />}>
            <Plus className="size-3.5" aria-hidden />
            {tr("Create organization")}
          </MenuItem>
        )}
        {app?.showServers && (
          <>
            <MenuSeparator className="mx-0" />
            <MenuItem onSelect={() => app.showServers?.()}>
              <Server className="size-3.5" aria-hidden />
              {tr("Servers…")}
            </MenuItem>
          </>
        )}
      </MenuContent>
    </Menu>
  );
}

function AccountMenu({
  user,
  compact,
  onSignOut,
}: {
  user: SidebarUser;
  compact: boolean;
  onSignOut: () => Promise<void>;
}) {
  const pathname = usePathname();
  const { userId } = useWorkspace();
  // Instance policy for the menu (the server enforces it either way).
  const sessionUser = useSessionState().session?.user;
  const privacyItem = useRef<HTMLDivElement>(null);
  const app = desktop();
  return (
    <Menu>
      <MenuTrigger
        render={
          <button
            type="button"
            aria-label={tr("Account menu: {user}", {
              user: user.name || user.email,
            })}
            title={
              compact
                ? tr("Account: {user}", { user: user.name || user.email })
                : undefined
            }
            className={cn(
              "flex min-w-0 items-center gap-2 rounded-lg p-1 text-left focus-ring outline-none hover:bg-sidebar-accent",
              compact ? "size-8 justify-center" : "flex-1",
            )}
          />
        }
      >
        {/* The name already says whose account this is. */}
        <span aria-hidden className="inline-flex shrink-0">
          <PersonAvatar
            person={{
              id: userId,
              name: user.name || user.email,
              image: user.image,
            }}
            size={20}
          />
        </span>
        {!compact && (
          <>
            <span className="min-w-0 flex-1 truncate text-xs font-medium">
              {user.name}
            </span>
            <ChevronsUpDown className="size-3 shrink-0 text-muted-foreground" />
          </>
        )}
      </MenuTrigger>
      <MenuContent width={240} side="top">
        <MenuGroup>
          <MenuLabel>
            <span className="block truncate text-[13px] font-medium text-popover-foreground">
              {user.name}
            </span>
            <span className="block truncate">
              {user.handle ? `@${user.handle} · ${user.email}` : user.email}
            </span>
          </MenuLabel>
          <MenuSeparator className="mx-0" />
          {/* Leaving the workspace: the menu stays until the page it links
              to has loaded. */}
          <MenuItem
            closeOnSelect={false}
            render={<Link href={paths.account(pathname)} />}
          >
            <UserRound className="size-3.5 text-muted-foreground" />{" "}
            {tr("Account settings")}
          </MenuItem>
          {sessionUser?.instanceAdmin && (
            <MenuItem
              closeOnSelect={false}
              render={<Link href={paths.admin()} />}
            >
              <ShieldUser className="size-3.5 text-muted-foreground" />{" "}
              {tr("Admin console")}
            </MenuItem>
          )}
          {app?.showSettings && (
            <MenuItem onSelect={() => app.showSettings?.()}>
              <AppWindow className="size-3.5 text-muted-foreground" />{" "}
              {tr("Desktop app settings")}
            </MenuItem>
          )}
          {analyticsConfigured() && (
            <MenuItem
              ref={privacyItem}
              render={<PrivacyPreferencesButton />}
              // The button opens the preferences from its click, and a key
              // press chooses an item without one.
              onSelect={(event) => {
                if (event.type === "click") return;
                event.preventDefault();
                privacyItem.current?.click();
              }}
            >
              <ShieldCheck className="size-3.5 text-muted-foreground" />{" "}
              {tr("Privacy preferences")}
            </MenuItem>
          )}
          <MenuItem onSelect={onSignOut}>
            <LogOut className="size-3.5 text-muted-foreground" />{" "}
            {tr("Sign out")}
          </MenuItem>
        </MenuGroup>
        <div
          className="mt-1 border-t px-2 pt-2 pb-1 text-xs text-muted-foreground"
          title={tr("Major version · feature release · fixes")}
        >
          Lictory <span className="tabular-nums">v{APP_VERSION}</span>
        </div>
      </MenuContent>
    </Menu>
  );
}
