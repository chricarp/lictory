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
import {
  useParts,
  useWorkspace,
} from "@lictory/platform/components/workspace/provider";
import { useCodeHosts } from "@lictory/platform/components/code/store";
import { useChannels } from "@lictory/platform/components/channels/store";
import { useFactory } from "@lictory/platform/components/factory/store";
import { Panel } from "@lictory/platform/components/shell/panel";
import { WORKS_IN_LICTORY } from "@lictory/platform/components/factory/agent-workplace";
import { factoryPaths } from "@lictory/platform/components/factory/paths";
import { tr } from "@lictory/core/i18n/text";
import { rich } from "@lictory/core/i18n/rich";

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
  const parts = useParts();
  const { directory } = useWorkspace();
  const ownId = useId();
  const headingId = labelledBy ?? ownId;
  // Roles that work in Lictory need its AI model, which an organization that
  // uses only the Factory may not have.
  const roles = roleTemplates.filter(
    (template: RoleTemplate) =>
      (!template.part || parts[template.part]) &&
      ((parts.work && directory.ai.connected) ||
        template.workplace === "runner"),
  );
  return (
    <div className="space-y-3">
      {!labelledBy && (
        <p id={headingId} className="text-[13px] text-muted-foreground">
          {tr("Start from a role.")}
        </p>
      )}
      <ul aria-labelledby={headingId} className="grid gap-2 sm:grid-cols-2">
        {roles.map((template, index) => (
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
                  {tr(template.title)}
                </span>
                <span className="block text-xs leading-5 text-muted-foreground">
                  {tr(template.summary)}
                </span>
                <span className="mt-1 block text-[11px] text-muted-foreground">
                  {template.workplace === "hosted"
                    ? tr(WORKS_IN_LICTORY)
                    : tr("On a machine")}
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
            <span className="flex-1 font-medium">
              {tr("Start from scratch")}
            </span>
            <ChevronRight aria-hidden className="size-4" />
          </button>
        </li>
      </ul>
    </div>
  );
}

// The first agent: the roles themselves, since an agent that works in
// Lictory needs nothing else. A machine is only for agents that change code.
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
          {tr("Add your first agent")}
        </h2>
        <p className="text-[13px] text-muted-foreground">
          {rich("Coding agents need a <link>machine</link>.", {
            link: (text) => (
              <Link
                href={factoryPaths.machines(org)}
                className="rounded-sm font-medium text-foreground underline underline-offset-2 focus-ring outline-none"
              >
                {text}
              </Link>
            ),
          })}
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
    return tr(responsibilityEventMeta[trigger.event].label);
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
    title: tr(r.title),
    task: tr(r.task),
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
          {tr("Responsibilities")}
        </span>
        <p className="text-xs text-muted-foreground">
          {tr("Its sessions start as you.")}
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
  const { work } = useParts();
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
          aria-label={draft.title || tr("Untitled responsibility")}
          checked={draft.include}
          onCheckedChange={(checked) => onChange({ include: checked === true })}
          className="mt-[3px]"
        />
        <div className="min-w-0 flex-1">
          <label
            htmlFor={ids.include}
            className="block text-[13px] font-medium"
          >
            {draft.title || tr("Untitled responsibility")}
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
            aria-label={
              editing
                ? tr("Done editing {title}", { title: draft.title })
                : tr("Edit {name}", { name: draft.title })
            }
            onClick={() => setEditing((v) => !v)}
          >
            {editing ? tr("Done") : tr("Edit")}
          </Button>
        )}
      </div>
      {draft.include && (
        <div className="space-y-2 pl-6">
          {editing && (
            <>
              <div className="space-y-1">
                <label htmlFor={ids.title} className={label}>
                  {tr("Name")}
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
                  {tr("What should it do each time?")}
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
            (work && (editing || draft.report === "required"))) && (
            <div className="grid gap-2 sm:grid-cols-2">
              {filter === "repository" && (
                <div className="space-y-1">
                  <label htmlFor={ids.repository} className={label}>
                    {tr("Repository")}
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
              {work && (editing || draft.report === "required") && (
                <div className="space-y-1">
                  <label htmlFor={ids.report} className={label}>
                    {draft.report === "required"
                      ? tr("Channel")
                      : tr("Report in")}
                    {draft.report !== "required" && (
                      <span className="font-normal text-muted-foreground">
                        {" "}
                        {tr("(optional)")}
                      </span>
                    )}
                  </label>
                  <DropdownSelect
                    id={ids.report}
                    value={draft.reportChannelId ?? NONE}
                    onValueChange={(v) =>
                      onChange({ reportChannelId: v === NONE ? null : v })
                    }
                    placeholder={tr("Choose a channel")}
                    className="w-full"
                  >
                    {draft.report !== "required" && (
                      <DropdownSelectOption value={NONE}>
                        {tr("No channel")}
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

// What the role still needs after hiring, in one line.
export function needSentence(need: RoleNeed, name: string) {
  return need.kind === "connector"
    ? tr("{name} needs a connector to {what}.", { name, what: tr(need.what) })
    : need.as === "implementer"
      ? tr(
          "Start {name} yourself, or let it take ready work: choose it in a project's settings, under Autonomy.",
          { name },
        )
      : tr(
          "To have {name} review agents' pull requests, choose it in a project's settings, under Autonomy.",
          { name },
        );
}

// The agent page right after hiring (`?hired=<role>`): what the role still
// needs, with the way there. Its owner sees it until they dismiss it.
export function HiredNextSteps({ agent }: { agent: AgentEntity }) {
  const { organization, userId, isAdmin, directory, canManage } =
    useWorkspace();
  const search = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();
  const template = roleTemplate(search.get("hired") ?? "");
  if (
    !template ||
    (template.workplace === "hosted" && !organization.parts.work) ||
    agent.ownerId !== userId ||
    !template.needs.length
  )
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
      title={tr("Next step")}
      icon={<ArrowRight />}
      actions={
        <Button size="sm" variant="ghost" onClick={dismiss}>
          {tr("Dismiss")}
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
            <p>{needSentence(need, agent.name)}</p>
            {need.kind === "connector"
              ? isAdmin && (
                  <Link
                    href={paths.settings(org, "connectors")}
                    className={link}
                  >
                    {tr("Add a connector")}{" "}
                    <ArrowRight className="size-3" aria-hidden />
                  </Link>
                )
              : project &&
                canManage(project.id) && (
                  <Link
                    href={paths.projectSettings(org, project.key, "autonomy")}
                    className={link}
                  >
                    {tr("{project} autonomy", { project: project.name })}{" "}
                    <ArrowRight className="size-3" aria-hidden />
                  </Link>
                )}
          </div>
        </li>
      ))}
    </Panel>
  );
}
