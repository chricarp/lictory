import { Input } from "@ui-sdk/react/input";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { Link } from "@lictory/platform/lib/navigation";
import {
  MessageSquare,
  MoreHorizontal,
  PenLine,
  Pin,
  PinOff,
  Search,
  SquarePen,
  Trash2,
  X,
} from "lucide-react";
import { useMemo, useRef, useState, type FormEvent } from "react";
import {
  Menu,
  MenuContent,
  MenuItem,
  MenuSeparator,
  MenuTrigger,
} from "@lictory/ui/menu";
import { useShell } from "@lictory/platform/components/workspace/shell";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import type { ChatSummary } from "@lictory/core/intelligence/chat/shared";
import { paths } from "@lictory/core/lib/paths";
import { cn } from "@lictory/core/lib/utils";
import {
  sidebarActivity,
  type SidebarActivity,
} from "@lictory/platform/components/intelligence/chat/chat-instance";
import { useChats } from "@lictory/platform/components/intelligence/chat/provider";
import { errorText, msg, tr, trc, type Message } from "@lictory/core/i18n/text";

const DAY = 86_400_000;

const groupLabel = {
  pinned: msg("Pinned", "conversations"),
  today: msg("Today"),
  yesterday: msg("Yesterday"),
  week: msg("Previous 7 days"),
  month: msg("Previous 30 days"),
  older: msg("Older", "conversations"),
};
type Group = keyof typeof groupLabel;
const order: Group[] = [
  "pinned",
  "today",
  "yesterday",
  "week",
  "month",
  "older",
];

function groupOf(chat: ChatSummary, now: number): Group {
  if (chat.pinned) return "pinned";
  const startOfToday = new Date(now).setHours(0, 0, 0, 0);
  const at = new Date(chat.updatedAt).getTime();
  if (at >= startOfToday) return "today";
  if (at >= startOfToday - DAY) return "yesterday";
  if (at >= startOfToday - 7 * DAY) return "week";
  if (at >= startOfToday - 30 * DAY) return "month";
  return "older";
}

export function chatLabel(chat: Pick<ChatSummary, "title" | "preview">) {
  return chat.title ?? chat.preview ?? tr("New conversation");
}

// Conversation history: pinned first, then by recency, with search, inline
// rename, pin and delete.
export function ChatList({ onNavigate }: { onNavigate?: () => void }) {
  const { chats, loaded, listError, activeId, newChat } = useChats();
  const [query, setQuery] = useState("");
  const [now] = useState(() => Date.now());
  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    const visible = q
      ? chats.filter((c) =>
          `${c.title ?? ""} ${c.preview ?? ""}`.toLowerCase().includes(q),
        )
      : chats;
    const map = new Map<Group, ChatSummary[]>();
    for (const chat of visible) {
      const g = groupOf(chat, now);
      map.set(g, [...(map.get(g) ?? []), chat]);
    }
    return order
      .filter((g) => map.has(g))
      .map((g) => ({ name: g, chats: map.get(g)! }));
  }, [chats, query, now]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center gap-1 px-3 pt-3 pb-2">
        <h2 className="flex-1 text-[13px] font-semibold">
          {tr("Conversations")}
        </h2>
        <button
          type="button"
          onClick={() => {
            newChat();
            onNavigate?.();
          }}
          aria-label={tr("New conversation")}
          title={tr("New conversation")}
          className="grid size-7 place-items-center rounded-md text-muted-foreground focus-ring transition-colors outline-none hover:bg-muted hover:text-foreground"
        >
          <SquarePen className="size-4" aria-hidden />
        </button>
      </div>
      <div className="px-3 pb-2">
        <label className="flex h-8 items-center gap-2 rounded-md bg-muted/60 px-2 text-[13px] focus-within:ring-2 focus-within:ring-ring/40">
          <Search className="size-3.5 text-muted-foreground" aria-hidden />
          <Input
            value={query}
            onValueChange={setQuery}
            placeholder={tr("Search conversations")}
            aria-label={tr("Search conversations")}
            className="min-w-0 flex-1 bg-transparent outline-none placeholder:text-muted-foreground touch:text-base"
          />
          {query && (
            <button
              type="button"
              aria-label={tr("Clear search")}
              onClick={() => setQuery("")}
              className="text-muted-foreground hover:text-foreground"
            >
              <X className="size-3.5" />
            </button>
          )}
        </label>
      </div>
      <nav
        aria-label={tr("Conversations")}
        className="min-h-0 flex-1 [scrollbar-width:thin] overflow-y-auto px-2 pb-3"
      >
        {!loaded && <ListSkeleton />}
        {listError && (
          <p className="px-2 py-3 text-xs text-destructive">{listError}</p>
        )}
        {loaded && !chats.length && !listError && (
          <div className="flex flex-col items-center gap-2 px-4 py-10 text-center text-xs text-muted-foreground">
            <MessageSquare className="size-5 opacity-60" aria-hidden />
            {tr("No conversations")}
          </div>
        )}
        {loaded && chats.length > 0 && !groups.length && (
          <p className="px-2 py-6 text-center text-xs text-muted-foreground">
            {tr("No conversation matches “{query}”.", { query })}
          </p>
        )}
        {groups.map((group) => (
          <section key={group.name} className="mt-2 first:mt-0">
            <h3 className="px-2 pt-2 pb-1 text-[11px] font-medium text-muted-foreground">
              {group.name === "pinned" || group.name === "older"
                ? trc("conversations", groupLabel[group.name])
                : tr(groupLabel[group.name])}
            </h3>
            <ul className="space-y-px">
              <AnimatePresence initial={false}>
                {group.chats.map((chat) => (
                  <ChatRow
                    key={chat.id}
                    chat={chat}
                    active={chat.id === activeId}
                    onNavigate={onNavigate}
                  />
                ))}
              </AnimatePresence>
            </ul>
          </section>
        ))}
      </nav>
    </div>
  );
}

