import {
  filePath,
  splitFiles,
  type JobFile,
} from "@lictory/machine-protocol/files";
import { shownName } from "./crew";
import { Handoff } from "./crew-rail";
import { memo, useMemo, type ReactNode } from "react";
import {
  AlertTriangle,
  Brain,
  Check,
  ChevronRight,
  CircleSlash,
  Dot,
  Download,
  FileMinus,
  FilePen,
  FilePlus,
  Info,
  MessageCircleQuestion,
  MessageSquareReply,
  Pause,
  Play,
  ShieldQuestion,
  Sparkles,
  SquareTerminal,
  Wrench,
  X,
} from "lucide-react";
import {
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
} from "@ui-sdk/react/collapsible";
import type {
  AgentEntity,
  SessionMemberEntity as Member,
  SessionEntity,
  SessionEventRow,
} from "@lictory/core/factory/entities";
import { cn } from "@lictory/core/lib/utils";
import { fileDiff, splitDiff } from "@lictory/platform/lib/patch";
import { PatchView } from "@lictory/platform/components/code/patch-view";
import { StatusChip } from "@lictory/ui/status-chip";
import { Markdown } from "@lictory/platform/components/items/markdown";
import {
  BriefingSummary,
  briefingLine,
  isBriefing,
} from "@lictory/platform/components/factory/briefing-summary";
import { SentFiles } from "@lictory/platform/components/factory/agent-files";
import { sentBackParts } from "@lictory/platform/components/factory/sent-back";
import {
  AgentAvatar,
  PersonAvatar,
} from "@lictory/platform/components/identity/actor";
import {
  intlLocale,
  msg,
  tr,
  trc,
  trServer,
  type Message,
} from "@lictory/core/i18n/text";
import { rich } from "@lictory/core/i18n/rich";

// A session's event log rendered like a coding agent's transcript: people's
// messages and the agent's answers in full, tool calls and commands folded
// to one line each, file changes as a list, requests and status as quiet
// lines. Every row sits on one grid: 8px steps, a 24px icon column, then
// the text.

type Data = Record<string, unknown>;
const str = (value: unknown) => (typeof value === "string" ? value : "");
const num = (value: unknown) => (typeof value === "number" ? value : null);

export type TranscriptItem =
  | { kind: "event"; event: SessionEventRow; files?: JobFile[] }
  // A tool call with its result, paired by call id.
  | { kind: "tool"; call: SessionEventRow; result: SessionEventRow | null };

// Pairs tool calls with their results; everything else stays in order.
export function transcriptItems(
  events: readonly SessionEventRow[],
  // The error shown under the transcript as its outcome.
  outcome?: string,
) {
  const results = new Map<string, SessionEventRow>();
  for (const event of events)
    if (event.type === "tool_result") {
      const id = str((event.data as Data).callId);
      if (id) results.set(id, event);
    }
  const paired = new Set<string>();
  const calls = new Map<string, Extract<TranscriptItem, { kind: "tool" }>>();
  const items: TranscriptItem[] = [];
  // A failed run reports its error, then the status that ends it with the
  // same words: the error is shown once.
  let files: JobFile[] = [];
  const errors = new Set(outcome ? [outcome] : []);
  for (const event of events) {
    const data = event.data as Data;
    if (
      event.type === "status" &&
      data.phase === "file" &&
      str(data.fileId) &&
      str(data.name)
    ) {
      files.push({ id: str(data.fileId), name: str(data.name) });
      continue;
    }
    // The summary is the agent's last message: its words are shown once.
    if (event.type === "summary") {
      const last = items.findLastIndex(
        (i) => i.kind === "event" && i.event.type === "message",
      );
      const said = items[last];
      if (
        said?.kind === "event" &&
        str((said.event.data as Data).text).trim() === str(data.text).trim()
      )
        items.splice(last, 1);
    }
    if (event.type === "summary" && files.length) {
      items.push({ kind: "event", event, files });
      files = [];
      continue;
    }
    const message = str(data.message).trim();
    if (event.type === "error" && message) errors.add(message);
    // A status without words shows nothing, so it takes no row.
    if (event.type === "status" && (!message || errors.has(message))) continue;
    if (event.type === "tool_call") {
      const id = str((event.data as Data).callId);
      const result = results.get(id) ?? null;
      if (result) paired.add(id);
      // A call reported again, with more of its input, is the same call.
      const known = id ? calls.get(id) : undefined;
      if (known) {
        known.call = event;
        continue;
      }
      const item = { kind: "tool" as const, call: event, result };
      if (id) calls.set(id, item);
      items.push(item);
    } else if (event.type === "tool_result") {
      if (!paired.has(str((event.data as Data).callId)))
        items.push({ kind: "event", event });
    } else items.push({ kind: "event", event });
  }
  if (files.length) {
    const event = events.findLast(
      (e) => e.type === "status" && (e.data as Data).phase === "file",
    )!;
    items.push({ kind: "event", event, files });
  }
  return items;
}

