import { useEffect, useId, useRef, useState } from "react";
import { FolderGit2, FolderKanban } from "lucide-react";
import { callCapability } from "@lictory/core/capabilities/client";
import { paths } from "@lictory/core/lib/paths";
import { cn } from "@lictory/core/lib/utils";
import { Button } from "@lictory/ui/button";
import { Kbd } from "@lictory/ui/primitives";
import { Link, useRouter } from "@lictory/platform/lib/navigation";
import { AgentAvatar } from "@lictory/platform/components/identity/actor";
import { useCodeHosts } from "@lictory/platform/components/code/store";
import { useAgentFiles } from "@lictory/platform/components/factory/agent-files";
import {
  Chip,
  useAgentSetup,
} from "@lictory/platform/components/factory/agent-setup";
import {
  canSend,
  ChatField,
  useDraftText,
} from "@lictory/platform/components/factory/chat-field";
import { factoryPaths } from "@lictory/platform/components/factory/paths";
import { useFactory } from "@lictory/platform/components/factory/store";
import {
  taskChoices,
  type TaskChoice,
  type TaskMissing,
  lastKey,
} from "@lictory/platform/components/factory/task-choices";
import { Place } from "@lictory/platform/components/workspace/place";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import { useShell } from "@lictory/platform/components/workspace/shell";
import { errorText, tr } from "@lictory/core/i18n/text";

// A task in one step (the `startTask` capability): what should be done, by
// which agent, in which repository. The same field on Home and in the New
// task dialog, so an unfinished sentence is in both.

const MAX_PROMPT = 20_000;

function lastChoice(personalKey: string): TaskChoice {
  try {
    const value: unknown = JSON.parse(
      localStorage.getItem(lastKey(personalKey)) ?? "{}",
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
  const [text, write, forget] = useDraftText(`new-task:${personalKey}`);
  const files = useAgentFiles(`new-task:${personalKey}`);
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
  const setup = useAgentSetup(agent, {
    projectId: project?.id,
    ready: !missing,
  });
  // An agent that works in Lictory has no machine to put files on.
  const takesFiles = agent?.kind === "runner";
  const waits = setup.model ? setup.waits : choices.waits;
  const canStart =
    loaded &&
    !missing &&
    !setup.problem &&
    !!text.trim() &&
    canSend(text, MAX_PROMPT, takesFiles ? files : undefined) &&
    !pending;
  const start = async () => {
    if (!canStart || !agent) return;
    setPending(true);
    setError(undefined);
    const input = {
      organizationId: organization.id,
      agentId: agent.id,
      prompt: text.trim(),
      ...setup.input,
      ...(takesFiles && files.ids.length ? { files: files.ids } : {}),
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
      try {
        localStorage.setItem(
          lastKey(personalKey),
          JSON.stringify({
            agentId: agent.id,
            repositoryId: repository?.id,
            projectId: project?.id,
          } satisfies TaskChoice),
        );
      } catch {
        // Storage may be unavailable; the next task starts from the usual.
      }
      setup.remember();
      forget();
      if (takesFiles) files.clear();
      setStarted(task);
    } catch (e) {
      setError(errorText(e, tr("The request failed. Try again.")));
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
      <Place projectId={project?.id}>
        <ChatField
          value={text}
          onValueChange={(value) => {
            write(value);
            setError(undefined);
          }}
          files={takesFiles ? files : undefined}
          atMenu={setup.atMenu}
          onSubmit={() => void start()}
          label={label}
          labelledBy={labelledBy}
          describedBy={error || setup.problem ? errorId : undefined}
          placeholder={placeholder}
          maxLength={MAX_PROMPT}
          autoFocus={autoFocus}
          disabled={pending}
          minHeight={large ? "9rem" : "5.5rem"}
          action={
            <>
              <span
                aria-hidden
                className={cn(
                  "transition-opacity duration-150 max-sm:hidden",
                  !canStart && "opacity-0",
                )}
              >
                <Kbd>↵</Kbd>
              </span>
              <Button type="submit" disabled={!canStart}>
                {pending ? tr("Starting…") : tr("Start")}
              </Button>
            </>
          }
        >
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
                  label={tr("Agent")}
                  value={agent.id}
                  onChange={(agentId) => setPicked({ ...picked, agentId })}
                  options={choices.agents.map((a) => ({
                    value: a.id,
                    label: a.name,
                    icon: <AgentAvatar agent={a} size={16} />,
                  }))}
                />
              )}
              {setup.row}
              {repository && (
                <Chip
                  label={tr("Repository")}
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
                  label={tr("Project")}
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
        </ChatField>
      </Place>
      {error || setup.problem ? (
        <p
          id={errorId}
          role="alert"
          className="mt-2 px-1 text-[13px] text-destructive"
        >
          {error ?? setup.problem}
        </p>
      ) : (
        text.trim() &&
        (setup.notice ? (
          <p className="mt-2 px-1 text-xs text-muted-foreground">
            {setup.notice}
          </p>
        ) : (
          waits && (
            <p className="mt-2 px-1 text-xs text-muted-foreground">
              {tr(
                "No machine that runs {agent} is online. It starts when one is.",
                { agent: agent!.name },
              )}
            </p>
          )
        ))
      )}
    </form>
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
      text: tr("Agents work on a machine of yours."),
      action: tr("Connect a machine"),
      href: factoryPaths.addMachine(org),
    },
    repository: {
      text: tr("Agents need a repository to work in."),
      action: tr("Connect a repository"),
      href: paths.settings(org, "code"),
      admin: true,
    },
    agent: {
      text: tr("No agent works here yet."),
      action: tr("Add an agent"),
      href: factoryPaths.newAgent(org),
    },
    project: {
      text: tr("A task belongs to a project."),
      action: tr("Create a project"),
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
        <> {tr("Ask an administrator to connect one.")}</>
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
