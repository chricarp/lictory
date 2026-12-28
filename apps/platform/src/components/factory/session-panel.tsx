import { ParentTask, StartedTasks, TaskWait, TaskList } from "./session-tasks";
import { RemainingTasks, StopTasks } from "./stop-tasks";
import { CrewRail } from "./crew-rail";
import { memberActions, memberKey, shownName } from "./crew";
import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  ChevronRight,
  GitBranch,
  GitPullRequest,
  Hand,
  History,
  SendHorizontal,
  Server,
  SquareTerminal,
} from "lucide-react";
import {
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
} from "@ui-sdk/react/collapsible";
import { callCapability } from "@lictory/core/capabilities/client";
import type { Spend } from "@lictory/core/gateway/usage";
import { agentSession } from "@lictory/core/contracts/state-machines";
import {
  sessionTitle,
  toolIn,
  waitsForRunner,
  type AgentEntity,
  type SessionEntity,
  type SessionMemberEntity as Member,
} from "@lictory/core/factory/entities";
import { splitFiles } from "@lictory/machine-protocol/files";
import { paths } from "@lictory/core/lib/paths";
import { cn } from "@lictory/core/lib/utils";
import { absoluteTime, relativeTime } from "@lictory/core/lib/work-items";
import { Button } from "@lictory/ui/button";
import { toast } from "@lictory/ui/toast";
import { Link } from "@lictory/platform/lib/navigation";
import { sessionWait } from "@lictory/platform/lib/session-state";
import { useSettingsQuery } from "@lictory/platform/components/settings/factory-fields";
import { Place } from "@lictory/platform/components/workspace/place";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import {
  ApprovalRequest,
  canDecide,
  useMaySteer,
} from "@lictory/platform/components/shell/approval-request";
import { SessionStateChip } from "@lictory/platform/components/shell/session-chip";
import {
  AgentActor,
  AgentAvatar,
} from "@lictory/platform/components/identity/actor";
import { useAgentFiles } from "@lictory/platform/components/factory/agent-files";
import { useModelLabel } from "@lictory/platform/components/factory/agent-model";
import { useAgentSetup } from "@lictory/platform/components/factory/agent-setup";
import {
  canSend,
  ChatField,
  useDraftText,
} from "@lictory/platform/components/factory/chat-field";
import { useAnnounceSession } from "@lictory/platform/components/factory/announce";
import { factoryPaths } from "@lictory/platform/components/factory/paths";
import { engineLabel } from "@lictory/platform/components/factory/labels";
import { WORKS_IN_LICTORY } from "@lictory/platform/components/factory/agent-workplace";
import type { MarkdownEditorHandle } from "@lictory/platform/components/editor/markdown-editor";
import { canWrite } from "@lictory/platform/data/connection";
import type { Conversation } from "@lictory/platform/components/factory/conversation";
import {
  MiddleTruncate,
  SessionStarter,
  useItemKey,
  useSessionDuration,
  useSessionStateOf,
} from "@lictory/platform/components/factory/parts";
import {
  formatDuration,
  formatUsage,
  sessionDuration,
} from "@lictory/platform/components/factory/overview-blocks";
import {
  useFactory,
  useSessionEvents,
  useMembers,
  useAgentTasks,
} from "@lictory/platform/components/factory/store";
import {
  PersonWords,
  TranscriptRow,
  transcriptItems,
} from "@lictory/platform/components/factory/transcript";
import {
  StartSessionDialog,
  startableAgents,
} from "@lictory/platform/components/factory/start-session";
import { errorText, tr, trServer } from "@lictory/core/i18n/text";
import { rich } from "@lictory/core/i18n/rich";

// A conversation with an agent, read like a coding agent's transcript: one
// line says who and where, the event log of its sessions fills in live,
// a banner holds what the agent asks while it waits on a person, and the
// composer steers it, or asks for more once it finished. The item's
// Activity and the page of a session without an item are both this panel.

// Events are synchronized in windows; "Show earlier" widens the window.
const WINDOW = 200;
const MAX_WINDOW = 2000;
// Earlier sessions beyond these stay folded, unread and unloaded.
const OPEN_SESSIONS = 3;

// What this person may do with a session now.
export function useSessionControls(session: SessionEntity) {
  const { organization, userId, isAdmin } = useWorkspace();
  const { agentById } = useFactory();
  const agent = agentById.get(session.agentId);
  const steer = useMaySteer()(session, agent);
  const own = canDecide(session, agent, userId);
  const allows = (step: Parameters<typeof agentSession.allows>[1]) =>
    agentSession.allows(session.status, step);
  const act = async (name: string, failed: string, keepTasks = false) => {
    try {
      await callCapability(name, {
        organizationId: organization.id,
        sessionId: session.id,
        ...(keepTasks && { keepTasks: true }),
      });
    } catch (error) {
      toast({
        type: "error",
        title: failed,
        description: errorText(error, tr("The request failed. Try again.")),
      });
    }
  };
  const canStart = !!agent && startableAgents([agent], userId).length > 0;
  // Dispatched under a claim: it is retried from the queue, and canceling
  // releases the claim.
  const underClaim = Boolean(session.startedByPolicy?.claimId);
  return {
    agent,
    steer,
    own,
    underClaim,
    canStart,
    interrupt:
      steer && allows("interrupt")
        ? () => act("interruptAgentSession", tr("Interrupting failed"))
        : undefined,
    cancel:
      (own || isAdmin) && allows("cancel")
        ? (keepTasks: boolean) =>
            act("cancelAgentSession", tr("Canceling failed"), keepTasks)
        : undefined,
    publish:
      own && session.mayPublish && allows("publish")
        ? () => act("publishAgentSession", tr("Publishing failed"))
        : undefined,
    retry:
      own && allows("retry") && !underClaim
        ? () => act("retryAgentSession", tr("Retrying failed"))
        : undefined,
    retryInQueue: own && allows("retry") && underClaim,
    canContinue: canStart && allows("continue") && !session.continuedById,
    canMessage: steer && allows("sendMessage"),
  };
}