function Downloads({
  sessionId,
  files,
}: {
  sessionId: string;
  files?: JobFile[];
}) {
  if (!files?.length) return null;
  return (
    <ul aria-label={tr("Files from the agent")} className="mt-2 space-y-1">
      {files.map((file) => (
        <li key={file.id}>
          <a
            download={file.name}
            href={filePath(sessionId, encodeURIComponent(file.id))}
            className="inline-flex max-w-full items-center gap-2 rounded-md bg-muted px-3 py-2 text-[13px] font-medium wrap-anywhere underline-offset-2 focus-ring outline-none hover:underline"
          >
            <Download className="size-3.5 shrink-0" aria-hidden />
            {file.name}
          </a>
        </li>
      ))}
    </ul>
  );
}

// "src/app.ts, line 12 before the change", as the agent was told it.
function lineLabel(where: string) {
  const [, path, line, before] =
    /^(.*), line (\d+)( before the change)?$/s.exec(where) ?? [];
  if (path === undefined || line === undefined) return where;
  return before
    ? tr("{path}, line {line} before the change", { path, line })
    : tr("{path}, line {line}", { path, line });
}

// What a person told an agent: their words, the lines of a change they are
// about, and the files that came with them.
export function PersonWords({ text }: { text: string }) {
  const { text: said, files } = splitFiles(text);
  const { words, lines } = sentBackParts(said);
  return (
    <>
      {words && (
        <Markdown
          source={words}
          answer
          // Line breaks count, also in words that were not written as Markdown.
          className="text-[13px] leading-6 [overflow-wrap:anywhere] [&_br]:hidden [&_li]:whitespace-pre-line [&_p]:my-2 [&_p]:whitespace-pre-line"
        />
      )}
      {lines.length > 0 && (
        <ul
          aria-label={tr("The lines this is about")}
          className="mt-2 space-y-1.5 border-t pt-2 text-xs leading-5"
        >
          {lines.map(({ where, quote }, index) => (
            <li key={index}>
              <span className="block wrap-anywhere text-muted-foreground">
                {lineLabel(where)}
              </span>
              {quote && (
                <code className="block font-mono wrap-anywhere">{quote}</code>
              )}
            </li>
          ))}
        </ul>
      )}
      <SentFiles files={files} />
    </>
  );
}

