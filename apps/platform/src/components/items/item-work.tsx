import {
  LiveWorkspace,
  useWorkspaceAccess,
} from "@lictory/platform/components/factory/live-workspace";
import { Solutions } from "@lictory/platform/components/factory/solutions";
import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  Bot,
  CircleStop,
  FileDiff,
  Hand,
  LayoutList,
  SquareTerminal,
  MoreHorizontal,
  RotateCcw,
} from "lucide-react";
import { SessionResult } from "@lictory/platform/components/factory/session-result";
import { Tabs, TabsPanel } from "@ui-sdk/react/tabs";
import { paths } from "@lictory/core/lib/paths";
import { agentSession } from "@lictory/core/contracts/state-machines";
import { cn } from "@lictory/core/lib/utils";
import { identifier, relativeTime, typeOf } from "@lictory/core/lib/work-items";
import { type SessionEntity } from "@lictory/core/factory/entities";
import { Button } from "@lictory/ui/button";
import {
  DropdownSelect,
  DropdownSelectOption,
} from "@lictory/ui/dropdown-select";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@lictory/ui/menu";
import { EmptyState } from "@lictory/ui/primitives";
import { LoadingState } from "@lictory/ui/spinner";
import { StatusDot } from "@lictory/ui/status-chip";
import {
  Link,
  usePathname,
  useRouter,
  useSearchParams,
} from "@lictory/platform/lib/navigation";
import { useSpecDiscussions } from "@lictory/platform/components/review/spec-discussions";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import { AgentAvatar } from "@lictory/platform/components/identity/actor";
import { PullRequestTabs } from "@lictory/platform/components/review/pull-request-header";
import { useLiveClaims } from "@lictory/platform/components/claims/claims";
import { ReleaseDialog } from "@lictory/platform/components/claims/item-panels";
import { ItemCode } from "@lictory/platform/components/code/item-code";
import { PullRequestPanel } from "@lictory/platform/components/code/pull-request-panel";
import { useWorkItemChanges } from "@lictory/platform/components/code/work-item-changes";
import {
  conversationsOf,
  inConversation,
  type Conversation,
} from "@lictory/platform/components/factory/conversation";
import { engineLabel } from "@lictory/platform/components/factory/labels";
import { WORKS_IN_LICTORY } from "@lictory/platform/components/factory/agent-workplace";
import { useSessionStateOf } from "@lictory/platform/components/factory/parts";
import { factoryPaths } from "@lictory/platform/components/factory/paths";
import {
  ConfirmCancel,
  SessionPanel,
  useSessionControls,
} from "@lictory/platform/components/factory/session-panel";
import {
  StartSessionDialog,
  startableAgents,
} from "@lictory/platform/components/factory/start-session";
import {
  useFactory,
  useWorkItemSessions,
} from "@lictory/platform/components/factory/store";
import { InlineTitle } from "@lictory/platform/components/items/inline-title";
import {
  useItem,
  type ItemContextValue,
} from "@lictory/platform/components/items/item-context";
import {
  openingTab,
  type WorkState,
  type WorkTab,
} from "@lictory/platform/components/items/work-state";
import { workDotTone } from "@lictory/platform/components/items/work-line";
import { useWorkStateOf } from "@lictory/platform/components/items/work-states";
import { tr } from "@lictory/core/i18n/text";

// The one page of a piece of work, where agents work: a header that says
// where it stands and the one thing to do next, then Overview (what it is),
// Activity (the agent's conversation, in place) and Changes (what it
// changed, and the decision about it). Without the Factory there is only
// the overview, and no tabs.

const tabs: readonly WorkTab[] = [
  "overview",
  "activity",
  "changes",
  "workspace",
];

