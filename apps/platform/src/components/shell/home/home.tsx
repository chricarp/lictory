import { SampleProject } from "./sample-project";
import { CrewFaces } from "@lictory/platform/components/factory/crew-rail";
import { lazy, Suspense, useMemo, useSyncExternalStore } from "react";
import {
  CircleCheckBig,
  CircleDot,
  Compass,
  CircleX,
  FileText,
  FolderKanban,
  History,
  House,
  Inbox,
} from "lucide-react";
import type { SessionEntity } from "@lictory/core/factory/entities";
import { paths } from "@lictory/core/lib/paths";
import {
  identifier,
  statusOf,
  typeOf,
  type Project,
} from "@lictory/core/lib/work-items";
import type { WorkItem } from "@lictory/core/contracts/protocol";
import { useSessionUser } from "@lictory/platform/lib/session";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import { useShell } from "@lictory/platform/components/workspace/shell";
import { placeInProject } from "@lictory/platform/components/workspace/orientation";
import { useUnread } from "@lictory/platform/components/shell/unread";
import {
  WaitingRowView,
  useWaitingOnYou,
} from "@lictory/platform/components/workspace/inbox";
import { useSpaces } from "@lictory/platform/components/spaces/store";
import { useClaimability } from "@lictory/platform/components/claims/claims";
import { StatusIcon } from "@lictory/platform/components/items/status";
import { TypeIcon } from "@lictory/platform/components/items/icons";
import {
  SyncIssue,
  isSyncBlocked,
} from "@lictory/platform/components/workspace/sync-issue";
import { PageHeader } from "@lictory/platform/components/shell/page-header";
import { SessionStateChip } from "@lictory/platform/components/shell/session-chip";
import { HomeCardBoundary } from "@lictory/platform/components/shell/home/panel";
import { AdminHealthCard } from "@lictory/platform/components/shell/home/admin-health";
import { Panel } from "@lictory/platform/components/shell/panel";
import { ListRow } from "@lictory/platform/components/shell/list-row";
import { Link } from "@lictory/platform/lib/navigation";
import {
  SetupChecklist,
  useSetup,
} from "@lictory/platform/components/shell/home/setup-checklist";
import {
  inProgress,
  OUTCOME_DAYS,
  readyToStart,
  recentOutcomes,
  recentPages,
  waitingKinds,
} from "@lictory/platform/components/shell/home/derive";
import { useFactory } from "@lictory/platform/components/factory/store";
import { TaskComposer } from "@lictory/platform/components/factory/task-composer";
import { AgentAvatar } from "@lictory/platform/components/identity/actor";
import {
  asSentence,
  sessionOutcome,
  titleBeside,
  useItemKey,
  useSessionHref,
  useSessionStateOf,
} from "@lictory/platform/components/factory/parts";
import { tr, trc, trServer } from "@lictory/core/i18n/text";
import { rich } from "@lictory/core/i18n/rich";

const SHOWN = 6;
// Home summarizes the queue; the Inbox's Waiting on you is the whole list. What it
// does not show is named by kind in a last row, so the count reconciles.
const WAITING_SHOWN = 5;

// Only an organization without projects shows it (with its animations).
const Onboarding = lazy(() =>
  import("@lictory/platform/components/workspace/onboarding").then(
    (module) => ({ default: module.Onboarding }),
  ),
);

// The organization's index. A brand-new organization without projects first
// creates its first project; afterwards Home is the person's own page.
export function HomeRoute() {
  const { projects, view, isAdmin } = useWorkspace();
  if (projects.length > 0) return <Home />;
  if (view.status === "hydrating") return null;
  if (isSyncBlocked(view.status))
    return <SyncIssue status={view.status} error={view.error} />;
  return (
    <Suspense fallback={null}>
      <Onboarding canCreate={isAdmin} />
    </Suspense>
  );
}

