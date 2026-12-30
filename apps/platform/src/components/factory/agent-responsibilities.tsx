import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  CalendarClock,
  CircleAlert,
  CircleCheck,
  CircleSlash,
  Loader,
  MoreHorizontal,
  Pause,
  Pencil,
  Play,
  Plus,
  Repeat,
  RotateCcw,
  Trash2,
} from "lucide-react";
import { Textarea } from "@ui-sdk/react/textarea";
import { callCapability } from "@lictory/core/capabilities/client";
import {
  describeTrigger,
  RESPONSIBILITY_DEFAULT_PER_HOUR,
  RESPONSIBILITY_MAX_PER_HOUR,
  responsibilityEventMeta,
  responsibilityEvents,
  scheduleCadences,
  weekdayNames,
  type ResponsibilityEvent,
  type ResponsibilityTrigger,
  type ScheduleCadence,
} from "@lictory/core/contracts/responsibilities";
import {
  responsibility as machine,
  responsibilityState,
} from "@lictory/core/contracts/state-machines";
import type {
  AgentEntity,
  FiringEntity,
  ResponsibilityEntity,
} from "@lictory/core/factory/entities";
import { absoluteTime, relativeTime } from "@lictory/core/lib/work-items";
import { cn } from "@lictory/core/lib/utils";
import { Button } from "@lictory/ui/button";
import { Checkbox } from "@lictory/ui/checkbox";
import {
  DropdownSelect,
  DropdownSelectOption,
} from "@lictory/ui/dropdown-select";
import { Input, inputClass } from "@lictory/ui/input";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@lictory/ui/menu";
import { Segmented, SegmentedItem } from "@lictory/ui/segmented";
import { StatusChip, type StatusTone } from "@lictory/ui/status-chip";
import { toast } from "@lictory/ui/toast";
import { Link } from "@lictory/platform/lib/navigation";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import { Panel } from "@lictory/platform/components/shell/panel";
import { ListRow } from "@lictory/platform/components/shell/list-row";
import { AgentAvatar } from "@lictory/platform/components/identity/actor";
import { useCodeHosts } from "@lictory/platform/components/code/store";
import { useChannels } from "@lictory/platform/components/channels/store";
import { factoryPaths } from "@lictory/platform/components/factory/paths";
import { useFactory } from "@lictory/platform/components/factory/store";
import {
  mayName,
  placeOfAgent,
} from "@lictory/platform/components/workspace/readers";
import { InlineError } from "@lictory/platform/components/workspace/settings-section";
import {
  errorText,
  intlLocale,
  msg,
  tr,
  trc,
  trServer,
  type Message,
} from "@lictory/core/i18n/text";
import { rich } from "@lictory/core/i18n/rich";

// An agent's responsibilities (docs/internals/agents-at-work.md): the
// standing tasks it performs without being asked, on a schedule or when
// something happens. Everyone reads them (they are the agent's job
// description) and their recent runs; its owner adds, changes, pauses,
// runs, removes and restores them, in place, without a dialog.

// The agents that hold responsibilities: those that run sessions.
const holdsResponsibilities = (agent: Pick<AgentEntity, "kind">) =>
  agent.kind !== "external" && agent.kind !== "intelligence";