export const TranscriptRow = memo(function TranscriptRow({
  item,
  member,
  members,
  onSelect,
  session,
  agent,
  memberName,
}: {
  item: TranscriptItem;
  member?: Member;
  members?: readonly Member[];
  onSelect?: (m: Member) => void;
  session: SessionEntity;
  agent: AgentEntity | undefined;
  memberName: (id: string | null | undefined) => string;
}) {
  if (
    member &&
    onSelect &&
    (item.kind === "tool" || item.event.type === "tool_result")
  ) {
    const result = (item.kind === "tool" ? item.result : item.event)?.data as
      Data | undefined;
    const id =
      str(result?.childId) ||
      (item.kind === "tool" ? str((item.call.data as Data).childId) : "");
    const child =
      id &&
      members?.find((m) => m.generation === member.generation && m.id === id);
    if (child)
      return (
        <Handoff
          member={child}
          session={session}
          onSelect={onSelect}
          result={str(result?.output)}
        />
      );
  }
  if (
    item.kind === "tool" &&
    session.taskCount > 0 &&
    item.result &&
    !(item.result.data as Data).isError &&
    /(?:^|[_.:])(startAgentTask|waitForAgentTasks|listAgentTasks)$/.test(
      str((item.call.data as Data).name),
    )
  )
    return null;
  if (item.kind === "tool")
    return <ToolRow call={item.call} result={item.result} />;
  const { event } = item;
  const data = event.data as Data;
  const author = member && member.kind !== "lead" ? member : agent;
  const authorName =
    member && member.kind !== "lead" ? shownName(member) : agent?.name;
  switch (event.type) {
    case "user_message": {
      const name = str(data.authorName) || memberName(str(data.authorId));
      return (
        <div className="flex justify-end gap-2 py-1">
          <div className="max-w-[85%] rounded-2xl rounded-tr-md bg-muted px-3.5 py-2">
            <div className="mb-0.5 text-xs font-medium text-muted-foreground">
              {str(data.viaAgent)
                ? tr("{name} via {agent}", { name, agent: str(data.viaAgent) })
                : name}
            </div>
            <PersonWords text={str(data.text)} />
          </div>
          <PersonAvatar
            person={{ id: str(data.authorId) || name, name }}
            size={24}
            className="mt-1"
          />
        </div>
      );
    }
    case "context": {
      // Given an item without a word: who gave it, not a message.
      if (data.source === "item")
        return (
          <Line emphasis icon={<Play />}>
            {trServer(str(data.summary))}
          </Line>
        );
      // What Lictory told the agent besides a person's words: its briefing
      // (role, Context, memory), where it was asked and
      // the quoted conversation, or a policy's task. Lictory's text, never
      // shown as anyone's message.
      const summary =
        trServer(str(data.summary)) ||
        (isBriefing(data.briefing) ? briefingLine(data.briefing) : "");
      return (
        <Fold
          icon={<Info />}
          title={tr("What {agent} was told", {
            agent: agent?.name ?? tr("the agent"),
          })}
          sans
          detail={
            summary ? (
              <span className="hidden min-w-0 truncate text-muted-foreground sm:block">
                {summary}
              </span>
            ) : undefined
          }
        >
          {summary && (
            <p className="mb-1.5 text-xs text-muted-foreground sm:hidden">
              {summary}
            </p>
          )}
          {isBriefing(data.briefing) && (
            <BriefingSummary
              briefing={data.briefing}
              agent={agent}
              sessionId={session.id}
            />
          )}
          {str(data.text) && (
            <p className="rounded-lg bg-muted/60 p-2.5 text-xs leading-5 whitespace-pre-wrap text-muted-foreground">
              {str(data.text)}
            </p>
          )}
        </Fold>
      );
    }
    case "message":
      return (
        <div className="flex gap-2 py-1">
          <span className="grid w-6 shrink-0 justify-items-center pt-0.5">
            {author ? (
              <AgentAvatar
                agent={{ ...author, name: authorName ?? author.name }}
                size={20}
              />
            ) : (
              <Sparkles className="size-4 text-muted-foreground" aria-hidden />
            )}
          </span>
          <div className="min-w-0 flex-1 text-[13px] leading-6">
            <Markdown source={str(data.text)} answer />
          </div>
        </div>
      );
    case "reasoning":
      return (
        <Fold icon={<Brain />} title={tr("Thinking")} sans>
          <p className="text-xs leading-5 whitespace-pre-wrap text-muted-foreground">
            {str(data.text)}
          </p>
        </Fold>
      );
    case "command":
      return <CommandRow data={data} />;
    case "file_change":
      return <FileChanges data={data} />;
    case "approval_request": {
      // The request is answered in the banner above the composer; here it
      // stays as a record of what was asked.
      const pending = session.approvals.some(
        (a) =>
          a.id === str(data.approvalId) || a.requestKey === str(data.requestId),
      );
      return (
        <Line
          icon={
            str(data.tool) ? (
              <ShieldQuestion className="text-warning" />
            ) : (
              <MessageCircleQuestion className="text-primary" />
            )
          }
        >
          <span className="text-foreground">
            {rich(
              str(data.tool)
                ? "{agent} asked to approve {title}"
                : "{agent} asked {title}",
              {
                agent: authorName ?? tr("The agent"),
                title: (
                  <span className="font-medium">
                    {str(data.title).replace(`${author?.name} asks — `, "")}
                  </span>
                ),
              },
            )}
          </span>
          {str(data.reason) && (
            <span className="block text-muted-foreground">
              {str(data.reason)}
            </span>
          )}
          {pending && (
            <span className="block text-muted-foreground">
              {tr("Waiting for an answer below.")}
            </span>
          )}
        </Line>
      );
    }
    case "approval_answer":
      return (
        <Line
          icon={
            data.decision === "approve" ? (
              <Check className="text-success" />
            ) : data.decision === "answer" ? (
              <MessageSquareReply className="text-foreground" />
            ) : data.question ? (
              <X className="text-muted-foreground" />
            ) : (
              <X className="text-destructive" />
            )
          }
        >
          {rich(
            data.decision === "approve"
              ? "{name} approved “{title}”"
              : data.decision === "answer"
                ? "{name} answered “{title}”"
                : data.question
                  ? "{name} dismissed “{title}”"
                  : "{name} denied “{title}”",
            {
              name: (
                <span className="font-medium text-foreground">
                  {str(data.byName)}
                </span>
              ),
              title: str(data.title),
            },
          )}
          {str(data.note) && `: ${str(data.note)}`}
        </Line>
      );
    case "status": {
      if (data.phase === "tasks")
        return (
          <Line icon={<Play />}>
            {tr("The wait ended. The lead can review the task results.")}
          </Line>
        );
      if (data.phase === "parked" && session.waitingForTasks) return null;
      if (item.files)
        return <Downloads sessionId={session.id} files={item.files} />;
      if (!str(data.message)) return null;
      // A person's own act (started, interrupted, canceled, retried) is a
      // decision in the conversation, not log noise: it reads at message
      // weight with an icon that says what happened.
      const steering = typeof data.byId === "string";
      return (
        <Line
          emphasis={steering}
          icon={
            !steering ? (
              <Dot />
            ) : data.phase === "canceled" ? (
              <CircleSlash className="text-foreground" />
            ) : data.phase === "interrupt_requested" ? (
              <Pause className="text-foreground" />
            ) : (
              <Play className="text-foreground" />
            )
          }
        >
          {trServer(str(data.message))}
        </Line>
      );
    }
    case "error":
      return (
        <div className="flex gap-2 rounded-lg bg-destructive/8 px-2 py-2 text-[13px] ring-1 ring-destructive/20">
          <span className="grid w-6 shrink-0 justify-items-center pt-0.5">
            <AlertTriangle className="size-3.5 text-destructive" aria-hidden />
          </span>
          <p className="min-w-0 whitespace-pre-wrap">
            {trServer(str(data.message))}
          </p>
        </div>
      );
    case "summary":
      return (
        <div className="rounded-xl bg-card px-4 py-3 shadow-(--shadow-border)">
          <div className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
            <Sparkles className="size-3.5" aria-hidden />{" "}
            {tr("Summary from the agent")}
          </div>
          <div className="text-[13px] leading-6">
            <Markdown source={str(data.text)} answer />
          </div>
          <Downloads sessionId={session.id} files={item.files} />
        </div>
      );
    case "tool_result":
      return <ToolRow call={null} result={event} />;
    default:
      return null;
  }
});

