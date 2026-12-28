import { LoadingState, Spinner } from "@lictory/ui/spinner";
import { Link } from "@lictory/platform/lib/navigation";
import { useRouter } from "@lictory/platform/lib/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Archive,
  ArchiveRestore,
  Bell,
  Bot,
  Check,
  CheckCheck,
  ChevronDown,
  CircleAlert,
  CircleCheckBig,
  GitPullRequestArrow,
  ListFilter,
  Mail,
  MessageSquare,
  MessagesSquare,
  RefreshCw,
  Settings2,
  ShieldAlert,
  SquareKanban,
  Building2,
  BookOpen,
} from "lucide-react";
import { Button } from "@lictory/ui/button";
import { Popover, Picker } from "@lictory/ui/popover";
import { EmptyState } from "@lictory/ui/primitives";
import { Segmented, SegmentedItem } from "@lictory/ui/segmented";
import { Tooltip } from "@lictory/ui/tooltip";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import { readChoice, useListParams } from "@lictory/platform/lib/list-params";
import { cn } from "@lictory/core/lib/utils";
import { paths } from "@lictory/core/lib/paths";
import { absoluteTime, relativeTime } from "@lictory/core/lib/work-items";
import {
  categoryLabels,
  notificationCategories,
  notificationKindList,
  notificationKinds,
  waitingKinds,
  type NotificationCategory,
} from "@lictory/core/notifications/catalog";
import {
  describeNotification,
  notificationHref,
} from "@lictory/core/notifications/format";
import type { NotificationItem } from "@lictory/core/notifications/service";
import {
  describeDigest,
  digestFeed,
  unreadIn,
  type FeedRow,
} from "@lictory/core/notifications/digest";
import { PersonAvatar } from "@lictory/platform/components/identity/actor";
import { categoriesInUse } from "@lictory/platform/components/notifications/in-use";
import {
  announceNotificationChange,
  notificationRequest,
  useNotificationSignal,
  type NotificationPage,
} from "@lictory/platform/components/notifications/client";
import { tr, trc, msg, errorText, type Message } from "@lictory/core/i18n/text";

const statuses = ["unread", "all", "archived"] as const;
const statusLabels: Record<Status, Message> = {
  unread: msg("unread", "notifications"),
  all: msg("all", "notifications"),
  archived: msg("archived", "notifications"),
};
type Status = (typeof statuses)[number];
type Filters = {
  status: Status;
  everywhere: boolean;
  projectId: string | null;
  teamId: string | null;
  category: NotificationCategory | null;
};

const categoryIcons: Record<NotificationCategory, typeof Bell> = {
  review: ShieldAlert,
  discussion: MessageSquare,
  suggestions: GitPullRequestArrow,
  delivery: SquareKanban,
  iterations: RefreshCw,
  pages: BookOpen,
  agents: Bot,
  channels: MessagesSquare,
  organization: Building2,
};

function kindCategory(kind: string): NotificationCategory | null {
  return (
    (notificationKinds as Record<string, { category: NotificationCategory }>)[
      kind
    ]?.category ?? null
  );
}

