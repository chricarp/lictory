import { useEffect, useId, useRef, useState, type ReactNode } from "react";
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
  const [text, setText] = useState(
    () => stored("sessionStorage", draftKey(organization.id)) ?? "",
  );
  const [picked, setPicked] = useState<TaskChoice>({});
  const [last] = useState(() => lastChoice(organization.id));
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
  const canStart = loaded && !missing && !!text.trim() && !pending;

  const write = (next: string) => {
    setText(next);
    store("sessionStorage", draftKey(organization.id), next);
  };
  const start = async () => {
    if (!canStart || !agent) return;
    setPending(true);
    setError(undefined);
    const input = {
      organizationId: organization.id,
      agentId: agent.id,
      prompt: text.trim(),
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
        lastKey(organization.id),
        JSON.stringify({
          agentId: agent.id,
          repositoryId: repository?.id,
          projectId: project?.id,
        } satisfies TaskChoice),
      );
      store("sessionStorage", draftKey(organization.id), "");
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
          onValueChange={write}
          maxLength={20_000}
          placeholder={placeholder}
          aria-label={label}
          aria-labelledby={labelledBy}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          className={cn(
            "max-h-[40dvh] text-[15px]",
            large ? "min-h-36 sm:min-h-36" : "min-h-22 sm:min-h-22",
          )}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || !(event.metaKey || event.ctrlKey))
              return;
            event.preventDefault();
            void start();
          }}
        />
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
      {error ? (
        <p
          id={errorId}
          role="alert"
          className="mt-2 px-1 text-[13px] text-destructive"
        >
          {error}
        </p>
      ) : (
        choices.waits &&
        text.trim() && (
          <p className="mt-2 px-1 text-xs text-muted-foreground">
            No machine that runs {agent!.name} is online. It starts when one is.
          </p>
        )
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
