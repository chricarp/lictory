import { useState } from "react";
import type { AgentEntity, RunnerEntity } from "@lictory/core/factory/entities";
import { harnessOf, toolOf } from "@lictory/core/factory/protocol";
import type { ModelConnectionView } from "@lictory/core/gateway/connections";
import {
  codingToolIds,
  codingTools,
  codingToolOptions,
  type CodingTool,
  type RuntimeMode,
} from "@lictory/machine-protocol/profiles";
import { Button } from "@lictory/ui/button";
import { Switch } from "@lictory/ui/switch";
import {
  Choice,
  Field,
  QueryState,
  useSettingsQuery,
} from "@lictory/platform/components/settings/factory-fields";
import { toolPriority as priority } from "./model-choices";
import { ModelForm } from "@lictory/platform/components/settings/model-form";
import { msg, tr, trc, trServer, type Message } from "@lictory/core/i18n/text";

export const machineTools = codingToolIds.map((tool) => ({
  value: harnessOf(tool),
  label: codingTools[tool].label,
}));

// What people call a model, where a connection names it; otherwise its id.
export function modelLabels(
  connections: readonly ModelConnectionView[] | undefined,
) {
  const labels = new Map(
    connections?.flatMap((c) =>
      c.models.flatMap((m) => (m.label ? [[m.id, m.label] as const] : [])),
    ),
  );
  return (id: string) => labels.get(id) ?? id;
}
export function useModelLabel(enabled = true) {
  const { data } = useSettingsQuery<{ connections: ModelConnectionView[] }>(
    "listModelConnections",
    {},
    enabled,
  );
  return modelLabels(data?.connections);
}

export function useAgentModel(
  agent: AgentEntity | null,
  enabled: boolean,
  machines: RunnerEntity[],
) {
  const query = useSettingsQuery<{ connections: ModelConnectionView[] }>(
    "listModelConnections",
    {},
    enabled,
  );
  const connections =
    query.data?.connections.filter((c) => c.enabled && c.provider) ?? [];
  const available = connections.filter((c) => !c.owner);
  const preferred = available.length ? available : connections;
  const fits = (tool: CodingTool) =>
    preferred.some((c) => c.compatibleTools.includes(tool));
  const suggested =
    priority.find(
      (t) =>
        fits(t) &&
        machines.some((m) => m.harnesses.some((h) => h.id === harnessOf(t))),
    ) ??
    priority.find(fits) ??
    "claude";
  const [picked, setPicked] = useState(toolOf(agent?.harness ?? null));
  const tool = picked ?? suggested;
  const [options, setOptions] = useState(agent?.toolOptions ?? {});
  const [runtime, setRuntime] = useState<RuntimeMode>(
    agent?.runtimeMode ?? "full-access",
  );
  const [id, setId] = useState(agent?.modelConnectionId ?? "");
  const [model, setModel] = useState(
    agent?.kind === "runner" ? (agent.model ?? "") : "",
  );
  const [changing, setChanging] = useState(false);
  const [adding, setAdding] = useState(false);
  const candidates = connections.filter((c) =>
    c.compatibleTools.includes(tool),
  );
  const matching = candidates.filter(
    (c) =>
      !model || c.codingTool !== null || c.models.some((m) => m.id === model),
  );
  const shared = matching.filter((c) => !c.owner);
  const pool = shared.length ? shared : matching;
  const connection = id
    ? candidates.find((c) => c.id === id)
    : pool.length === 1
      ? pool[0]
      : undefined;
  const plan = connection?.provider === "plan";
  const selected = model || (connection?.models[0]?.id ?? "");
  const missingModel =
    !!connection && !plan && !connection.models.some((m) => m.id === selected);
  function pickTool(harness: string) {
    const next = toolOf(harness);
    if (!next || tool === next) return;
    setPicked(next);
    setId("");
    setModel("");
    setOptions({});
    setChanging(false);
  }
  function choose(value: string) {
    setPicked(tool);
    setId(value);
    setModel("");
    setChanging(false);
  }
  function save(c: ModelConnectionView) {
    if (!c.compatibleTools.includes(tool)) {
      const next = priority.find((t) => c.compatibleTools.includes(t));
      if (next) pickTool(harnessOf(next));
      setId(c.id);
    } else choose(c.id);
    setAdding(false);
    query.reload();
  }
  return {
    tool,
    engine: harnessOf(tool),
    pickTool,
    query,
    candidates,
    connection,
    changing,
    setChanging,
    choose,
    selected,
    setModel: (value: string) => {
      setPicked(tool);
      if (connection) setId(connection.id);
      setModel(value);
    },
    plan,
    missingModel,
    options,
    setOptions: (value: typeof options) => {
      setPicked(tool);
      setOptions(value);
    },
    runtime,
    setRuntime,
    open: () => setAdding(true),
    dialog: adding && (
      <ModelForm tool={tool} onClose={() => setAdding(false)} onSaved={save} />
    ),
    valid: !!query.data && !missingModel && !!connection,
    fields: {
      modelConnectionId: connection?.id ?? null,
      model: selected.trim() || null,
      toolOptions: options,
      runtimeMode: runtime,
    },
  };
}

const connectionName = (connection: ModelConnectionView) =>
  connection.owner
    ? tr("{name} (personal)", { name: connection.name })
    : connection.name;

