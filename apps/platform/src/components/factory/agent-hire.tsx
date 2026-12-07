import { useId, useState } from "react";
import {
  ArrowRight,
  ChevronRight,
  PencilLine,
  Plug,
  Workflow,
} from "lucide-react";
import { Textarea } from "@ui-sdk/react/textarea";
import {
  describeTrigger,
  responsibilityEventMeta,
  type ResponsibilityTrigger,
} from "@lictory/core/contracts/responsibilities";
import type { AgentEntity } from "@lictory/core/factory/entities";
import {
  roleTemplate,
  roleTemplates,
  templateTrigger,
  type RoleNeed,
  type RoleTemplate,
} from "@lictory/core/factory/roles";
import { HANDLE_MAX } from "@lictory/core/lib/handles";
import { paths } from "@lictory/core/lib/paths";
import { cn } from "@lictory/core/lib/utils";
import { Button } from "@lictory/ui/button";
import { Checkbox } from "@lictory/ui/checkbox";
import {
  DropdownSelect,
  DropdownSelectOption,
} from "@lictory/ui/dropdown-select";
import { Input, inputClass } from "@lictory/ui/input";
import {
  Link,
  usePathname,
  useRouter,
  useSearchParams,
} from "@lictory/platform/lib/navigation";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import { useCodeHosts } from "@lictory/platform/components/code/store";
import { useChannels } from "@lictory/platform/components/channels/store";
import { useFactory } from "@lictory/platform/components/factory/store";
import { Panel } from "@lictory/platform/components/shell/panel";
import { WORKS_IN_LICTORY } from "@lictory/platform/components/factory/agent-workplace";
import { factoryPaths } from "@lictory/platform/components/factory/paths";

// Hiring an agent from a role (docs/internals/agents-at-work.md#roles-you-can-hire).
// A role template prefills the "New agent" form, including the
// responsibilities it suggests; the person sees, changes or unticks every
// value before anything is created, and the agent, its steering and the
// ticked responsibilities are created together. Nothing links the agent to
// the template afterwards.

const browserZone = () => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
};

// The template's handle, or the first free variant of it ("lens_2"):
// agents and members of the organization share mentions.
export function useFreeHandle() {
  const { agents } = useFactory();
  const { directory } = useWorkspace();
  return (base: string) => {
    const taken = new Set([
      ...agents.map((a) => a.handle),
      ...directory.members.map((m) => m.handle).filter(Boolean),
    ]);
    if (!taken.has(base)) return base;
    for (let n = 2; ; n++) {
      const suffix = `_${n}`;
      const handle = `${base.slice(0, HANDLE_MAX - suffix.length)}${suffix}`;
      if (!taken.has(handle)) return handle;
    }
  };
}

// The roles to start from, and a blank form.
export function RolePicker({
  onPick,
  labelledBy,
}: {
  onPick: (template: RoleTemplate | null) => void;
  // A heading of the page that names the roles; the dialog says its own.
  labelledBy?: string;
}) {
  const ownId = useId();
  const headingId = labelledBy ?? ownId;
  return (
    <div className="space-y-3">
      {!labelledBy && (
        <p id={headingId} className="text-[13px] text-muted-foreground">
          Start from a role. You can change everything before you create it.
        </p>
      )}
      <ul aria-labelledby={headingId} className="grid gap-2 sm:grid-cols-2">
        {roleTemplates.map((template, index) => (
          <li key={template.id}>
            <button
              type="button"
              // The first role takes the dialog's first focus.
              {...(index === 0 && !labelledBy
                ? { "data-autofocus": true }
                : {})}
              onClick={() => onPick(template)}
              className="group flex h-full w-full items-start gap-3 rounded-lg px-3 py-2.5 text-left inset-ring inset-ring-border focus-ring transition-colors duration-100 outline-none hover:bg-muted"
            >
              <span aria-hidden className="text-lg leading-6">
                {template.avatar}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[13px] font-medium">
                  {template.title}
                </span>
                <span className="block text-xs leading-5 text-muted-foreground">
                  {template.summary}
                </span>
                <span className="mt-1 block text-[11px] text-muted-foreground">
                  {template.workplace === "hosted"
                    ? WORKS_IN_LICTORY
                    : "On a runner"}
                  {template.responsibilities.map((r) => (
                    <span key={r.key}>
                      {" · "}
                      {triggerPhrase(r.trigger)}
                    </span>
                  ))}
                </span>
              </span>
            </button>
          </li>
        ))}
        <li>
          <button
            type="button"
            onClick={() => onPick(null)}
            className="flex h-full w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-[13px] text-muted-foreground inset-ring inset-ring-border focus-ring transition-colors duration-100 outline-none hover:bg-muted hover:text-foreground"
          >
            <PencilLine aria-hidden className="size-4" />
            <span className="flex-1 font-medium">Start from scratch</span>
            <ChevronRight aria-hidden className="size-4" />
          </button>
        </li>
      </ul>
    </div>
  );
}

