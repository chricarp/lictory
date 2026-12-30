import { useMemo, useState, type ReactNode } from "react";
import { runnerCanRun, type AgentEntity } from "@lictory/core/factory/entities";
import type { ModelConnectionView } from "@lictory/core/gateway/connections";
import {
  guest,
  MAX_CREW,
  ways,
  type CrewChoice,
  type ModelChoice,
} from "@lictory/machine-protocol/events";
import {
  DropdownSelect,
  DropdownSelectOption,
} from "@lictory/ui/dropdown-select";
import type { MarkdownEditorProps } from "@lictory/platform/components/editor/markdown-editor";
import { useSettingsQuery } from "@lictory/platform/components/settings/factory-fields";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import {
  canLead,
  missingCrew,
  ModelPick,
  PlanModel,
  TaskHow,
  useCrewOptions,
  useVisibleCrew,
  type Plan,
} from "./crew-picker";
import { modelOffers, offerOf, ownModel } from "./model-choices";
import { useFactory } from "./store";
import { tr } from "@lictory/core/i18n/text";

// How an agent does one piece of work: with which model, and alone or with
// a crew. The same choices wherever a person gives it work, remembered for
// each person and agent in this browser.

function read(key: string): unknown {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "null");
  } catch {
    return null;
  }
}
function write(key: string, value: unknown) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage may be unavailable; the choice still counts this time.
  }
}
function rememberedPlan(key: string): Plan | undefined {
  const value = read(key) as Plan | null;
  if (
    value &&
    ways.includes(value.way) &&
    Array.isArray(value.crew) &&
    value.crew.length <= MAX_CREW &&
    value.crew.every((c) => typeof c === "string" || guest.safeParse(c).success)
  )
    return value;
}

export type AgentSetup = ReturnType<typeof useAgentSetup>;

