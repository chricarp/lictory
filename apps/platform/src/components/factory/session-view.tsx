import {
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Textarea } from "@ui-sdk/react/textarea";
import { MissingState } from "@lictory/ui/status-page";
import {
  CircleStop,
  ExternalLink,
  GitBranch,
  GitPullRequest,
  Hand,
  MoreHorizontal,
  RotateCcw,
  Server,
  SquareTerminal,
  StepForward,
  TriangleAlert,
} from "lucide-react";
import { callCapability } from "@lictory/core/capabilities/client";
import { agentSession } from "@lictory/core/contracts/state-machines";
import {
  sessionTitle,
  type SessionEntity,
} from "@lictory/core/factory/entities";
import {
  notKeptMeaning,
  workNotKept,
} from "@lictory/platform/lib/session-state";
import { useAnnounceSession } from "@lictory/platform/components/factory/announce";
import { cn } from "@lictory/core/lib/utils";
import {
  absoluteTime,
  identifier,
  relativeTime,
} from "@lictory/core/lib/work-items";
import { paths } from "@lictory/core/lib/paths";
import { Button } from "@lictory/ui/button";
import { Dialog } from "@lictory/ui/dialog";
import { inputClass } from "@lictory/ui/input";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@lictory/ui/menu";
import { LoadingState } from "@lictory/ui/spinner";
import { toast } from "@lictory/ui/toast";
import { Tooltip } from "@lictory/ui/tooltip";
import { Link, useParams, useRouter } from "@lictory/platform/lib/navigation";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import { PageHeader } from "@lictory/platform/components/shell/page-header";
import { SessionStateChip } from "@lictory/platform/components/shell/session-chip";
import {
  ApprovalRequest,
  canDecide,
} from "@lictory/platform/components/shell/approval-request";
import { AgentActor } from "@lictory/platform/components/identity/actor";
import { Composer } from "@lictory/platform/components/channels/composer";
import { engineLabel } from "@lictory/platform/components/factory/labels";
import { WORKS_IN_LICTORY } from "@lictory/platform/components/factory/agent-workplace";
import { factoryPaths } from "@lictory/platform/components/factory/paths";
import {
  MiddleTruncate,
  SessionStarter,
  useSessionDuration,
  useSessionStateOf,
} from "@lictory/platform/components/factory/parts";
import {
  formatDuration,
  formatUsage,
} from "@lictory/platform/components/factory/overview-blocks";
import {
  useFactory,
  useSession,
  useSessionEvents,
} from "@lictory/platform/components/factory/store";
import {
  TranscriptRow,
  transcriptItems,
} from "@lictory/platform/components/factory/transcript";
import {
  StartSessionDialog,
  startableAgents,
} from "@lictory/platform/components/factory/start-session";

// One agent session, read like a coding agent's transcript: the header
// says what it is and where it stands (back, title, state, Interrupt,
// Cancel, Retry), one line says who and where (the agent via its owner,
// the harness, the runner, the item, the branch, when it started), the
// event log fills in live, a banner holds what the agent asks while it
// waits on a person, and the shared composer steers it.

// Events are synchronized in windows; "Show earlier" widens the window.
const WINDOW = 200;
const MAX_WINDOW = 2000;