// A quiet line of the log in the same columns as every row: a 24px icon
// column, then the text.
function Line({
  icon,
  emphasis = false,
  children,
}: {
  icon: ReactNode;
  // A person's decision: full text color and size.
  emphasis?: boolean;
  children: ReactNode;
}) {
  return (
    <div
      className={cn(
        "flex min-h-8 items-start gap-2 py-1.5 leading-5",
        emphasis
          ? "text-[13px] font-medium text-foreground"
          : "text-xs text-muted-foreground",
      )}
    >
      <span
        aria-hidden
        className="grid h-5 w-6 shrink-0 place-items-center [&_svg]:size-3.5"
      >
        {icon}
      </span>
      <p className="min-w-0 flex-1">{children}</p>
    </div>
  );
}

function Fold({
  icon,
  title,
  detail,
  tone,
  sans = false,
  children,
}: {
  icon: ReactNode;
  title: ReactNode;
  detail?: ReactNode;
  tone?: "danger";
  // Lictory's words (context, thinking) rather than a command or a tool.
  sans?: boolean;
  children: ReactNode;
}) {
  return (
    <Collapsible>
      <CollapsibleTrigger
        className={cn(
          "group flex h-8 w-full min-w-0 items-center gap-2 rounded-md pr-2 text-left text-xs focus-ring-inset outline-none hover:bg-muted/60",
          tone === "danger" ? "text-destructive" : "text-muted-foreground",
        )}
      >
        <span
          aria-hidden
          className="grid w-6 shrink-0 place-items-center [&_svg]:size-3.5"
        >
          {icon}
        </span>
        <span
          className={cn(
            "min-w-0 flex-1 truncate",
            sans
              ? "text-[13px] text-muted-foreground"
              : "font-mono text-[12px] text-foreground/85",
          )}
        >
          {title}
        </span>
        {detail}
        <ChevronRight
          aria-hidden
          className="size-3.5 shrink-0 transition-transform duration-150 group-data-open:rotate-90 motion-reduce:transition-none"
        />
      </CollapsibleTrigger>
      <CollapsiblePanel className="mt-1 mb-2 ml-8">{children}</CollapsiblePanel>
    </Collapsible>
  );
}

