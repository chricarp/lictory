import { Switch } from "@lictory/ui/switch";
import { useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  Cpu,
  Pencil,
  Plus,
  TriangleAlert,
  Users,
  X,
} from "lucide-react";
import { callCapability } from "@lictory/core/capabilities/client";
import type { AgentEntity } from "@lictory/core/factory/entities";
import type { ModelConnectionView } from "@lictory/core/gateway/connections";
import {
  MAX_CREW,
  ways,
  type CrewChoice,
  type ModelChoice,
  type Way,
} from "@lictory/machine-protocol/events";
import { codingTools } from "@lictory/machine-protocol/profiles";
import { Button } from "@lictory/ui/button";
import { Dialog } from "@lictory/ui/dialog";
import { Picker, Popover, type PickerOption } from "@lictory/ui/popover";
import { AgentAvatar } from "@lictory/platform/components/identity/actor";
import { Field } from "@lictory/platform/components/settings/factory-fields";
import { Panel } from "@lictory/platform/components/shell/panel";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import {
  mayNameAgent,
  placeOfAgent,
} from "@lictory/platform/components/workspace/readers";
import { machineTools, modelLabels } from "./agent-model";
import { offerOf, usableConnections, type ModelOffer } from "./model-choices";
import { useFactoryDirectory } from "./store";
import { errorText, msg, tr } from "@lictory/core/i18n/text";

export type Plan = { way: Way; crew: CrewChoice[] };
const names = {
  solo: msg("One agent"),
  crew: msg("With its crew"),
  compare: msg("Several try, the best wins"),
  review: msg("Build, then review"),
};
export function canLead(agent: AgentEntity) {
  return (
    agent.kind === "runner" &&
    machineTools.some((t) => t.value === agent.harness)
  );
}
// `agentsOnly`: an agent's own crew is made of agents, without bare models.
export function missingCrew(plan: Plan, agentsOnly = false) {
  if (!plan.crew.length) {
    if (plan.way === "compare")
      return agentsOnly
        ? tr("Add at least one other agent to compare solutions.")
        : tr("Add at least one other agent or model to compare solutions.");
    if (plan.way === "review") return tr("Add at least one reviewer.");
  }
}
function How({ plan, onChange }: { plan: Plan; onChange: (way: Way) => void }) {
  const reviewers = Math.max(1, plan.crew.length);
  // Not chosen yet: at least two.
  const count = plan.crew.length ? plan.crew.length + 1 : "2+";
  const details = {
    solo: tr("One agent does the whole task."),
    crew: tr("{count} agents split the work and deliver one result.", {
      count,
    }),
    compare: tr("{count} agents try. The lead checks and chooses.", { count }),
    review: tr(
      {
        one: "One builds, one reviews. Up to three rounds.",
        other: "One builds, {count} review. Up to three rounds.",
      },
      { count: reviewers },
    ),
  };
  return (
    <Popover
      className="max-w-[calc(100vw-1rem)] overflow-y-auto"
      width={338}
      trigger={(props) => (
        <Button
          {...props}
          type="button"
          variant="secondary"
          size="sm"
          className="max-w-full"
          aria-label={tr("How: {way}", { way: tr(names[plan.way]) })}
        >
          <span className="text-muted-foreground">{tr("How")}</span>
          <span className="truncate">{tr(names[plan.way])}</span>
          <ChevronDown aria-hidden className="size-3" />
        </Button>
      )}
    >
      {(close) => (
        <div className="p-1">
          {ways.map((way) => (
            <button
              key={way}
              type="button"
              aria-pressed={way === plan.way}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left focus-ring-inset outline-none hover:bg-muted aria-pressed:bg-muted/70"
              onClick={() => {
                onChange(way);
                close();
              }}
            >
              <span className="flex-1">
                <span className="block text-[13px] font-medium">
                  {tr(names[way])}
                </span>
                <span className="block text-xs leading-5 text-muted-foreground">
                  {details[way]}
                </span>
              </span>
              {plan.way === way && (
                <Check aria-hidden className="size-4 shrink-0" />
              )}
            </button>
          ))}
        </div>
      )}
    </Popover>
  );
}