export function SessionView() {
  const { session: sessionId = "" } = useParams<{ session: string }>();
  const { organization, userId, isAdmin, memberName, items, projects } =
    useWorkspace();
  const { agentById, runnerById } = useFactory();
  const { session, complete } = useSession(sessionId);
  const stateOf = useSessionStateOf();
  const [limit, setLimit] = useState(WINDOW);
  const [confirmingCancel, setConfirmingCancel] = useState(false);
  const [startingAgain, setStartingAgain] = useState(false);
  // The session whose Continue dialog is open: it stays open (with the
  // draft) if someone else continues first, and closes on another session.
  const [continuing, setContinuing] = useState<string | null>(null);
  const { events } = useSessionEvents(sessionId, limit);
  const org = organization.slug;
  const transcript = useMemo(() => transcriptItems(events), [events]);
  // Errors the log already shows, so the outcome does not repeat them.
  const shownErrors = useMemo(
    () =>
      new Set(
        events.flatMap((e) => {
          const message = (e.data as { message?: unknown } | null)?.message;
          return e.type === "error" && typeof message === "string"
            ? [message.trim()]
            : [];
        }),
      ),
    [events],
  );
  // Summaries the log already shows, so the outcome does not repeat them.
  const shownSummaries = useMemo(
    () =>
      new Set(
        events.flatMap((e) => {
          const text = (e.data as { text?: unknown } | null)?.text;
          return e.type === "summary" && typeof text === "string"
            ? [text.trim()]
            : [];
        }),
      ),
    [events],
  );
  // Its requests and its outcome are announced while the page is open.
  useAnnounceSession(
    session,
    (session && agentById.get(session.agentId)?.name) ?? "The agent",
    session ? sessionTitle(session.title) : "",
    session?.error,
  );
  const ran = useSessionDuration(session);
  const scroller = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  const back = {
    label: "Back to the Factory",
    href: factoryPaths.overview(org),
  };

  // Follow new events while the reader is at the bottom.
  useLayoutEffect(() => {
    const node = scroller.current;
    if (node && pinned.current) node.scrollTop = node.scrollHeight;
  }, [transcript.length, session?.approvals.length]);

  if (!session)
    return (
      <div className="flex h-full min-h-0 flex-col">
        <PageHeader title="Session" back={back} />
        {complete ? (
          // The same not-found as items and channels: what is missing and
          // the way back.
          <MissingState
            illustration="search"
            headingLevel={2}
            title="This session does not exist"
            action={
              <Button variant="secondary" render={<Link href={back.href} />}>
                Back to the Factory
              </Button>
            }
          />
        ) : (
          <LoadingState label="Loading the session" />
        )}
      </div>
    );

  const agent = agentById.get(session.agentId);
  const runner = session.runnerId
    ? runnerById.get(session.runnerId)
    : undefined;
  const steer = canDecide(session, agent, userId);
  const item = session.workItemId
    ? items.find((i) => i.id === session.workItemId)
    : undefined;
  const project = item
    ? projects.find((p) => p.id === item.projectId)
    : undefined;
  // Dispatched under a claim: it is retried from the queue, and canceling
  // releases the claim.
  const underClaim = Boolean(session.startedByPolicy?.claimId);
  const allows = (step: Parameters<typeof agentSession.allows>[1]) =>
    agentSession.allows(session.status, step);
  const act = (name: string, label: string) => async () => {
    try {
      await callCapability(name, {
        organizationId: organization.id,
        sessionId: session.id,
      });
    } catch (error) {
      toast({
        type: "error",
        title: `${label} failed`,
        description: (error as Error).message,
      });
    }
  };
  const truncated =
    events.length >= limit && limit < MAX_WINDOW && events[0]?.sequence !== 1;
  const state = stateOf(session, agent);
  const canInterrupt = steer && allows("interrupt");
  const canCancel = (steer || isAdmin) && allows("cancel");
  const interrupt = act("interruptAgentSession", "Interrupting");
  const cancelNow = act("cancelAgentSession", "Canceling");
  // Cancel ends the run (Interrupt only pauses it): asked once, so the
  // destructive one is never picked in a hurry.
  const cancel = () => setConfirmingCancel(true);
  const asks = session.status === "waiting" ? session.approvals : [];
  // Its work was not kept: whoever may start the agent starts the same
  // task again, choosing a repository this time.
  const canStartAgain = !!agent && startableAgents([agent], userId).length > 0;
  // Whoever may start the agent asks for more in a new session on the same
  // branch; a session is continued once, then the newer one is. Work that
  // was not kept is started again with a repository instead.
  const canContinue =
    canStartAgain &&
    allows("continue") &&
    !session.continuedById &&
    !workNotKept(session);
  const itemKey = item && project ? identifier(project, item.number) : null;
  // Where it was asked for: its channel thread, if a mention started it.
  const thread =
    session.channelId && session.threadRootMessageId
      ? `${paths.channel(org, session.channelId)}?thread=${session.threadRootMessageId}`
      : null;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PageHeader
        back={back}
        title={sessionTitle(session.title)}
        actions={
          <>
            <SessionStateChip state={state} className="max-sm:hidden" />
            {/* Laptops: labelled buttons. Phones: one labelled menu, so
                the title keeps the bar. */}
            {canInterrupt && (
              <Button
                variant="secondary"
                className="max-md:hidden"
                onClick={interrupt}
              >
                <Hand className="size-3.5" aria-hidden /> Interrupt
              </Button>
            )}
            {canCancel && (
              <Button
                variant="secondary"
                className="max-md:hidden"
                onClick={cancel}
              >
                <CircleStop className="size-3.5" aria-hidden /> Cancel…
              </Button>
            )}
            {(canInterrupt || canCancel) && (
              <Menu>
                <MenuTrigger
                  render={
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label="Session actions"
                      className="size-8 md:hidden"
                    />
                  }
                >
                  <MoreHorizontal className="size-4" aria-hidden />
                </MenuTrigger>
                <MenuContent align="end" width={200}>
                  {canInterrupt && (
                    <MenuItem onSelect={() => void interrupt()}>
                      <Hand className="size-3.5 text-muted-foreground" />{" "}
                      Interrupt
                    </MenuItem>
                  )}
                  {canCancel && (
                    <MenuItem onSelect={() => void cancel()}>
                      <CircleStop className="size-3.5 text-muted-foreground" />{" "}
                      Cancel session…
                    </MenuItem>
                  )}
                </MenuContent>
              </Menu>
            )}
            {/* A dispatched session's claim ended with it: the item is
                dispatched again from the queue, under a new claim. */}
            {steer && allows("retry") && underClaim && project && (
              <Button
                className="max-sm:size-8 max-sm:px-0"
                render={
                  <Link
                    href={paths.factoryQueue(organization.slug, project.key)}
                  />
                }
              >
                <RotateCcw className="size-3.5" aria-hidden />{" "}
                <span className="max-sm:sr-only">Retry in queue</span>
              </Button>
            )}
            {steer && allows("retry") && !underClaim && (
              /* On phones an icon, so the session's title keeps the room;
                 the word stays its name. */
              <Button
                className="max-sm:size-8 max-sm:px-0"
                onClick={act("retryAgentSession", "Retrying")}
              >
                <RotateCcw className="size-3.5" aria-hidden />{" "}
                <span className="max-sm:sr-only">Retry</span>
              </Button>
            )}
            {canContinue && (
              <Button
                className="max-sm:size-8 max-sm:px-0"
                onClick={() => setContinuing(session.id)}
              >
                <StepForward className="size-3.5" aria-hidden />{" "}
                <span className="max-sm:sr-only">Continue…</span>
              </Button>
            )}
          </>
        }
      />
      {confirmingCancel && canCancel && (
        <div
          role="alert"
          className="flex shrink-0 flex-wrap items-center gap-2 border-b bg-destructive/5 px-4 py-2.5 text-[13px] sm:px-6"
        >
          <span className="mr-auto">
            {underClaim
              ? "Cancel this session? It ends now and its claim is released."
              : "Cancel this session? It ends now; Retry starts it over."}
          </span>
          <Button variant="ghost" onClick={() => setConfirmingCancel(false)}>
            Keep it running
          </Button>
          <Button
            variant="danger"
            onClick={() => {
              setConfirmingCancel(false);
              void cancelNow();
            }}
          >
            Cancel session
          </Button>
        </div>
      )}
      {/* Who and where, on one line. The branch gives way first, cut in
          the middle, so who started the session and when stay in view. On
          phones the facts wrap instead: who acts and who is accountable
          must never be the part scrolled out of sight. */}
      <div
        data-session-meta
        className="flex shrink-0 items-center gap-x-3 border-b px-4 text-xs whitespace-nowrap text-muted-foreground max-sm:flex-wrap max-sm:gap-y-1.5 max-sm:py-2 sm:h-9 sm:scroll-fade-x sm:[scrollbar-width:none] sm:overflow-x-auto sm:px-6 [&>*:not([data-shrink])]:shrink-0"
      >
        <SessionStateChip state={state} className="sm:hidden" />
        {/* Who and what first: the agent, who started it, the item and
            its pull request. Then, quieter, where it runs. */}
        <AgentActor agent={agent} ownerId={agent?.ownerId} size={20} />
        <span className="flex items-center gap-1">
          started by <SessionStarter session={session} />
          <time
            dateTime={session.createdAt}
            title={absoluteTime(session.createdAt)}
          >
            {relativeTime(session.createdAt)}
          </time>
        </span>
        {ran !== null && (
          <span className="tabular-nums">
            {!state.active
              ? "ran "
              : session.status === "waiting"
                ? "open for "
                : "running for "}
            {formatDuration(ran)}
          </span>
        )}
        {session.usage && (
          <span className="tabular-nums">{formatUsage(session.usage)}</span>
        )}
        {itemKey && (
          <Link
            href={paths.item(org, project!.key, itemKey)}
            className="rounded-sm font-mono text-foreground focus-ring outline-none hover:underline"
          >
            {itemKey}
          </Link>
        )}
        {session.pullRequestId ? (
          <Link
            href={paths.codePullRequest(org, session.pullRequestId)}
            className="flex items-center gap-1 rounded-sm font-medium text-foreground focus-ring outline-none hover:underline"
          >
            <GitPullRequest className="size-3.5" aria-hidden /> Pull request
          </Link>
        ) : (
          session.pullRequestUrl && (
            <a
              href={session.pullRequestUrl}
              target="_blank"
              rel="noreferrer"
              className="flex items-center gap-1 rounded-sm font-medium text-foreground focus-ring outline-none hover:underline"
            >
              <GitPullRequest className="size-3.5" aria-hidden /> Pull request
            </a>
          )
        )}
        {session.parentSessionId && (
          <Link
            href={factoryPaths.session(org, session.parentSessionId)}
            className="rounded-sm text-foreground focus-ring outline-none hover:underline"
          >
            Continues earlier session
          </Link>
        )}
        {session.continuedById && (
          <Link
            href={factoryPaths.session(org, session.continuedById)}
            className="rounded-sm font-medium text-foreground focus-ring outline-none hover:underline"
          >
            Continued in newer session
          </Link>
        )}
        <span aria-hidden className="h-3.5 w-px bg-border" />
        {agent?.kind === "hosted" ? (
          <Meta>{WORKS_IN_LICTORY}</Meta>
        ) : (
          <>
            {runner && (
              <Meta icon={<Server />} label="Runner">
                {runner.name}
              </Meta>
            )}
            {/* Who may see the job is decided there, and not known here. */}
            {session.jobUrl && (
              <Tooltip
                label={`For people with access to its project in ${runner?.name ?? "Shift"}`}
              >
                <a
                  href={session.jobUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 rounded-sm text-foreground focus-ring outline-none hover:underline"
                >
                  Open in {runner?.name ?? "Shift"}{" "}
                  <ExternalLink aria-hidden size={12} />
                </a>
              </Tooltip>
            )}
            {agent && <Meta>{engineLabel(agent, runner ? [runner] : [])}</Meta>}
          </>
        )}
        {/* A branch exists only in a repository: a session that started
            in an empty workspace has none to show. */}
        {session.branch &&
          (session.repositoryId ??
            session.repositoryUrl ??
            !session.startedAt) && (
            <Meta icon={<GitBranch />} label="Branch" shrink>
              <MiddleTruncate text={session.branch} className="font-mono" />
            </Meta>
          )}
        {session.attempts > 1 && (
          <span>
            Attempt {session.attempts} of {session.maxAttempts}
          </span>
        )}
      </div>
      <div
        ref={scroller}
        className="min-h-0 flex-1 overflow-y-auto"
        onScroll={(event) => {
          const node = event.currentTarget;
          pinned.current =
            node.scrollHeight - node.scrollTop - node.clientHeight < 80;
        }}
      >
        <div className="mx-auto max-w-3xl px-4 py-6 sm:px-6">
          {truncated && (
            <div className="mb-4 text-center">
              <Button
                size="sm"
                variant="ghost"
                onClick={() =>
                  setLimit((l) => Math.min(MAX_WINDOW, l + WINDOW))
                }
              >
                Show earlier events
              </Button>
            </div>
          )}
          <ol aria-label="Session transcript" className="space-y-1">
            {transcript.map((entry) => {
              const key =
                entry.kind === "tool"
                  ? `t${entry.call.sequence}`
                  : `e${entry.event.sequence}`;
              return (
                <li
                  key={key}
                  className="[contain-intrinsic-size:auto_2rem] [content-visibility:auto]"
                >
                  <TranscriptRow
                    item={entry}
                    session={session}
                    agent={agent}
                    memberName={memberName}
                  />
                </li>
              );
            })}
          </ol>
          {/* The outcome, unless the log already ends with the same error. */}
          {Boolean(
            session.resultSummary ?? session.error ?? session.discardedFiles,
          ) &&
            ["completed", "failed"].includes(session.status) &&
            !(session.error && shownErrors.has(session.error.trim())) && (
              <Result
                // The summary the log already shows is not repeated.
                summary={
                  session.resultSummary &&
                  shownSummaries.has(session.resultSummary.trim())
                    ? null
                    : session.resultSummary
                }
                error={session.error}
                discardedFiles={session.discardedFiles ?? 0}
                onStartAgain={
                  canStartAgain ? () => setStartingAgain(true) : undefined
                }
              />
            )}
          {/* A failure is the start of a decision: retry as is, or go
              back to the work or the conversation and change the ask. */}
          {session.status === "failed" && steer && (itemKey ?? thread) && (
            <p className="mt-3 text-xs text-muted-foreground">
              To change the task,
              {itemKey ? (
                <>
                  {" "}
                  update{" "}
                  <Link
                    href={paths.item(org, project!.key, itemKey)}
                    className="font-mono text-foreground underline-offset-2 focus-ring outline-none hover:underline"
                  >
                    {itemKey}
                  </Link>
                </>
              ) : null}
              {itemKey && thread ? " or" : ""}
              {thread ? (
                <>
                  {" "}
                  reply in{" "}
                  <Link
                    href={thread}
                    className="text-foreground underline-offset-2 focus-ring outline-none hover:underline"
                  >
                    its thread
                  </Link>
                </>
              ) : null}{" "}
              and start a new session.
            </p>
          )}
        </div>
      </div>
      {session.waitingFor && (
        <p
          role="status"
          className="shrink-0 border-t bg-warning/5 px-4 py-2 text-center text-xs font-medium text-[color-mix(in_oklab,var(--warning)_70%,var(--foreground))] sm:px-6 dark:bg-transparent"
        >
          {session.waitingFor.text}
          {session.waitingFor.until && (
            <>
              {" Tries again "}
              <time dateTime={session.waitingFor.until}>
                {absoluteTime(session.waitingFor.until)}
              </time>
            </>
          )}
        </p>
      )}
      {/* Waiting for a message: the composer says so to the person who
          can answer (one call to action, not a banner repeating it); the
          others, who have no composer, get the line instead. */}
      {session.status === "waiting" && !asks.length && !steer && (
        <p
          data-waiting-for-message
          className="flex shrink-0 items-center justify-center gap-1.5 border-t bg-warning/5 px-4 py-2 text-xs font-medium text-[color-mix(in_oklab,var(--warning)_70%,var(--foreground))] sm:px-6 dark:bg-transparent"
        >
          <Hand className="size-3.5 shrink-0" aria-hidden />
          {`${state.label}: ${agent?.name ?? "the agent"} waits for the next message.`}
        </p>
      )}
      {asks.length > 0 && (
        <section
          aria-label={steer ? "Waiting on you" : state.label}
          // Urgency is a rule in the warning color along its top; a tint
          // over the whole band read as dirty olive on near-black.
          className="max-h-[55%] shrink-0 overflow-y-auto border-t-2 border-warning/60 bg-warning/5 px-4 py-3 sm:px-6 dark:bg-transparent"
        >
          <div className="mx-auto max-w-3xl space-y-2">
            <p className="flex items-center gap-1.5 text-xs font-semibold text-[color-mix(in_oklab,var(--warning)_70%,var(--foreground))]">
              <Hand className="size-3.5" aria-hidden />
              {steer ? "Waiting on you" : state.label}
            </p>
            {asks.map((approval) => (
              <ApprovalRequest
                key={approval.id}
                session={session}
                approval={approval}
                agent={agent}
                runner={runner}
                linkSession={false}
              />
            ))}
          </div>
        </section>
      )}
      {steer && allows("sendMessage") && (
        <div className="shrink-0 border-t bg-background pt-3">
          <Composer
            key={session.id}
            draftKey={`${organization.id}:session:${session.id}`}
            organizationId={organization.id}
            label="Message the agent"
            placeholder={
              session.status === "queued"
                ? "Add instructions before it starts…"
                : session.status === "waiting" && !asks.length
                  ? `${agent?.name ?? "The agent"} is waiting for your next message…`
                  : `Steer ${agent?.name ?? "the agent"}…`
            }
            mentions={[]}
            references={false}
            maxLength={8000}
            hint="Enter to send · Shift+Enter for a new line"
            onSend={(text) =>
              void callCapability("sendAgentSessionMessage", {
                organizationId: organization.id,
                sessionId: session.id,
                text,
              }).catch((error: unknown) =>
                toast({
                  type: "error",
                  title: "The message was not sent",
                  description: (error as Error).message,
                }),
              )
            }
            autoFocus
            className="mx-auto max-w-3xl px-4 sm:mx-auto sm:px-6"
          />
        </div>
      )}
      {continuing === session.id && (
        <ContinueSessionDialog
          session={session}
          agentName={agent?.name ?? "The agent"}
          onClose={() => setContinuing(null)}
        />
      )}
      {startingAgain && (
        <StartSessionDialog
          onClose={() => setStartingAgain(false)}
          agentId={session.agentId}
          workItemId={session.workItemId ?? undefined}
          prompt={session.prompt}
        />
      )}
    </div>
  );
}

