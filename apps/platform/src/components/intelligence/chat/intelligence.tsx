import {
  AnimatePresence,
  LayoutGroup,
  motion,
  useReducedMotion,
} from "motion/react";
import {
  Bot,
  CircleAlert,
  FileText,
  ListChecks,
  MessageSquareDashed,
  PanelLeft,
  Search,
  SquarePen,
  Zap,
} from "lucide-react";
import { IntelligenceMark } from "@lictory/ui/intelligence-mark";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "@lictory/ui/button";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import { cn } from "@lictory/core/lib/utils";
import { scrimClass } from "@lictory/ui/dialog";
import {
  ChatList,
  chatLabel,
} from "@lictory/platform/components/intelligence/chat/chat-list";
import type { LittoChat } from "@lictory/platform/components/intelligence/chat/chat-instance";
import {
  Composer,
  type ComposerHandle,
} from "@lictory/platform/components/intelligence/chat/composer";
import {
  ChatsProvider,
  useChats,
} from "@lictory/platform/components/intelligence/chat/provider";
import {
  Transcript,
  useThread,
} from "@lictory/platform/components/intelligence/chat/thread";
import {
  Suggestion,
  Suggestions,
} from "@lictory/platform/components/intelligence/chat/suggestions";
import { MessageScrollerProvider } from "@lictory/ui/ai/message-scroller";
import { popupContainer } from "@lictory/ui/popup";
import { PageHeader } from "@lictory/platform/components/shell/page-header";
import { Drawer, DrawerBackdrop, DrawerContent } from "@ui-sdk/react/drawer";
import { newChatKeys } from "@lictory/platform/lib/shortcuts";
import { tr } from "@lictory/core/i18n/text";

const ease = [0.23, 1, 0.32, 1] as const;

// Litto: conversation history beside the active conversation.
// Rendered by the route layout so the composer and an answer in progress keep
// their state while the URL moves from the new-chat page to the chat.
export function Intelligence() {
  return (
    <ChatsProvider>
      <IntelligenceShell />
    </ChatsProvider>
  );
}

function IntelligenceShell() {
  const { activeId, newChat, chats, loaded } = useChats();
  const [listOpen, setListOpen] = useState(false);
  const [listHidden, setListHidden] = useState(false);
  // No conversations yet: no empty list beside the first one.
  const none = loaded && chats.length === 0;

  // ⌘⇧O / Ctrl+Shift+O starts a new conversation.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (
        (e.metaKey || e.ctrlKey) &&
        e.shiftKey &&
        e.key.toLowerCase() === "o"
      ) {
        e.preventDefault();
        newChat();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [newChat]);

  return (
    <div className="flex h-full min-h-0">
      <AnimatePresence initial={false}>
        {!listHidden && !none && (
          <motion.aside
            key="list"
            initial={{ width: 0, opacity: 0 }}
            animate={{ width: 264, opacity: 1 }}
            exit={{ width: 0, opacity: 0 }}
            transition={{ duration: 0.25, ease }}
            className="hidden shrink-0 overflow-hidden border-r bg-sidebar/40 md:block"
          >
            <div className="h-full w-[264px]">
              <ChatList />
            </div>
          </motion.aside>
        )}
      </AnimatePresence>
      <Drawer
        open={listOpen}
        onOpenChange={setListOpen}
        side="left"
        container={popupContainer()}
      >
        <DrawerBackdrop className={cn("fixed inset-0 z-50", scrimClass)} />
        <DrawerContent
          aria-label={tr("Conversations")}
          className="h-full max-h-none w-[280px] max-w-[85vw] gap-0 border-0 border-r bg-background p-0 text-foreground shadow-xl"
        >
          <ChatList onNavigate={() => setListOpen(false)} />
        </DrawerContent>
      </Drawer>
      <section className="relative flex min-w-0 flex-1 flex-col">
        <LayoutGroup>
          {activeId ? (
            <Conversation
              key={activeId}
              id={activeId}
              toolbar={
                <ListToggles
                  hidden={listHidden}
                  onToggle={() => setListHidden((h) => !h)}
                  onOpenMobile={() => setListOpen(true)}
                />
              }
            />
          ) : (
            <NewConversation
              toolbar={
                !none && (
                  <ListToggles
                    hidden={listHidden}
                    onToggle={() => setListHidden((h) => !h)}
                    onOpenMobile={() => setListOpen(true)}
                  />
                )
              }
            />
          )}
        </LayoutGroup>
      </section>
    </div>
  );
}

function ListToggles({
  hidden,
  onToggle,
  onOpenMobile,
}: {
  hidden: boolean;
  onToggle: () => void;
  onOpenMobile: () => void;
}) {
  const cls =
    "grid size-7 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-ring outline-none touch:size-11";
  return (
    <>
      <button
        type="button"
        onClick={onOpenMobile}
        aria-label={tr("Show conversations")}
        className={cn(cls, "md:hidden")}
      >
        <PanelLeft className="size-4" />
      </button>
      <button
        type="button"
        onClick={onToggle}
        aria-label={
          hidden ? tr("Show conversations") : tr("Hide conversations")
        }
        title={hidden ? tr("Show conversations") : tr("Hide conversations")}
        className={cn(cls, "hidden md:grid")}
      >
        <PanelLeft className="size-4" />
      </button>
    </>
  );
}