function ListSkeleton() {
  return (
    <div className="space-y-1 px-2 pt-2" aria-hidden>
      {[72, 56, 84, 64, 48].map((w, i) => (
        <div
          key={i}
          className="h-7 animate-pulse rounded-md bg-muted/70"
          style={{ width: `${w}%`, animationDelay: `${i * 80}ms` }}
        />
      ))}
    </div>
  );
}

function ChatRow({
  chat,
  active,
  onNavigate,
}: {
  chat: ChatSummary;
  active: boolean;
  onNavigate?: () => void;
}) {
  const { organization } = useWorkspace();
  const { rename, setPinned, remove, freshTitles, unread, seenRuns } =
    useChats();
  const { toast } = useShell();
  const reduce = useReducedMotion();
  const [editing, setEditing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const renaming = useRef(false);
  const label = chatLabel(chat);
  const fail = (error: unknown) =>
    toast(errorText(error, tr("That did not work.")));

  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const field = e.currentTarget.elements.namedItem("title");
    const title = field instanceof HTMLInputElement ? field.value.trim() : "";
    setEditing(false);
    if (title && title !== chat.title) rename(chat.id, title).catch(fail);
  };

  return (
    <motion.li
      layout={reduce ? false : "position"}
      initial={reduce ? false : { opacity: 0, y: -4 }}
      animate={{ opacity: 1, y: 0 }}
      exit={reduce ? { opacity: 0 } : { opacity: 0, x: -8, height: 0 }}
      transition={{ duration: 0.18, ease: [0.23, 1, 0.32, 1] }}
      className="group relative"
    >
      {active && (
        <motion.span
          layoutId="intelligence-active-chat"
          className="absolute inset-0 rounded-md bg-sidebar-accent"
          transition={{ type: "spring", duration: 0.3, bounce: 0.1 }}
        />
      )}
      {editing ? (
        <form onSubmit={submit} className="relative px-1 py-0.5">
          <Input
            name="title"
            defaultValue={label}
            autoFocus
            maxLength={120}
            onBlur={(e) => e.currentTarget.form?.requestSubmit()}
            onKeyDown={(e) => {
              if (e.key === "Escape") setEditing(false);
            }}
            aria-label={tr("Conversation title")}
            className="h-7 w-full rounded-md border bg-background px-2 text-[13px] outline-none focus:ring-2 focus:ring-ring/40 touch:text-base"
          />
        </form>
      ) : (
        <Link
          href={paths.intelligenceChat(organization.slug, chat.id)}
          onClick={onNavigate}
          aria-current={active ? "page" : undefined}
          onDoubleClick={() => setEditing(true)}
          className={cn(
            "relative flex h-8 items-center gap-2 rounded-md pr-8 pl-2 text-[13px] focus-ring outline-none touch:h-11 touch:pr-20",
            active
              ? "font-medium text-foreground"
              : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
          )}
        >
          {chat.pinned && (
            <Pin
              className="size-3 shrink-0 text-muted-foreground"
              aria-hidden
            />
          )}
          <AnimatePresence mode="popLayout" initial={false}>
            <motion.span
              key={chat.title ?? "untitled"}
              initial={
                freshTitles.has(chat.id) && !reduce
                  ? { opacity: 0, filter: "blur(4px)", y: 4 }
                  : false
              }
              animate={{ opacity: 1, filter: "blur(0px)", y: 0 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.35, ease: [0.23, 1, 0.32, 1] }}
              className={cn("truncate", !chat.title && "italic opacity-80")}
            >
              {label}
            </motion.span>
          </AnimatePresence>
          <RowActivity
            chat={chat}
            open={active}
            unread={unread.has(chat.id)}
            seenRun={seenRuns.get(chat.id) ?? null}
          />
        </Link>
      )}
      {!editing && (
        <div className="absolute inset-y-0 right-1 flex items-center">
          <Menu
            onOpenChange={(open) => !open && setConfirming(false)}
            // The title field saves when it loses focus: it takes the row
            // only once the menu has closed and returned focus.
            onOpenChangeComplete={(open) => {
              if (open || !renaming.current) return;
              renaming.current = false;
              setEditing(true);
            }}
          >
            <MenuTrigger
              aria-label={tr("Actions for {label}", { label })}
              // Touch has no hover: the actions stay visible there.
              className="grid size-6 place-items-center rounded text-muted-foreground opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 hover:bg-background hover:text-foreground focus-visible:opacity-100 data-open:opacity-100 touch:size-10 touch:opacity-100"
            >
              <MoreHorizontal className="size-3.5" />
            </MenuTrigger>
            <MenuContent align="end" width={180}>
              <MenuItem
                onSelect={() => {
                  renaming.current = true;
                }}
              >
                <PenLine className="size-3.5" />
                {tr("Rename")}
              </MenuItem>
              <MenuItem
                onSelect={() => {
                  setPinned(chat.id, !chat.pinned).catch(fail);
                }}
              >
                {chat.pinned ? (
                  <PinOff className="size-3.5" />
                ) : (
                  <Pin className="size-3.5" />
                )}
                {chat.pinned ? tr("Unpin") : tr("Pin")}
              </MenuItem>
              <MenuSeparator className="mx-0" />
              <MenuItem
                destructive
                onSelect={(event) => {
                  if (confirming) return void remove(chat.id).catch(fail);
                  event.preventDefault();
                  setConfirming(true);
                }}
              >
                <Trash2 className="size-3.5" />
                {confirming ? tr("Click again to delete") : tr("Delete")}
              </MenuItem>
            </MenuContent>
          </Menu>
        </div>
      )}
    </motion.li>
  );
}