// Canceling ends the run (interrupting only pauses it): asked once, so the
// destructive one is never picked in a hurry.
export function ConfirmCancel({
  session,
  onClose,
}: {
  session: SessionEntity;
  onClose: () => void;
}) {
  const { cancel, underClaim, agent } = useSessionControls(session);
  const [stopTasks, setStopTasks] = useState(true);
  const open = session.openTaskCount ?? 0;
  if (!cancel) return null;
  return (
    <div
      role="alert"
      className="flex shrink-0 flex-wrap items-center gap-2 border-b bg-destructive/5 px-4 py-2.5 text-[13px] sm:px-6"
    >
      <span className="mr-auto">
        {open > 0
          ? tr(
              { one: "Stop {agent}?", other: "Stop {agent} and its crew?" },
              {
                agent: agent?.name ?? tr("the lead"),
                count: session.agentCount,
              },
            )
          : session.agentCount > 1
            ? tr("Stop the entire crew? This ends the task for every agent.")
            : underClaim
              ? tr("Stop {agent}? It ends now and lets the item go.", {
                  agent: agent?.name ?? tr("the agent"),
                })
              : tr("Stop {agent}? It ends now. Retry starts it over.", {
                  agent: agent?.name ?? tr("the agent"),
                })}
      </span>
      {open > 0 && (
        <StopTasks open={open} stopTasks={stopTasks} onChange={setStopTasks} />
      )}
      <Button variant="ghost" onClick={onClose}>
        {tr("Keep it running")}
      </Button>
      <Button
        variant="danger"
        onClick={() => {
          onClose();
          void cancel(open > 0 && !stopTasks);
        }}
      >
        {tr("Stop")}
      </Button>
    </div>
  );
}