// The model connections, read once for the crew and the lead's own model.
export type Connections = {
  data?: { connections: ModelConnectionView[] };
  error?: string;
};
export type Option = PickerOption<string> & { choice: CrewChoice };
const keyOf = (choice: CrewChoice) => JSON.stringify(choice);
export function useCrewOptions(
  lead: AgentEntity | undefined,
  plan: Plan,
  projectId?: string,
  query?: Connections,
) {
  const { agents } = useFactoryDirectory();
  const { directory, userId } = useWorkspace();
  const place = projectId ?? (lead ? placeOfAgent(lead) : null);
  const options: Option[] = agents
    .filter(
      (a) =>
        a.id !== lead?.id &&
        canLead(a) &&
        !a.archivedAt &&
        (a.shared || a.ownerId === userId) &&
        (!projectId || !a.projectIds || a.projectIds.includes(projectId)) &&
        mayNameAgent(directory, place, a) &&
        a.access === "write" &&
        (lead?.runtimeMode !== "full-access" ||
          a.runtimeMode === "full-access"),
    )
    .map((a) => ({
      choice: a.id,
      value: keyOf(a.id),
      label: a.name,
      keywords: a.handle,
      hint: a.model ?? a.role ?? undefined,
      icon: <AgentAvatar agent={a} size={16} />,
    }));
  for (const c of usableConnections(query?.data?.connections ?? [], userId))
    for (const tool of c.compatibleTools)
      for (const model of c.provider === "plan"
        ? [{ id: "", label: c.name }]
        : c.models) {
        const choice = {
          codingTool: tool,
          model: model.id,
          connectionId: c.id,
        };
        options.push({
          choice,
          value: keyOf(choice),
          label: model.label ?? model.id,
          hint: `${codingTools[tool].label} · ${c.provider === "plan" ? tr("Enter a model") : c.name}`,
          keywords: model.id,
          icon: <Cpu aria-hidden className="size-3.5" />,
        });
      }
  const chosen = new Set(plan.crew.map(keyOf));
  return options.filter((o) => !chosen.has(o.value));
}

const DEFAULT_MODEL = "";

// The model for this work: the agent's own unless the person picks another
// one that is available to them, listed by whose it is.
export function ModelPick({
  value,
  own,
  offers,
  loading,
  onChange,
}: {
  // Null: the agent's own.
  value: ModelChoice | null;
  own: { label: string | null; problem?: string };
  offers: ModelOffer[];
  loading: boolean;
  onChange: (choice: ModelChoice | null) => void;
}) {
  const offer = value ? offerOf(offers, value) : undefined;
  const ownName = own.label
    ? tr("Agent’s default · {model}", { model: own.label })
    : tr("Agent’s default");
  // A plan lists no models: the one the person named.
  const chosen = value && (offer?.choice.model ? offer.label : value.model);
  return (
    <Popover
      className="max-w-[calc(100vw-1rem)]"
      width={322}
      trigger={(props) => (
        <Button
          {...props}
          type="button"
          variant="secondary"
          size="sm"
          className="max-w-full"
          aria-label={tr("Model: {model}", { model: chosen ?? ownName })}
        >
          <span className="text-muted-foreground">{tr("Model")}</span>
          <span className="truncate">
            {chosen ?? own.label ?? tr("Default")}
          </span>
          {!value && own.problem && (
            <TriangleAlert aria-hidden className="size-3 text-warning" />
          )}
          <ChevronDown aria-hidden className="size-3" />
        </Button>
      )}
    >
      <Picker
        value={value ? keyOf(offer?.choice ?? value) : DEFAULT_MODEL}
        placeholder={tr("Search models")}
        loading={loading}
        options={[
          {
            value: DEFAULT_MODEL,
            label: ownName,
            hint: own.problem && tr("Unavailable"),
          },
          ...offers.map((o) => ({
            value: keyOf(o.choice),
            label: o.label,
            keywords: o.choice.model,
            hint: o.otherTool
              ? tr("with {tool}", {
                  tool: codingTools[o.choice.codingTool].label,
                })
              : undefined,
            group: o.connection.owner
              ? tr("{name} (yours)", { name: o.connection.name })
              : o.connection.name,
          })),
        ]}
        onSelect={(picked) =>
          onChange(
            offers.find((o) => keyOf(o.choice) === picked)?.choice ?? null,
          )
        }
      />
    </Popover>
  );
}

// A coding plan has no model catalog. Ask for the model before using it.
export function PlanModel({
  draft,
  crew,
  action,
  onAdd,
  onClose,
}: {
  draft: ModelChoice;
  // Already chosen.
  crew: CrewChoice[];
  action: string;
  onAdd: (choice: ModelChoice) => void;
  onClose: () => void;
}) {
  const [value, setValue] = useState("");
  const choice = { ...draft, model: value.trim() };
  const duplicate = crew.some((c) => keyOf(c) === keyOf(choice));
  return (
    <Dialog
      title={tr("Choose a model for {tool}", {
        tool: codingTools[draft.codingTool].label,
      })}
      onClose={onClose}
      footer={
        <>
          <Button type="button" variant="ghost" onClick={onClose}>
            {tr("Cancel")}
          </Button>
          <Button
            type="button"
            disabled={!choice.model || duplicate}
            onClick={() => onAdd(choice)}
          >
            {action}
          </Button>
        </>
      }
    >
      <Field
        label={tr("Model")}
        data-autofocus=""
        value={value}
        maxLength={200}
        onChange={(e) => setValue(e.target.value)}
        hint={tr("Enter a model name supported by this plan.")}
        error={duplicate ? tr("This model is already in the crew.") : undefined}
        onKeyDown={(e) => {
          if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
          e.preventDefault();
          if (choice.model && !duplicate) onAdd(choice);
        }}
      />
    </Dialog>
  );
}

