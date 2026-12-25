import { Listbox, ListboxItem } from "@ui-sdk/react/listbox";
import {
  MAX_CREW,
  ways,
  guest,
  type CrewChoice,
} from "@lictory/machine-protocol/events";
import {
  canLead,
  missingCrew,
  TaskHow,
  PlanModel,
  useCrewOptions,
  type Plan,
} from "./crew-picker";
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { FolderGit2, FolderKanban } from "lucide-react";
import { callCapability } from "@lictory/core/capabilities/client";
import { paths } from "@lictory/core/lib/paths";
import { cn } from "@lictory/core/lib/utils";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupTextarea,
} from "@lictory/ui/ai/input-group";
import { Button } from "@lictory/ui/button";
import {
  DropdownSelect,
  DropdownSelectOption,
} from "@lictory/ui/dropdown-select";
import { Kbd } from "@lictory/ui/primitives";
import { Link, useRouter } from "@lictory/platform/lib/navigation";
import { AgentAvatar } from "@lictory/platform/components/identity/actor";
import { useCodeHosts } from "@lictory/platform/components/code/store";
import { factoryPaths } from "@lictory/platform/components/factory/paths";
import { useFactory } from "@lictory/platform/components/factory/store";
import {
  taskChoices,
  type TaskChoice,
  type TaskMissing,
} from "@lictory/platform/components/factory/task-choices";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import { useShell } from "@lictory/platform/components/workspace/shell";

// A task in one step (the `startTask` capability): what should be done, by
// which agent, in which repository. The same field on Home and in the New
// task dialog, so an unfinished sentence is in both.

const isMac = () =>
  typeof navigator !== "undefined" &&
  /Mac|iP(hone|ad)/.test(navigator.platform);

const draftKey = (organizationId: string) =>
  `lictory:new-task:${organizationId}`;
const lastKey = (organizationId: string) =>
  `lictory:last-task:${organizationId}`;

function stored(storage: "sessionStorage" | "localStorage", key: string) {
  try {
    return window[storage].getItem(key);
  } catch {
    return null;
  }
}
function store(
  storage: "sessionStorage" | "localStorage",
  key: string,
  value: string,
) {
  try {
    window[storage].setItem(key, value);
  } catch {
    // Storage may be unavailable; the open field still holds the text.
  }
}
function lastChoice(organizationId: string): TaskChoice {
  try {
    const value: unknown = JSON.parse(
      stored("localStorage", lastKey(organizationId)) ?? "{}",
    );
    return value && typeof value === "object" ? value : {};
  } catch {
    return {};
  }
}

// How long the item may take to reach this browser before its page opens
// without it.
const ARRIVAL_MS = 4000;