const Output = ({ text }: { text: string }) =>
  text ? (
    <pre className="max-h-80 overflow-auto rounded-lg bg-muted/60 p-2.5 font-mono text-[11px] leading-4 whitespace-pre-wrap">
      {text}
    </pre>
  ) : (
    <p className="text-xs text-muted-foreground">{tr("No output.")}</p>
  );

function ToolRow({
  call,
  result,
}: {
  call: SessionEventRow | null;
  result: SessionEventRow | null;
}) {
  const c = (call?.data ?? {}) as Data;
  const r = (result?.data ?? {}) as Data;
  const failed = r.isError === true;
  const title = str(c.summary) || str(c.name) || tr("Tool result");
  return (
    <Fold
      icon={<Wrench />}
      title={title}
      tone={failed ? "danger" : undefined}
      detail={
        !result ? (
          <span className="shrink-0 text-xs">{tr("running…")}</span>
        ) : failed ? (
          <StatusChip tone="danger">{tr("Failed")}</StatusChip>
        ) : null
      }
    >
      {c.input !== undefined && (
        <pre className="mb-1.5 max-h-48 overflow-auto rounded-lg bg-muted/60 p-2.5 font-mono text-[11px] leading-4">
          {JSON.stringify(c.input, null, 2)}
        </pre>
      )}
      {result && <Output text={str(r.output)} />}
    </Fold>
  );
}