// What waits on me, what moves now, what can start and what came of it, in
// that order, people's work and agents' work together. With the Factory
// alone the page is a question: what should we build? Everything comes from
// synchronized state: no polling.
function Home() {
  const user = useSessionUser();
  const {
    organization,
    items,
    projects,
    delivery,
    directory,
    userId,
    isAdmin,
    canManage,
  } = useWorkspace();
  const { work, factory } = organization.parts;
  const { project } = useShell();
  const waiting = useWaitingOnYou();
  const unread = useUnread()[organization.id] ?? 0;
  const claimability = useClaimability();
  const { sessions: known, agents, agentById } = useFactory();
  const sessions = factory ? known : noSessions;
  const { index } = useSpaces();
  const listed = useMemo(
    () => ({
      sessions: new Set(
        waiting.flatMap((row) =>
          row.kind === "agent" ? [row.request.session.id] : [],
        ),
      ),
      items: new Set(
        waiting.flatMap((row) =>
          row.kind === "agent"
            ? (row.request.session.workItemId ?? [])
            : row.kind === "item"
              ? row.entry.item.id
              : row.kind === "pullRequest"
                ? row.entry.pullRequest.links.map((l) => l.workItemId)
                : [],
        ),
      ),
    }),
    [waiting],
  );
  const moving = useMemo(
    () =>
      inProgress(
        {
          items,
          projects,
          delivery,
          userId,
          sessions,
          waiting: listed,
          people: work,
        },
        SHOWN,
      ),
    [items, projects, delivery, userId, sessions, listed, work],
  );
  const setup = useSetup();
  const sample =
    factory &&
    isAdmin &&
    projects.some(
      (p) => !p.archivedAt && setup.sample?.projectIds.includes(p.id),
    ) &&
    setup.sample;
  // The sample's card already offers its own tasks.
  const sampleProjectId = sample ? sample.projectIds[0] : undefined;
  const ready = useMemo(
    () =>
      work
        ? readyToStart(
            {
              items,
              projects,
              delivery,
              userId,
              startable: (item) =>
                !(item.projectId === sampleProjectId && item.number <= 3) &&
                claimability(item).claimable,
            },
            SHOWN,
          )
        : { rows: [], total: 0 },
    [items, projects, delivery, userId, claimability, work, sampleProjectId],
  );
  // The window is days, so the current hour is precise enough: a stable
  // snapshot of the clock, recomputed with synchronized changes.
  const hour = useSyncExternalStore(noSubscribe, currentHour, () => 0);
  const outcomes = useMemo(
    () =>
      recentOutcomes(
        {
          items,
          projects,
          delivery,
          userId,
          sessions,
          agentOwner: (id) => agentById.get(id)?.ownerId,
          now: hour * HOUR,
          waiting: listed,
        },
        SHOWN,
      ),
    [items, projects, delivery, userId, sessions, agentById, hour, listed],
  );
  const recent = useMemo(() => {
    const active = new Set(
      index.spaces.filter((s) => !s.archivedAt).map((s) => s.id),
    );
    return recentPages(index.pageById.values(), active, SHOWN);
  }, [index]);
  const projectById = useMemo(
    () => new Map(projects.map((p) => [p.id, p])),
    [projects],
  );
  const org = organization.slug;
  const showSetup = (isAdmin || factory) && setup.ready && !setup.complete;
  const outsideProjects =
    !isAdmin && !directory.projectMembers.some((m) => m.userId === userId);
  // Projects I am a member of without any discipline: I can read and
  // discuss there, but nobody can ask me for a review until I have one.
  const withoutDiscipline = projects.filter(
    (p) =>
      work &&
      !p.archivedAt &&
      directory.projectMembers.some(
        (m) => m.userId === userId && m.projectId === p.id,
      ) &&
      !directory.disciplines.some(
        (d) =>
          d.projectId === p.id && !d.archivedAt && d.userIds.includes(userId),
      ),
  );
  // A teammate who just joined has nothing waiting, moving or ready:
  // Home says where they are and what they do there (from the disciplines
  // they hold), instead of an empty card.
  const quiet =
    work &&
    !showSetup &&
    waiting.length === 0 &&
    moving.total === 0 &&
    ready.total === 0 &&
    outcomes.total === 0;
  const places = quiet
    ? projects
        .filter((p) => !p.archivedAt)
        .map((p) => ({
          project: p,
          place: placeInProject(directory, userId, p.id),
        }))
        .filter(({ place }) => place.disciplines.length > 0)
        .slice(0, 3)
    : [];
  const firstName = (user.name || "").split(" ")[0];
  const checklist = sample ? (
    <SampleProject repository={sample} models={setup.models} />
  ) : (
    showSetup && <SetupChecklist setup={setup} brief={waiting.length > 0} />
  );
  const waitingPanel = (
    <Panel
      title={tr("Waiting on you")}
      icon={<Inbox />}
      count={waiting.length}
      more={{ label: tr("Open Inbox"), href: paths.inbox(org, "waiting") }}
    >
      {waiting.slice(0, WAITING_SHOWN).map((row) => (
        <WaitingRowView key={row.key} row={row} />
      ))}
      {waiting.length > WAITING_SHOWN && (
        <ListRow
          href={paths.inbox(org, "waiting")}
          leading={<Inbox aria-hidden className="text-muted-foreground" />}
          title={tr("{count} more in your Inbox", {
            count: waiting.length - WAITING_SHOWN,
          })}
          meta={waitingKinds(waiting.slice(WAITING_SHOWN))}
        />
      )}
    </Panel>
  );
  const movingPanel = (
    <Panel
      title={work ? tr("In progress") : tr("Running now")}
      icon={<CircleDot />}
      count={moving.total}
    >
      {moving.rows.map(({ key, item, session }) =>
        session ? (
          <SessionRow key={key} session={session} />
        ) : (
          <ItemRow
            key={key}
            item={item!}
            project={projectById.get(item!.projectId)}
          />
        ),
      )}
    </Panel>
  );
  const outcomesPanel = (
    <Panel
      title={tr("Recent outcomes")}
      icon={<History />}
      count={outcomes.total}
      actions={
        <span className="text-xs text-muted-foreground">
          {tr("Last {count} days", { count: OUTCOME_DAYS })}
        </span>
      }
    >
      {outcomes.rows.map((outcome) =>
        outcome.kind === "item" ? (
          <ItemRow
            key={outcome.key}
            item={outcome.item}
            project={projectById.get(outcome.item.projectId)}
          />
        ) : (
          <OutcomeRow
            key={outcome.key}
            session={outcome.session}
            at={outcome.at}
          />
        ),
      )}
    </Panel>
  );
  const health = (
    <HomeCardBoundary name={tr("Needs an administrator")}>
      <AdminHealthCard />
    </HomeCardBoundary>
  );
  const outside = outsideProjects && (
    <Panel
      title={tr("You’re not in a project yet")}
      icon={<FolderKanban />}
      empty={
        work
          ? tr(
              "An administrator adds you to one. Channels and spaces are open meanwhile.",
            )
          : tr("An administrator adds you to one.")
      }
    />
  );

  if (!work)
    return (
      <HomePage>
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 px-4 pt-8 pb-12 sm:px-6 lg:pt-14">
          {outside ||
            // The sample brings the first agent; before that nobody could
            // take a task of one's own.
            ((!sample || agents.some((a) => !a.archivedAt)) && (
              <div className="mb-4">
                <h2
                  id={TASK_HEADING}
                  className="mb-4 text-center text-xl font-semibold tracking-[-0.015em]"
                >
                  {tr("What should we build?")}
                </h2>
                <TaskComposer
                  labelledBy={TASK_HEADING}
                  placeholder={tr("Describe the change in your own words")}
                  // The checklist below already holds the next thing to do.
                  quiet={showSetup}
                />
              </div>
            ))}
          {waiting.length === 0 && checklist}
          {waitingPanel}
          {waiting.length > 0 && checklist}
          {movingPanel}
          {outcomesPanel}
          {health}
        </div>
      </HomePage>
    );

  return (
    <HomePage>
      <div className="mx-auto w-full max-w-[1120px] px-4 pt-6 pb-12 sm:px-6 lg:px-8 lg:pt-8">
        <div className="mb-6">
          <p className="text-lg font-semibold tracking-[-0.01em]">
            <Greeting />
            {firstName ? `, ${firstName}` : ""}
          </p>
          <p className="mt-1 text-[13px] text-muted-foreground">
            {summary(waiting.length, moving.total, ready.total, unread)}
          </p>
        </div>
        {/* Setup leads a quiet Home; once people wait on me, they do. */}
        {waiting.length === 0 && checklist && (
          <div className="mb-4">{checklist}</div>
        )}
        {outside && <div className="mb-4">{outside}</div>}
        {withoutDiscipline.length > 0 && (
          <div className="mb-4">
            <Panel
              title={
                withoutDiscipline.length === 1
                  ? tr("You have no discipline in {name} yet", {
                      name: withoutDiscipline[0]!.name,
                    })
                  : tr("You have no discipline in {count} projects yet", {
                      count: withoutDiscipline.length,
                    })
              }
              icon={<FolderKanban />}
              empty={
                canManage(withoutDiscipline[0]!.id) ? (
                  <>
                    {rich(
                      "Reviews can’t be requested from you without one. <link>Choose yours in Members</link>",
                      {
                        link: (text) => (
                          <Link
                            href={paths.projectSettings(
                              org,
                              withoutDiscipline[0]!.key,
                              "members",
                            )}
                            className="font-medium text-foreground underline underline-offset-2"
                          >
                            {text}
                          </Link>
                        ),
                      },
                    )}
                  </>
                ) : (
                  tr(
                    "Reviews can’t be requested from you without one. A project administrator sets it in Settings → Members.",
                  )
                )
              }
            />
          </div>
        )}
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,320px)]">
          <div className="flex min-w-0 flex-col gap-4">
            {places.length > 0 && (
              <Panel
                title={tr("Your place in {organization}", {
                  organization: organization.name,
                })}
                icon={<Compass />}
              >
                {places.map(({ project: p, place }) => (
                  <li key={p.id} className="px-3.5 py-3 text-[13px] leading-5">
                    <Link
                      href={paths.project(org, p.key)}
                      className="font-medium text-foreground hover:underline"
                    >
                      {p.name}
                    </Link>
                    <p className="mt-0.5 text-muted-foreground">
                      {place.sentence} {place.whyNoProposal}
                    </p>
                  </li>
                ))}
                <li className="px-3.5 py-3 text-[13px] leading-5 text-muted-foreground">
                  {rich(
                    "Meanwhile, join a conversation in <link>Channels</link>.",
                    {
                      link: (text) => (
                        <Link
                          href={paths.channels(org)}
                          className="font-medium text-foreground underline underline-offset-2"
                        >
                          {text}
                        </Link>
                      ),
                    },
                  )}
                </li>
              </Panel>
            )}
            {waitingPanel}
            {waiting.length > 0 && checklist}
            {movingPanel}
            <Panel
              title={tr("Ready to start")}
              icon={<CircleCheckBig />}
              count={ready.total}
              more={
                project
                  ? {
                      label: tr("Open board"),
                      href: paths.board(org, project.key),
                    }
                  : undefined
              }
            >
              {ready.rows.map((item) => (
                <ItemRow
                  key={item.id}
                  item={item}
                  project={projectById.get(item.projectId)}
                  reason={
                    item.assigneeId === userId
                      ? tr("Assigned to you")
                      : tr("Unassigned")
                  }
                />
              ))}
            </Panel>
            {outcomesPanel}
          </div>
          <div className="flex min-w-0 flex-col gap-4">
            {health}
            <Panel
              title={tr("Recently edited pages")}
              icon={<FileText />}
              count={recent.total}
              more={{ label: tr("All spaces"), href: paths.spaces(org) }}
            >
              {recent.rows.map((page) => {
                const space = index.spaceById.get(page.spaceId);
                if (!space) return null;
                return (
                  <ListRow
                    key={page.id}
                    href={paths.spacePage(org, space.slug, page.id)}
                    leading={
                      <FileText className="size-4 text-muted-foreground" />
                    }
                    title={page.title || tr("Untitled")}
                    meta={space.name}
                    time={page.updatedAt}
                  />
                );
              })}
            </Panel>
          </div>
        </div>
      </div>
    </HomePage>
  );
}