export function TaskComposer({
  label,
  labelledBy,
  placeholder,
  quiet = false,
  autoFocus = false,
  large = false,
  onLeave,
}: {
  // Its name: words of its own, or the heading above it.
  label?: string;
  labelledBy?: string;
  placeholder: string;
  // Says what is missing only once something is written.
  quiet?: boolean;
  autoFocus?: boolean;
  // Room for several lines before it grows.
  large?: boolean;
  // The task started, or the person follows a link to set something up.
  onLeave?: () => void;
}) {
  const { organization, projects, items, userId, isAdmin, directory } =
    useWorkspace();
  const { project: context } = useShell();
  const { agents, runners, complete } = useFactory();
  const { repositories, complete: hostsComplete } = useCodeHosts();
  const router = useRouter();
  const personalKey = JSON.stringify([organization.id, userId]);
  const [text, setText] = useState(
    () => stored("sessionStorage", draftKey(personalKey)) ?? "",
  );
  const [picked, setPicked] = useState<TaskChoice>({});
  const [last] = useState(() => lastChoice(personalKey));
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  // One id per exact request: pressing Start again after a lost answer
  // returns the task that was created, a changed one is another task.
  const request = useRef({ content: "", mutationId: "" });
  const errorId = useId();
  // The item's page opens once the item is synchronized here, so it never
  // says for a moment that the task does not exist.
  const [started, setStarted] = useState<{ workItemId: string; key: string }>();
  const arrived = !!started && items.some((i) => i.id === started.workItemId);
  useEffect(() => {
    if (!started) return;
    const open = () => {
      onLeave?.();
      router.push(
        paths.item(
          organization.slug,
          started.key.slice(0, started.key.lastIndexOf("-")),
          started.key,
          new URLSearchParams({ tab: "activity" }),
        ),
      );
    };
    const timer = setTimeout(open, arrived ? 0 : ARRIVAL_MS);
    return () => clearTimeout(timer);
  }, [started, arrived, onLeave, router, organization.slug]);

  const loaded = complete && hostsComplete;
  const choices = taskChoices({
    agents,
    runners,
    repositories,
    projects,
    userId,
    hosted: organization.parts.work && directory.ai.connected,
    picked,
    last,
    contextProjectId: context?.id,
  });
  const { agent, repository, project, missing } = choices;
  const supports = !!agent && canLead(agent) && !missing;
  const [plans, setPlans] = useState<Record<string, Plan>>({});
  const savedKey = `lictory:crew:${personalKey}:${agent?.id}`;
  const remembered = useMemo(() => rememberedPlan(savedKey), [savedKey]);
  const plan = plans[savedKey] ??
    remembered ?? {
      way: agent?.way ?? "solo",
      crew: agent?.crew ?? [],
    };
  const changePlan = (next: Plan) => {
    setPlans({ ...plans, [savedKey]: next });
    setError(undefined);
  };
  const [mention, setMention] = useState<{
    start: number;
    end: number;
    term: string;
  }>();
  const [index, setIndex] = useState(0);
  const field = useRef<HTMLTextAreaElement>(null);
  const listId = useId();
  const offer = supports && !!mention && plan.crew.length < MAX_CREW;
  const models = useCrewOptions(
    agent,
    plan,
    project?.id,
    supports && (offer || plan.way !== "solo"),
  );
  const matches = offer
    ? models.options
        .filter((o) =>
          [o.label, o.hint, o.keywords].some((word) =>
            word?.toLowerCase().includes(mention.term),
          ),
        )
        .slice(0, 8)
    : [];
  const problem = supports ? missingCrew(plan) : undefined;
  const canStart = loaded && !missing && !problem && !!text.trim() && !pending;
  const [draft, setDraft] = useState<Exclude<CrewChoice, string>>();
  const add = (choice: CrewChoice) => {
    if (typeof choice !== "string" && !choice.model) {
      setDraft(choice);
      return;
    }
    setDraft(undefined);
    changePlan({
      way: plan.way === "solo" ? "crew" : plan.way,
      crew: [...plan.crew, choice],
    });
  };
  const invite = (choice: CrewChoice) => {
    if (!mention) return;
    add(choice);
    write(text.slice(0, mention.start) + text.slice(mention.end));
    const at = mention.start;
    setMention(undefined);
    if (typeof choice !== "string" && !choice.model) return;
    requestAnimationFrame(() => {
      field.current?.focus();
      field.current?.setSelectionRange(at, at);
    });
  };
  function suggest(value: string, at: number) {
    const token = /(?:^|\s)@([^\s@]*)$/.exec(value.slice(0, at))?.[1];
    setMention(
      token === undefined
        ? undefined
        : { start: at - token.length - 1, end: at, term: token.toLowerCase() },
    );
    setIndex(0);
  }

  const write = (next: string) => {
    setText(next);
    store("sessionStorage", draftKey(personalKey), next);
  };
  const start = async () => {
    if (!canStart || !agent) return;
    setPending(true);
    setError(undefined);
    const input = {
      organizationId: organization.id,
      agentId: agent.id,
      prompt: text.trim(),
      ...(supports
        ? { way: plan.way, crew: plan.way === "solo" ? [] : plan.crew }
        : {}),
      ...(project ? { projectId: project.id } : {}),
      ...(repository ? { repositoryId: repository.id } : {}),
    };
    const content = JSON.stringify(input);
    if (request.current.content !== content)
      request.current = { content, mutationId: crypto.randomUUID() };
    try {
      const task = await callCapability<{ workItemId: string; key: string }>(
        "startTask",
        { ...input, mutationId: request.current.mutationId },
      );
      store(
        "localStorage",
        lastKey(personalKey),
        JSON.stringify({
          agentId: agent.id,
          repositoryId: repository?.id,
          projectId: project?.id,
        } satisfies TaskChoice),
      );
      store("sessionStorage", draftKey(personalKey), "");
      if (supports)
        store(
          "localStorage",
          savedKey,
          JSON.stringify({
            ...plan,
            crew: plan.way === "solo" ? [] : plan.crew,
          }),
        );
      setStarted(task);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setPending(false);
    }
  };

  return (
    <form
      data-task-composer
      onSubmit={(event) => {
        event.preventDefault();
        void start();
      }}
    >
      <InputGroup>
        <InputGroupTextarea
          data-autofocus={autoFocus ? "" : undefined}
          value={text}
          readOnly={pending}
          ref={field}
          onValueChange={(value) => {
            write(value);
            suggest(value, field.current?.selectionStart ?? value.length);
          }}
          onFocus={(e) => suggest(text, e.currentTarget.selectionStart)}
          onClick={(e) => suggest(text, e.currentTarget.selectionStart)}
          onBlur={(e) => {
            if (!document.getElementById(listId)?.contains(e.relatedTarget))
              setMention(undefined);
          }}
          aria-controls={offer ? listId : undefined}
          aria-activedescendant={
            matches[index] ? `${listId}-${index}` : undefined
          }
          maxLength={20_000}
          placeholder={placeholder}
          aria-label={label}
          aria-labelledby={labelledBy}
          aria-invalid={error ? true : undefined}
          aria-describedby={error || problem ? errorId : undefined}
          className={cn(
            "max-h-[40dvh] text-[15px]",
            large ? "min-h-36 sm:min-h-36" : "min-h-22 sm:min-h-22",
          )}
          onKeyDown={(event) => {
            if (offer && !event.nativeEvent.isComposing) {
              if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                setMention(undefined);
                return;
              }
              if (
                matches.length &&
                (event.key === "ArrowUp" || event.key === "ArrowDown")
              ) {
                event.preventDefault();
                const i =
                  (index +
                    (event.key === "ArrowDown" ? 1 : -1) +
                    matches.length) %
                  matches.length;
                setIndex(i);
                document
                  .getElementById(`${listId}-${i}`)
                  ?.scrollIntoView({ block: "nearest" });
                return;
              }
              if (
                matches[index] &&
                event.key === "Enter" &&
                !event.shiftKey &&
                !event.ctrlKey &&
                !event.metaKey
              ) {
                event.preventDefault();
                invite(matches[index].choice);
                return;
              }
            }
            if (event.key !== "Enter" || !(event.metaKey || event.ctrlKey))
              return;
            event.preventDefault();
            void start();
          }}
        />
        {offer && (
          <Listbox<string>
            id={listId}
            activation="manual"
            deselectable
            value={matches[index]?.value ?? null}
            onValueChange={(v) => {
              const option =
                v === null
                  ? matches[index]
                  : matches.find((o) => o.value === v);
              if (option) invite(option.choice);
            }}
            onBlur={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget))
                setMention(undefined);
            }}
            aria-label="Add to crew"
            className="mx-2 max-h-44 overflow-y-auto rounded-xl border bg-popover p-1 text-[13px]"
          >
            {matches.map((o, i) => (
              <ListboxItem
                key={o.value}
                value={o.value}
                label={o.label}
                id={`${listId}-${i}`}
                className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-muted data-highlighted:bg-muted data-selected:bg-muted"
              >
                {o.icon}
                <span className="truncate">{o.label}</span>
                <span className="ml-auto max-w-[50%] truncate text-xs text-muted-foreground">
                  {o.hint}
                </span>
              </ListboxItem>
            ))}
            {!matches.length && (
              <p className="p-2 text-xs text-muted-foreground">
                {models.query.error ??
                  (models.query.data
                    ? "No matching agents or models."
                    : "Looking for models…")}
              </p>
            )}
          </Listbox>
        )}
        <InputGroupAddon className="flex-wrap pt-1.5">
          {loaded && missing ? (
            (!quiet || text.trim()) && (
              <MissingLine
                missing={missing}
                isAdmin={isAdmin}
                org={organization.slug}
                onLeave={onLeave}
              />
            )
          ) : (
            <>
              {agent && (
                <Chip
                  label="Agent"
                  value={agent.id}
                  onChange={(agentId) => setPicked({ ...picked, agentId })}
                  options={choices.agents.map((a) => ({
                    value: a.id,
                    label: a.name,
                    icon: <AgentAvatar agent={a} size={16} />,
                  }))}
                />
              )}
              {supports && (
                <TaskHow
                  plan={plan}
                  onChange={changePlan}
                  add={add}
                  {...models}
                />
              )}
              {repository && (
                <Chip
                  label="Repository"
                  value={repository.id}
                  onChange={(repositoryId) =>
                    setPicked({ ...picked, repositoryId, projectId: null })
                  }
                  options={choices.repositories.map((r) => ({
                    value: r.id,
                    label: r.fullName,
                    icon: <FolderGit2 aria-hidden />,
                  }))}
                />
              )}
              {project && choices.projects.length > 1 && (
                <Chip
                  label="Project"
                  value={project.id}
                  onChange={(projectId) => setPicked({ ...picked, projectId })}
                  options={choices.projects.map((p) => ({
                    value: p.id,
                    label: p.name,
                    icon: <FolderKanban aria-hidden />,
                  }))}
                />
              )}
            </>
          )}
          <span className="ml-auto flex items-center gap-2.5">
            <span
              aria-hidden
              className={cn(
                "transition-opacity duration-150 max-sm:hidden",
                !canStart && "opacity-0",
              )}
            >
              <Kbd>{isMac() ? "⌘↵" : "Ctrl ↵"}</Kbd>
            </span>
            <Button type="submit" disabled={!canStart}>
              {pending ? "Starting…" : "Start"}
            </Button>
          </span>
        </InputGroupAddon>
      </InputGroup>
      {error || problem ? (
        <p
          id={errorId}
          role="alert"
          className="mt-2 px-1 text-[13px] text-destructive"
        >
          {error ?? problem}
        </p>
      ) : (
        choices.waits &&
        text.trim() && (
          <p className="mt-2 px-1 text-xs text-muted-foreground">
            No machine that runs {agent!.name} is online. It starts when one is.
          </p>
        )
      )}
      {draft && (
        <PlanModel
          draft={draft}
          crew={plan.crew}
          onAdd={add}
          onClose={() => setDraft(undefined)}
        />
      )}
    </form>
  );
}