// "in 5m", "in 3h", else the day and time ("Mon 09:00").
function untilTime(iso: string, now = Date.now()) {
  const ms = new Date(iso).getTime() - now;
  if (ms < 60_000) return tr("now");
  const minutes = Math.round(ms / 60_000);
  if (minutes < 60) return tr("in {minutes}m", { minutes });
  const hours = Math.round(minutes / 60);
  if (hours < 12) return tr("in {hours}h", { hours });
  return new Date(iso).toLocaleString(intlLocale(), {
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

// What a trigger's filters point at, in names this person may see.
function useTriggerNames() {
  const { projects } = useWorkspace();
  const { repositories } = useCodeHosts();
  const { byId } = useChannels();
  return (
    responsibility: Pick<ResponsibilityEntity, "trigger" | "projectId">,
  ) => {
    const trigger = responsibility.trigger;
    const channel =
      trigger.kind === "event" && trigger.channelId
        ? byId.get(trigger.channelId)
        : undefined;
    return {
      repository:
        trigger.kind === "event" && trigger.repositoryId
          ? (repositories.find((r) => r.id === trigger.repositoryId)
              ?.fullName ?? tr("a repository"))
          : null,
      channel:
        trigger.kind === "event" && trigger.channelId
          ? channel?.name
            ? `#${channel.name}`
            : tr("a channel")
          : null,
      project: responsibility.projectId
        ? (projects.find((p) => p.id === responsibility.projectId)?.key ?? null)
        : null,
    };
  };
}

const firingMeta: Record<
  FiringEntity["status"],
  { label: Message; tone: StatusTone; icon: React.ReactNode }
> = {
  pending: { label: msg("Starting"), tone: "info", icon: <Loader /> },
  started: { label: msg("Ran"), tone: "success", icon: <CircleCheck /> },
  skipped: { label: msg("Skipped"), tone: "neutral", icon: <CircleSlash /> },
  refused: {
    label: msg("Couldn't start"),
    tone: "danger",
    icon: <CircleAlert />,
  },
  failed: {
    label: msg("Failed to start"),
    tone: "danger",
    icon: <CircleAlert />,
  },
};

export function AgentResponsibilities({ agent }: { agent: AgentEntity }) {
  const { userId } = useWorkspace();
  const { responsibilities } = useFactory();
  const [editing, setEditing] = useState<string | null>(null);
  const [showRemoved, setShowRemoved] = useState(false);
  // The one being restored: focus follows it to its row when it returns.
  const restoring = useRef<string | null>(null);
  const removedId = useId();
  const { own, removed } = useMemo(() => {
    const all = responsibilities.filter((r) => r.agentId === agent.id);
    return {
      own: all.filter((r) => !r.archivedAt),
      removed: all.filter((r) => r.archivedAt),
    };
  }, [responsibilities, agent.id]);
  if (!holdsResponsibilities(agent)) return null;
  const owner = agent.ownerId === userId;
  const canAdd = owner && !agent.archivedAt;
  // Removed ones are their owner's to restore; everyone else reads the
  // current job description.
  const restorable = canAdd ? removed : [];
  return (
    <section id="responsibilities" className="scroll-mt-4">
      <Panel
        title={tr("Responsibilities")}
        icon={<Repeat />}
        // A zero count reads as "no rows"; the form for a new one is a row.
        count={own.length > 0 ? own.length : undefined}
        actions={
          <>
            {restorable.length > 0 && (
              <Button
                size="sm"
                variant="ghost"
                aria-expanded={showRemoved}
                aria-controls={showRemoved ? removedId : undefined}
                onClick={() => setShowRemoved((v) => !v)}
              >
                {tr("Removed ({count})", { count: restorable.length })}
              </Button>
            )}
            {canAdd && editing !== "new" && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setEditing("new")}
              >
                <Plus className="size-3.5" aria-hidden /> {tr("Add")}
              </Button>
            )}
          </>
        }
        empty={owner ? tr("No responsibilities") : undefined}
      >
        {editing === "new" && (
          <li className="px-3.5 py-3">
            <ResponsibilityForm agent={agent} onDone={() => setEditing(null)} />
          </li>
        )}
        {own.map((responsibility) =>
          editing === responsibility.id ? (
            <li key={responsibility.id} className="px-3.5 py-3">
              <ResponsibilityForm
                agent={agent}
                responsibility={responsibility}
                onDone={() => setEditing(null)}
              />
            </li>
          ) : (
            <ResponsibilityRow
              key={responsibility.id}
              responsibility={responsibility}
              owner={owner && !agent.archivedAt}
              onEdit={() => setEditing(responsibility.id)}
              takeFocus={() => {
                if (restoring.current !== responsibility.id) return false;
                restoring.current = null;
                return true;
              }}
            />
          ),
        )}
        {showRemoved && restorable.length > 0 && (
          <li className="bg-muted/30">
            <ul
              id={removedId}
              aria-label={trc("responsibilities", "Removed")}
              className="divide-y"
            >
              {restorable.map((responsibility) => (
                <RemovedRow
                  key={responsibility.id}
                  responsibility={responsibility}
                  onRestore={() => {
                    restoring.current = responsibility.id;
                  }}
                  onRestored={(ok) => {
                    if (!ok) restoring.current = null;
                    // Closes with its last row, so the next removal does
                    // not open it unasked.
                    else if (restorable.length === 1) setShowRemoved(false);
                  }}
                />
              ))}
            </ul>
          </li>
        )}
      </Panel>
    </section>
  );
}

async function call(
  capability: string,
  input: Record<string, unknown>,
  failed: string,
) {
  try {
    return await callCapability<Record<string, unknown>>(capability, input);
  } catch (error) {
    toast({
      type: "error",
      title: failed,
      description: errorText(error, tr("The request failed. Try again.")),
    });
    return null;
  }
}

function ResponsibilityRow({
  responsibility,
  owner,
  onEdit,
  takeFocus,
}: {
  responsibility: ResponsibilityEntity;
  owner: boolean;
  onEdit: () => void;
  // True once, when this row is the one just restored.
  takeFocus: () => boolean;
}) {
  const { organization, memberName } = useWorkspace();
  const { byId: channelById } = useChannels();
  const names = useTriggerNames();
  const [running, setRunning] = useState(false);
  const [showRuns, setShowRuns] = useState(false);
  const runsId = useId();
  const state = responsibilityState({
    state: responsibility.state,
    archivedAt: responsibility.archivedAt,
  });
  const scope = {
    organizationId: organization.id,
    responsibilityId: responsibility.id,
  };
  const last = responsibility.lastFiring;
  const report = responsibility.reportChannelId
    ? channelById.get(responsibility.reportChannelId)
    : undefined;
  const runNow = async () => {
    setRunning(true);
    const result = (await call(
      "runResponsibility",
      scope,
      tr("It did not run"),
    )) as {
      firing: FiringEntity;
    } | null;
    setRunning(false);
    if (result && result.firing.status !== "started")
      toast({
        type: "error",
        title: tr(firingMeta[result.firing.status].label),
        description: result.firing.reason
          ? trServer(result.firing.reason)
          : undefined,
      });
  };
  return (
    <li
      ref={(row) => {
        if (row && takeFocus()) row.querySelector("button")?.focus();
      }}
      data-responsibility={responsibility.id}
      className="flex flex-col gap-1.5 px-3.5 py-3 sm:flex-row sm:items-start sm:gap-3"
    >
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h3 className="min-w-0 truncate text-[13px] font-medium">
            {responsibility.title}
          </h3>
          {state === "paused" && (
            <StatusChip tone="neutral" icon={<Pause />}>
              {tr("Paused")}
            </StatusChip>
          )}
        </div>
        <p className="text-xs text-muted-foreground">
          <span data-trigger>
            {describeTrigger(responsibility.trigger, names(responsibility))}
          </span>
          {report?.name && (
            <>
              {" · "}
              {tr("reports in #{channel}", { channel: report.name })}
            </>
          )}
          {" · "}
          {tr("set by {name}", {
            name: memberName(responsibility.updatedById),
          })}
        </p>
        <p className="line-clamp-2 text-xs leading-5 whitespace-pre-line">
          {responsibility.task}
        </p>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          {last ? (
            <span className="flex min-w-0 items-center gap-1.5" data-last-run>
              <FiringSummary firing={last} />
            </span>
          ) : (
            <span>{tr("Not run yet")}</span>
          )}
          {responsibility.nextRunAt && (
            <span className="flex items-center gap-1" data-next-run>
              <CalendarClock className="size-3" aria-hidden />
              {rich("Next {time}", {
                time: (
                  <time
                    dateTime={responsibility.nextRunAt}
                    title={absoluteTime(responsibility.nextRunAt)}
                  >
                    {untilTime(responsibility.nextRunAt)}
                  </time>
                ),
              })}
            </span>
          )}
          {last && (
            <button
              type="button"
              aria-expanded={showRuns}
              aria-controls={showRuns ? runsId : undefined}
              aria-label={tr("Runs of {name}", {
                name: responsibility.title,
              })}
              className="rounded-sm underline underline-offset-2 focus-ring outline-none hover:text-foreground"
              onClick={() => setShowRuns((v) => !v)}
            >
              {tr("Runs")}
            </button>
          )}
        </div>
        {showRuns && last && (
          <RecentRuns
            id={runsId}
            responsibility={responsibility}
            // A new run, or the last one settling, reloads the list.
            latest={`${last.id}:${last.status}`}
          />
        )}
      </div>
      {owner && (
        <div className="flex shrink-0 items-center gap-1">
          <Button
            size="sm"
            variant="secondary"
            disabled={running || !machine.allows(state, "run")}
            onClick={() => void runNow()}
          >
            <Play className="size-3.5" aria-hidden />
            {tr("Run now")}
          </Button>
          <Menu>
            <MenuTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={tr("More actions for {name}", {
                    name: responsibility.title,
                  })}
                >
                  <MoreHorizontal className="size-4" aria-hidden />
                </Button>
              }
            />
            <MenuContent align="end">
              <MenuItem onSelect={onEdit}>
                <Pencil className="size-3.5" aria-hidden /> {tr("Edit")}
              </MenuItem>
              {machine.allows(state, "pause") && (
                <MenuItem
                  onSelect={() =>
                    void call(
                      "setResponsibilityPaused",
                      { ...scope, paused: true },
                      tr("It was not paused"),
                    )
                  }
                >
                  <Pause className="size-3.5" aria-hidden /> {tr("Pause")}
                </MenuItem>
              )}
              {machine.allows(state, "resume") && (
                <MenuItem
                  onSelect={() =>
                    void call(
                      "setResponsibilityPaused",
                      { ...scope, paused: false },
                      tr("It was not resumed"),
                    )
                  }
                >
                  <Play className="size-3.5" aria-hidden /> {tr("Resume")}
                </MenuItem>
              )}
              <MenuItem
                onSelect={() =>
                  void call(
                    "setResponsibilityArchived",
                    { ...scope, archived: true },
                    tr("It was not removed"),
                  )
                }
              >
                <Trash2 className="size-3.5" aria-hidden /> {tr("Remove")}
              </MenuItem>
            </MenuContent>
          </Menu>
        </div>
      )}
    </li>
  );
}

