import { CrewFaces } from "@lictory/platform/components/factory/crew-rail";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { AgentStopButton } from "@lictory/platform/components/factory/agent-stop";
import { Bot, GitPullRequest, Repeat } from "lucide-react";
import {
  sessionTitle,
  waitsForRunner,
  type AgentEntity,
  type SessionEntity,
} from "@lictory/core/factory/entities";
import { paths } from "@lictory/core/lib/paths";
import { identifier, relativeTime } from "@lictory/core/lib/work-items";
import { cn } from "@lictory/core/lib/utils";
import { Tooltip } from "@lictory/ui/tooltip";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import { useLiveClaims } from "@lictory/platform/components/claims/claims";
import {
  Actor,
  AgentActor,
  AgentAvatar,
  PolicyActor,
} from "@lictory/platform/components/identity/actor";
import {
  PageHeader,
  PageLinkTabs,
} from "@lictory/platform/components/shell/page-header";
import { ListRow } from "@lictory/platform/components/shell/list-row";
import { SessionStateChip } from "@lictory/platform/components/shell/session-chip";
import { sessionState } from "@lictory/platform/lib/session-state";
import { factoryPaths } from "@lictory/platform/components/factory/paths";
import { useFactory } from "@lictory/platform/components/factory/store";
import { activeStatuses } from "@lictory/platform/components/factory/labels";
import {
  formatDuration,
  sessionDuration,
} from "@lictory/platform/components/factory/overview-blocks";
import { tr, trc, trServer } from "@lictory/core/i18n/text";
import { rich } from "@lictory/core/i18n/rich";

// Pieces shared by the pages about agents: the page frame, who started a
// session, its state and its row.

// How long a session has run, kept current while it runs: the timer counts
// up each second instead of showing the time the page was first drawn.
export function useSessionDuration(
  session: Parameters<typeof sessionDuration>[0] | undefined,
) {
  const moving = Boolean(session?.startedAt) && !session?.completedAt;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!moving) return;
    let timer: number | undefined;
    function sync() {
      window.clearInterval(timer);
      if (!document.hidden) {
        setNow(Date.now());
        timer = window.setInterval(() => setNow(Date.now()), 1000);
      }
    }
    sync();
    document.addEventListener("visibilitychange", sync);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", sync);
    };
  }, [moving]);
  return session ? sessionDuration(session, moving ? now : undefined) : null;
}