// One choice of the task, as quiet as the text around it; a plain label
// when there is nothing else to choose.
function Chip({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: { value: string; label: string; icon: ReactNode }[];
}) {
  const only = options.length === 1 ? options[0] : undefined;
  if (only)
    return (
      <span
        title={label}
        className="inline-flex h-7 min-w-0 items-center gap-1.5 px-1.5 text-xs text-muted-foreground [&_svg]:size-3.5 [&_svg]:shrink-0"
      >
        <span className="sr-only">{label}: </span>
        {only.icon}
        <span className="truncate">{only.label}</span>
      </span>
    );
  return (
    <DropdownSelect
      aria-label={label}
      value={value}
      onValueChange={onChange}
      size="sm"
      variant="secondary"
      className="max-w-60"
    >
      {options.map((o) => (
        <DropdownSelectOption key={o.value} value={o.value} label={o.label}>
          <span className="flex min-w-0 items-center gap-1.5">
            {o.icon}
            <span className="truncate">{o.label}</span>
          </span>
        </DropdownSelectOption>
      ))}
    </DropdownSelect>
  );
}

function MissingLine({
  missing,
  isAdmin,
  org,
  onLeave,
}: {
  missing: TaskMissing;
  isAdmin: boolean;
  org: string;
  onLeave?: () => void;
}) {
  const steps: Record<
    TaskMissing,
    { text: string; action: string; href: string; admin?: boolean }
  > = {
    machine: {
      text: "Agents work on a machine of yours.",
      action: "Connect a machine",
      href: factoryPaths.addMachine(org),
    },
    repository: {
      text: "Agents need a repository to work in.",
      action: "Connect a repository",
      href: paths.settings(org, "code"),
      admin: true,
    },
    agent: {
      text: "No agent works here yet.",
      action: "Add an agent",
      href: factoryPaths.newAgent(org),
    },
    project: {
      text: "A task belongs to a project.",
      action: "Create a project",
      href: paths.settings(org, "projects"),
      admin: true,
    },
  };
  const step = steps[missing];
  return (
    <span
      data-task-missing={missing}
      className="flex min-w-0 flex-wrap items-center gap-2 px-1.5 text-[13px]"
    >
      {step.text}
      {step.admin && !isAdmin ? (
        " Ask an administrator to connect one."
      ) : (
        <Button
          size="sm"
          variant="secondary"
          render={<Link href={step.href} onClick={onLeave} />}
        >
          {step.action}
        </Button>
      )}
    </span>
  );
}

function rememberedPlan(key: string): Plan | undefined {
  try {
    const raw = stored("localStorage", key);
    if (!raw) return;
    const value = JSON.parse(raw) as Plan;
    if (
      ways.includes(value.way) &&
      Array.isArray(value.crew) &&
      value.crew.length <= MAX_CREW &&
      value.crew.every(
        (c) => typeof c === "string" || guest.safeParse(c).success,
      )
    )
      return value;
  } catch {
    return;
  }
}