// One run: how it went, when, and its session or why it did not start.
function FiringSummary({
  firing,
  wrap = false,
}: {
  firing: FiringEntity;
  wrap?: boolean;
}) {
  const { organization } = useWorkspace();
  const meta = firingMeta[firing.status];
  const reason = firing.reason && trServer(firing.reason);
  return (
    <>
      <StatusChip
        tone={meta.tone}
        icon={meta.icon}
        title={trServer(firing.trigger)}
      >
        {tr(meta.label)}
      </StatusChip>
      <time dateTime={firing.at} title={absoluteTime(firing.at)}>
        {relativeTime(firing.at)}
      </time>
      {firing.sessionId ? (
        <Link
          className="underline underline-offset-2"
          href={factoryPaths.session(organization.slug, firing.sessionId)}
        >
          {tr("Session")}
        </Link>
      ) : (
        reason && (
          <span
            className={cn("min-w-0", wrap ? "break-words" : "truncate")}
            title={reason}
          >
            {reason}
          </span>
        )
      )}
    </>
  );
}

const RUNS_SHOWN = 10;

// A responsibility's recent runs, newest first, read when opened.
function RecentRuns({
  id,
  responsibility,
  latest,
}: {
  id: string;
  responsibility: ResponsibilityEntity;
  latest: string;
}) {
  const { organization } = useWorkspace();
  const [firings, setFirings] = useState<FiringEntity[]>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    let live = true;
    callCapability<{ firings: FiringEntity[] }>("listResponsibilityFirings", {
      organizationId: organization.id,
      responsibilityId: responsibility.id,
      limit: RUNS_SHOWN,
    }).then(
      (result) => {
        if (!live) return;
        setFirings(result.firings);
        setError(undefined);
      },
      (e: Error) =>
        live &&
        setError(
          tr("Runs did not load. {message}", {
            message: errorText(e, tr("Try again.")),
          }),
        ),
    );
    return () => {
      live = false;
    };
  }, [organization.id, responsibility.id, latest]);
  if (error) return <InlineError>{error}</InlineError>;
  if (!firings) return null;
  return (
    <ol
      id={id}
      aria-label={tr("Runs of {name}", {
        name: responsibility.title,
      })}
      data-runs
      className="mt-1 space-y-1 border-l pl-3 text-xs text-muted-foreground"
    >
      {firings.map((firing) => (
        <li
          key={firing.id}
          data-run
          className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5"
        >
          <FiringSummary firing={firing} wrap />
        </li>
      ))}
    </ol>
  );
}