// The next instruction for a completed session. The new session gets the
// earlier task, summary and last messages as context; this one stays.
function ContinueSessionDialog({
  session,
  agentName,
  onClose,
}: {
  session: SessionEntity;
  agentName: string;
  onClose: () => void;
}) {
  const { organization } = useWorkspace();
  const router = useRouter();
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [mutationId] = useState(() => crypto.randomUUID());
  const id = useId();
  const submit = async () => {
    if (pending || !text.trim()) return;
    setPending(true);
    setError(null);
    try {
      const { session: next } = await callCapability<{
        session: SessionEntity;
      }>("continueAgentSession", {
        organizationId: organization.id,
        sessionId: session.id,
        text,
        mutationId,
      });
      onClose();
      router.push(factoryPaths.session(organization.slug, next.id));
    } catch (e) {
      setError((e as Error).message);
      setPending(false);
    }
  };
  return (
    <Dialog
      title="Continue the session"
      onClose={onClose}
      onSubmit={() => void submit()}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={pending || !text.trim()}>
            {pending ? "Starting…" : "Continue"}
          </Button>
        </>
      }
    >
      <div className="space-y-1.5">
        <label htmlFor={id} className="text-[13px] font-medium">
          What should {agentName} do next?
        </label>
        <Textarea
          id={id}
          data-autofocus
          value={text}
          onChange={(event) => setText(event.target.value)}
          rows={5}
          maxLength={20_000}
          className={cn(
            inputClass,
            "h-auto min-h-28 resize-y py-2.5 text-[14px] leading-6",
          )}
          onKeyDown={(event) => {
            if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
              event.preventDefault();
              void submit();
            }
          }}
        />
        {session.branch && (session.repositoryId ?? session.repositoryUrl) && (
          <p className="text-xs text-muted-foreground">
            On <span className="font-mono">{session.branch}</span>
          </p>
        )}
        {error && (
          <p role="alert" className="text-[13px] text-destructive">
            {error}
          </p>
        )}
      </div>
    </Dialog>
  );
}