export function SessionPanel({
  conversation,
  focus,
  embedded = false,
  verdicts,
  over,
  actions,
}: {
  conversation: Conversation;
  // The session to open at: an earlier one or a review.
  focus?: string | null;
  // On its item's page, which already names the item, its change and state.
  embedded?: boolean;
  // What each review decided, by session.
  verdicts?: ReadonlyMap<string, "approve" | "request_changes">;
  // Why nothing more can be asked of it ("The change is merged.").
  over?: string;
  // Small controls at the end of the line about who and where.
  actions?: ReactNode;
}) {
  const { sessions, latest, reviews } = conversation;
  const { agentById, runnerById, sessions: recent } = useFactory();
  const stateOf = useSessionStateOf();
  const agent = agentById.get(latest.agentId);
  const controls = useSessionControls(latest);
  const [startingAgain, setStartingAgain] = useState(false);
  const [archive, setArchive] = useState<string>();
  const showing = sessions.find((s) => s.id === archive) ?? latest;
  const earlier = showing !== latest;
  const tasks = useAgentTasks(showing, recent);
  const { members, complete } = useMembers(
    showing.id,
    showing.agentCount > 1 || showing.generation > 1,
  );
  const [picked, pick] = useState<string>();
  const lead = members.find(
    (m) => m.kind === "lead" && m.generation === showing.generation,
  );
  const multi =
    showing.agentCount > 1 || members.some((m) => m.kind !== "lead");
  const selected = multi
    ? (members.find((m) => memberKey(m) === picked) ??
      lead ??
      members.find((m) => m.generation === showing.generation) ??
      members[0])
    : undefined;
  const choose = useCallback((m: Member) => pick(memberKey(m)), []);
  function showSession(id?: string) {
    pick(undefined);
    setArchive(id);
  }
  const history = selected && selected !== lead;
  const loading = multi && !selected && !complete;
  const focused = sessions.findIndex((s) => s.id === focus);
  const [unfolded, setUnfolded] = useState(false);
  const hidden =
    unfolded || (focused >= 0 && focused < sessions.length - OPEN_SESSIONS)
      ? 0
      : Math.max(0, sessions.length - OPEN_SESSIONS);
  const parts = useMemo(
    () =>
      [
        ...sessions
          .slice(hidden)
          .map((session) => ({ session, review: false })),
        ...reviews.map((session) => ({ session, review: true })),
      ].sort((a, b) => a.session.createdAt.localeCompare(b.session.createdAt)),
    [sessions, reviews, hidden],
  );
  // Its requests and its outcome are announced while the panel is open.
  useAnnounceSession(
    latest,
    agent?.name ?? tr("The agent"),
    sessionTitle(latest.title),
    latest.error,
  );
  const { scroller, content, onScroll } = useFollowEnd();
  const waiting = [...sessions, ...reviews].filter(
    (s) => s.approvals.length > 0,
  );
  const state = stateOf(latest, agent);
  const taskWait = latest.status === "waiting" && !!latest.waitingForTasks;
  const silent =
    latest.status === "waiting" && !taskWait && !latest.approvals.length;

  return (
    <div className="@container/session flex h-full min-h-0 flex-col">
      {showing.startedBySessionId && (
        <ParentTask id={showing.startedBySessionId} task={showing} />
      )}
      <SessionMeta
        session={latest}
        sessions={sessions}
        embedded={embedded}
        actions={actions}
      />
      {showing.openTaskCount > 0 && (
        <RemainingTasks key={showing.id} session={showing} />
      )}
      {earlier && (
        <div className="flex items-center justify-between gap-2 border-b bg-muted/40 px-4 py-1 text-xs">
          <span>
            {tr("Earlier session · {time}", {
              time: relativeTime(showing.createdAt),
            })}
          </span>
          <Button size="sm" variant="secondary" onClick={() => showSession()}>
            {tr("Back to current session")}
          </Button>
        </div>
      )}
      <div className="flex min-h-0 flex-1 flex-col @min-[680px]/session:flex-row">
        {(!!selected || showing.taskCount > 0) && (
          <CrewRail
            taskRows={<TaskList tasks={tasks} lead={showing} />}
            workingTasks={
              tasks.filter(
                (task) =>
                  task.status === "running" || task.status === "assigned",
              ).length
            }
            session={showing}
            members={members}
            selected={selected}
            onSelect={choose}
            steer={!earlier && controls.steer}
          />
        )}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <div
            key={showing.id + (selected ? memberKey(selected) : "")}
            ref={scroller}
            onScroll={onScroll}
            className="min-h-0 flex-1 overflow-y-auto"
          >
            <div
              ref={content}
              className="mx-auto max-w-3xl space-y-4 px-4 py-6 sm:px-6"
            >
              {!earlier && !history && hidden > 0 && (
                <button
                  type="button"
                  onClick={() => setUnfolded(true)}
                  className="flex h-8 w-full items-center gap-2 rounded-md text-left text-xs text-muted-foreground focus-ring outline-none hover:bg-muted/60"
                >
                  <span className="grid w-6 place-items-center">
                    <History aria-hidden className="size-3.5" />
                  </span>
                  {tr(
                    {
                      one: "Show {count} earlier session",
                      other: "Show {count} earlier sessions",
                    },
                    { count: hidden },
                  )}
                </button>
              )}
              {loading ? (
                <p className="text-xs text-muted-foreground">
                  {tr("Opening the crew…")}
                </p>
              ) : (
                parts
                  .filter(
                    (p) => (!earlier && !history) || p.session === showing,
                  )
                  .map(({ session, review }, index) =>
                    review ? (
                      <ReviewSession
                        key={session.id}
                        session={session}
                        open={session.id === focus}
                        verdict={verdicts?.get(session.id)}
                      />
                    ) : (
                      <div key={session.id}>
                        {index > 0 && session.parentSessionId && (
                          <Continued at={session.createdAt} />
                        )}
                        {session !== showing &&
                        (session.agentCount > 1 || session.taskCount > 0) ? (
                          <div className="space-y-2 rounded-xl border p-3 text-[13px]">
                            <p className="line-clamp-2 [overflow-wrap:anywhere]">
                              {splitFiles(session.prompt).text}
                            </p>
                            {session.resultSummary && (
                              <p className="line-clamp-3 [overflow-wrap:anywhere] text-muted-foreground">
                                {session.resultSummary}
                              </p>
                            )}
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={() => showSession(session.id)}
                            >
                              {session.agentCount > 1
                                ? tr("View earlier crew · {total} agents", {
                                    total: session.agentCount,
                                  })
                                : tr("View earlier tasks · {total}", {
                                    total: session.taskCount,
                                  })}
                            </Button>
                          </div>
                        ) : (
                          <SessionTranscript
                            session={session}
                            tasks={
                              session === showing && !history
                                ? tasks
                                : undefined
                            }
                            member={session === showing ? selected : undefined}
                            members={session === showing ? members : undefined}
                            onSelect={choose}
                            label={
                              session === latest
                                ? tr("Session transcript")
                                : tr("Earlier session transcript")
                            }
                          />
                        )}
                      </div>
                    ),
                  )
              )}
            </div>
          </div>
          {!earlier && (
            <>
              <SessionNotice session={latest} publish={controls.publish} />
              {/* Waiting for a message: the composer says so to the person who
          can answer; the others, who have no composer, get the line. */}
              {silent && !controls.steer && (
                <p
                  data-waiting-for-message
                  className="flex shrink-0 items-center justify-center gap-1.5 border-t bg-warning/5 px-4 py-2 text-xs font-medium text-[color-mix(in_oklab,var(--warning)_70%,var(--foreground))] sm:px-6 dark:bg-transparent"
                >
                  <Hand className="size-3.5 shrink-0" aria-hidden />
                  {tr("{state}: {agent} waits for the next message.", {
                    state: state.label,
                    agent: agent?.name ?? tr("the agent"),
                  })}
                </p>
              )}
              {waiting.map((session) => {
                const asking =
                  session === latest &&
                  selected &&
                  selected.kind !== "lead" &&
                  members.find(
                    (m) =>
                      m.generation === session.generation &&
                      session.approvals.some((a) => a.detail.memberId === m.id),
                  );
                if (
                  asking &&
                  asking.id !== selected?.id &&
                  session.approvals.length === 1
                )
                  return (
                    <div
                      key={session.id}
                      className="flex items-center justify-between gap-2 border-t bg-warning/5 px-4 py-2 text-xs"
                    >
                      <span className="min-w-0 truncate">
                        {rich("{agent} needs an answer", {
                          agent: <strong>{shownName(asking)}</strong>,
                        })}
                      </span>
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => choose(asking)}
                      >
                        {tr("View request")}
                      </Button>
                    </div>
                  );
                return (
                  <Asks
                    key={session.id}
                    session={session}
                    runner={
                      session.runnerId
                        ? runnerById.get(session.runnerId)
                        : undefined
                    }
                    stateLabel={
                      stateOf(session, agentById.get(session.agentId)).label
                    }
                  />
                );
              })}
              {!loading &&
                !taskWait &&
                !(latest.parked && latest.approvals.length > 0) &&
                !latest.approvals.some(
                  (a) => selected && a.detail.memberId === selected.id,
                ) && (
                  <Footer
                    session={latest}
                    controls={controls}
                    member={selected}
                    parent={members.find(
                      (m) =>
                        m.generation === selected?.generation &&
                        m.id === selected?.parentId,
                    )}
                    onSelect={choose}
                    over={over}
                    onChangeTask={() => setStartingAgain(true)}
                  />
                )}
            </>
          )}
        </div>
      </div>
      {startingAgain && (
        <StartSessionDialog
          onClose={() => setStartingAgain(false)}
          agentId={latest.agentId}
          workItemId={latest.workItemId ?? undefined}
          again={latest}
        />
      )}
    </div>
  );
}