// A removed responsibility, for its owner to restore (it comes back paused).
function RemovedRow({
  responsibility,
  onRestore,
  onRestored,
}: {
  responsibility: ResponsibilityEntity;
  onRestore: () => void;
  onRestored: (ok: boolean) => void;
}) {
  const { organization } = useWorkspace();
  const names = useTriggerNames();
  const [pending, setPending] = useState(false);
  const state = responsibilityState({
    state: responsibility.state,
    archivedAt: responsibility.archivedAt,
  });
  const restore = async () => {
    setPending(true);
    onRestore();
    const result = await call(
      "setResponsibilityArchived",
      {
        organizationId: organization.id,
        responsibilityId: responsibility.id,
        archived: false,
      },
      tr("It was not restored"),
    );
    setPending(false);
    onRestored(Boolean(result));
  };
  return (
    <li
      data-removed-responsibility={responsibility.id}
      className="flex items-center gap-3 px-3.5 py-2.5"
    >
      <div className="min-w-0 flex-1">
        <p className="truncate text-[13px] font-medium text-muted-foreground">
          {responsibility.title}
        </p>
        <p className="truncate text-xs text-muted-foreground">
          {describeTrigger(responsibility.trigger, names(responsibility))}
          {responsibility.archivedAt && (
            <>
              {" · "}
              {rich("removed {time}", {
                time: (
                  <time
                    dateTime={responsibility.archivedAt}
                    title={absoluteTime(responsibility.archivedAt)}
                  >
                    {relativeTime(responsibility.archivedAt)}
                  </time>
                ),
              })}
            </>
          )}
        </p>
      </div>
      {machine.allows(state, "restore") && (
        <Button
          size="sm"
          variant="ghost"
          disabled={pending}
          aria-label={tr("Restore {name}", {
            name: responsibility.title,
          })}
          onClick={() => void restore()}
        >
          <RotateCcw className="size-3.5" aria-hidden /> {tr("Restore")}
        </Button>
      )}
    </li>
  );
}