// The page's header: the conversation's title (the page's h1), then the
// conversation list's toggle and "New conversation".
function Header({ title, toolbar }: { title: ReactNode; toolbar: ReactNode }) {
  const { newChat } = useChats();
  return (
    <PageHeader
      title={title}
      litto={false}
      actions={
        <>
          {toolbar}
          <Button
            variant="ghost"
            size="sm"
            onClick={newChat}
            title={tr("New conversation ({keys})", { keys: newChatKeys })}
          >
            <SquarePen className="size-3.5" /> {tr("New conversation")}
          </Button>
        </>
      }
    />
  );
}

function greeting(name: string) {
  const hour = new Date().getHours();
  const first = name.split(" ")[0];
  if (hour >= 5 && hour < 12)
    return first
      ? tr("Good morning, {name}", { name: first })
      : tr("Good morning");
  if (hour >= 12 && hour < 18)
    return first
      ? tr("Good afternoon, {name}", { name: first })
      : tr("Good afternoon");
  return first
    ? tr("Good evening, {name}", { name: first })
    : tr("Good evening");
}

function NewConversation({ toolbar }: { toolbar: ReactNode }) {
  const { start } = useChats();
  const { directory, userId, projects, delivery, organization, items } =
    useWorkspace();
  const reduce = useReducedMotion();
  const composer = useRef<ComposerHandle>(null);
  // The face looks down at the composer while the person writes.
  const [typing, setTyping] = useState(false);
  const pause = useRef<ReturnType<typeof setTimeout>>(undefined);
  const onInput = () => {
    setTyping(true);
    clearTimeout(pause.current);
    pause.current = setTimeout(() => setTyping(false), 1200);
  };
  useEffect(() => () => clearTimeout(pause.current), []);
  const me = directory.members.find((m) => m.id === userId);
  const project = projects[0];
  const team = [...delivery.teams.values()].find(
    (t) => !t.archivedAt && t.memberIds.includes(userId),
  );
  // Lead with real work: the specification that is blocked most.
  const blocked = [...items]
    .filter((i) => !i.archivedAt && i.blockingThreads > 0)
    .sort((a, b) => b.blockingThreads - a.blockingThreads)[0];
  const blockedKey = blocked
    ? `${projects.find((p) => p.id === blocked.projectId)?.key ?? ""}-${blocked.number}`
    : null;
  const suggestions = [
    ...(blockedKey
      ? [
          {
            icon: <CircleAlert className="size-4" />,
            title: tr("What's blocking {key}?", { key: blockedKey }),
            prompt: tr(
              "What is blocking {key} from being ready, and what should we do next?",
              { key: blockedKey },
            ),
            send: true,
          },
        ]
      : []),
    {
      icon: <FileText className="size-4" />,
      title: tr("Draft a proposal"),
      prompt: project
        ? tr("Draft a proposal in {project} for ", { project: project.key })
        : tr("Draft a proposal for "),
      send: false,
    },
    {
      icon: <ListChecks className="size-4" />,
      title: tr("What needs my review?"),
      prompt: tr("What is waiting for my review, and what is blocking it?"),
      send: true,
    },
    ...(organization.parts.factory
      ? [
          {
            icon: <Bot className="size-4" />,
            title: tr("What are agents working on?"),
            prompt: tr(
              "What are the agents working on, and which of them wait on a person?",
            ),
            send: true,
          },
        ]
      : []),
    {
      icon: <Search className="size-4" />,
      title: tr("Find gaps in a specification"),
      prompt: tr("Find missing acceptance criteria and failure behavior in "),
      send: false,
    },
    {
      icon: <Zap className="size-4" />,
      title: team
        ? tr("How is {team} doing?", { team: team.name })
        : tr("Sprint status"),
      prompt: team
        ? tr(
            "Summarize the active sprint for {team}: progress, risks and blocked items.",
            { team: team.name },
          )
        : tr("Summarize the active sprint: progress, risks and blocked items."),
      send: true,
    },
  ].slice(0, 4);
  const stagger = (i: number) =>
    reduce
      ? {}
      : {
          initial: { opacity: 0, y: 8, filter: "blur(4px)" },
          animate: { opacity: 1, y: 0, filter: "blur(0px)" },
          transition: { duration: 0.5, ease, delay: 0.05 + i * 0.06 },
        };

  return (
    <>
      <Header title={tr("Litto")} toolbar={toolbar} />
      <div className="relative flex min-h-0 flex-1 flex-col items-center justify-center overflow-y-auto px-4 pb-16">
        <div className="relative w-full max-w-2xl">
          <motion.div
            {...stagger(0)}
            className="mb-6 flex flex-col items-center text-center"
          >
            <span className="mb-4 grid size-11 place-items-center rounded-2xl border bg-card shadow-sm">
              <IntelligenceMark
                mood={typing ? "listening" : "idle"}
                gaze={typing ? { x: 0, y: 1 } : "pointer"}
                className="size-6 text-primary"
              />
            </span>
            <h2 className="text-2xl font-semibold tracking-tight">
              {greeting(me?.name ?? "")}
            </h2>
          </motion.div>
          <motion.div
            layoutId="intelligence-composer"
            transition={{ type: "spring", duration: 0.5, bounce: 0.1 }}
            // Bubble phase: a state update in the capture phase re-renders
            // the controlled composer before it stores the first keystroke.
            onInput={onInput}
          >
            <Composer
              ref={composer}
              autoFocus
              onSend={start}
              organizationId={organization.id}
              context={tr("Acts as you · you approve changes")}
            />
          </motion.div>
          <motion.div {...stagger(1)} className="mt-4">
            <Suggestions wrap className="justify-center">
              {suggestions.map((s) => (
                <Suggestion
                  key={s.title}
                  icon={s.icon}
                  title={s.send ? s.prompt : `${s.prompt}…`}
                  onClick={() =>
                    s.send ? start(s.prompt) : composer.current?.fill(s.prompt)
                  }
                >
                  {s.title}
                </Suggestion>
              ))}
            </Suggestions>
          </motion.div>
        </div>
      </div>
    </>
  );
}