// Keeps the end in view while the reader is at the end, as a chat does.
function useFollowEnd() {
  const scroller = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  const seen = useRef({ top: 0, content: 0, height: 0 });
  const content = useCallback((node: HTMLDivElement | null) => {
    if (!node) return;
    pinned.current = true;
    const observer = new ResizeObserver(() => {
      const box = scroller.current;
      if (box && pinned.current) box.scrollTop = box.scrollHeight;
    });
    observer.observe(node);
    if (node.parentElement) observer.observe(node.parentElement);
    return () => observer.disconnect();
  }, []);
  const onScroll = () => {
    const box = scroller.current;
    if (!box) return;
    const before = seen.current;
    const now = {
      top: box.scrollTop,
      content: box.scrollHeight,
      height: box.clientHeight,
    };
    seen.current = now;
    if (now.content - now.top - now.height < 80) pinned.current = true;
    // Text that arrives or a composer that opens also moves the end away;
    // only going up in an unchanged page is a person reading.
    else if (
      now.top < before.top &&
      now.content === before.content &&
      now.height === before.height
    )
      pinned.current = false;
  };
  return { scroller, content, onScroll };
}

function SessionNotice({
  session,
  publish,
}: {
  session: SessionEntity;
  publish?: () => Promise<void>;
}) {
  const { organization } = useWorkspace();
  const { agentById, runners } = useFactory();
  const [pending, setPending] = useState(false);
  const wait = sessionWait(
    session,
    waitsForRunner(session, agentById.get(session.agentId), runners),
  );
  const kept = session.mayPublish;
  if (!kept && !wait) return null;
  const until = session.waitingFor?.until;
  const href = factoryPaths.resolveWait(organization.slug, wait?.settings);
  return (
    <div
      role="status"
      className="max-h-[35%] shrink-0 overflow-y-auto border-t bg-warning/5 py-3 dark:bg-transparent"
    >
      <div className="mx-auto flex max-w-3xl flex-wrap items-center gap-2 px-4 text-[13px] leading-5 sm:px-6">
        <div className="min-w-0 flex-1 basis-64 [overflow-wrap:anywhere]">
          <p className="font-medium">
            {kept ? tr("The code host didn’t take the changes.") : wait?.label}
          </p>
          <p className="text-muted-foreground">
            {kept
              ? tr(
                  "Lictory saved the work. Publishing again won’t run the agent.",
                )
              : wait?.text}{" "}
            {until && (
              <span>
                {rich("Tries again {time}.", {
                  time: <time dateTime={until}>{absoluteTime(until)}</time>,
                })}
              </span>
            )}
          </p>
        </div>
        {publish ? (
          <Button
            disabled={pending}
            onClick={async () => {
              setPending(true);
              try {
                await publish();
              } finally {
                setPending(false);
              }
            }}
          >
            {tr("Publish again")}
          </Button>
        ) : (
          wait?.action && (
            <Button size="sm" variant="secondary" render={<Link href={href} />}>
              {wait.action}
            </Button>
          )
        )}
      </div>
    </div>
  );
}