function Meta({
  icon,
  label,
  shrink = false,
  children,
}: {
  icon?: ReactNode;
  // Names the icon for people who cannot see it.
  label?: string;
  // Gives way when the line is full (down to about eight characters).
  shrink?: boolean;
  children: ReactNode;
}) {
  return (
    <span
      data-shrink={shrink || undefined}
      className={cn("flex min-w-0 items-center gap-1", shrink && "min-w-24")}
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
  discardedFiles,
  onStartAgain,
}: {
  summary: string | null;
  error: string | null;
  // Files it changed with no repository linked, discarded as it ended.
  discardedFiles: number;
  // Opens Start session with the same agent, task and item.
  onStartAgain?: () => void;
}) {
  const unkept = !error && discardedFiles > 0;
  return (
    <div
      className={cn(
        "mt-4 rounded-xl px-4 py-3 text-[13px] shadow-(--shadow-border)",
        error ? "bg-destructive/6" : unkept ? "bg-warning/8" : "bg-success/6",
      )}
    >
      <p className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
        <SquareTerminal className="size-3.5" aria-hidden />
        {error
          ? "The session failed"
          : unkept
            ? "The agent reports it is done, but its work was not kept"
            : "The agent reports it is done"}
      </p>
      {summary && <p className="mt-1 whitespace-pre-wrap">{summary}</p>}
      {error && (
        <p className="mt-1 whitespace-pre-wrap text-destructive">{error}</p>
      )}
      {unkept && (
        <>
          <p className="mt-2 flex items-start gap-1.5 text-xs font-medium text-[color-mix(in_oklab,var(--warning)_70%,var(--foreground))]">
            <TriangleAlert aria-hidden className="mt-px size-3.5 shrink-0" />
            {notKeptMeaning(discardedFiles)}
          </p>
          {onStartAgain && (
            <Button variant="secondary" className="mt-3" onClick={onStartAgain}>
              <RotateCcw className="size-3.5" aria-hidden /> Start again with a
              repository…
            </Button>
          )}
        </>
      )}
    </div>
  );
}
