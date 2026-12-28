import {
  ArrowUpLeft,
  ChevronRight,
  GitBranch,
  ListTree,
  Hourglass,
} from "lucide-react";
import type { SessionEntity } from "@lictory/core/factory/entities";
import { cn } from "@lictory/core/lib/utils";
import { Link } from "@lictory/platform/lib/navigation";
import { AgentAvatar } from "@lictory/platform/components/identity/actor";
import { SessionStateChip } from "@lictory/platform/components/shell/session-chip";
import { useFactoryDirectory, useSession } from "./store";
import {
  titleBeside,
  useItemKey,
  useSessionHref,
  useSessionStateOf,
} from "./parts";
import { tr, trServer } from "@lictory/core/i18n/text";
import { rich } from "@lictory/core/i18n/rich";

function ended(session: SessionEntity) {
  return (
    session.status === "completed" ||
    session.status === "failed" ||
    session.status === "canceled"
  );
}

function MergeStatus({
  lead,
  task,
}: {
  lead: SessionEntity;
  task: SessionEntity;
}) {
  if (
    !ended(lead) ||
    !ended(task) ||
    !task.workItemId ||
    !lead.integratedItems ||
    lead.integratedItems.includes(task.workItemId)
  )
    return null;
  return (
    <span className="shrink-0 text-xs font-medium text-muted-foreground">
      {tr("Not merged")}
    </span>
  );
}

export function ParentTask({ id, task }: { id: string; task: SessionEntity }) {
  const { session } = useSession(id);
  const href = useSessionHref();
  const key = useItemKey()(session?.workItemId ?? null);
  if (!session) return null;
  return (
    <Link
      href={href(session)}
      className="flex shrink-0 items-center gap-1.5 border-b px-4 py-2 text-xs text-muted-foreground focus-ring-inset outline-none hover:bg-muted/50 sm:px-6"
    >
      <ArrowUpLeft className="size-3.5 shrink-0" aria-hidden />
      <span className="shrink-0">{tr("Part of")}</span>{" "}
      <span className="shrink-0 font-mono">{key}</span>
      <span className="truncate font-medium text-foreground">
        {titleBeside(session.title, key)}
      </span>
      <MergeStatus lead={session} task={task} />
    </Link>
  );
}

export function TaskList({
  lead,
  tasks,
}: {
  lead: SessionEntity;
  tasks: SessionEntity[];
}) {
  const { agentById, runnerById } = useFactoryDirectory();
  const href = useSessionHref();
  const stateOf = useSessionStateOf();
  const keyOf = useItemKey();
  return tasks.map((task) => {
    const agent = agentById.get(task.agentId);
    const machine = task.runnerId ? runnerById.get(task.runnerId) : undefined;
    const key = keyOf(task.workItemId);
    const result = task.error ? trServer(task.error) : task.resultSummary;
    const detail = result ?? task.branch;
    return (
      <Link
        key={task.id}
        href={href(task)}
        className="block space-y-1.5 rounded-xl p-2.5 text-xs focus-ring-inset outline-none hover:bg-muted"
      >
        <span className="flex items-start gap-1">
          <span className="line-clamp-2 min-w-0 flex-1 text-[13px] leading-5 font-medium [overflow-wrap:anywhere]">
            {titleBeside(task.title, key)}
          </span>
          <ChevronRight
            aria-hidden
            className="mt-0.5 size-3.5 shrink-0 text-muted-foreground"
          />
        </span>
        <span className="flex items-center gap-1.5">
          {agent && <AgentAvatar agent={agent} size={16} />}
          <span className="truncate">{agent?.name ?? tr("Agent")}</span>
          {machine && (
            <span className="truncate text-muted-foreground">
              {tr("on {machine}", { machine: machine.name })}
            </span>
          )}
        </span>
        <span className="flex items-center justify-between gap-1">
          <SessionStateChip state={stateOf(task, agent)} />
          <span className="font-mono text-muted-foreground">{key}</span>
        </span>
        <MergeStatus lead={lead} task={task} />
        {detail && (
          <span
            title={detail}
            className={cn(
              "flex items-center gap-1 text-muted-foreground",
              task.error && "text-destructive",
            )}
          >
            {!result && <GitBranch aria-hidden className="size-3 shrink-0" />}
            <span
              className={
                result
                  ? "line-clamp-2 [overflow-wrap:anywhere]"
                  : "truncate font-mono"
              }
            >
              {detail}
            </span>
          </span>
        )}
      </Link>
    );
  });
}

export function StartedTasks({ tasks }: { tasks: SessionEntity[] }) {
  const href = useSessionHref();
  const keyOf = useItemKey();
  return (
    <div className="my-2 rounded-xl border bg-card px-3 py-2 text-[13px]">
      <p className="mb-1 flex items-center gap-2 font-medium">
        <ListTree aria-hidden className="size-4 text-muted-foreground" />
        {tr(
          { one: "Started {count} task", other: "Started {count} tasks" },
          { count: tasks.length },
        )}
      </p>
      {tasks.map((task) => {
        const key = keyOf(task.workItemId);
        return (
          <Link
            key={task.id}
            href={href(task)}
            className="flex items-center gap-2 rounded-md py-1 pl-6 focus-ring outline-none hover:underline"
          >
            <span className="shrink-0 font-mono text-xs text-muted-foreground">
              {key}
            </span>
            <span className="truncate">{titleBeside(task.title, key)}</span>
            <ChevronRight
              className="ml-auto size-3.5 shrink-0 text-muted-foreground"
              aria-hidden
            />
          </Link>
        );
      })}
    </div>
  );
}

export function TaskWait({ session }: { session: SessionEntity }) {
  const n = session.openTaskCount ?? 0;
  return (
    <p className="my-2 flex items-center gap-2 rounded-xl border bg-muted/30 px-3 py-2.5 text-[13px] leading-5">
      <Hourglass
        aria-hidden
        className="size-4 shrink-0 text-muted-foreground"
      />
      <span>
        {rich(
          !n
            ? "<strong>Resuming after tasks.</strong> It uses no machine meanwhile."
            : session.waitingForTasks?.mode === "next" && n > 1
              ? "<strong>Waiting for the next task.</strong> It uses no machine meanwhile."
              : {
                  one: "<strong>Waiting for {count} task.</strong> It uses no machine meanwhile.",
                  other:
                    "<strong>Waiting for {count} tasks.</strong> It uses no machine meanwhile.",
                },
          {
            count: n,
            strong: (text) => <strong className="font-medium">{text}</strong>,
          },
        )}
      </span>
    </p>
  );
}
