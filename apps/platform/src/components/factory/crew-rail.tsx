import { type ReactNode, useEffect, useRef, useState } from "react";
import { ChevronRight, CircleStop, GitFork } from "lucide-react";
import { agentSession } from "@lictory/core/contracts/state-machines";
import { callCapability } from "@lictory/core/capabilities/client";
import type {
  AgentEntity,
  SessionEntity,
  SessionMemberEntity as Member,
} from "@lictory/core/factory/entities";
import { cn } from "@lictory/core/lib/utils";
import { Button } from "@lictory/ui/button";
import { Dialog } from "@lictory/ui/dialog";
import { StatusChip, StatusDot } from "@lictory/ui/status-chip";
import { toast } from "@lictory/ui/toast";
import { AgentAvatar } from "@lictory/platform/components/identity/actor";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import { useModelLabel } from "./agent-model";
import { useFactoryDirectory, useMembers } from "./store";
import { formatDuration } from "./overview-blocks";
import {
  crewSummary,
  crewTree,
  memberActions,
  memberKey,
  memberStates,
  shownName,
} from "./crew";
import { errorText, intlLocale, tr } from "@lictory/core/i18n/text";
import { rich } from "@lictory/core/i18n/rich";

function identity(
  m: Member,
  session: Pick<SessionEntity, "agentId">,
  agents: Map<string, AgentEntity>,
) {
  return (
    agents.get(
      m.kind === "lead" ? session.agentId : (m.participantId ?? ""),
    ) ?? { ...m, name: shownName(m) }
  );
}

export function CrewFaces({
  session,
}: {
  session: Pick<SessionEntity, "id" | "generation" | "agentId">;
}) {
  const { members } = useMembers(session.id);
  const { agentById } = useFactoryDirectory();
  const active = members
    .filter((m) => m.generation === session.generation)
    .sort(
      (a, b) =>
        Number(b.status === "working") - Number(a.status === "working") ||
        Number(b.status === "waiting") - Number(a.status === "waiting") ||
        Number(b.kind === "lead") - Number(a.kind === "lead") ||
        a.startedAt.localeCompare(b.startedAt),
    );
  const names = active.map(shownName).join(", ");
  return (
    <span
      className="inline-flex shrink-0 items-center -space-x-1"
      title={names}
      role="img"
      aria-label={names}
    >
      {active.slice(0, 3).map((m) => (
        <AgentAvatar
          key={m.id}
          agent={identity(m, session, agentById)}
          size={16}
          className="outline-1 outline-background"
        />
      ))}
      {active.length > 3 && (
        <span className="pl-1.5 text-xs text-muted-foreground tabular-nums">
          +{active.length - 3}
        </span>
      )}
    </span>
  );
}

export function Elapsed({ member }: { member: Member }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [now, setNow] = useState(() => Date.now());
  const { startedAt, endedAt } = member;
  useEffect(() => {
    if (endedAt || !ref.current) return;
    let visible = false;
    let timer: number | undefined;
    const update = () => {
      window.clearInterval(timer);
      if (visible && !document.hidden) {
        setNow(Date.now());
        timer = window.setInterval(() => setNow(Date.now()), 1000);
      }
    };
    const observer = new IntersectionObserver(([entry]) => {
      visible = !!entry?.isIntersecting;
      update();
    });
    observer.observe(ref.current);
    document.addEventListener("visibilitychange", update);
    return () => {
      observer.disconnect();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", update);
    };
  }, [endedAt]);
  return (
    <span
      ref={ref}
      className="shrink-0 text-xs text-muted-foreground tabular-nums"
    >
      {formatDuration(
        Math.max(
          0,
          (endedAt ? Date.parse(endedAt) : now) - Date.parse(startedAt),
        ),
      )}
    </span>
  );
}

function State({ member }: { member: Member }) {
  const [label, tone] = memberStates[member.status];
  return (
    <StatusChip tone={tone} icon={<StatusDot />}>
      {tr(label)}
    </StatusChip>
  );
}