// Where questions about the work are discussed: on the item, or on the
// specification above it that it was agreed against.
function useQuestionPlace({
  item,
  type,
}: Pick<ItemContextValue, "item" | "type">) {
  const { items, delivery, projects, organization } = useWorkspace();
  if (type.hasSpecification || !organization.parts.work) return null;
  const seen = new Set([item.id]);
  let at = items.find((i) => i.id === item.parentId);
  while (at && !typeOf(delivery, at).hasSpecification && !seen.has(at.id)) {
    seen.add(at.id);
    at = items.find((i) => i.id === at!.parentId);
  }
  if (!at || seen.has(at.id)) return null;
  const { projectId, number } = at;
  const project = projects.find((p) => p.id === projectId);
  return project
    ? { projectKey: project.key, key: identifier(project, number) }
    : null;
}

// Everything the page knows about the agents and the code of an item.
export function useItemWork(
  {
    item,
    project,
    type,
    canChangeProperties,
    readOnly,
  }: Pick<
    ItemContextValue,
    "item" | "project" | "type" | "canChangeProperties" | "readOnly"
  >,
  enabled: boolean,
) {
  const { userId, directory } = useWorkspace();
  const { sessions, complete } = useWorkItemSessions(item.id, enabled);
  const {
    links,
    writes,
    changes,
    complete: known,
  } = useWorkItemChanges(item.id, enabled);
  const { agents } = useFactory();
  const claim = useLiveClaims().get(item.id);
  const questionPlace = useQuestionPlace({ item, type });
  const stateOf = useWorkStateOf(project.id);
  const conversations = useMemo(() => conversationsOf(sessions), [sessions]);
  const { state, conversation } = stateOf({
    item,
    type,
    canChange: canChangeProperties,
    readOnly,
    conversations,
    changes,
    writes,
    questionOn: questionPlace?.key ?? null,
  });
  return {
    enabled,
    state,
    conversations,
    conversation,
    changes,
    links,
    claim,
    questionPlace,
    startable: startableAgents(agents, userId, {
      directory,
      projectId: item.projectId,
    }),
    complete: complete && known,
  };
}
export type ItemWork = ReturnType<typeof useItemWork>;

// How long after its first answer a synced item may still be catching up.
const CATCH_UP_MS = 2000;

// Whether the reader has begun with the page: they did something, or what
// was shown first stood for a moment.
function useSettled(shown: boolean) {
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    if (!shown || settled) return;
    const settle = () => setSettled(true);
    const acts = ["pointerdown", "keydown", "wheel"] as const;
    const timer = setTimeout(settle, CATCH_UP_MS);
    for (const act of acts)
      window.addEventListener(act, settle, { capture: true, passive: true });
    return () => {
      clearTimeout(timer);
      for (const act of acts)
        window.removeEventListener(act, settle, { capture: true });
    };
  }, [shown, settled]);
  return settled;
}

// Which tab is open. The address names it; without one, the page opens
// where the work is, and stays there so nothing moves under the reader.
// Not at the first answer: a browser that was here before is first told that
// what it kept is complete, and only then what changed since.
export function useWorkTab(work: ItemWork, focusScreen: boolean) {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const session = params.get("session");
  const target = (
    work.conversations.find((c) => inConversation(c, session)) ??
    work.conversation
  )?.latest;
  const access = useWorkspaceAccess(work.enabled ? target : undefined);
  const asked = tabs.find((t) => t === params.get("tab"));
  // Only work on a machine has one.
  const live =
    access?.available === true || !!target?.runnerId || asked === "workspace";
  const [opened, setOpened] = useState<WorkTab | null>(
    focusScreen ? "overview" : null,
  );
  const settled = useSettled(opened !== null);
  const opening = focusScreen
    ? "overview"
    : openingTab(
        opened,
        { complete: work.complete, tab: work.state.tab },
        settled,
      );
  if (opening !== opened) setOpened(opening);
  // Without a connection nothing completes: show what is here.
  const [late, setLate] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setLate(true), 2500);
    return () => clearTimeout(timer);
  }, []);
  const tab: WorkTab | null =
    !work.enabled || focusScreen
      ? "overview"
      : (asked ?? opened ?? (late ? "overview" : null));
  const setTab = useCallback(
    (next: WorkTab, at?: { session?: string; change?: string }) => {
      const query = new URLSearchParams(params.toString());
      for (const key of ["session", "change"]) query.delete(key);
      query.set("tab", next);
      if (at?.session) query.set("session", at.session);
      if (at?.change) query.set("change", at.change);
      router.push(`${pathname}?${query.toString()}`, { scroll: false });
    },
    [params, pathname, router],
  );
  return {
    tab,
    setTab,
    session,
    target,
    access,
    live,
    change: params.get("change"),
  };
}
export type WorkTabs = ReturnType<typeof useWorkTab>;