// What the person can say to the agent, or why nothing can be said now.
function Footer({
  member,
  parent,
  onSelect,
  session,
  controls,
  over,
  onChangeTask,
}: {
  session: SessionEntity;
  controls: ReturnType<typeof useSessionControls>;
  member?: Member;
  parent?: Member;
  onSelect: (m: Member) => void;
  over?: string;
  onChangeTask: () => void;
}) {
  const name = member
    ? shownName(member)
    : (controls.agent?.name ?? tr("the agent"));
  const { retry } = controls;
  const recipient = member
    ? memberActions(member, session.generation, controls.steer).recipient
    : undefined;
  const canMessage = controls.canMessage && recipient !== null;
  const canContinue =
    controls.canContinue &&
    (!member ||
      (controls.steer &&
        member.kind === "lead" &&
        member.generation === session.generation));
  if (member?.kind === "subagent")
    return (
      <div className="flex shrink-0 flex-wrap items-center justify-center gap-1 border-t px-3 py-3 text-xs text-muted-foreground">
        {parent
          ? rich("Messages to {name} go through {parent}", {
              name,
              parent: (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => onSelect(parent)}
                >
                  {shownName(parent)}
                </Button>
              ),
            })
          : tr("Messages to {name} go through its parent agent.", { name })}
      </div>
    );
  if (member && member.generation !== session.generation)
    return (
      <p className="border-t py-3 text-center text-xs text-muted-foreground">
        {tr("You’re reading an earlier attempt.")}
      </p>
    );

  if (canMessage || (canContinue && !over))
    return (
      <SessionField
        key={member ? memberKey(member) : session.id}
        session={session}
        agent={controls.agent}
        member={member}
        recipient={recipient ?? undefined}
        name={name}
        continues={!canMessage}
      />
    );
  const line =
    session.status === "completed" && over
      ? over
      : retry
        ? tr("Retry runs the same task again.")
        : null;
  if (!line) return null;
  return (
    <div className="shrink-0 border-t bg-background py-3">
      <div className="mx-auto flex max-w-3xl flex-wrap items-center gap-2 px-4 text-[13px] text-muted-foreground sm:px-6">
        <span className="mr-auto">{line}</span>
        {retry && controls.canStart && (
          <Button variant="ghost" onClick={onChangeTask}>
            {tr("Change the task…")}
          </Button>
        )}
      </div>
    </div>
  );
}

const MAX_MESSAGE = 8000;

// The field at the end of a conversation: it steers the agent while it
// works, and gives it more to do once it finished, then also with another
// model.
function SessionField({
  session,
  agent,
  member,
  recipient,
  name,
  continues,
}: {
  session: SessionEntity;
  agent: AgentEntity | undefined;
  member?: Member;
  recipient?: string;
  name: string;
  continues: boolean;
}) {
  const { organization, connection } = useWorkspace();
  const draftKey = `${organization.id}:session:${session.id}${member ? `:${memberKey(member)}` : ""}`;
  const [text, setText, forget, restore] = useDraftText(draftKey);
  const files = useAgentFiles(draftKey);
  // An agent that works in Lictory has no machine to put files on.
  const sending = agent?.kind === "runner" ? files : undefined;
  const setup = useAgentSetup(agent, {
    ready: continues,
    again: {
      agentId: session.agentId,
      way: session.way ?? "solo",
      crew: session.crew ?? [],
      model: session.chosenModel,
    },
  });
  const words = text.trim();
  const ready =
    // Files alone are a message; more work needs saying what.
    (!!words || (!continues && !!sending?.files.length)) &&
    canSend(text, MAX_MESSAGE, sending) &&
    canWrite(connection);
  const editor = useRef<MarkdownEditorHandle>(null);
  const send = async () => {
    if (!ready) return;
    const sent = sending?.files ?? [];
    const input = {
      organizationId: organization.id,
      sessionId: session.id,
      text: words,
      ...(sending?.ids.length && { files: sending.ids }),
    };
    forget();
    if (sent.length) files.clear();
    requestAnimationFrame(() => editor.current?.focus());
    try {
      if (continues)
        await callCapability("continueAgentSession", {
          ...input,
          ...(setup.supports && { model: setup.model }),
          mutationId: crypto.randomUUID(),
        });
      else
        await callCapability("sendAgentSessionMessage", {
          ...input,
          ...(recipient && { memberId: recipient }),
        });
    } catch (error) {
      restore(words);
      if (sent.length) files.restore(sent);
      toast({
        type: "error",
        title: tr("The message was not sent"),
        description: errorText(error, tr("The request failed. Try again.")),
      });
    }
  };
  return (
    <div className="shrink-0 border-t bg-background py-3">
      <div className="mx-auto max-w-3xl px-4 sm:px-6">
        <Place projectId={session.projectId}>
          <ChatField
            ref={editor}
            value={text}
            onValueChange={setText}
            files={sending}
            onSubmit={() => void send()}
            label={
              member ? tr("Message {name}", { name }) : tr("Message the agent")
            }
            placeholder={
              continues
                ? tr("Ask {name} for more…", { name })
                : member
                  ? tr("Message {name}…", { name })
                  : session.status === "queued"
                    ? tr("Add instructions before it starts…")
                    : session.status === "waiting" && !session.approvals.length
                      ? tr("{name} is waiting for your next message…", { name })
                      : tr("Steer {name}…", { name })
            }
            maxLength={MAX_MESSAGE}
            autoFocus={
              !member &&
              session.status === "waiting" &&
              !session.approvals.length
            }
            minHeight="2.25rem"
            action={
              <Button
                type="button"
                size="icon"
                aria-label={tr("Send message")}
                disabled={!ready}
                onClick={() => void send()}
              >
                <SendHorizontal className="size-3.5" aria-hidden />
              </Button>
            }
          >
            {setup.modelPick}
          </ChatField>
        </Place>
        {setup.notice && (
          <p className="mt-2 px-1 text-xs text-muted-foreground">
            {setup.notice}
          </p>
        )}
      </div>
    </div>
  );
}