// The frame of the pages about agents and machines: one header and a
// centred column.
export function FactoryPage({
  title,
  back,
  icon,
  meta,
  description,
  tabs,
  actions,
  children,
}: {
  title: string;
  back?: { href: string; label: string };
  icon: ReactNode;
  // One quiet line of counts in the header: "2 of 3 online".
  meta?: ReactNode;
  // What the page is for, behind the header's info button.
  description?: string;
  tabs?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex h-full min-h-0 flex-col">
      <PageHeader
        back={back}
        title={title}
        icon={icon}
        description={description}
        meta={meta}
        tabs={tabs && <div className="max-sm:hidden">{tabs}</div>}
        actions={actions}
        // On phones the page's own create replaces the shell's "+".
        ownCreate={!!actions}
      />
      {/* Phones: the header keeps the title; the tabs get their own row. */}
      {tabs && (
        <div className="flex h-10 shrink-0 items-center border-b px-2 sm:hidden">
          {tabs}
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-5xl space-y-6 px-4 pt-6 pb-16 sm:px-8">
          {children}
        </div>
      </div>
    </div>
  );
}

// Agents: who they are, and everything they worked on.
export function AgentsPage(
  props: Omit<Parameters<typeof FactoryPage>[0], "title" | "icon" | "tabs">,
) {
  const { organization } = useWorkspace();
  const org = organization.slug;
  return (
    <FactoryPage
      title={tr("Agents")}
      icon={<Bot />}
      tabs={
        <PageLinkTabs
          label={tr("Agents")}
          tabs={[
            { href: factoryPaths.agents(org), label: tr("All"), exact: true },
            { href: factoryPaths.sessions(org), label: tr("Activity") },
          ]}
        />
      }
      {...props}
      actions={
        <>
          <AgentStopButton />
          {props.actions}
        </>
      }
    />
  );
}

// Who started a session: the person, "Build policy (set by Ada)" for a
// session an autonomy policy started, or "Triage new issues (set by Ada)"
// for one a responsibility started (its owner stays accountable).
export function SessionStarter({
  session,
  size = 16,
}: {
  session: Pick<
    SessionEntity,
    "requestedById" | "startedByPolicy" | "startedByResponsibility"
  >;
  size?: 16 | 20;
}) {
  if (session.startedByResponsibility)
    return (
      <ResponsibilityActor
        title={session.startedByResponsibility.title}
        setById={session.startedByResponsibility.setById}
        size={size}
      />
    );
  return session.startedByPolicy ? (
    <PolicyActor
      level={session.startedByPolicy.level}
      setById={session.startedByPolicy.setById}
      size={size}
    />
  ) : (
    <Actor userId={session.requestedById} size={size} label="first" />
  );
}

// A responsibility as the one who started something: "Triage new issues
// (set by Ada)".
export function ResponsibilityActor({
  title,
  setById,
  size = 16,
}: {
  title: string;
  setById: string;
  size?: 16 | 20;
}) {
  const { memberName } = useWorkspace();
  const name = memberName(setById);
  return (
    <span
      data-responsibility-actor
      className="inline-flex min-w-0 items-center gap-1.5"
    >
      <span
        aria-hidden
        style={{ width: size, height: size }}
        className="grid shrink-0 place-items-center rounded-[28%] bg-muted text-muted-foreground ring-1 ring-foreground/10 ring-inset"
      >
        <Repeat className="size-[62%]" />
      </span>
      <span className="min-w-0 truncate font-medium text-foreground">
        {title}
      </span>
      <Tooltip label={tr("Responsibility set by {name}", { name })}>
        <span className="shrink-0 text-muted-foreground">
          {tr("(set by {name})", { name: name.split(" ")[0]! })}
        </span>
      </Tooltip>
    </span>
  );
}

// Who answers the agent: "you" when it is me (I started the session or own
// the agent), else the person who started it.
export function useDecider() {
  const { userId, memberName } = useWorkspace();
  return useCallback(
    (session: SessionEntity, agent: AgentEntity | undefined) =>
      session.requestedById === userId || agent?.ownerId === userId
        ? trc("waiting on", "you")
        : memberName(session.requestedById),
    [userId, memberName],
  );
}

// A session's state with its claim and who it waits on, from the shared
// vocabulary (lib/session-state): "Waiting on you", "Running".
export function useSessionStateOf() {
  const claims = useLiveClaims();
  const decider = useDecider();
  const { runners } = useFactory();
  return useCallback(
    (session: SessionEntity, agent: AgentEntity | undefined) =>
      sessionState(session, {
        claim: session.workItemId ? claims.get(session.workItemId) : null,
        decider: decider(session, agent),
        noRunner: waitsForRunner(session, agent, runners),
      }),
    [claims, decider, runners],
  );
}

// The work item a session works on, as its key ("PAY-6").
export function useItemKey() {
  const { items, projects } = useWorkspace();
  return useCallback(
    (workItemId: string | null) => {
      if (!workItemId) return undefined;
      const item = items.find((i) => i.id === workItemId);
      const project = item
        ? projects.find((p) => p.id === item.projectId)
        : undefined;
      return item && project ? identifier(project, item.number) : undefined;
    },
    [items, projects],
  );
}

// Where a session is read: on its work item's page, or on its own when it
// works on none (a question in a conversation, a responsibility's run).
export function useSessionHref() {
  const { items, projects, organization } = useWorkspace();
  return useCallback(
    (session: Pick<SessionEntity, "id" | "workItemId">) => {
      const item =
        session.workItemId && items.find((i) => i.id === session.workItemId);
      const project = item && projects.find((p) => p.id === item.projectId);
      return project
        ? paths.item(
            organization.slug,
            project.key,
            identifier(project, item.number),
            new URLSearchParams({ tab: "activity", session: session.id }),
          )
        : factoryPaths.session(organization.slug, session.id);
    },
    [items, projects, organization.slug],
  );
}

// A session's title without the item key its row already shows
// ("PAY-6: Refund retries" beside PAY-6 reads "Refund retries").
export function titleBeside(title: string, key: string | undefined) {
  const text = sessionTitle(title);
  return key && text.startsWith(`${key}: `) ? text.slice(key.length + 2) : text;
}

// A line of someone else's text (an agent's error) ended once, so copy can
// follow it: "…already exists." + " Open it to retry.", never "exists..".
export function asSentence(text: string) {
  const trimmed = text.trim();
  return /[.!?…:]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}

// What a finished session changed, in one line: its summary or why it
// failed, and its pull request.
export function sessionOutcome(
  session: Pick<
    SessionEntity,
    "status" | "resultSummary" | "error" | "pullRequestId" | "pullRequestUrl"
  >,
) {
  const firstLine = (text: string | null) =>
    text?.split("\n").find((line) => line.trim()) ?? null;
  if (session.status === "failed")
    return (
      firstLine(trServer(session.error ?? "")) ??
      tr("It failed without saying why.")
    );
  if (session.status === "canceled") return tr("Canceled before it finished.");
  return firstLine(session.resultSummary) ?? tr("No summary from the agent.");
}

// Why a session does not start or go on now, on its row.
// A function and not a component: the row gives every part a dot, also an empty one.
const waitPart = (session: SessionEntity) =>
  session.waitingFor && (
    <span className="min-w-0 truncate">
      {trServer(session.waitingFor.text)}
    </span>
  );

// One session in a list: the agent, the item key and title, who started it
// (or what it changed, once finished), its state and when it last moved.
// As a `log` row (the Sessions tab) every row has the same shape whatever its
// state: who ran it, who started it, how long it ran and, once finished,
// what came of it; its time is when it started, the list's order.
export function SessionRow({
  session,
  agent,
  showOutcome = false,
  log = false,
}: {
  session: SessionEntity;
  agent: AgentEntity | undefined;
  showOutcome?: boolean;
  log?: boolean;
}) {
  const href = useSessionHref()(session);
  const stateOf = useSessionStateOf();
  const itemKey = useItemKey();
  const pullRequest = Boolean(session.pullRequestId ?? session.pullRequestUrl);
  const key = itemKey(session.workItemId);
  const finished = !activeStatuses.includes(session.status);
  const ran = useSessionDuration(session);
  if (log)
    return (
      <ListRow
        className="max-sm:[&>time]:hidden"
        href={href}
        leading={agent ? <AgentAvatar agent={agent} size={20} /> : undefined}
        identifier={key}
        title={titleBeside(session.title, key)}
        meta={
          <>
            {session.agentCount > 1 && <CrewFaces session={session} />}
            <AgentActor
              agent={agent}
              ownerId={agent?.ownerId}
              avatar={false}
              className="shrink-0"
            />
            <span className="flex shrink-0 items-center gap-1">
              {rich("by {person}", {
                person: <SessionStarter session={session} />,
              })}
            </span>
            {ran !== null && (
              <span className="shrink-0 tabular-nums">
                {/* A session waiting on a person is open, not running. */}
                {finished
                  ? tr("ran {duration}", { duration: formatDuration(ran) })
                  : session.status === "waiting"
                    ? tr("open for {duration}", {
                        duration: formatDuration(ran),
                      })
                    : tr("running {duration}", {
                        duration: formatDuration(ran),
                      })}
              </span>
            )}
            {waitPart(session)}
            {finished && (
              <span className="min-w-0 truncate">
                {sessionOutcome(session)}
              </span>
            )}
            {pullRequest && (
              <span className="flex shrink-0 items-center gap-1">
                <GitPullRequest aria-hidden className="size-3" />
                {tr("Pull request")}
              </span>
            )}
          </>
        }
        chips={<SessionStateChip state={stateOf(session, agent)} />}
        time={{
          iso: session.createdAt,
          label: tr("Started {time}", {
            time: relativeTime(session.createdAt),
          }),
        }}
      />
    );
  return (
    <ListRow
      // Phones keep the title: the time gives way.
      className="max-sm:[&>time]:hidden"
      href={href}
      leading={agent ? <AgentAvatar agent={agent} size={20} /> : undefined}
      identifier={key}
      title={titleBeside(session.title, key)}
      meta={
        showOutcome ? (
          <>
            {session.agentCount > 1 && <CrewFaces session={session} />}
            <span className="min-w-0 truncate">{sessionOutcome(session)}</span>
            {pullRequest && (
              <span className="flex shrink-0 items-center gap-1">
                <GitPullRequest aria-hidden className="size-3" />
                {tr("Pull request")}
              </span>
            )}
          </>
        ) : (
          <>
            {session.agentCount > 1 && <CrewFaces session={session} />}
            <AgentActor
              agent={agent}
              ownerId={agent?.ownerId}
              avatar={false}
              className="shrink-0"
            />
            <span className="flex shrink-0 items-center gap-1">
              {rich("started by {person}", {
                person: <SessionStarter session={session} />,
              })}
            </span>
            {waitPart(session)}
          </>
        )
      }
      chips={<SessionStateChip state={stateOf(session, agent)} />}
      time={session.completedAt ?? session.updatedAt}
    />
  );
}

// A long identifier (a branch) cut in the middle, so its distinctive end
// stays: "lictory/pay-10-refund-b…6ecca6ae". The whole text is on hover and
// is what assistive technology reads.
export function MiddleTruncate({
  text,
  tail = 10,
  className,
}: {
  text: string;
  // Characters always shown at the end.
  tail?: number;
  className?: string;
}) {
  const cut = text.length > tail * 2 ? text.length - tail : text.length;
  return (
    <Tooltip label={text}>
      <span className={cn("flex min-w-0", className)}>
        <span className="min-w-0 truncate">{text.slice(0, cut)}</span>
        {cut < text.length && (
          <span className="shrink-0">{text.slice(cut)}</span>
        )}
      </span>
    </Tooltip>
  );
}