const TASK_HEADING = "home-new-task";
const noSessions: readonly SessionEntity[] = [];

function HomePage({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex h-full flex-col">
      <PageHeader title={tr("Home")} icon={<House />} />
      <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
    </div>
  );
}

// One line under the greeting. "Nothing waits on you", never "caught up"
// while the Inbox holds unread updates: those are news, said as such.
function summary(
  waiting: number,
  moving: number,
  ready: number,
  unread: number,
) {
  const parts = [
    waiting
      ? tr("{count} waiting on you", { count: waiting })
      : tr("Nothing waits on you"),
    moving && tr("{count} in progress", { count: moving }),
    ready && tr("{count} ready to start", { count: ready }),
    unread &&
      tr(
        { one: "{count} unread update", other: "{count} unread updates" },
        { count: unread },
      ),
  ].filter(Boolean);
  return parts.join(" · ");
}

// An agent at work: on what, who it is, and how far it is.
function SessionRow({ session }: { session: SessionEntity }) {
  const { agentById } = useFactory();
  const agent = agentById.get(session.agentId);
  const key = useItemKey()(session.workItemId);
  const href = useSessionHref()(session);
  const state = useSessionStateOf()(session, agent);
  return (
    <ListRow
      href={href}
      leading={agent ? <AgentAvatar agent={agent} size={20} /> : undefined}
      identifier={key}
      title={titleBeside(session.title, key)}
      meta={
        <>
          {session.agentCount > 1 && <CrewFaces session={session} />}
          <span className="shrink-0">{agent?.name ?? tr("An agent")}</span>
          {session.waitingFor && (
            <span className="min-w-0 truncate">
              {trServer(session.waitingFor.text)}
            </span>
          )}
        </>
      }
      chips={<SessionStateChip state={state} />}
    />
  );
}