function CommandRow({ data }: { data: Data }) {
  const exit = num(data.exitCode);
  const duration = num(data.durationMs);
  return (
    <Fold
      icon={<SquareTerminal />}
      title={`$ ${str(data.command).split("\n")[0]}`}
      tone={exit !== null && exit !== 0 ? "danger" : undefined}
      detail={
        <span className="shrink-0 text-xs tabular-nums">
          {exit === null ? "" : tr("exit {code}", { code: exit })}
          {duration !== null &&
            ` · ${(duration / 1000).toLocaleString(intlLocale(), {
              minimumFractionDigits: 1,
              maximumFractionDigits: 1,
              useGrouping: false,
            })} s`}
        </span>
      }
    >
      <Output text={str(data.output)} />
    </Fold>
  );
}

const fileIcons = {
  add: FilePlus,
  modify: FilePen,
  delete: FileMinus,
  rename: FilePen,
} as const;

const fileKinds: Record<keyof typeof fileIcons, Message> = {
  add: msg("add", "file change"),
  modify: msg("modify", "file change"),
  delete: msg("delete", "file change"),
  rename: msg("rename", "file change"),
};

type FileChange = {
  path?: string;
  kind?: keyof typeof fileIcons;
  additions?: number;
  deletions?: number;
};

// The files a step changed. The runner's last list carries line counts and
// the diff of the files that fit; each such file opens to its diff.
function FileChanges({ data }: { data: Data }) {
  const changes = Array.isArray(data.changes)
    ? (data.changes as FileChange[])
    : [];
  const diff = str(data.diff);
  const patches = useMemo(() => (diff ? splitDiff(diff) : null), [diff]);
  if (!changes.length) return null;
  return (
    <ul
      aria-label={tr("Files changed")}
      className="ml-8 overflow-hidden rounded-lg bg-card py-1 shadow-(--shadow-border)"
    >
      {changes.map((change, index) => {
        const shown = fileDiff(change, patches);
        const row = (
          <>
            <FileLabel change={change} />
            {shown?.kind === "binary" && (
              <span className="shrink-0 text-muted-foreground">
                {tr("Binary file")}
              </span>
            )}
            {shown?.kind === "too large" && (
              <span className="shrink-0 text-muted-foreground">
                {tr("Too large")}
              </span>
            )}
          </>
        );
        return (
          <li key={`${change.path}-${index}`}>
            {shown?.kind === "diff" ? (
              <Collapsible>
                <CollapsibleTrigger className="group flex h-7 w-full items-center gap-2 px-2.5 text-left text-xs focus-ring-inset outline-none hover:bg-muted/60">
                  {row}
                  <ChevronRight
                    aria-hidden
                    className="size-3.5 shrink-0 text-muted-foreground transition-transform duration-150 group-data-open:rotate-90 motion-reduce:transition-none"
                  />
                </CollapsibleTrigger>
                <CollapsiblePanel>
                  <PatchView
                    patch={shown.hunks}
                    label={tr("Diff of {path}", { path: change.path ?? "" })}
                    className="max-h-96"
                  />
                </CollapsiblePanel>
              </Collapsible>
            ) : (
              <div className="flex h-7 items-center gap-2 px-2.5 text-xs">
                {row}
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function FileLabel({ change }: { change: FileChange }) {
  const Icon = fileIcons[change.kind ?? "modify"] ?? FilePen;
  const counted =
    typeof change.additions === "number" &&
    typeof change.deletions === "number";
  return (
    <>
      <Icon
        aria-hidden
        className={cn(
          "size-3.5 shrink-0",
          change.kind === "add" && "text-success",
          change.kind === "delete" && "text-destructive",
          (change.kind === "modify" || change.kind === "rename") &&
            "text-muted-foreground",
        )}
      />
      <span className="sr-only">
        {change.kind && trc("file change", fileKinds[change.kind])}
      </span>
      <span className="min-w-0 flex-1 truncate font-mono text-[12px]">
        {change.path}
      </span>
      {counted && (
        <span className="shrink-0 font-mono tabular-nums">
          <span className="text-success">+{change.additions}</span>{" "}
          <span className="text-destructive">−{change.deletions}</span>
        </span>
      )}
    </>
  );
}
