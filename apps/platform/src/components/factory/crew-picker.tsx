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
  type Way,
} from "@lictory/machine-protocol/events";
import { codingTools } from "@lictory/machine-protocol/profiles";
import { Button } from "@lictory/ui/button";
import { Dialog } from "@lictory/ui/dialog";
import { Picker, Popover, type PickerOption } from "@lictory/ui/popover";
import { AgentAvatar } from "@lictory/platform/components/identity/actor";
import {
  Field,
  useSettingsQuery,
} from "@lictory/platform/components/settings/factory-fields";
import { Panel } from "@lictory/platform/components/shell/panel";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import { machineTools, modelLabels } from "./agent-model";
import { useFactoryDirectory } from "./store";

export type Plan = { way: Way; crew: CrewChoice[] };
const names = {
  solo: "One agent",
  crew: "With its crew",
  compare: "Several try, the best wins",
  review: "Build, then review",
};
export function canLead(agent: AgentEntity) {
  return (
    agent.kind === "runner" &&
    machineTools.some((t) => t.value === agent.harness)
  );
}
export function missingCrew(plan: Plan) {
  if (!plan.crew.length) {
    if (plan.way === "compare")
      return "Add at least one other agent or model to compare solutions.";
    if (plan.way === "review") return "Add at least one reviewer.";
  }
}
function How({ plan, onChange }: { plan: Plan; onChange: (way: Way) => void }) {
  const count = Math.max(2, plan.crew.length + 1);
  const details = {
    solo: "One agent does the whole task.",
    crew: `${plan.crew.length ? count : "2+"} agents split the work and deliver one result.`,
    compare: `${plan.crew.length ? count : "2+"} agents try. The lead checks and chooses.`,
    review: `One builds, ${count === 2 ? "one reviews" : String(count - 1) + " review"}. Up to three rounds.`,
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
          aria-label={`How: ${names[plan.way]}`}
        >
          <span className="text-muted-foreground">How</span>
          <span className="truncate">{names[plan.way]}</span>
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
                  {names[way]}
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

type Option = PickerOption<string> & { choice: CrewChoice };
const keyOf = (choice: CrewChoice) => JSON.stringify(choice);
export function useCrewOptions(
  lead: AgentEntity | undefined,
  plan: Plan,
  projectId?: string,
  models = false,
) {
  const { agents } = useFactoryDirectory();
  const { userId } = useWorkspace();
  const query = useSettingsQuery<{ connections: ModelConnectionView[] }>(
    "listModelConnections",
    {},
    models,
  );
  const options: Option[] = agents
    .filter(
      (a) =>
        a.id !== lead?.id &&
        canLead(a) &&
        !a.archivedAt &&
        (a.shared || a.ownerId === userId) &&
        (!projectId || !a.projectIds || a.projectIds.includes(projectId)) &&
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
  if (models)
    for (const c of query.data?.connections ?? []) {
      if (!c.enabled || !c.provider || (c.owner && c.owner.id !== userId))
        continue;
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
            hint: `${codingTools[tool].label} · ${c.provider === "plan" ? "Enter a model" : c.name}`,
            keywords: model.id,
            icon: <Cpu aria-hidden className="size-3.5" />,
          });
        }
    }
  const chosen = new Set(plan.crew.map(keyOf));
  return { options: options.filter((o) => !chosen.has(o.value)), query };
}

// A coding plan has no model catalog. Ask for the model before adding it.
export function PlanModel({
  draft,
  crew,
  onAdd,
  onClose,
}: {
  draft: Exclude<CrewChoice, string>;
  crew: CrewChoice[];
  onAdd: (choice: CrewChoice) => void;
  onClose: () => void;
}) {
  const [value, setValue] = useState("");
  const choice = { ...draft, model: value.trim() };
  const duplicate = crew.some((c) => keyOf(c) === keyOf(choice));
  return (
    <Dialog
      title={`Choose a model for ${codingTools[draft.codingTool].label}`}
      onClose={onClose}
      footer={
        <>
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="button"
            disabled={!choice.model || duplicate}
            onClick={() => onAdd(choice)}
          >
            Add to crew
          </Button>
        </>
      }
    >
      <Field
        label="Model"
        data-autofocus=""
        value={value}
        maxLength={200}
        onChange={(e) => setValue(e.target.value)}
        hint="Enter a model name supported by this plan."
        error={duplicate ? "This model is already in the crew." : undefined}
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
          Add to crew
        </Button>
      )}
    >
      <Picker
        options={options}
        onSelect={(v) => add(options.find((o) => o.value === v)!.choice)}
        searchable
        placeholder="Search agents and models"
        loading={loading}
        emptyText={error ?? "No more agents or models fit this task."}
      />
    </Popover>
  );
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
          ? (a?.name ?? "Unavailable agent")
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
} & ReturnType<typeof useCrewOptions>) {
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
                aria-label={`Remove crew member ${i + 1}`}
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
            <span className="text-xs text-muted-foreground">Crew full</span>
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
      setProblem((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const plan = { way: agent.way ?? "solo", crew: agent.crew ?? [] };
  return (
    <>
      <Panel
        icon={<Users />}
        title="Crew"
        actions={
          editable && (
            <Button
              size="sm"
              variant="ghost"
              aria-label="Edit crew"
              onClick={() => setEdit(true)}
            >
              <Pencil aria-hidden className="size-3" />
              Edit
            </Button>
          )
        }
      >
        <li className="flex flex-wrap items-center gap-3 px-3.5 py-3 text-[13px]">
          <span>{names[plan.way]}</span>
          {plan.crew.map((choice) => (
            <MemberLabel key={choice} choice={choice} />
          ))}
        </li>
        {agent.access === "write" && (
          <li className="space-y-1 px-3.5 py-3 text-[13px]">
            <div className="flex items-center justify-between gap-3">
              <span className="font-medium">
                May start tasks for other agents
              </span>
              {editable ? (
                <Switch
                  aria-label="May start tasks for other agents"
                  checked={agent.mayStartTasks ?? false}
                  disabled={busy}
                  onCheckedChange={allowTasks}
                />
              ) : (
                <span>{agent.mayStartTasks ? "On" : "Off"}</span>
              )}
            </div>
            <p className="text-xs leading-5 text-muted-foreground">
              Each task gets its own branch and uses a machine slot and model
              budget.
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
  const [crew, setCrew] = useState(agent.crew ?? []);
  const [way, setWay] = useState(agent.way ?? "solo");
  const plan = { way, crew };
  const { options } = useCrewOptions(agent, plan);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const problem = missingCrew(plan)?.replace(" or model", "");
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
      setError((e as Error).message);
      setSaving(false);
    }
  }
  return (
    <Dialog
      title={`${agent.name}’s crew`}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={saving || !!problem} onClick={() => void save()}>
            Save crew
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <How plan={plan} onChange={setWay} />
        <p className="text-xs leading-5 text-muted-foreground">
          A personal plan or connection requires one owner for the whole crew.
          Read-only agents can’t join work that writes.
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
                aria-label={`Move member ${i + 1} up`}
                onClick={() => move(i, -1)}
              >
                <ArrowUp aria-hidden className="size-4" />
              </Button>
              <Button
                size="icon"
                variant="ghost"
                disabled={i === crew.length - 1}
                aria-label={`Move member ${i + 1} down`}
                onClick={() => move(i, 1)}
              >
                <ArrowDown aria-hidden className="size-4" />
              </Button>
              <Button
                size="icon"
                variant="ghost"
                aria-label={`Remove member ${i + 1}`}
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