const cadenceLabels: Record<ScheduleCadence, Message> = {
  hourly: msg("Every hour"),
  daily: msg("Every day"),
  weekdays: msg("Weekdays"),
  weekly: msg("Every week"),
};

const weekday = (day: number) =>
  new Intl.DateTimeFormat(intlLocale(), {
    weekday: "long",
    timeZone: "UTC",
    // The first of January 2024 was a Monday.
  }).format(Date.UTC(2024, 0, day));

const ANY = "any";
const NONE = "none";
const browserZone = () => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
};
const zones = () => {
  try {
    return Intl.supportedValuesOf("timeZone");
  } catch {
    return [];
  }
};

// Add or change one responsibility, in place.
function ResponsibilityForm({
  agent,
  responsibility,
  onDone,
}: {
  agent: AgentEntity;
  responsibility?: ResponsibilityEntity;
  onDone: () => void;
}) {
  const { organization, projects, directory } = useWorkspace();
  const { parts } = organization;
  const { repositories } = useCodeHosts();
  const { list: channels } = useChannels();
  const ids = {
    title: useId(),
    task: useId(),
    cadence: useId(),
    at: useId(),
    day: useId(),
    zone: useId(),
    zones: useId(),
    event: useId(),
    repository: useId(),
    channel: useId(),
    project: useId(),
    report: useId(),
    perHour: useId(),
    error: useId(),
  };
  const initial = responsibility?.trigger;
  const [title, setTitle] = useState(responsibility?.title ?? "");
  const [task, setTask] = useState(responsibility?.task ?? "");
  const [kind, setKind] = useState<ResponsibilityTrigger["kind"]>(
    initial?.kind ?? "schedule",
  );
  const [cadence, setCadence] = useState<ScheduleCadence>(
    initial?.kind === "schedule" ? initial.cadence : "weekdays",
  );
  const [at, setAt] = useState(
    initial?.kind === "schedule" ? initial.at : "09:00",
  );
  const [day, setDay] = useState(
    initial?.kind === "schedule" ? (initial.dayOfWeek ?? 1) : 1,
  );
  const [zone, setZone] = useState(
    initial?.kind === "schedule" ? initial.timezone : browserZone(),
  );
  const [event, setEvent] = useState<ResponsibilityEvent>(
    initial?.kind === "event" ? initial.event : "issue.opened",
  );
  const [repositoryId, setRepositoryId] = useState(
    initial?.kind === "event" ? (initial.repositoryId ?? ANY) : ANY,
  );
  const [channelId, setChannelId] = useState(
    initial?.kind === "event" ? (initial.channelId ?? "") : "",
  );
  const [projectId, setProjectId] = useState(responsibility?.projectId ?? NONE);
  const [reportChannelId, setReportChannelId] = useState(
    responsibility?.reportChannelId ?? NONE,
  );
  const [allowOverlap, setAllowOverlap] = useState(
    responsibility?.allowOverlap ?? false,
  );
  const [perHour, setPerHour] = useState(
    String(responsibility?.maxPerHour ?? RESPONSIBILITY_DEFAULT_PER_HOUR),
  );
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const allZones = useMemo(() => zones(), []);
  const filter = responsibilityEventMeta[event].filter;
  // One already chosen stays readable after its part is turned off.
  const offeredEvents = responsibilityEvents.filter((e) => {
    const { part } = responsibilityEventMeta[e];
    return !part || parts[part] || e === event;
  });
  // Channels the owner can read (to listen) and post in (to report), of the
  // place the responsibility is read in.
  const place = projectId === NONE ? placeOfAgent(agent) : projectId;
  const readable = channels.filter(
    (c) =>
      c.kind !== "direct" &&
      !c.archivedAt &&
      (c.kind === "public" || c.member) &&
      mayName(directory, place, c.projectId),
  );
  const postable = readable.filter((c) => c.member);
  const inScope = projects.filter(
    (p) =>
      !p.archivedAt && (!agent.projectIds || agent.projectIds.includes(p.id)),
  );
  const trigger: ResponsibilityTrigger =
    kind === "schedule"
      ? {
          kind,
          cadence,
          at: cadence === "hourly" ? `00:${at.slice(3, 5) || "00"}` : at,
          ...(cadence === "weekly" ? { dayOfWeek: day } : {}),
          timezone: zone.trim(),
        }
      : {
          kind,
          event,
          repositoryId:
            filter === "repository" && repositoryId !== ANY
              ? repositoryId
              : null,
          channelId: filter === "channel" && channelId ? channelId : null,
        };
  const submit = async () => {
    setPending(true);
    setError(null);
    const fields = {
      title,
      task,
      trigger,
      projectId: projectId === NONE ? null : projectId,
      reportChannelId: reportChannelId === NONE ? null : reportChannelId,
      allowOverlap,
      maxPerHour: Number(perHour),
    };
    try {
      if (responsibility)
        await callCapability("updateResponsibility", {
          organizationId: organization.id,
          responsibilityId: responsibility.id,
          expectedVersion: responsibility.version,
          ...fields,
        });
      else
        await callCapability("createResponsibility", {
          organizationId: organization.id,
          agentId: agent.id,
          responsibilityId: crypto.randomUUID(),
          ...fields,
        });
      onDone();
    } catch (e) {
      setError(errorText(e, tr("The change was not saved.")));
      setPending(false);
    }
  };
  const label = "text-[13px] font-medium";
  return (
    <form
      aria-label={
        responsibility
          ? tr("Edit {name}", {
              name: responsibility.title,
            })
          : tr("New responsibility")
      }
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <div className="space-y-1.5">
        <label htmlFor={ids.title} className={label}>
          {tr("Name")}
        </label>
        <Input
          id={ids.title}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          maxLength={80}
          placeholder={tr("e.g. Triage new issues")}
          autoFocus
          aria-describedby={error ? ids.error : undefined}
        />
      </div>
      <div className="space-y-1.5">
        <label htmlFor={ids.task} className={label}>
          {tr("What should it do each time?")}
        </label>
        <Textarea
          id={ids.task}
          value={task}
          onChange={(e) => setTask(e.target.value)}
          rows={4}
          maxLength={8000}
          placeholder={tr(
            "e.g. Read the new issue, label it, and ask for what is missing to reproduce it.",
          )}
          className={cn(
            inputClass,
            "h-auto min-h-24 resize-y py-2.5 text-[14px] leading-6",
          )}
        />
      </div>
      <div className="space-y-2">
        <span className={label} id={`${ids.cadence}-when`}>
          {tr("When")}
        </span>
        <div>
          <Segmented
            value={kind}
            onValueChange={setKind}
            aria-labelledby={`${ids.cadence}-when`}
          >
            <SegmentedItem value="schedule">
              {tr("On a schedule")}
            </SegmentedItem>
            <SegmentedItem value="event">
              {tr("When something happens")}
            </SegmentedItem>
          </Segmented>
        </div>
        {kind === "schedule" ? (
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor={ids.cadence} className={label}>
                {tr("Repeats")}
              </label>
              <DropdownSelect
                id={ids.cadence}
                value={cadence}
                onValueChange={(v) => setCadence(v as ScheduleCadence)}
                className="w-full"
              >
                {scheduleCadences.map((c) => (
                  <DropdownSelectOption key={c} value={c}>
                    {tr(cadenceLabels[c])}
                  </DropdownSelectOption>
                ))}
              </DropdownSelect>
            </div>
            {cadence === "weekly" && (
              <div className="space-y-1.5">
                <label htmlFor={ids.day} className={label}>
                  {tr("Day")}
                </label>
                <DropdownSelect
                  id={ids.day}
                  value={String(day)}
                  onValueChange={(v) => setDay(Number(v))}
                  className="w-full"
                >
                  {weekdayNames.map((_, index) => (
                    <DropdownSelectOption key={index} value={String(index + 1)}>
                      {weekday(index + 1)}
                    </DropdownSelectOption>
                  ))}
                </DropdownSelect>
              </div>
            )}
            <div className="space-y-1.5">
              <label htmlFor={ids.at} className={label}>
                {cadence === "hourly" ? tr("Minute past the hour") : tr("Time")}
              </label>
              {cadence === "hourly" ? (
                <Input
                  id={ids.at}
                  type="number"
                  min={0}
                  max={59}
                  value={Number(at.slice(3, 5))}
                  onChange={(e) =>
                    setAt(
                      `00:${String(Math.min(59, Math.max(0, Number(e.target.value) || 0))).padStart(2, "0")}`,
                    )
                  }
                />
              ) : (
                <Input
                  id={ids.at}
                  type="time"
                  value={at}
                  onChange={(e) => setAt(e.target.value)}
                />
              )}
            </div>
            <div className="space-y-1.5">
              <label htmlFor={ids.zone} className={label}>
                {tr("Time zone")}
              </label>
              <Input
                id={ids.zone}
                value={zone}
                onChange={(e) => setZone(e.target.value)}
                list={ids.zones}
                autoComplete="off"
                spellCheck={false}
              />
              <datalist id={ids.zones}>
                {allZones.map((z) => (
                  <option key={z} value={z} />
                ))}
              </datalist>
            </div>
          </div>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor={ids.event} className={label}>
                {tr("Event")}
              </label>
              <DropdownSelect
                id={ids.event}
                value={event}
                onValueChange={(v) => setEvent(v as ResponsibilityEvent)}
                className="w-full"
              >
                {offeredEvents.map((e) => (
                  <DropdownSelectOption key={e} value={e}>
                    {tr(responsibilityEventMeta[e].label)}
                  </DropdownSelectOption>
                ))}
              </DropdownSelect>
            </div>
            {filter === "repository" && (
              <div className="space-y-1.5">
                <label htmlFor={ids.repository} className={label}>
                  {tr("Repository")}
                </label>
                <DropdownSelect
                  id={ids.repository}
                  value={repositoryId}
                  onValueChange={setRepositoryId}
                  className="w-full"
                >
                  <DropdownSelectOption value={ANY}>
                    {tr("Any repository")}
                  </DropdownSelectOption>
                  {repositories
                    .filter((r) => !r.hostArchived)
                    .map((r) => (
                      <DropdownSelectOption
                        key={r.id}
                        value={r.id}
                        label={r.fullName}
                      >
                        <span className="truncate font-mono text-[12.5px]">
                          {r.fullName}
                        </span>
                      </DropdownSelectOption>
                    ))}
                </DropdownSelect>
              </div>
            )}
            {filter === "channel" && (
              <div className="space-y-1.5">
                <label htmlFor={ids.channel} className={label}>
                  {tr("Channel")}
                </label>
                <DropdownSelect
                  id={ids.channel}
                  value={channelId}
                  onValueChange={setChannelId}
                  placeholder={tr("Choose a channel")}
                  className="w-full"
                >
                  {readable.map((c) => (
                    <DropdownSelectOption
                      key={c.id}
                      value={c.id}
                      label={`#${c.name}`}
                    >
                      #{c.name}
                    </DropdownSelectOption>
                  ))}
                </DropdownSelect>
              </div>
            )}
          </div>
        )}
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <label htmlFor={ids.project} className={label}>
            {rich("Project <span>(optional)</span>", {
              span: (text) => (
                <span className="font-normal text-muted-foreground">
                  {text}
                </span>
              ),
            })}
          </label>
          <DropdownSelect
            id={ids.project}
            value={projectId}
            onValueChange={setProjectId}
            className="w-full"
          >
            <DropdownSelectOption value={NONE}>
              {agent.projectIds ? tr("None") : tr("Any project")}
            </DropdownSelectOption>
            {inScope.map((p) => (
              <DropdownSelectOption key={p.id} value={p.id} label={p.name}>
                {p.name}
              </DropdownSelectOption>
            ))}
          </DropdownSelect>
        </div>
        {parts.work && (
          <div className="space-y-1.5">
            <label htmlFor={ids.report} className={label}>
              {rich("Report in <span>(optional)</span>", {
                span: (text) => (
                  <span className="font-normal text-muted-foreground">
                    {text}
                  </span>
                ),
              })}
            </label>
            <DropdownSelect
              id={ids.report}
              value={reportChannelId}
              onValueChange={setReportChannelId}
              className="w-full"
            >
              <DropdownSelectOption value={NONE}>
                {tr("No channel")}
              </DropdownSelectOption>
              {postable.map((c) => (
                <DropdownSelectOption
                  key={c.id}
                  value={c.id}
                  label={`#${c.name}`}
                >
                  #{c.name}
                </DropdownSelectOption>
              ))}
            </DropdownSelect>
          </div>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-[13px]">
        <label className="flex items-center gap-2">
          <Checkbox
            checked={allowOverlap}
            onCheckedChange={(checked) => setAllowOverlap(checked === true)}
          />
          {tr("Run again before the last run ends")}
        </label>
        <label htmlFor={ids.perHour} className="flex items-center gap-2">
          {rich("At most {number} runs an hour", {
            number: (
              <Input
                id={ids.perHour}
                type="number"
                min={1}
                max={RESPONSIBILITY_MAX_PER_HOUR}
                value={perHour}
                onChange={(e) => setPerHour(e.target.value)}
                className="h-8 w-16 px-2 text-[13px]"
              />
            ),
          })}
        </label>
      </div>
      {error && (
        <p id={ids.error} role="alert" className="text-[13px] text-destructive">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onDone}>
          {tr("Cancel")}
        </Button>
        <Button
          type="submit"
          disabled={pending || !title.trim() || !task.trim()}
        >
          {responsibility ? tr("Save") : tr("Add responsibility")}
        </Button>
      </div>
    </form>
  );
}

// The Agents page's "Coming up": the next scheduled runs across the
// organization, soonest first. Hidden while nothing is scheduled.
const COMING_UP = 5;
export function ComingUp() {
  const { organization } = useWorkspace();
  const { responsibilities, agentById } = useFactory();
  const names = useTriggerNames();
  const next = responsibilities
    .filter((r) => r.nextRunAt && !r.archivedAt)
    .sort((a, b) => a.nextRunAt!.localeCompare(b.nextRunAt!));
  return (
    <Panel title={tr("Coming up")} icon={<CalendarClock />} count={next.length}>
      {next.slice(0, COMING_UP).map((r) => {
        const agent = agentById.get(r.agentId);
        return (
          <ListRow
            key={r.id}
            href={factoryPaths.agent(
              organization.slug,
              r.agentId,
              "responsibilities",
            )}
            leading={
              agent ? <AgentAvatar agent={agent} size={20} /> : undefined
            }
            title={r.title}
            meta={
              <>
                {agent?.name}
                {describeTrigger(r.trigger, names(r))}
              </>
            }
            time={{ iso: r.nextRunAt!, label: untilTime(r.nextRunAt!) }}
          />
        );
      })}
    </Panel>
  );
}