export function CrewRail({
  taskRows,
  workingTasks,
  members,
  session,
  selected,
  onSelect,
  steer,
}: {
  members: readonly Member[];
  session: SessionEntity;
  selected?: Member;
  taskRows: ReactNode;
  workingTasks: number;
  onSelect: (m: Member) => void;
  steer: boolean;
}) {
  const { organization } = useWorkspace();
  const { agentById } = useFactoryDirectory();
  const modelLabel = useModelLabel(members.length > 0);
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState<string>();
  const generation = session.generation ?? 0;
  const currentMembers = members.filter((m) => m.generation === generation);
  const summary = crewSummary(currentMembers);
  const count = session.taskCount ?? 0;
  const taskSummary = tr("Tasks {total} · {working} working", {
    total: count,
    working: workingTasks,
  });
  const taskList = count > 0 && (
    <section
      aria-label={tr("Tasks")}
      className="pt-2 not-first:mt-1 not-first:border-t"
    >
      <h3 className="px-2 py-1 text-xs font-semibold">{taskSummary}</h3>
      {taskRows}
    </section>
  );
  const rows = crewTree(members);
  const stop = async (m: Member) => {
    setPending(m.id);
    try {
      await callCapability("interruptAgentSession", {
        organizationId: organization.id,
        sessionId: session.id,
        memberId: m.id,
      });
    } catch (error) {
      toast({
        type: "error",
        title: tr("Could not stop {name}", { name: shownName(m) }),
        description: errorText(error, tr("The request failed. Try again.")),
      });
    } finally {
      setPending(undefined);
    }
  };
  const tree = (sheet: boolean) => (
    <div className="space-y-1">
      {rows.map(({ member: m, depth }, i) => {
        const current = !!selected && memberKey(m) === memberKey(selected);
        const prior = m.generation !== generation;
        return (
          <div key={memberKey(m)}>
            {prior && rows[i - 1]?.member.generation !== m.generation && (
              <p className="mt-3 border-t px-2 py-2 text-xs font-medium text-muted-foreground">
                {tr("Attempt {number}", { number: m.generation })}
              </p>
            )}
            <div
              style={{ marginLeft: Math.min(depth, 3) * 12 }}
              className={cn(
                "relative flex rounded-xl",
                current
                  ? "bg-card shadow-(--shadow-border)"
                  : "hover:bg-muted/70",
                depth > 0 &&
                  "before:absolute before:top-0 before:-left-2 before:h-5 before:w-2 before:rounded-bl-md before:border-b before:border-l before:border-foreground/20",
              )}
            >
              <button
                type="button"
                aria-pressed={current}
                data-member={m.id}
                onClick={() => {
                  onSelect(m);
                  setOpen(false);
                }}
                onKeyDown={(event) => {
                  const next = {
                    ArrowUp: i - 1,
                    ArrowDown: i + 1,
                    Home: 0,
                    End: rows.length - 1,
                  }[event.key];
                  if (next === undefined) return;
                  event.preventDefault();
                  const target = rows[next]?.member;
                  if (!target) return;
                  event.currentTarget
                    .closest("[data-crew]")
                    ?.querySelectorAll<HTMLButtonElement>("[data-member]")
                    [next]?.focus();
                  if (!sheet) onSelect(target);
                }}
                className="min-w-0 flex-1 space-y-1 rounded-xl p-2.5 text-left text-xs focus-ring-inset outline-none"
              >
                <span className="flex items-center gap-1.5">
                  <AgentAvatar
                    agent={identity(m, session, agentById)}
                    size={20}
                  />
                  <span className="truncate text-[13px] font-semibold">
                    {shownName(m)}
                  </span>
                  {m.kind === "lead" && (
                    <span className="text-muted-foreground">{tr("Lead")}</span>
                  )}
                  {m.kind === "subagent" && (
                    <GitFork
                      aria-label={tr("Subagent")}
                      className="size-3.5 shrink-0 text-muted-foreground"
                    />
                  )}
                  <span className="ml-auto">
                    <Elapsed member={m} />
                  </span>
                </span>
                <span
                  className="block truncate text-muted-foreground empty:hidden"
                  title={m.model ?? m.codingTool}
                >
                  {[
                    m.model ? modelLabel(m.model) : m.codingTool,
                    m.tokens !== null &&
                      tr("{tokens} tokens", {
                        tokens: m.tokens.toLocaleString(intlLocale()),
                      }),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
                <span className="block truncate" title={m.task}>
                  {m.task}
                </span>
                <span className="block pt-0.5">
                  <State member={m} />
                </span>
              </button>
              {agentSession.allows(session.status, "interruptMember") &&
                memberActions(m, generation, steer).stop && (
                  <Button
                    size="sm"
                    variant="ghost"
                    className="absolute right-1 bottom-1.5 text-xs text-muted-foreground"
                    aria-label={tr("Stop {name}", { name: shownName(m) })}
                    disabled={!!pending}
                    onClick={() => void stop(m)}
                  >
                    <CircleStop aria-hidden className="size-3.5" />
                    {tr("Stop")}
                  </Button>
                )}
            </div>
          </div>
        );
      })}
    </div>
  );
  return (
    <>
      <aside
        aria-label={selected ? tr("Crew") : tr("Tasks")}
        data-crew=""
        className="order-last hidden w-64 shrink-0 overflow-y-auto border-l bg-tray/50 px-2 pb-3 @min-[680px]/session:block"
      >
        {selected && (
          <>
            <p className="flex items-center justify-between px-2 py-3 text-xs text-muted-foreground">
              <strong className="font-semibold text-foreground">
                {tr("Crew")}
              </strong>
              {summary}
            </p>
            {tree(false)}
          </>
        )}
        {taskList}
      </aside>
      <div className="shrink-0 border-b px-3 py-1 @min-[680px]/session:hidden">
        <Button
          variant="ghost"
          className="w-full justify-between"
          onClick={() => setOpen(true)}
        >
          {selected && (
            <span className="flex min-w-0 items-center gap-2">
              <AgentAvatar
                agent={identity(selected, session, agentById)}
                size={16}
              />
              <span className="truncate">{shownName(selected)}</span>
            </span>
          )}
          <span className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
            {selected
              ? count
                ? `${tr({ one: "{count} agent", other: "{count} agents" }, { count: currentMembers.length })} · ${tr({ one: "{count} task", other: "{count} tasks" }, { count })}`
                : summary
              : taskSummary}
            <ChevronRight aria-hidden className="size-3.5" />
          </span>
        </Button>
        {open && (
          <Dialog
            title={
              selected
                ? count
                  ? tr("Crew and tasks")
                  : tr("Crew")
                : taskSummary
            }
            description={selected ? summary : undefined}
            onClose={() => setOpen(false)}
            width="max-w-sm"
          >
            {selected && <div data-crew="">{tree(true)}</div>}
            {selected ? taskList : taskRows}
          </Dialog>
        )}
      </div>
    </>
  );
}

export function Handoff({
  member,
  session,
  result,
  onSelect,
}: {
  member: Member;
  session: SessionEntity;
  result?: string;
  onSelect: (m: Member) => void;
}) {
  const { agentById } = useFactoryDirectory();
  return (
    <button
      type="button"
      onClick={() => onSelect(member)}
      className="my-1 flex w-full items-center gap-2 rounded-xl bg-card px-3 py-2.5 text-left text-[13px] shadow-(--shadow-border) focus-ring outline-none hover:bg-muted/50"
    >
      <span className="min-w-0 flex-1 space-y-1">
        <span className="flex flex-wrap items-center gap-2">
          <AgentAvatar agent={identity(member, session, agentById)} size={20} />
          <span className="min-w-0 truncate">
            {rich("Handed to {agent}", {
              agent: (
                <strong className="font-semibold">{shownName(member)}</strong>
              ),
            })}
          </span>
          <State member={member} />
          <Elapsed member={member} />
        </span>
        <span className="block pl-7 [overflow-wrap:anywhere]">
          {member.task}
        </span>
        {result && result !== member.task && member.endedAt && (
          <span className="line-clamp-2 pl-7 text-xs leading-5 [overflow-wrap:anywhere] text-muted-foreground">
            {result}
          </span>
        )}
      </span>
      <ChevronRight
        aria-hidden
        className="size-4 shrink-0 text-muted-foreground"
      />
    </button>
  );
}