// Header, tabs and panels around the item's overview.
// The panel one leaves goes at once: two of them would share the height for a
// moment.
const panel = "flex min-h-0 flex-1 flex-col data-ending-style:hidden";

export function ItemWorkPage({
  work,
  view,
  focusScreen,
  overview,
  about,
}: {
  work: ItemWork;
  view: WorkTabs;
  // A screen of its own (a proposed change, the version history).
  focusScreen: boolean;
  overview: ReactNode;
  // What was asked, beside the change that answers it.
  about: ReactNode;
}) {
  const { tab, setTab } = view;
  const [seed, setSeed] = useState<{ text: string } | null>(null);
  // A change someone reads keeps its place and drafts while they look at
  // another tab.
  const [seen, setSeen] = useState(false);
  if (tab === "changes" && !seen) setSeen(true);
  const openSession = useCallback(
    (session: SessionEntity) => setTab("activity", { session: session.id }),
    [setTab],
  );
  if (!work.enabled) return overview;
  return (
    <Tabs
      value={tab ?? "overview"}
      onValueChange={(next) =>
        next && setTab(next, { session: view.session ?? undefined })
      }
      activation="manual"
      className="flex min-h-0 flex-1 flex-col"
    >
      {!focusScreen && (
        <WorkHeader work={work} view={view} onSendBack={setSeed} />
      )}
      {tab === null && <LoadingState label={tr("Opening the work")} />}
      <TabsPanel
        value="overview"
        keepMounted
        className={cn(panel, tab === null && "hidden")}
      >
        {overview}
      </TabsPanel>
      <TabsPanel value="activity" className={panel}>
        <ActivityTab work={work} view={view} />
      </TabsPanel>
      {view.tab === "workspace" && (
        <TabsPanel value="workspace" className={panel}>
          {view.access && view.target ? (
            <LiveWorkspace
              key={view.target.id + ":" + view.target.generation}
              session={view.target}
              access={view.access}
            />
          ) : view.target ? (
            <LoadingState label={tr("Checking the workspace")} />
          ) : (
            <p className="p-5 text-[13px] text-muted-foreground">
              {tr("Start a session on a machine to open a workspace.")}
            </p>
          )}
        </TabsPanel>
      )}
      <TabsPanel value="changes" keepMounted={seen} className={panel}>
        <ChangesTab
          work={work}
          view={view}
          about={about}
          seed={seed}
          onSentBack={openSession}
        />
      </TabsPanel>
    </Tabs>
  );
}