function Conversation({ id, toolbar }: { id: string; toolbar: ReactNode }) {
  const { chatFor, loadError, chats, freshTitles } = useChats();
  const chat = chatFor(id);
  const summary = chats.find((c) => c.id === id);
  const reduce = useReducedMotion();
  const error = loadError(id);
  return (
    <>
      <Header
        toolbar={toolbar}
        title={
          <AnimatePresence mode="popLayout" initial={false}>
            <motion.span
              key={summary?.title ?? "untitled"}
              initial={
                freshTitles.has(id) && !reduce
                  ? { opacity: 0, y: 6, filter: "blur(4px)" }
                  : false
              }
              animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
              exit={{ opacity: 0, y: -6, filter: "blur(4px)" }}
              transition={{ duration: 0.35, ease }}
              className={cn(
                "block truncate",
                !summary?.title && "font-medium text-muted-foreground",
              )}
            >
              {summary ? chatLabel(summary) : tr("Conversation")}
            </motion.span>
          </AnimatePresence>
        }
      />
      {chat ? (
        <ChatThread chat={chat} />
      ) : error ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center">
          <MessageSquareDashed
            className="size-6 text-muted-foreground"
            aria-hidden
          />
          <p className="text-[13px] text-muted-foreground">{error}</p>
        </div>
      ) : (
        <div
          className="mx-auto w-full max-w-3xl flex-1 space-y-6 px-4 pt-8"
          aria-busy
        >
          <div className="ml-auto h-10 w-1/2 animate-pulse rounded-2xl bg-muted" />
          <div className="h-4 w-3/4 animate-pulse rounded bg-muted" />
          <div className="h-4 w-2/3 animate-pulse rounded bg-muted" />
        </div>
      )}
    </>
  );
}

function ChatThread({ chat }: { chat: LittoChat }) {
  const { organization } = useWorkspace();
  const thread = useThread(chat);
  const { sendMessage, stop, busy, pendingQuestion } = thread;
  const composer = useRef<ComposerHandle>(null);

  return (
    <MessageScrollerProvider
      autoScroll
      defaultScrollPosition="last-anchor"
      scrollPreviousItemPeek={56}
    >
      <div className="relative min-h-0 flex-1">
        <Transcript
          thread={thread}
          onPromptAnswered={() => composer.current?.focus()}
          onEdit={(text) => composer.current?.fill(text)}
          onFollowUp={(text) => composer.current?.append(text)}
        />
      </div>
      <div className="relative shrink-0 px-4 pb-3">
        <motion.div
          layoutId="intelligence-composer"
          transition={{ type: "spring", duration: 0.5, bounce: 0.1 }}
          className="mx-auto w-full max-w-3xl"
        >
          <Composer
            ref={composer}
            autoFocus
            busy={busy}
            disabled={pendingQuestion}
            placeholder={
              pendingQuestion
                ? tr("Answer above to continue")
                : tr("Reply to Litto…")
            }
            onSend={(text) => void sendMessage({ text })}
            onStop={() => {
              void stop().catch(() => undefined);
            }}
            onCancelWaiting={
              pendingQuestion && !busy
                ? () => void stop().catch(() => undefined)
                : undefined
            }
            organizationId={organization.id}
            context={tr("Acts as you · you approve changes")}
          />
          <p className="mt-2 text-center text-[11px] text-muted-foreground/80">
            {tr("Litto can be wrong; people decide.")}
          </p>
        </motion.div>
      </div>
    </MessageScrollerProvider>
  );
}