function Asks({
  session,
  runner,
  stateLabel,
}: {
  session: SessionEntity;
  runner: Parameters<typeof ApprovalRequest>[0]["runner"];
  stateLabel: string;
}) {
  const { agent, own } = useSessionControls(session);
  return (
    <section
      aria-label={own ? tr("Waiting on you") : stateLabel}
      // Urgency is a rule in the warning color along its top; a tint over
      // the whole band read as dirty olive on near-black.
      className="max-h-[55%] shrink-0 overflow-y-auto border-t-2 border-warning/60 bg-warning/5 py-3 max-sm:max-h-[70%] dark:bg-transparent"
    >
      <div className="mx-auto max-w-3xl space-y-2 px-4 sm:px-6">
        <p className="flex items-center gap-1.5 text-xs font-semibold text-[color-mix(in_oklab,var(--warning)_70%,var(--foreground))]">
          <Hand className="size-3.5" aria-hidden />
          {own ? tr("Waiting on you") : stateLabel}
        </p>
        {session.approvals.map((approval) => (
          <ApprovalRequest
            key={approval.id}
            session={session}
            approval={approval}
            agent={agent}
            runner={runner}
            linkSession={false}
            linkItem={false}
            place={false}
            pinned
          />
        ))}
      </div>
    </section>
  );
}

// Who and where, on one line. The branch gives way first, cut in the
// middle, so who started the session and when stay in view. On phones the
// facts wrap instead: who acts and who is accountable must never be the
// part scrolled out of sight.
function SessionMeta({
  session,
  sessions,
  embedded,
  actions,
}: {
  session: SessionEntity;
  // The conversation, oldest first.
  sessions: SessionEntity[];
  embedded: boolean;
  actions?: ReactNode;
}) {
  const { organization } = useWorkspace();
  const org = organization.slug;
  const { agentById, runnerById } = useFactory();
  const stateOf = useSessionStateOf();
  const itemKeyOf = useItemKey();
  const agent = agentById.get(session.agentId);
  const runner = session.runnerId
    ? runnerById.get(session.runnerId)
    : undefined;
  const state = stateOf(session, agent);
  const first = sessions[0]!;
  const running = useSessionDuration(session);
  const ran = state.active
    ? running
    : sessions.reduce((sum, s) => sum + (sessionDuration(s) ?? 0), 0) || null;
  const itemKey = embedded ? undefined : itemKeyOf(session.workItemId);
  const { members } = useMembers(session.id, agent?.kind === "runner");
  const model =
    session.chosenModel?.model ??
    members.findLast((m) => m.kind === "lead")?.model;
  const modelLabel = useModelLabel(!!model);
  const startTime = (
    <time dateTime={first.createdAt} title={absoluteTime(first.createdAt)}>
      {relativeTime(first.createdAt)}
    </time>
  );
  const attempt = { number: session.attempts, total: session.maxAttempts };
  return (
    <div className="flex shrink-0 items-center border-b">
      <div
        data-session-meta
        className="flex min-w-0 flex-1 items-center gap-x-3 px-4 text-xs whitespace-nowrap text-muted-foreground max-sm:flex-wrap max-sm:gap-y-1.5 max-sm:py-2 sm:h-10 sm:scroll-fade-x sm:[scrollbar-width:none] sm:overflow-x-auto sm:px-6 [&>*:not([data-shrink])]:shrink-0"
      >
        {!embedded && <SessionStateChip state={state} className="sm:hidden" />}
        <AgentActor agent={agent} ownerId={agent?.ownerId} size={20} />
        <span className="flex items-center gap-1">
          {!embedded ||
          Boolean(session.startedByPolicy ?? session.startedByResponsibility) ||
          session.requestedById !== agent?.ownerId
            ? rich("started by {person} {time}", {
                person: <SessionStarter session={first} />,
                time: startTime,
              })
            : rich("started {time}", { time: startTime })}
        </span>
        {ran !== null && (
          <span className="tabular-nums">
            {!state.active
              ? tr("ran {duration}", { duration: formatDuration(ran) })
              : session.status === "waiting" ||
                  session.status === "queued" ||
                  session.waitingFor
                ? tr("open for {duration}", { duration: formatDuration(ran) })
                : tr("running for {duration}", {
                    duration: formatDuration(ran),
                  })}
          </span>
        )}
        {!state.active && (
          <SessionSpend
            key={[session.id, session.status, session.openTaskCount].join()}
            sessions={sessions}
          />
        )}
        {itemKey && (
          <Link
            href={paths.itemByKey(org, itemKey)}
            className="rounded-sm font-mono text-foreground focus-ring outline-none hover:underline"
          >
            {itemKey}
          </Link>
        )}
        {!embedded && <PullRequestLink session={session} />}
        <span aria-hidden className="h-3.5 w-px bg-border max-sm:hidden" />
        {agent?.kind === "hosted" ? (
          <Meta>{tr(WORKS_IN_LICTORY)}</Meta>
        ) : (
          <>
            {runner && (
              <Meta icon={<Server />} label={tr("Machine")}>
                {runner.name}
              </Meta>
            )}
            {agent && (
              <Meta
                className={cn(
                  embedded && !session.chosenModel && "max-sm:hidden",
                )}
              >
                {model && `${modelLabel(model)} · `}
                {engineLabel({ harness: toolIn(session, agent) })}
              </Meta>
            )}
          </>
        )}
        {/* A branch exists only in a repository: a session that started in
            an empty workspace has none to show. */}
        {session.branch &&
          (session.repositoryId ??
            session.repositoryUrl ??
            !session.startedAt) && (
            <Meta
              icon={<GitBranch />}
              label={tr("Branch")}
              shrink
              className={cn(embedded && "max-sm:hidden")}
            >
              <MiddleTruncate text={session.branch} className="font-mono" />
            </Meta>
          )}
        {session.attempts > 1 &&
          (!session.reason ||
            session.reason === "recovery" ||
            session.reason === "retry") && (
            <span>
              {session.attempts <= session.maxAttempts
                ? tr("Attempt {number} of {total}", attempt)
                : tr("Attempt {number}", attempt)}
              {session.reason === "recovery" &&
                session.saved &&
                session.status === "running" &&
                ` · ${tr("Continuing from the last save")}`}
            </span>
          )}
      </div>
      {actions && (
        <div className="flex shrink-0 items-center gap-1 pr-3">{actions}</div>
      )}
    </div>
  );
}