function WorkHeader({
  work,
  view,
  onSendBack,
}: {
  work: ItemWork;
  view: WorkTabs;
  onSendBack: (seed: { text: string }) => void;
}) {
  const { state, conversation } = work;
  const session = conversation
    ? [...conversation.sessions, ...conversation.reviews].find(
        (s) => s.id === state.sessionId,
      )
    : undefined;
  const [stopping, setStopping] = useState(false);
  const open = work.changes.filter((c) => c.state === "open").length;
  const about = state.changeId ? "changes" : state.tab;
  return (
    <>
      <div
        data-work-header
        className="shrink-0 border-b px-4 pt-3 sm:px-5 lg:px-6"
      >
        <div className="flex flex-wrap items-start justify-between gap-x-8 gap-y-1">
          <div className="flex min-h-10 min-w-0 flex-[1_1_20rem] items-center *:min-w-0">
            <InlineTitle />
          </div>
          <div className="flex min-h-10 max-w-full min-w-0 items-center gap-3 max-sm:w-full">
            <p
              data-work-state={state.tone}
              className="min-w-0 flex-1 text-[13px] leading-5"
            >
              <span className="flex items-center gap-2 font-medium">
                <span
                  aria-hidden
                  className={cn("flex shrink-0", workDotTone[state.tone])}
                >
                  <StatusDot pulse={state.moving} />
                </span>
                <span className="min-w-0">{state.label}</span>
              </span>
              {/* The tab it is about says the rest itself. */}
              {state.detail && view.tab !== about && (
                <span
                  title={state.detail}
                  className="block max-w-80 truncate pl-3.5 text-xs text-muted-foreground"
                >
                  {state.detail}
                </span>
              )}
            </p>
            {session &&
              session.agentCount > 1 &&
              agentSession.allows(session.status, "cancel") &&
              state.action?.kind === "answer" && (
                <Button variant="secondary" onClick={() => setStopping(true)}>
                  {tr("Stop all")}
                </Button>
              )}
            <NextAction
              state={state}
              session={session}
              work={work}
              view={view}
              onStop={() => setStopping(true)}
              onSendBack={onSendBack}
            />
          </div>
        </div>
        <div
          className={cn(
            "mt-1 -mb-px [&_[role=tablist]]:shadow-none",
            view.live &&
              "max-sm:[&_[role=tab]]:px-1.5 max-sm:[&_[role=tab]_svg]:hidden",
          )}
        >
          <PullRequestTabs
            label={tr("Work")}
            tabs={[
              {
                value: "overview",
                label: tr("Overview"),
                icon: <LayoutList />,
              },
              { value: "activity", label: tr("Activity"), icon: <Bot /> },
              {
                value: "changes",
                label: tr("Changes"),
                icon: <FileDiff />,
                count: open,
              },
              ...(view.live
                ? [
                    {
                      value: "workspace",
                      label: tr("Workspace"),
                      icon: <SquareTerminal />,
                    },
                  ]
                : []),
            ]}
          />
        </div>
      </div>
      {stopping && session && (
        <ConfirmCancel session={session} onClose={() => setStopping(false)} />
      )}
    </>
  );
}