// What an agent's run came to.
function OutcomeRow({ session, at }: { session: SessionEntity; at: string }) {
  const { agentById } = useFactory();
  const agent = agentById.get(session.agentId);
  const name = agent?.name ?? tr("The agent");
  const key = useItemKey()(session.workItemId);
  const href = useSessionHref()(session);
  const failed = session.status === "failed";
  return (
    <ListRow
      href={href}
      leading={
        failed ? (
          <CircleX aria-hidden className="size-4 text-destructive" />
        ) : agent ? (
          <AgentAvatar agent={agent} size={20} />
        ) : undefined
      }
      identifier={key}
      title={
        <>
          <span className="sr-only">
            {failed ? trc("session", "Failed") : trc("session", "Finished")}{" "}
            ·{" "}
          </span>
          {titleBeside(session.title, key)}
        </>
      }
      meta={
        <>
          {session.agentCount > 1 && <CrewFaces session={session} />}
          <span
            className={
              failed
                ? "shrink-0 font-medium text-destructive"
                : "shrink-0 font-medium text-foreground/80"
            }
          >
            {failed ? trc("session", "Failed") : trc("session", "Finished")}
          </span>
          <span className="truncate">
            {failed
              ? session.error
                ? tr("{name} stopped: {reason} Open it to retry.", {
                    name,
                    reason: asSentence(sessionOutcome(session)),
                  })
                : tr("{name} stopped. Open it to retry.", { name })
              : session.pullRequestId
                ? tr("{name} opened a pull request", { name })
                : tr("{name} reported its result", { name })}
          </span>
        </>
      }
      time={at}
    />
  );
}