type Profile = ReturnType<typeof useAgentModel>;
export function AgentModel({ profile: p }: { profile: Profile }) {
  const c = p.connection;
  if (!p.query.data) return <QueryState query={p.query} />;
  return (
    <>
      {c &&
        (p.plan ? (
          <Field
            label={tr("Model (optional)")}
            placeholder={tr("Plan default")}
            maxLength={200}
            value={p.selected}
            onChange={(e) => p.setModel(e.target.value)}
          />
        ) : (
          <Choice
            label={tr("Model")}
            value={p.missingModel ? "" : p.selected}
            placeholder={tr("Choose a model")}
            options={c.models.map((m) => ({
              value: m.id,
              label: m.label ?? m.id,
            }))}
            onChange={p.setModel}
          />
        ))}
      <div className="space-y-2 sm:col-span-2">
        {c && !p.changing ? (
          <div className="flex items-center justify-between gap-2 text-[13px]">
            <span className="min-w-0 wrap-anywhere">
              <span className="text-muted-foreground">
                {tr("Connection")} ·{" "}
              </span>
              {connectionName(c)}
            </span>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => p.setChanging(true)}
            >
              {tr("Change")}
            </Button>
          </div>
        ) : (
          <>
            {!!p.candidates.length && (
              <Choice
                label={tr("Connection")}
                value={c?.id ?? ""}
                placeholder={tr("Choose a connection")}
                options={p.candidates.map((item) => ({
                  value: item.id,
                  label: connectionName(item),
                }))}
                onChange={p.choose}
              />
            )}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/50 p-3">
              <span className="text-xs text-muted-foreground">
                {p.candidates.length
                  ? tr("Need another provider?")
                  : tr("No models connected for {tool}.", {
                      tool: codingTools[p.tool].label,
                    })}
              </span>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={p.open}
              >
                {tr("Connect a model")}
              </Button>
            </div>
          </>
        )}
        {p.missingModel && (
          <p role="alert" className="text-xs text-warning">
            {tr("This model is no longer listed. Choose another.")}
          </p>
        )}
        {c?.problem && (
          <p className="text-xs text-warning">{trServer(c.problem)}</p>
        )}
        {c?.signIns &&
          !c.signIns.some((s) => !s.leaving && s.state === "signed_in") && (
            <p className="text-xs text-warning">
              {tr(
                "Tasks wait until someone signs in to this plan on a machine.",
              )}
            </p>
          )}
      </div>
    </>
  );
}

// The options of the coding tools and their usual values, as
// `codingToolOptions` names them; any other is shown as it is.
const optionNames: Partial<Record<string, Message>> = {
  Reasoning: msg("Reasoning", "tool option"),
  "Fast mode": msg("Fast mode", "tool option"),
  "Service tier": msg("Service tier", "tool option"),
  Mode: msg("Mode", "tool option"),
  Thinking: msg("Thinking", "tool option"),
};
const valueNames: Partial<Record<string, Message>> = {
  off: msg("Off", "tool option"),
  minimal: msg("Minimal", "tool option"),
  low: msg("Low", "tool option"),
  medium: msg("Medium", "tool option"),
  high: msg("High", "tool option"),
  xhigh: msg("Extra high", "tool option"),
  max: msg("Max", "tool option"),
  default: msg("Default", "tool option"),
  fast: msg("Fast", "tool option"),
};
const optionName = (label: string) => {
  const known = optionNames[label];
  return known ? trc("tool option", known) : label;
};
const optionLabel = (value: string) => {
  const known = valueNames[value];
  return known
    ? trc("tool option", known)
    : value.charAt(0).toUpperCase() + value.slice(1);
};
export function optionFacts(agent: AgentEntity): [string, string][] {
  const tool = toolOf(agent.harness);
  const options = tool && codingToolOptions[tool];
  return Object.entries(agent.toolOptions ?? {}).map(([id, value]) => [
    optionName(options?.find((o) => o.id === id)?.label ?? id),
    typeof value === "boolean"
      ? value
        ? tr("On")
        : tr("Off")
      : optionLabel(String(value)),
  ]);
}

export function ToolOptions({ profile: p }: { profile: Profile }) {
  function update(id: string, value: string | boolean) {
    const changed = { ...p.options };
    if (value === "") delete changed[id];
    else changed[id] = value;
    p.setOptions(changed);
  }
  return (
    <>
      <Choice
        label={tr("What it may do alone")}
        value={p.runtime}
        onChange={p.setRuntime}
        options={[
          { value: "full-access", label: tr("Edit files and run commands") },
          {
            value: "auto-accept-edits",
            label: tr("Edit files, ask before commands"),
          },
        ]}
      />
      <div className="grid items-center gap-3 sm:grid-cols-2">
        {codingToolOptions[p.tool]?.map((o) =>
          o.values ? (
            <Choice
              key={o.id}
              label={optionName(o.label)}
              value={String(p.options[o.id] ?? "")}
              onChange={(v) => update(o.id, v)}
              options={[
                { value: "", label: tr("Tool default") },
                ...o.values.map((value) => ({
                  value,
                  label: optionLabel(value),
                })),
              ]}
            />
          ) : (
            <label key={o.id} className="flex items-center gap-2 text-[13px]">
              <Switch
                checked={p.options[o.id] === true}
                onCheckedChange={(v) => update(o.id, v)}
              />
              {optionName(o.label)}
            </label>
          ),
        )}
      </div>
    </>
  );
}