// Notifications are a history of events addressed to me, across every
// organization I belong to. The Inbox shows current work; this shows what
// happened, and lets me clear it.
export function NotificationFeed() {
  const { organization, directory, projects, delivery } = useWorkspace();
  const router = useRouter();
  // The filters live in the URL, so Back from a notification returns to
  // them on Updates.
  const [params, setParams] = useListParams();
  // An id that names no project or team reads as unset.
  const projectParam = params.get("project");
  const projectId = projects.some((p) => p.id === projectParam)
    ? projectParam
    : null;
  const team = delivery.teams.get(params.get("team") ?? "");
  const teamId = team && !team.archivedAt ? team.id : null;
  const filters = useMemo<Filters>(() => {
    const everywhere = params.get("everywhere") === "1";
    const category = params.get("type");
    return {
      status: readChoice(params, "status", statuses),
      everywhere,
      projectId: everywhere ? null : projectId,
      teamId: everywhere ? null : teamId,
      category: notificationCategories.includes(
        category as NotificationCategory,
      )
        ? (category as NotificationCategory)
        : null,
    };
  }, [params, projectId, teamId]);
  const setFilters = (change: (f: Filters) => Filters) => {
    const next = change(filters);
    setParams({
      view: "updates",
      status: next.status === "unread" ? undefined : next.status,
      everywhere: next.everywhere ? "1" : undefined,
      project: next.everywhere ? undefined : next.projectId,
      team: next.everywhere ? undefined : next.teamId,
      type: next.category,
    });
  };
  // Phones show the filters behind one button, so the list starts on the
  // first screen instead of under three rows of controls.
  const [filtersShown, setFiltersShown] = useState(false);
  const filtersSet = [
    filters.everywhere,
    filters.projectId,
    filters.teamId,
    filters.category,
  ].filter(Boolean).length;
  const [page, setPage] = useState<NotificationPage | null>(null);
  const [error, setError] = useState<string>();
  const [loadingMore, setLoadingMore] = useState(false);
  const request = useRef(0);
  const query = useMemo(
    () => ({
      status: filters.status,
      ...(filters.everywhere ? {} : { organizationId: organization.id }),
      ...(!filters.everywhere && filters.projectId
        ? { projectId: filters.projectId }
        : {}),
      ...(!filters.everywhere && filters.teamId
        ? { teamId: filters.teamId }
        : {}),
      ...(filters.category
        ? {
            // Waiting kinds stay in Waiting on you (`waitingKinds`).
            kinds: notificationKindList.filter(
              (k) =>
                notificationKinds[k].category === filters.category &&
                !waitingKinds.includes(k),
            ),
          }
        : {}),
    }),
    [filters, organization.id],
  );
  // Latest request wins; slower earlier responses are dropped.
  const load = useCallback(() => {
    const id = ++request.current;
    notificationRequest<NotificationPage>({ action: "list", query }).then(
      (result) => {
        if (id !== request.current) return;
        setPage(result);
        setError(undefined);
      },
      (e: unknown) => {
        if (id === request.current) setError(errorText(e, tr("Try again.")));
      },
    );
  }, [query]);
  useEffect(load, [load]);
  useNotificationSignal(organization.id, load);

  const act = async (
    body: Parameters<typeof notificationRequest>[0],
    optimistic: (items: NotificationItem[]) => NotificationItem[],
  ) => {
    setPage((p) => (p ? { ...p, items: optimistic(p.items) } : p));
    try {
      await notificationRequest(body);
    } catch (e) {
      setError(errorText(e, tr("Try again.")));
    }
    announceNotificationChange();
    load();
  };
  const now = new Date().toISOString();
  const setRead = (ids: string[], read: boolean) =>
    act({ action: "markRead", ids, read }, (items) =>
      items
        .map((n) =>
          ids.includes(n.id) ? { ...n, readAt: read ? now : null } : n,
        )
        .filter((n) => filters.status !== "unread" || !n.readAt || !read),
    );
  const setArchived = (ids: string[], archived: boolean) =>
    act({ action: "archive", ids, archived }, (items) =>
      items.filter((n) => !ids.includes(n.id)),
    );
  const markAllRead = () =>
    act(
      {
        action: "markRead",
        read: true,
        ...(filters.everywhere ? {} : { organizationId: organization.id }),
      },
      (items) =>
        filters.status === "unread"
          ? []
          : items.map((n) => ({ ...n, readAt: n.readAt ?? now })),
    );
  const loadMore = async () => {
    if (!page?.next) return;
    setLoadingMore(true);
    try {
      const more = await notificationRequest<NotificationPage>({
        action: "list",
        query: { ...query, before: page.next },
      });
      setPage((p) =>
        p ? { ...more, items: [...p.items, ...more.items] } : more,
      );
    } catch (e) {
      setError(errorText(e, tr("Try again.")));
    } finally {
      setLoadingMore(false);
    }
  };

  // Conversation traffic is digested per conversation (a direct
  // conversation, a thread, a channel), an agent's failed sessions per agent.
  const rows = useMemo(() => digestFeed(page?.items ?? []), [page?.items]);
  const unreadElsewhere = directory.organizations
    .filter((o) => o.id !== organization.id && (page?.unread[o.id] ?? 0) > 0)
    .map((o) => ({ ...o, count: page!.unread[o.id]! }));
  const teams = [...delivery.teams.values()].filter((t) => !t.archivedAt);
  const projectName = (id: string | null) =>
    projects.find((p) => p.id === id)?.name;
  // Teams belong to one project; the key tells same-named teams apart.
  const teamName = (id: string | null) => {
    const team = teams.find((t) => t.id === id);
    if (!team) return undefined;
    const key = projects.find((p) => p.id === team.projectId)?.key;
    return key ? `${team.name} · ${key}` : team.name;
  };

  return (
    <div className="flex h-full flex-col">
      <div className="border-b">
        <div className="mx-auto flex w-full max-w-5xl flex-wrap items-center gap-2 px-4 py-2">
          <Segmented
            aria-label={tr("Show notifications")}
            className="gap-0"
            value={filters.status}
            onValueChange={(status) => setFilters((f) => ({ ...f, status }))}
          >
            {statuses.map((s) => (
              <SegmentedItem key={s} value={s} className="flex-none">
                <span className="inline-block first-letter:uppercase">
                  {trc("notifications", statusLabels[s])}
                </span>{" "}
              </SegmentedItem>
            ))}
          </Segmented>
          <button
            type="button"
            aria-expanded={filtersShown}
            aria-controls="inbox-filters"
            onClick={() => setFiltersShown((v) => !v)}
            className={cn(
              "inline-flex h-7 items-center gap-1 rounded-md border px-2 text-xs sm:hidden",
              filtersSet > 0
                ? "border-primary/30 bg-primary/5 text-foreground"
                : "text-muted-foreground",
            )}
          >
            <ListFilter className="size-3.5" aria-hidden />
            {tr("Filters")}
            {filtersSet > 0 && (
              <span className="tabular-nums">· {filtersSet}</span>
            )}
          </button>
          <div
            id="inbox-filters"
            className={cn(
              "flex flex-wrap items-center gap-2 max-sm:order-last max-sm:basis-full sm:contents",
              !filtersShown && "max-sm:hidden",
            )}
          >
            <FilterMenu
              label={
                filters.everywhere ? tr("All organizations") : organization.name
              }
              active={filters.everywhere}
              title={tr("Organization")}
              options={[
                {
                  value: "here",
                  label: organization.name,
                  hint: tr("This organization"),
                },
                { value: "all", label: tr("All organizations") },
              ]}
              value={filters.everywhere ? "all" : "here"}
              onSelect={(v) =>
                setFilters((f) => ({
                  ...f,
                  everywhere: v === "all",
                  projectId: null,
                  teamId: null,
                }))
              }
            />
            {!filters.everywhere && (
              <>
                <FilterMenu
                  label={projectName(filters.projectId) ?? tr("Any project")}
                  active={!!filters.projectId}
                  title={tr("Project")}
                  options={[
                    { value: "", label: tr("Any project") },
                    ...projects.map((p) => ({
                      value: p.id,
                      label: p.name,
                      hint: p.key,
                    })),
                  ]}
                  value={filters.projectId ?? ""}
                  onSelect={(v) =>
                    setFilters((f) => ({ ...f, projectId: v || null }))
                  }
                />
                {teams.length > 0 && (
                  <FilterMenu
                    label={teamName(filters.teamId) ?? tr("Any team")}
                    active={!!filters.teamId}
                    title={tr("Team")}
                    options={[
                      { value: "", label: tr("Any team") },
                      ...teams.map((t) => ({
                        value: t.id,
                        label: teamName(t.id) ?? t.name,
                      })),
                    ]}
                    value={filters.teamId ?? ""}
                    onSelect={(v) =>
                      setFilters((f) => ({ ...f, teamId: v || null }))
                    }
                  />
                )}
              </>
            )}
            <FilterMenu
              label={
                filters.category
                  ? tr(categoryLabels[filters.category])
                  : tr("Any type")
              }
              active={!!filters.category}
              title={tr("Type")}
              options={[
                { value: "", label: tr("Any type") },
                ...categoriesInUse(organization.parts).map((c) => ({
                  value: c,
                  label: tr(categoryLabels[c]),
                })),
              ]}
              value={filters.category ?? ""}
              onSelect={(v) =>
                setFilters((f) => ({
                  ...f,
                  category: (v || null) as NotificationCategory | null,
                }))
              }
            />
          </div>
          <div className="ml-auto flex items-center gap-3">
            {unreadElsewhere.length > 0 && !filters.everywhere && (
              <p className="text-xs text-muted-foreground">
                {tr("Also unread in")}{" "}
                {unreadElsewhere.map((o, i) => (
                  <span key={o.id}>
                    {i > 0 && ", "}
                    <Link
                      href={paths.inbox(o.slug, "updates")}
                      className="font-medium text-foreground hover:underline"
                    >
                      {o.name} ({o.count})
                    </Link>
                  </span>
                ))}
              </p>
            )}
            <Button
              size="sm"
              variant="ghost"
              onClick={() => void markAllRead()}
              disabled={!page?.items.some((n) => !n.readAt)}
            >
              <CheckCheck className="size-3.5" aria-hidden />
              <span className="max-sm:sr-only">{tr("Mark all read")}</span>
            </Button>
            <Tooltip label={tr("Notification settings")}>
              <Link
                href={paths.notificationSettings(organization.slug)}
                aria-label={tr("Notification settings")}
                className="grid size-8 place-items-center rounded-md text-muted-foreground focus-ring outline-none hover:bg-muted hover:text-foreground sm:hidden"
              >
                <Settings2 className="size-4" aria-hidden />
              </Link>
            </Tooltip>
          </div>
        </div>
      </div>
      {error && (
        <p
          role="alert"
          className="flex items-center gap-2 border-b bg-red-500/5 px-4 py-2 text-xs text-red-700 dark:text-red-400"
        >
          <CircleAlert className="size-3.5" /> {error}
        </p>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto">
        {!page ? (
          <LoadingState label={tr("Loading notifications")} />
        ) : page.items.length === 0 ? (
          <EmptyState
            illustration="inbox"
            title={
              filters.status === "unread"
                ? tr("You're all caught up")
                : filters.status === "archived"
                  ? tr("No archived notifications")
                  : tr("No notifications")
            }
            action={
              <Link
                href={paths.notificationSettings(organization.slug)}
                className="rounded-sm text-[13px] font-medium text-muted-foreground underline underline-offset-2 focus-ring outline-none hover:text-foreground"
              >
                {tr("Choose what you're notified about")}
              </Link>
            }
          />
        ) : (
          <ul className="mx-auto w-full max-w-5xl divide-y">
            {rows.map((row) => {
              const ids = row.items.map((n) => n.id);
              return (
                <Row
                  key={row.key}
                  row={row}
                  showOrganization={filters.everywhere}
                  onOpen={(href) => {
                    const unread = unreadIn(row).map((n) => n.id);
                    if (unread.length) void setRead(unread, true);
                    router.push(href);
                  }}
                  onRead={(read) => void setRead(ids, read)}
                  onArchive={(archived) => void setArchived(ids, archived)}
                />
              );
            })}
          </ul>
        )}
        {page?.next && (
          <div className="flex justify-center border-t px-4 py-3">
            <Button
              size="sm"
              variant="secondary"
              disabled={loadingMore}
              onClick={() => void loadMore()}
            >
              {loadingMore && (
                <Spinner label={tr("Loading older notifications")} size={14} />
              )}
              {tr("Show older")}
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}

// Events nobody performed by hand: they show what happened, not a person.
const automaticKinds: ReadonlySet<string> = new Set([
  "item_ready",
  "item_unready",
  "approval_invalidated",
  "page_approval_invalidated",
  "relation_blocked",
  "pull_request_mergeable",
  "code_write_failed",
  "agent_approval_requested",
  "agent_session_waiting",
  "agent_session_finished",
  "responsibility_failed",
  "dispatch_held",
]);

function Row({
  row,
  showOrganization,
  onOpen,
  onRead,
  onArchive,
}: {
  row: FeedRow<NotificationItem>;
  showOrganization: boolean;
  onOpen: (href: string) => void;
  onRead: (read: boolean) => void;
  onArchive: (archived: boolean) => void;
}) {
  const n = row.latest;
  const digest = row.items.length > 1;
  const category = kindCategory(n.kind);
  const Icon =
    n.kind === "item_ready"
      ? CircleCheckBig
      : n.kind === "blocking_thread"
        ? CircleAlert
        : category
          ? categoryIcons[category]
          : Bell;
  const actor = n.actorName ?? (n.actorId ? tr("Former member") : "Lictory");
  const described = describeNotification(n, actor);
  const headline = digest ? describeDigest(row) : described.headline;
  // A conversation's digest shows its newest message, with who wrote it;
  // an agent's failures show the newest reason.
  const body =
    digest && row.group !== "agent_failures" && described.body
      ? `${actor}: ${described.body}`
      : described.body;
  const href = notificationHref(n.organizationSlug, n);
  const title =
    !digest && typeof n.detail.title === "string" ? n.detail.title : null;
  const unread = unreadIn(row).length > 0;
  const archived = Boolean(n.archivedAt);
  const urgent =
    n.kind === "blocking_thread" ||
    (n.kind === "agent_session_finished" && n.detail.status === "failed");
  const time = (
    <time
      dateTime={n.createdAt}
      title={absoluteTime(n.createdAt)}
      className="shrink-0 text-xs text-muted-foreground tabular-nums"
    >
      {relativeTime(n.createdAt)}
    </time>
  );
  return (
    <li className="group relative" data-notification-row>
      <a
        href={href}
        onClick={(e) => {
          if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
          e.preventDefault();
          onOpen(href);
        }}
        className={cn(
          "flex min-h-12 items-center gap-3 px-3.5 py-2 focus-ring-inset outline-none hover:bg-muted/60",
          !unread && "text-muted-foreground",
        )}
      >
        {/* One leading mark, as in Waiting on you: who did it, or what happened when
            nobody did (readiness is evidence, not someone's act). */}
        <span
          className={cn(
            "grid w-5 shrink-0 place-items-center",
            urgent
              ? "text-destructive"
              : n.kind === "item_ready"
                ? "text-success"
                : "text-muted-foreground",
          )}
        >
          {n.actorName && !automaticKinds.has(n.kind) ? (
            // The kind of event rides on the avatar, so a run of updates by
            // one person still reads as approvals, moves and assignments.
            <span className="relative">
              <PersonAvatar
                person={{ id: n.actorId ?? n.actorName, name: n.actorName }}
                size={20}
              />
              <span
                aria-hidden
                className="absolute -right-1.5 -bottom-1 grid size-3.5 place-items-center rounded-full bg-card text-muted-foreground shadow-(--shadow-border) [&_svg]:size-2.5"
              >
                <Icon />
              </span>
            </span>
          ) : (
            <Icon className="size-4" aria-hidden />
          )}
        </span>
        <div className="min-w-0 flex-1">
          <p
            className={cn(
              // Phones give the headline two lines, so the item it names
              // ("…a discussion on PAY-11") is not the part that is cut.
              "text-[13px] leading-5 max-sm:line-clamp-2 sm:truncate",
              unread && "font-semibold text-foreground",
            )}
          >
            {unread && <span className="sr-only">{tr("Unread:")} </span>}
            {headline}
          </p>
          {(title ?? body) && (
            <p className="mt-0.5 truncate text-xs leading-4 text-muted-foreground">
              {title && <span className="text-foreground/80">{title}</span>}
              {title && body && " · "}
              {body}
            </p>
          )}
          {/* On phones the time sits under the text, so the headline keeps
              the row's full width. */}
          <p className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground sm:hidden">
            {time}
            {showOrganization && (
              <>
                <span aria-hidden>·</span>
                <span className="truncate">{n.organizationName}</span>
              </>
            )}
          </p>
          {showOrganization && (
            <p className="mt-0.5 text-xs text-muted-foreground max-sm:hidden">
              {n.organizationName}
            </p>
          )}
        </div>
        {unread && (
          <span
            aria-hidden
            className="size-2 shrink-0 rounded-full bg-primary"
          />
        )}
        <span className="mt-0.5 group-focus-within:invisible group-hover:invisible max-sm:hidden">
          {time}
        </span>
      </a>
      <div className="invisible absolute top-2 right-3 flex items-center gap-0.5 rounded-md bg-card shadow-(--shadow-border) group-focus-within:visible group-hover:visible">
        {!archived && (
          <Button
            size="icon"
            variant="ghost"
            aria-label={unread ? tr("Mark as read") : tr("Mark as unread")}
            title={unread ? tr("Mark as read") : tr("Mark as unread")}
            onClick={() => onRead(unread)}
          >
            {unread ? (
              <Check className="size-3.5" />
            ) : (
              <Mail className="size-3.5" />
            )}
          </Button>
        )}
        <Button
          size="icon"
          variant="ghost"
          aria-label={archived ? tr("Restore") : tr("Archive")}
          title={archived ? tr("Restore") : tr("Archive")}
          onClick={() => onArchive(!archived)}
        >
          {archived ? (
            <ArchiveRestore className="size-3.5" />
          ) : (
            <Archive className="size-3.5" />
          )}
        </Button>
      </div>
    </li>
  );
}

function FilterMenu({
  label,
  title,
  active,
  options,
  value,
  onSelect,
}: {
  label: string;
  title: string;
  active: boolean;
  options: { value: string; label: string; hint?: string }[];
  value: string;
  onSelect: (value: string) => void;
}) {
  return (
    <Popover
      width={220}
      trigger={(props) => (
        <button
          {...props}
          aria-label={`${title}: ${label}`}
          className={cn(
            "inline-flex h-7 items-center gap-1 rounded-md border px-2 text-xs",
            active
              ? "border-primary/30 bg-primary/5 text-foreground"
              : "text-muted-foreground hover:bg-muted hover:text-foreground",
          )}
        >
          <span className="max-w-40 truncate">{label}</span>
          <ChevronDown className="size-3" aria-hidden />
        </button>
      )}
    >
      <Picker
        title={title}
        options={options}
        value={value}
        onSelect={onSelect}
        hideSearch={options.length < 8}
      />
    </Popover>
  );
}