function NextAction({
  state,
  session,
  work: { questionPlace },
  view: { tab, setTab },
  onStop,
  onSendBack,
}: {
  state: WorkState;
  session: SessionEntity | undefined;
  work: ItemWork;
  view: WorkTabs;
  onStop: () => void;
  onSendBack: (seed: { text: string }) => void;
}) {
  const { item, project } = useItem();
  const { organization } = useWorkspace();
  const discussions = useSpecDiscussions();
  const [starting, setStarting] = useState(false);
  const { action } = state;
  if (!action) return null;
  switch (action.kind) {
    case "publish":
    case "answer":
    case "review":
    case "merge": {
      // Already where it is decided: the tab holds the action itself.
      const to =
        action.kind === "answer" || action.kind === "publish"
          ? "activity"
          : "changes";
      if (tab === to) return null;
      return (
        <Button
          onClick={() =>
            setTab(to, { session: state.sessionId, change: state.changeId })
          }
        >
          {action.label}
        </Button>
      );
    }
    case "discuss":
      if (questionPlace)
        return (
          <Button
            render={
              <Link
                href={paths.item(
                  organization.slug,
                  questionPlace.projectKey,
                  questionPlace.key,
                )}
              />
            }
          >
            {action.label}
          </Button>
        );
      if (tab === "overview" && discussions?.panelOpen) return null;
      return (
        <Button
          onClick={() => {
            discussions?.setPanelOpen(true);
            if (tab !== "overview") setTab("overview");
          }}
        >
          {action.label}
        </Button>
      );
    case "sendBack":
      return (
        <Button
          onClick={() => {
            onSendBack({ text: action.text });
            if (tab !== "changes")
              setTab("changes", { change: state.changeId });
          }}
        >
          {action.label}
        </Button>
      );
    case "wait":
    case "stop":
      if (action.kind === "wait") {
        if (tab !== "activity")
          return (
            <Button
              render={
                <Link
                  href={factoryPaths.resolveWait(
                    organization.slug,
                    action.settings,
                  )}
                />
              }
            >
              {action.label}
            </Button>
          );
        if (!action.canStop) return null;
      }
      return (
        <Button variant="secondary" onClick={onStop}>
          <CircleStop aria-hidden className="size-3.5" />
          {session && session.agentCount > 1 ? tr("Stop all") : tr("Stop")}
        </Button>
      );
    case "retry":
      return session && <Retry session={session} label={action.label} />;
    case "queue":
      return (
        <Button
          render={
            <Link href={paths.factoryQueue(organization.slug, project.key)} />
          }
        >
          {action.label}
        </Button>
      );
    case "start":
      return (
        <>
          <Button onClick={() => setStarting(true)}>{action.label}</Button>
          {starting && (
            <StartSessionDialog
              onClose={() => setStarting(false)}
              workItemId={item.id}
              agentId={session?.agentId}
              again={session ?? undefined}
            />
          )}
        </>
      );
  }
}

function Retry({ session, label }: { session: SessionEntity; label: string }) {
  const { retry } = useSessionControls(session);
  return (
    retry && (
      <Button onClick={() => void retry()}>
        <RotateCcw aria-hidden className="size-3.5" />
        {label}
      </Button>
    )
  );
}

function ActivityTab({ work, view }: { work: ItemWork; view: WorkTabs }) {
  const { conversations, changes } = work;
  const { agentById } = useFactory();
  const stateOf = useSessionStateOf();
  const { session: asked, setTab } = view;
  const conversation =
    conversations.find((c) => inConversation(c, asked)) ?? work.conversation;
  const verdicts = useMemo(
    () =>
      new Map(
        changes.flatMap((c) =>
          c.reviews.flatMap((r) =>
            r.agentSessionId ? [[r.agentSessionId, r.decision] as const] : [],
          ),
        ),
      ),
    [changes],
  );
  if (!conversation)
    return work.complete ? (
      <GiveToAgent work={work} />
    ) : (
      <LoadingState label={tr("Loading the activity")} />
    );
  const merged = changes.some(
    (c) =>
      c.state === "merged" &&
      (inConversation(conversation, c.agentSessionId) ||
        conversation.sessions.some((s) => s.pullRequestId === c.id)),
  );
  return (
    <>
      {conversations.length > 1 && (
        <Switcher label={tr("Conversation")}>
          <DropdownSelect
            aria-label={tr("Conversation")}
            value={conversation.id}
            onValueChange={(id) => setTab("activity", { session: id })}
            size="sm"
            className="max-w-full"
          >
            {conversations.map((c) => {
              const agent = agentById.get(c.latest.agentId);
              return (
                <DropdownSelectOption key={c.id} value={c.id}>
                  {`${agent?.name ?? tr("Agent")}, ${relativeTime(c.sessions[0]!.createdAt)}: ${stateOf(c.latest, agent).label.toLowerCase()}`}
                </DropdownSelectOption>
              );
            })}
          </DropdownSelect>
        </Switcher>
      )}
      <div className="min-h-0 flex-1">
        <SessionPanel
          key={conversation.id}
          conversation={conversation}
          focus={asked}
          embedded
          verdicts={verdicts}
          over={
            merged
              ? tr("Its change is merged. Start a new task for what is left.")
              : undefined
          }
          actions={<SessionActions work={work} conversation={conversation} />}
        />
      </div>
    </>
  );
}