function PullRequestLink({ session }: { session: SessionEntity }) {
  const { organization } = useWorkspace();
  const look =
    "flex items-center gap-1 rounded-sm font-medium text-foreground focus-ring outline-none hover:underline";
  const words = (
    <>
      <GitPullRequest className="size-3.5" aria-hidden /> {tr("Pull request")}
    </>
  );
  if (session.pullRequestId)
    return (
      <Link
        href={paths.codePullRequest(organization.slug, session.pullRequestId)}
        className={look}
      >
        {words}
      </Link>
    );
  return session.pullRequestUrl ? (
    <a
      href={session.pullRequestUrl}
      target="_blank"
      rel="noreferrer"
      className={look}
    >
      {words}
    </a>
  ) : null;
}

function Continued({ at }: { at: string }) {
  return (
    <p className="mb-3 flex items-center gap-3 text-xs text-muted-foreground">
      <span aria-hidden className="h-px flex-1 bg-border" />
      <span>
        {rich("Continued {time}", {
          time: (
            <time dateTime={at} title={absoluteTime(at)}>
              {relativeTime(at)}
            </time>
          ),
        })}
      </span>
      <span aria-hidden className="h-px flex-1 bg-border" />
    </p>
  );
}

// Another agent reading this one's change: one line, its transcript on
// request.
function ReviewSession({
  session,
  open,
  verdict,
}: {
  session: SessionEntity;
  open: boolean;
  verdict?: "approve" | "request_changes";
}) {
  const { agentById } = useFactory();
  const stateOf = useSessionStateOf();
  const agent = agentById.get(session.agentId);
  const name = agent?.name ?? tr("A reviewer");
  const state = stateOf(session, agent);
  const [shown, setShown] = useState(open);
  const line = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (open) line.current?.scrollIntoView({ block: "nearest" });
  }, [open]);
  return (
    <div ref={line} data-review-session>
      <Collapsible open={shown} onOpenChange={setShown}>
        <CollapsibleTrigger className="group flex min-h-10 w-full items-center gap-2 rounded-xl bg-card px-3 py-2 text-left text-[13px] shadow-(--shadow-border) focus-ring outline-none hover:bg-muted/60">
          {agent && <AgentAvatar agent={agent} size={20} />}
          <span className="min-w-0 flex-1 truncate">
            {rich(
              verdict === "approve"
                ? "{name} reviewed the changes and approved them"
                : verdict === "request_changes"
                  ? "{name} reviewed the changes and asked for more"
                  : state.active
                    ? "{name} is reviewing the changes"
                    : "{name} reviewed the changes",
              { name: <span className="font-medium">{name}</span> },
            )}
          </span>
          {!verdict && <SessionStateChip state={state} />}
          <time
            dateTime={session.createdAt}
            className="shrink-0 text-xs text-muted-foreground max-sm:hidden"
          >
            {relativeTime(session.createdAt)}
          </time>
          <ChevronRight
            aria-hidden
            className="size-3.5 shrink-0 text-muted-foreground transition-transform duration-150 group-data-open:rotate-90 motion-reduce:transition-none"
          />
        </CollapsibleTrigger>
        <CollapsiblePanel className="mt-3 mb-2 border-l-2 pl-3">
          {shown && (
            <SessionTranscript
              session={session}
              label={tr("Review transcript of {name}", { name })}
            />
          )}
        </CollapsiblePanel>
      </Collapsible>
    </div>
  );
}

const textsOf = (
  events: readonly { type: string; data: unknown }[],
  type: string,
  field: "message" | "text",
) =>
  new Set(
    events.flatMap((e) => {
      const text = (e.data as Partial<Record<string, unknown>> | null)?.[field];
      return e.type === type && typeof text === "string" ? [text.trim()] : [];
    }),
  );

// What an ended conversation and the tasks it started used, for those who may
// read it: administrators, who asked for it and the agent's owner. An owner
// may not read what other people's agents used on the tasks, so to them only
// the conversation counts. Nothing until read or when unknown.
function SessionSpend({ sessions }: { sessions: SessionEntity[] }) {
  const { userId, isAdmin } = useWorkspace();
  const first = sessions[0]!;
  // Spend is read for a year at most.
  const [from] = useState(() =>
    new Date(
      Math.max(Date.parse(first.createdAt), Date.now() - 365 * 86_400_000),
    )
      .toISOString()
      .slice(0, 10),
  );
  const { data } = useSettingsQuery<Spend>("getSpend", {
    sessionId: first.id,
    tasks: true,
    group: "session",
    from,
  });
  const whole = isAdmin || sessions.every((s) => s.requestedById === userId);
  const rows = data?.rows.filter(
    (row) => whole || sessions.some((s) => s.id === row.key),
  );
  if (!rows?.length) return null;
  const sum = (of: (row: Spend["rows"][number]) => number) =>
    rows.reduce((n, row) => n + of(row), 0);
  const tasks = whole
    ? sessions.reduce((n, s) => n + (s.taskCount ?? 0), 0)
    : 0;
  return (
    <span className="tabular-nums">
      {formatUsage({
        inputTokens: sum((r) => r.inputTokens),
        outputTokens: sum((r) => r.outputTokens),
        turns: 0,
        costUsd: rows.some((r) => r.unpriced || r.costUsd === null)
          ? undefined
          : sum((r) => r.costUsd ?? 0),
      })}
      {tasks > 0 &&
        ` ${tr({ one: "with {count} task", other: "with {count} tasks" }, { count: tasks })}`}
    </span>
  );
}