function AddMember({
  options,
  loading,
  error,
  add,
}: {
  options: Option[];
  loading?: boolean;
  error?: string;
  add: (choice: CrewChoice) => void;
}) {
  return (
    <Popover
      className="max-w-[calc(100vw-1rem)]"
      width={322}
      trigger={(props) => (
        <Button {...props} variant="ghost" type="button" size="sm">
          <Plus className="size-3.5" aria-hidden />
          {tr("Add to crew")}
        </Button>
      )}
    >
      <Picker
        options={options}
        onSelect={(v) => add(options.find((o) => o.value === v)!.choice)}
        searchable
        placeholder={tr("Search agents and models")}
        loading={loading}
        emptyText={error ?? tr("No more agents or models fit this task.")}
      />
    </Popover>
  );
}

// The members this person can see: one of a project they are not in is left
// out as if it were not there.
export function useVisibleCrew() {
  const { agentById } = useFactoryDirectory();
  return <T extends CrewChoice>(crew: readonly T[]) =>
    crew.filter((c) => typeof c !== "string" || agentById.has(c));
}

function MemberLabel({
  choice,
  modelLabel = (id) => id,
}: {
  choice: CrewChoice;
  modelLabel?: (id: string) => string;
}) {
  const { agentById } = useFactoryDirectory();
  const a = typeof choice === "string" ? agentById.get(choice) : undefined;
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5 text-xs font-medium">
      {a ? (
        <AgentAvatar agent={a} size={16} />
      ) : (
        <Cpu aria-hidden className="size-3.5 shrink-0" />
      )}
      <span className="truncate">
        {typeof choice === "string"
          ? a?.name
          : `${modelLabel(choice.model)} · ${codingTools[choice.codingTool].label}`}
      </span>
    </span>
  );
}

export function TaskHow({
  plan,
  onChange,
  add,
  options,
  query,
}: {
  plan: Plan;
  onChange: (plan: Plan) => void;
  add: (choice: CrewChoice) => void;
  options: Option[];
  query: Connections;
}) {
  const modelLabel = modelLabels(query.data?.connections);
  return (
    <>
      <How plan={plan} onChange={(way) => onChange({ ...plan, way })} />
      {plan.way !== "solo" && (
        <div className="order-last flex w-full flex-wrap items-center gap-1 border-t pt-1.5">
          {plan.crew.map((choice, i) => (
            <span
              key={keyOf(choice)}
              className="inline-flex max-w-full items-center gap-1 rounded-full bg-muted pl-2"
            >
              <MemberLabel choice={choice} modelLabel={modelLabel} />
              <Button
                type="button"
                size="icon"
                variant="ghost"
                className="size-7"
                aria-label={tr("Remove crew member {number}", {
                  number: i + 1,
                })}
                onClick={() =>
                  onChange({
                    ...plan,
                    crew: plan.crew.filter((c) => c !== choice),
                  })
                }
              >
                <X aria-hidden className="size-3" />
              </Button>
            </span>
          ))}
          {plan.crew.length < MAX_CREW ? (
            <AddMember
              options={options}
              error={query.error}
              loading={!query.data && !query.error}
              add={add}
            />
          ) : (
            <span className="text-xs text-muted-foreground">
              {tr("Crew full")}
            </span>
          )}
        </div>
      )}
    </>
  );
}