// What is rarer than the header's one action.
function SessionActions({
  work,
  conversation,
}: {
  work: ItemWork;
  conversation: Conversation;
}) {
  const { item, canChangeProperties, readOnly } = useItem();
  const { userId, canManage } = useWorkspace();
  const { interrupt } = useSessionControls(conversation.latest);
  const [releasing, setReleasing] = useState(false);
  const { claim } = work;
  const canRelease =
    !!claim?.agentSessionId &&
    inConversation(conversation, claim.agentSessionId) &&
    !readOnly &&
    (claim.ownerId === userId ||
      canChangeProperties ||
      canManage(item.projectId));
  if (!interrupt && !canRelease) return null;
  return (
    <>
      <Menu>
        <MenuTrigger
          render={
            <Button
              variant="ghost"
              size="icon"
              aria-label={tr("Agent actions")}
            />
          }
        >
          <MoreHorizontal aria-hidden className="size-4" />
        </MenuTrigger>
        <MenuContent align="end" width={220}>
          {interrupt && (
            <MenuItem onSelect={() => void interrupt()}>
              <Hand aria-hidden className="size-3.5 text-muted-foreground" />
              {tr("Interrupt, and let me say something")}
            </MenuItem>
          )}
          {canRelease && (
            <MenuItem onSelect={() => setReleasing(true)}>
              <Bot aria-hidden className="size-3.5 text-muted-foreground" />
              {tr("Release claim…")}
            </MenuItem>
          )}
        </MenuContent>
      </Menu>
      {releasing && claim && (
        <ReleaseDialog
          claimId={claim.id}
          agent={claim.agentName}
          onClose={() => setReleasing(false)}
        />
      )}
    </>
  );
}

function Switcher({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex shrink-0 items-center gap-2 border-b px-4 py-1.5 text-xs text-muted-foreground sm:px-6">
      <span aria-hidden>{label}</span>
      {children}
    </div>
  );
}