// The Factory's first run: the roles themselves, since an agent that works
// in Lictory needs nothing else. Picking one opens the prefilled form on the
// Agents page; a runner is only for agents that change code.
export function HireFirstAgent({
  onPick,
}: {
  // On the Agents page the dialog opens in place.
  onPick?: (template: RoleTemplate | null) => void;
} = {}) {
  const { organization } = useWorkspace();
  const router = useRouter();
  const org = organization.slug;
  const headingId = useId();
  return (
    <section
      aria-labelledby={headingId}
      data-hire-first-agent
      className="mx-auto w-full max-w-2xl space-y-4 py-6"
    >
      <div className="space-y-1">
        <h2 id={headingId} className="text-sm font-medium">
          Hire your first agent
        </h2>
        <p className="text-[13px] text-muted-foreground">
          Agents in Lictory need no setup. Coding agents need a{" "}
          <Link
            href={factoryPaths.runners(org)}
            className="rounded-sm font-medium text-foreground underline underline-offset-2 focus-ring outline-none"
          >
            runner
          </Link>
          .
        </p>
      </div>
      <RolePicker
        labelledBy={headingId}
        onPick={
          onPick ??
          ((template) =>
            router.push(
              `${factoryPaths.agents(org)}?new=1&role=${template?.id ?? "scratch"}`,
            ))
        }
      />
    </section>
  );
}

// "Every issue opened", "Weekdays 09:00": the trigger in a card's words.
function triggerPhrase(
  trigger: RoleTemplate["responsibilities"][number]["trigger"],
) {
  if (trigger.kind === "event")
    return responsibilityEventMeta[trigger.event].label;
  return describeTrigger(templateTrigger(trigger, "")).trim();
}

// One responsibility the form will add, as the person left it.
export type ResponsibilityDraft = {
  key: string;
  include: boolean;
  title: string;
  task: string;
  trigger: ResponsibilityTrigger;
  repositoryId: string | null;
  reportChannelId: string | null;
  report?: "required";
};

export function draftsFor(template: RoleTemplate): ResponsibilityDraft[] {
  const zone = browserZone();
  return template.responsibilities.map((r) => ({
    key: r.key,
    include: true,
    title: r.title,
    task: r.task,
    trigger: templateTrigger(r.trigger, zone),
    repositoryId: null,
    reportChannelId: null,
    report: r.report,
  }));
}

// What the hire submits: the ticked drafts, with the filters chosen and
// the agent's home project as their project.
export function draftsToInput(
  drafts: ResponsibilityDraft[],
  projectId: string | null,
) {
  return drafts
    .filter((d) => d.include)
    .map((d) => ({
      responsibilityId: crypto.randomUUID(),
      title: d.title,
      task: d.task,
      trigger:
        d.trigger.kind === "event"
          ? { ...d.trigger, repositoryId: d.repositoryId }
          : d.trigger,
      projectId,
      reportChannelId: d.reportChannelId,
    }));
}

// A ticked draft that still needs a choice the form must make.
export const draftMissing = (d: ResponsibilityDraft) =>
  d.include &&
  (!d.title.trim() ||
    !d.task.trim() ||
    (d.report === "required" && !d.reportChannelId));