export function AgentCrew({
  agent,
  editable,
}: {
  agent: AgentEntity;
  editable: boolean;
}) {
  const [edit, setEdit] = useState(false);
  const { organization } = useWorkspace();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  async function allowTasks(mayStartTasks: boolean) {
    setBusy(true);
    setProblem(undefined);
    try {
      await callCapability("updateAgent", {
        organizationId: organization.id,
        agentId: agent.id,
        mayStartTasks,
      });
    } catch (e) {
      setProblem(errorText(e, tr("The change was not saved.")));
    } finally {
      setBusy(false);
    }
  }
  const own = {
    way: agent.way ?? "solo",
    crew: useVisibleCrew()(agent.crew ?? []),
  };
  const plan = missingCrew(own) ? { ...own, way: "solo" as const } : own;
  return (
    <>
      <Panel
        icon={<Users />}
        title={tr("Crew")}
        actions={
          editable && (
            <Button
              size="sm"
              variant="ghost"
              aria-label={tr("Edit crew")}
              onClick={() => setEdit(true)}
            >
              <Pencil aria-hidden className="size-3" />
              {tr("Edit")}
            </Button>
          )
        }
      >
        <li className="flex flex-wrap items-center gap-3 px-3.5 py-3 text-[13px]">
          <span>{tr(names[plan.way])}</span>
          {plan.crew.map((choice) => (
            <MemberLabel key={choice} choice={choice} />
          ))}
        </li>
        {agent.access === "write" && (
          <li className="space-y-1 px-3.5 py-3 text-[13px]">
            <div className="flex items-center justify-between gap-3">
              <span className="font-medium">
                {tr("May start tasks for other agents")}
              </span>
              {editable ? (
                <Switch
                  aria-label={tr("May start tasks for other agents")}
                  checked={agent.mayStartTasks ?? false}
                  disabled={busy}
                  onCheckedChange={allowTasks}
                />
              ) : (
                <span>{agent.mayStartTasks ? tr("On") : tr("Off")}</span>
              )}
            </div>
            <p className="text-xs leading-5 text-muted-foreground">
              {tr(
                "Each task gets its own branch and uses a machine slot and model budget.",
              )}
            </p>
            {problem && (
              <p role="alert" className="text-xs text-destructive">
                {problem}
              </p>
            )}
          </li>
        )}
      </Panel>
      {edit && <EditCrew agent={agent} onClose={() => setEdit(false)} />}
    </>
  );
}
function EditCrew({
  agent,
  onClose,
}: {
  agent: AgentEntity;
  onClose: () => void;
}) {
  const { organization } = useWorkspace();
  const visible = useVisibleCrew();
  const [crew, setCrew] = useState(() => visible(agent.crew ?? []));
  const [way, setWay] = useState(agent.way ?? "solo");
  const plan = { way, crew };
  const options = useCrewOptions(agent, plan);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const problem = missingCrew(plan, true);
  const move = (i: number, d: number) => {
    const next = crew.slice();
    next.splice(i + d, 0, ...next.splice(i, 1));
    setCrew(next);
  };
  async function save() {
    setSaving(true);
    try {
      await callCapability("updateAgent", {
        organizationId: organization.id,
        agentId: agent.id,
        way,
        crew,
      });
      onClose();
    } catch (e) {
      setError(errorText(e, tr("The change was not saved.")));
      setSaving(false);
    }
  }
  return (
    <Dialog
      title={tr("{agent}’s crew", { agent: agent.name })}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {tr("Cancel")}
          </Button>
          <Button disabled={saving || !!problem} onClick={() => void save()}>
            {tr("Save crew")}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <How plan={plan} onChange={setWay} />
        <p className="text-xs leading-5 text-muted-foreground">
          {tr(
            "A personal plan or connection requires one owner for the whole crew. Read-only agents can’t join work that writes.",
          )}
        </p>
        <ol className="divide-y">
          {crew.map((id, i) => (
            <li key={id} className="flex items-center gap-1 py-1">
              <MemberLabel choice={id} />
              <span className="flex-1" />
              <Button
                size="icon"
                variant="ghost"
                disabled={!i}
                aria-label={tr("Move member {number} up", { number: i + 1 })}
                onClick={() => move(i, -1)}
              >
                <ArrowUp aria-hidden className="size-4" />
              </Button>
              <Button
                size="icon"
                variant="ghost"
                disabled={i === crew.length - 1}
                aria-label={tr("Move member {number} down", { number: i + 1 })}
                onClick={() => move(i, 1)}
              >
                <ArrowDown aria-hidden className="size-4" />
              </Button>
              <Button
                size="icon"
                variant="ghost"
                aria-label={tr("Remove member {number}", { number: i + 1 })}
                onClick={() => setCrew(crew.filter((c) => c !== id))}
              >
                <X aria-hidden className="size-4" />
              </Button>
            </li>
          ))}
        </ol>
        {crew.length < MAX_CREW && (
          <AddMember
            options={options}
            add={(choice) => {
              if (typeof choice === "string") {
                setCrew([...crew, choice]);
                if (way === "solo") setWay("crew");
              }
            }}
          />
        )}
        {(problem ?? error) && (
          <p role="alert" className="text-xs text-destructive">
            {problem ?? error}
          </p>
        )}
      </div>
    </Dialog>
  );
}