function GiveToAgent({ work }: { work: ItemWork }) {
  const { item, readOnly } = useItem();
  const { organization, memberName } = useWorkspace();
  const { runners } = useFactory();
  const [agentId, setAgentId] = useState<string | null>(null);
  const { startable, state } = work;
  if (readOnly)
    return (
      <Centered>
        <EmptyState illustration="work" title={tr("No agent worked on this")} />
      </Centered>
    );
  return (
    <Centered>
      <EmptyState
        illustration="work"
        title={
          // Held from outside Lictory.
          state.moving && !state.changeId ? state.label : tr("Start agent")
        }
        action={
          !startable.length && (
            <Button
              variant="secondary"
              render={
                <Link
                  href={factoryPaths.newAgentFor(organization.slug, item.id)}
                />
              }
            >
              {tr("Add an agent")}
            </Button>
          )
        }
      >
        {startable.length
          ? tr(
              "It works on its own branch. What it does shows here, and what it changes under Changes.",
            )
          : tr("You have no agent to start yet.")}
      </EmptyState>
      {startable.length > 0 && (
        <ul
          aria-label={tr("Agents")}
          className="mx-auto -mt-8 w-full max-w-sm divide-y divide-border/70 rounded-xl bg-card shadow-(--shadow-border) sm:-mt-12"
        >
          {startable.map((agent) => (
            <li key={agent.id}>
              <button
                type="button"
                onClick={() => setAgentId(agent.id)}
                className="flex min-h-12 w-full items-center gap-3 px-3.5 py-2 text-left text-[13px] focus-ring-inset outline-none hover:bg-muted/60"
              >
                <AgentAvatar agent={agent} size={24} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">
                    {agent.name}
                  </span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {tr("via {name}", { name: memberName(agent.ownerId) })} ·{" "}
                    {agent.kind === "hosted"
                      ? tr(WORKS_IN_LICTORY)
                      : engineLabel(agent, runners)}
                  </span>
                </span>
                <span className="text-xs font-medium text-link">
                  {tr("Start…")}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {agentId && (
        <StartSessionDialog
          onClose={() => setAgentId(null)}
          agentId={agentId}
          workItemId={item.id}
        />
      )}
    </Centered>
  );
}

const Centered = ({ children }: { children: ReactNode }) => (
  <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-16">{children}</div>
);

function ChangesTab({
  work,
  view,
  about,
  seed,
  onSentBack,
}: {
  work: ItemWork;
  view: WorkTabs;
  about: ReactNode;
  seed: { text: string } | null;
  onSentBack: (session: SessionEntity) => void;
}) {
  const { item, project, canChangeProperties } = useItem();
  const { changes, state } = work;
  const code = (
    <ItemCode
      item={item}
      project={project}
      canChange={canChangeProperties}
      changes={false}
    />
  );
  const change =
    changes.find((c) => c.id === view.change) ??
    changes.find((c) => c.id === state.changeId) ??
    changes[0];
  const conversationOf = (id: string | null | undefined) =>
    work.conversations.find((c) => c.sessions.some((s) => s.id === id));
  // Several agents may have solved the task: people switch between them.
  const withSolutions = (own: ReactNode) => (
    <Solutions
      sessions={
        (
          conversationOf(change?.agentSessionId) ??
          conversationOf(view.target?.id)
        )?.sessions ?? []
      }
      merged={change?.state === "merged"}
      onOpen={(id) => view.setTab("activity", { session: id })}
    >
      {own}
    </Solutions>
  );
  const latest = view.target;
  const checkpoint =
    latest &&
    (!change ||
      latest.mayPublish === true ||
      (!latest.pullRequestId && latest.id !== change.agentSessionId)) ? (
      <SessionResult
        key={[
          latest.id,
          latest.generation,
          latest.status,
          latest.saved,
          latest.headSha,
        ].join(":")}
        sessionId={latest.id}
      />
    ) : null;
  if (!change)
    return work.complete ? (
      withSolutions(
        <Centered>
          {checkpoint ?? (
            <EmptyState illustration="proposal" title={tr("No changes yet")}>
              {tr(
                "An agent's work shows here once it opens a pull request. So does any pull request that names {key}.",
                { key: identifier(project, item.number) },
              )}
            </EmptyState>
          )}
          <div className="mx-auto max-w-sm">{code}</div>
        </Centered>,
      )
    ) : (
      <LoadingState label={tr("Loading the changes")} />
    );
  return (
    <>
      {changes.length > 1 && (
        <Switcher label={tr("Change")}>
          <DropdownSelect
            aria-label={tr("Change")}
            value={change.id}
            onValueChange={(id) => view.setTab("changes", { change: id })}
            size="sm"
            className="max-w-full"
          >
            {changes.map((c) => (
              <DropdownSelectOption key={c.id} value={c.id}>
                {`#${c.number} ${c.title}${c.state === "open" ? "" : `, ${c.state === "merged" ? tr("merged") : tr("closed")}`}`}
              </DropdownSelectOption>
            ))}
          </DropdownSelect>
        </Switcher>
      )}
      {withSolutions(
        <div className="min-h-0 flex-1">
          <PullRequestPanel
            key={change.id}
            pr={change}
            workItem={item}
            aside={about}
            footer={
              <>
                {checkpoint ??
                  (change.provider === "lictory" && change.agentSessionId && (
                    <SessionResult
                      key={change.headSha}
                      sessionId={change.agentSessionId}
                      attachmentsFor={change.headSha}
                    />
                  ))}
                {code}
              </>
            }
            seed={change.id === state.changeId ? seed : null}
            onSentBack={onSentBack}
          />
        </div>,
      )}
    </>
  );
}