function ItemRow({
  item,
  project,
  reason,
}: {
  item: WorkItem;
  project: Project | undefined;
  reason?: string;
}) {
  const { organization, delivery } = useWorkspace();
  const id = identifier(project, item.number);
  const status = statusOf(delivery, item);
  return (
    <ListRow
      href={paths.item(organization.slug, project?.key ?? "", id)}
      leading={<TypeIcon type={typeOf(delivery, item)} />}
      identifier={id}
      title={item.title}
      meta={
        reason ??
        (project && (
          <>
            <span className="flex shrink-0 items-center gap-1.5">
              <StatusIcon category={status?.category} color={status?.color} />
              {status?.name ?? tr("Started")}
            </span>
            <span className="truncate">{project.name}</span>
          </>
        ))
      }
      time={item.updatedAt}
    />
  );
}

const noSubscribe = () => () => undefined;
const HOUR = 3_600_000;
const currentHour = () => Math.floor(Date.now() / HOUR);

// Good morning / afternoon / evening, in the person's own time.
function Greeting() {
  const hour = useSyncExternalStore(
    noSubscribe,
    () => new Date().getHours(),
    () => 12,
  );
  return hour < 5
    ? tr("Good evening")
    : hour < 12
      ? tr("Good morning")
      : hour < 18
        ? tr("Good afternoon")
        : tr("Good evening");
}