function SessionTranscript({
  tasks,
  member,
  members,
  onSelect,
  session,
  label,
}: {
  session: SessionEntity;
  label: string;
  tasks?: SessionEntity[];
  member?: Member;
  members?: readonly Member[];
  onSelect?: (m: Member) => void;
}) {
  const { memberName } = useWorkspace();
  const { agentById } = useFactory();
  const agent = agentById.get(session.agentId);
  const [limit, setLimit] = useState(WINDOW);
  const { events, complete } = useSessionEvents(session.id, limit, member?.id);
  const truncated =
    events.length >= limit && limit < MAX_WINDOW && events[0]?.sequence !== 1;
  // The outcome, without what the log already says.
  const summary = session.resultSummary?.trim();
  const error = session.error?.trim();
  const summed = !!summary && textsOf(events, "summary", "text").has(summary);
  const showsResult =
    (!member ||
      (member.kind === "lead" && member.generation === session.generation)) &&
    ["completed", "failed"].includes(session.status) &&
    ((Boolean(summary) && !summed) || Boolean(error)) &&
    !(error && textsOf(events, "error", "message").has(error));
  const outcome = showsResult ? error : undefined;
  const transcript = useMemo(
    () => transcriptItems(events, outcome),
    [events, outcome],
  );
  const started = tasks?.[0]?.createdAt;
  const startAt = started
    ? transcript.findIndex(
        (entry) =>
          (entry.kind === "tool" ? entry.call : entry.event).createdAt >=
          Date.parse(started),
      )
    : -1;
  const launch = tasks?.length ? (
    <li>
      <StartedTasks tasks={tasks} />
    </li>
  ) : null;
  return (
    <>
      {truncated && (
        <div className="mb-4 text-center">
          <Button
            size="sm"
            variant="ghost"
            onClick={() => setLimit((l) => Math.min(MAX_WINDOW, l + WINDOW))}
          >
            {tr("Show earlier events")}
          </Button>
        </div>
      )}
      {member && !truncated && (
        <div className="mb-4 ml-auto w-fit max-w-[90%] rounded-2xl rounded-tr-md bg-muted px-3.5 py-2 text-[13px] leading-5 [overflow-wrap:anywhere] whitespace-pre-wrap">
          {member.kind === "lead" ? (
            <PersonWords text={session.prompt} />
          ) : (
            member.task
          )}
        </div>
      )}
      {member && complete && !events.length && !tasks?.length && (
        <p className="text-center text-xs text-muted-foreground">
          {tr("{name} has no messages yet.", { name: shownName(member) })}
        </p>
      )}
      <ol aria-label={label} className="space-y-1">
        {transcript.map((entry, i) => (
          <Fragment
            key={
              entry.kind === "tool"
                ? "t" + entry.call.sequence
                : "e" + entry.event.sequence
            }
          >
            {i === startAt && launch}
            <li className="[contain-intrinsic-size:auto_2rem] [content-visibility:auto]">
              <TranscriptRow
                item={entry}
                member={member}
                members={members}
                onSelect={onSelect}
                session={session}
                agent={agent}
                memberName={memberName}
              />
            </li>
          </Fragment>
        ))}
        {startAt === -1 && launch}
        {tasks && session.status === "waiting" && session.waitingForTasks && (
          <li>
            <TaskWait session={session} />
          </li>
        )}
      </ol>
      {showsResult && (
        <Result
          summary={summed ? null : session.resultSummary}
          error={session.error}
        />
      )}
    </>
  );
}

function Meta({
  icon,
  label,
  shrink = false,
  className,
  children,
}: {
  icon?: ReactNode;
  // Names the icon for people who cannot see it.
  label?: string;
  // Gives way when the line is full (down to about eight characters).
  shrink?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <span
      data-shrink={shrink || undefined}
      className={cn(
        "flex min-w-0 items-center gap-1",
        shrink && "min-w-24",
        className,
      )}
    >
      {icon && (
        <span aria-hidden className="shrink-0 [&_svg]:size-3.5">
          {icon}
        </span>
      )}
      {label && <span className="sr-only">{label}:</span>}
      {children}
    </span>
  );
}

function Result({
  summary,
  error,
}: {
  summary: string | null;
  error: string | null;
}) {
  return (
    <div
      className={cn(
        "mt-4 rounded-xl px-4 py-3 text-[13px] shadow-(--shadow-border)",
        error ? "bg-destructive/6" : "bg-success/6",
      )}
    >
      <p className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
        <SquareTerminal className="size-3.5" aria-hidden />
        {error ? tr("It failed") : tr("The agent reports it is done")}
      </p>
      {summary && <p className="mt-1 whitespace-pre-wrap">{summary}</p>}
      {error && (
        <p className="mt-1 whitespace-pre-wrap text-destructive">
          {trServer(error)}
        </p>
      )}
    </div>
  );
}