function RowActivity({
  chat,
  open,
  unread,
  seenRun,
}: {
  chat: ChatSummary;
  open: boolean;
  unread: boolean;
  seenRun: { id: string; status: string } | null;
}) {
  const activity = sidebarActivity({ chat, open, unread, seenRun });
  // The list marks what needs the person (working, waiting, failed, unread);
  // a finished, already-seen answer is the normal state and needs no mark.
  return activity && activity !== "completed" ? (
    <ActivityIndicator activity={activity} />
  ) : null;
}

const activityLabel: Record<SidebarActivity, Message> = {
  working: msg("Working"),
  waiting: msg("Waiting for your input"),
  failed: msg("Stopped with an error"),
  completed: msg("Completed"),
  canceled: msg("Canceled"),
  unread: msg("Unread response"),
};

// Sits where the row's actions appear, and gives way to them on hover.
function ActivityIndicator({ activity }: { activity: SidebarActivity }) {
  return (
    <span
      role="status"
      className="pointer-events-none absolute inset-y-0 right-1 grid w-6 place-items-center transition-opacity group-focus-within:opacity-0 group-hover:opacity-0 group-has-[[data-slot=menu-trigger][data-open]]:opacity-0 touch:right-11 touch:opacity-100"
    >
      <span className="sr-only">{tr(activityLabel[activity])}</span>
      {activity === "working" ? (
        <span
          aria-hidden
          className="size-3 animate-spin rounded-full border-[1.5px] border-primary/25 border-t-primary [animation-duration:0.9s] motion-reduce:animate-none"
        />
      ) : (
        <span
          aria-hidden
          className={cn(
            "size-2 rounded-full",
            activity === "waiting"
              ? "bg-warning shadow-[0_0_0_3px_color-mix(in_oklch,var(--warning)_22%,transparent)]"
              : activity === "canceled"
                ? "bg-muted-foreground/50"
                : activity === "failed"
                  ? "bg-destructive"
                  : "bg-primary",
          )}
        />
      )}
    </span>
  );
}