export function useAgentSetup(
  agent: AgentEntity | undefined,
  {
    projectId,
    ready = true,
    again,
  }: {
    projectId?: string;
    // Whether it can be given work at all.
    ready?: boolean;
    // What earlier work was done with, offered again instead of what this
    // browser remembers.
    again?: Plan & { agentId: string; model: ModelChoice | null };
  },
) {
  const { organization, userId } = useWorkspace();
  const { runners } = useFactory();
  const supports = !!agent && ready && canLead(agent);
  const keys = useMemo(() => {
    const person = JSON.stringify([organization.id, userId]);
    return {
      crew: `lictory:crew:${person}:${agent?.id}`,
      model: `lictory:model:${person}:${agent?.id}`,
    };
  }, [organization.id, userId, agent?.id]);
  const before = again?.agentId === agent?.id ? again : undefined;
  const remembered = useMemo(() => {
    const model = guest.safeParse(read(keys.model));
    return {
      plan: before ?? rememberedPlan(keys.crew),
      model: before ? before.model : model.success ? model.data : null,
    };
  }, [keys, before]);

  // What the person changed, by agent: going back to one brings it back.
  const [plans, setPlans] = useState<Record<string, Plan>>({});
  const [models, setModels] = useState<Record<string, ModelChoice | null>>({});
  const visible = useVisibleCrew();
  const chosen = plans[keys.crew] ??
    remembered.plan ?? { way: agent?.way ?? "solo", crew: agent?.crew ?? [] };
  const plan: Plan = { way: chosen.way, crew: visible(chosen.crew) };
  const changePlan = (next: Plan) =>
    setPlans({ ...plans, [keys.crew]: { way: next.way, crew: next.crew } });

  const query = useSettingsQuery<{ connections: ModelConnectionView[] }>(
    "listModelConnections",
    {},
    supports,
  );
  const connections = query.data?.connections;
  const offers =
    supports && connections
      ? modelOffers(agent, connections, runners, userId)
      : [];
  const own: ReturnType<typeof ownModel> =
    supports && connections
      ? ownModel(agent, connections, userId)
      : { label: agent?.model ?? null };
  const wanted = keys.model in models ? models[keys.model]! : remembered.model;
  // One that went away is forgotten; until the list is read it still counts.
  const gone = !!wanted && !!connections && !offerOf(offers, wanted);
  const model = supports && !gone ? wanted : null;

  const [draft, setDraft] = useState<{ choice: ModelChoice; lead: boolean }>();
  const add = (choice: CrewChoice) => {
    if (typeof choice !== "string" && !choice.model) {
      setDraft({ choice, lead: false });
      return;
    }
    changePlan({
      way: plan.way === "solo" ? "crew" : plan.way,
      crew: [...plan.crew, choice],
    });
  };
  const choose = (choice: ModelChoice | null) => {
    if (choice && !choice.model) setDraft({ choice, lead: true });
    else setModels({ ...models, [keys.model]: choice });
  };
  const options = useCrewOptions(agent, plan, projectId, query);

  // "@" adds to the crew: who is called is not part of the words.
  // Always there, though empty for an agent that leads no crew: the field must
  // not start anew, and lose what is being typed, when the agent arrives.
  const atMenu: MarkdownEditorProps["atMenu"] = {
    title: tr("Add to crew"),
    empty: () =>
      !supports
        ? ""
        : plan.crew.length >= MAX_CREW
          ? tr("The crew is full.")
          : (query.error ??
            (query.data
              ? tr("No matching agents or models.")
              : tr("Looking for models…"))),
    items: (typed) =>
      (supports && plan.crew.length < MAX_CREW ? options : [])
        .filter((o) =>
          [o.label, o.hint, o.keywords].some((word) =>
            word?.toLowerCase().includes(typed.toLowerCase()),
          ),
        )
        .slice(0, 8)
        .map((o) => ({
          id: o.value,
          label: o.label,
          detail: o.hint,
          icon: o.icon,
          run: (editor, range) => {
            editor.chain().focus().deleteRange(range).run();
            add(o.choice);
          },
        })),
  };

  const modelPick = supports && (
    <>
      {(offers.length > 0 || model) && (
        <ModelPick
          value={model}
          own={own}
          offers={offers}
          loading={!connections && !query.error}
          onChange={choose}
        />
      )}
      {draft && (
        <PlanModel
          draft={draft.choice}
          crew={draft.lead ? [] : plan.crew}
          action={draft.lead ? tr("Use this model") : tr("Add to crew")}
          onAdd={(choice) => {
            setDraft(undefined);
            if (draft.lead) choose(choice);
            else add(choice);
          }}
          onClose={() => setDraft(undefined)}
        />
      )}
    </>
  );

  return {
    supports,
    atMenu,
    plan,
    model,
    // No machine that could do it like this is online.
    waits:
      supports &&
      !runners.some((r) =>
        runnerCanRun(r, agent, { requestedRunnerId: null, chosenModel: model }),
      ),
    // Why the work cannot start as chosen.
    problem: supports ? missingCrew(plan) : undefined,
    // Why it would wait, or what is no longer as it was.
    notice:
      gone && before && !(keys.model in models)
        ? tr(
            "The model it had is no longer available. Choose another, or it works with its own.",
          )
        : agent &&
            !model &&
            own.problem &&
            (agent.modelConnectionId || offers.length)
          ? offers.length
            ? tr(
                "{agent}’s own model is not available: {problem}. Choose another, or the work waits.",
                { agent: agent.name, problem: own.problem },
              )
            : tr(
                "{agent}’s own model is not available: {problem}. The work waits until it is.",
                { agent: agent.name, problem: own.problem },
              )
          : undefined,
    input: supports
      ? {
          way: plan.way,
          crew: plan.way === "solo" ? [] : plan.crew,
          ...(model ? { model } : {}),
        }
      : {},
    remember() {
      if (!supports) return;
      write(keys.crew, {
        way: plan.way,
        crew: plan.way === "solo" ? [] : plan.crew,
      });
      write(keys.model, model);
    },
    modelPick,
    row: supports && (
      <>
        {modelPick}
        <TaskHow
          plan={plan}
          onChange={changePlan}
          add={add}
          options={options}
          query={query}
        />
      </>
    ),
  };
}

// One choice of the work, as quiet as the text around it; a plain label
// when there is nothing else to choose.
export function Chip({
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