// The responsibilities a role suggests, each tickable and editable in
// place. More can be added on the agent's page.
export function HireResponsibilities({
  drafts,
  onChange,
  projectName,
}: {
  drafts: ResponsibilityDraft[];
  onChange: (drafts: ResponsibilityDraft[]) => void;
  projectName: string | null;
}) {
  const headingId = useId();
  if (!drafts.length) return null;
  const update = (key: string, patch: Partial<ResponsibilityDraft>) =>
    onChange(drafts.map((d) => (d.key === key ? { ...d, ...patch } : d)));
  return (
    <fieldset className="space-y-2" aria-labelledby={headingId}>
      <div>
        <span id={headingId} className="text-[13px] font-medium">
          Responsibilities
        </span>
        <p className="text-xs text-muted-foreground">
          What it does without being asked. Its sessions start as you.
        </p>
      </div>
      <ul className="divide-y divide-border rounded-lg inset-ring inset-ring-border">
        {drafts.map((draft) => (
          <DraftRow
            key={draft.key}
            draft={draft}
            projectName={projectName}
            onChange={(patch) => update(draft.key, patch)}
          />
        ))}
      </ul>
    </fieldset>
  );
}

const ANY = "any";
const NONE = "none";

function DraftRow({
  draft,
  projectName,
  onChange,
}: {
  draft: ResponsibilityDraft;
  projectName: string | null;
  onChange: (patch: Partial<ResponsibilityDraft>) => void;
}) {
  const { repositories } = useCodeHosts();
  const { list: channels } = useChannels();
  const [editing, setEditing] = useState(false);
  const ids = {
    include: useId(),
    title: useId(),
    task: useId(),
    repository: useId(),
    report: useId(),
  };
  const filter =
    draft.trigger.kind === "event"
      ? responsibilityEventMeta[draft.trigger.event].filter
      : "none";
  const postable = channels.filter(
    (c) => c.kind !== "direct" && !c.archivedAt && c.member,
  );
  const repository = repositories.find((r) => r.id === draft.repositoryId);
  const label = "text-xs font-medium";
  return (
    <li className="space-y-2 px-3 py-2.5">
      <div className="flex items-start gap-2.5">
        <Checkbox
          id={ids.include}
          aria-label={draft.title || "Untitled responsibility"}
          checked={draft.include}
          onCheckedChange={(checked) => onChange({ include: checked === true })}
          className="mt-[3px]"
        />
        <div className="min-w-0 flex-1">
          <label
            htmlFor={ids.include}
            className="block text-[13px] font-medium"
          >
            {draft.title || "Untitled responsibility"}
          </label>
          <p className="text-xs text-muted-foreground">
            {describeTrigger(draft.trigger, {
              repository: repository?.fullName,
              project: projectName,
            })}
          </p>
          {!editing && (
            <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">
              {draft.task}
            </p>
          )}
        </div>
        {draft.include && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            aria-expanded={editing}
            aria-label={`${editing ? "Done editing" : "Edit"} ${draft.title}`}
            onClick={() => setEditing((v) => !v)}
          >
            {editing ? "Done" : "Edit"}
          </Button>
        )}
      </div>
      {draft.include && (
        <div className="space-y-2 pl-6">
          {editing && (
            <>
              <div className="space-y-1">
                <label htmlFor={ids.title} className={label}>
                  Name
                </label>
                <Input
                  id={ids.title}
                  value={draft.title}
                  maxLength={80}
                  onChange={(e) => onChange({ title: e.target.value })}
                />
              </div>
              <div className="space-y-1">
                <label htmlFor={ids.task} className={label}>
                  What should it do each time?
                </label>
                <Textarea
                  id={ids.task}
                  value={draft.task}
                  rows={3}
                  maxLength={8000}
                  onChange={(e) => onChange({ task: e.target.value })}
                  className={cn(
                    inputClass,
                    "h-auto resize-y py-2 text-[13px] leading-5",
                  )}
                />
              </div>
            </>
          )}
          {(filter === "repository" ||
            editing ||
            draft.report === "required") && (
            <div className="grid gap-2 sm:grid-cols-2">
              {filter === "repository" && (
                <div className="space-y-1">
                  <label htmlFor={ids.repository} className={label}>
                    Repository
                  </label>
                  <DropdownSelect
                    id={ids.repository}
                    value={draft.repositoryId ?? ANY}
                    onValueChange={(v) =>
                      onChange({ repositoryId: v === ANY ? null : v })
                    }
                    className="w-full"
                  >
                    <DropdownSelectOption value={ANY}>
                      Any repository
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
              {(editing || draft.report === "required") && (
                <div className="space-y-1">
                  <label htmlFor={ids.report} className={label}>
                    {draft.report === "required" ? "Channel" : "Report in"}
                    {draft.report !== "required" && (
                      <span className="font-normal text-muted-foreground">
                        {" "}
                        (optional)
                      </span>
                    )}
                  </label>
                  <DropdownSelect
                    id={ids.report}
                    value={draft.reportChannelId ?? NONE}
                    onValueChange={(v) =>
                      onChange({ reportChannelId: v === NONE ? null : v })
                    }
                    placeholder="Choose a channel"
                    className="w-full"
                  >
                    {draft.report !== "required" && (
                      <DropdownSelectOption value={NONE}>
                        No channel
                      </DropdownSelectOption>
                    )}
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
          )}
        </div>
      )}
    </li>
  );
}

// What the role needs after hiring, said before the person creates it.
export function needSentence(need: RoleNeed, name: string) {
  return need.kind === "connector"
    ? `${name} needs a connector to ${need.what}, which an organization administrator adds.`
    : need.as === "implementer"
      ? `${name} takes ready work once a project's autonomy policy names it an implementer.`
      : `${name} reviews agents' pull requests once a project's autonomy policy names it the reviewer.`;
}

// The agent page right after hiring (`?hired=<role>`): what the role still
// needs, with the way there. Its owner sees it until they dismiss it.
export function HiredNextSteps({ agent }: { agent: AgentEntity }) {
  const { organization, userId, isAdmin, directory } = useWorkspace();
  const search = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();
  const template = roleTemplate(search.get("hired") ?? "");
  if (!template || agent.ownerId !== userId || !template.needs.length)
    return null;
  const org = organization.slug;
  const project = directory.projects.find(
    (p) =>
      p.id ===
      (agent.homeProjectId ??
        (agent.projectIds?.length === 1 ? agent.projectIds[0] : null)),
  );
  const dismiss = () => router.replace(pathname);
  const link =
    "inline-flex items-center gap-1 font-medium text-foreground underline-offset-2 hover:underline";
  return (
    <Panel
      title="Next step"
      icon={<ArrowRight />}
      actions={
        <Button size="sm" variant="ghost" onClick={dismiss}>
          Dismiss
        </Button>
      }
    >
      {template.needs.map((need) => (
        <li
          key={need.kind === "connector" ? "connector" : need.as}
          className="flex items-start gap-3 px-3.5 py-3 text-[13px] leading-5"
        >
          {need.kind === "connector" ? (
            <Plug className="mt-0.5 size-4 text-muted-foreground" aria-hidden />
          ) : (
            <Workflow
              className="mt-0.5 size-4 text-muted-foreground"
              aria-hidden
            />
          )}
          <div className="min-w-0 flex-1 space-y-1">
            {need.kind === "connector" ? (
              <>
                <p>
                  {agent.name} reads {need.what} through a connector. Once one
                  is added, give it to {agent.name} under Connectors below.
                </p>
                {isAdmin ? (
                  <Link
                    href={paths.settings(org, "connectors")}
                    className={link}
                  >
                    Add a connector in Organization settings{" "}
                    <ArrowRight className="size-3" aria-hidden />
                  </Link>
                ) : (
                  <p className="text-muted-foreground">
                    Ask an organization administrator to add one in Organization
                    settings → Connectors.
                  </p>
                )}
              </>
            ) : (
              <>
                <p>
                  {need.as === "implementer"
                    ? `To take ready work by itself, ${agent.name} must be an implementer in a project's autonomy policy (Build or Autopilot). Until then, start its sessions by hand.`
                    : `To review agents' pull requests, ${agent.name} must be the reviewer in a project's autonomy policy.`}
                </p>
                {project ? (
                  <Link
                    href={paths.projectSettings(org, project.key, "autonomy")}
                    className={link}
                  >
                    {project.name} autonomy settings{" "}
                    <ArrowRight className="size-3" aria-hidden />
                  </Link>
                ) : (
                  <p className="text-muted-foreground">
                    A project administrator sets it in Project settings →
                    Autonomy.
                  </p>
                )}
              </>
            )}
          </div>
        </li>
      ))}
    </Panel>
  );
}
