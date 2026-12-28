import { toolIn } from "@lictory/core/factory/entities";
import type { AgentEntity, RunnerEntity } from "@lictory/core/factory/entities";
import { harnessOf, toolOf } from "@lictory/core/factory/protocol";
import type { ModelConnectionView } from "@lictory/core/gateway/connections";
import type { ModelChoice } from "@lictory/machine-protocol/events";
import {
  codingTools,
  type CodingTool,
} from "@lictory/machine-protocol/profiles";
import { tr } from "@lictory/core/i18n/text";

// The models a person can give work to now. The server checks the choice
// again (`resolveModel` in packages/core/src/factory/chosen-model.ts).

export const toolPriority: CodingTool[] = [
  "claude",
  "codex",
  "opencode",
  "pi",
  "copilot",
];

// Connections that answer now and that this person may use: the
// organization's, the installation's and their own.
export const usableConnections = (
  connections: readonly ModelConnectionView[],
  userId: string,
) =>
  connections.filter(
    (c) =>
      c.enabled &&
      c.provider &&
      !c.problem &&
      (!c.owner || c.owner.id === userId) &&
      (c.provider !== "plan" || c.signedIn),
  );

export type ModelOffer = {
  // `model` is empty for a plan, which has no list: the person names one.
  choice: ModelChoice & { connectionId: string };
  label: string;
  connection: ModelConnectionView;
  // Another coding tool than the agent's own speaks to it.
  otherTool: boolean;
};

type Machine = Pick<
  RunnerEntity,
  "revokedAt" | "hosted" | "ownerId" | "harnesses"
>;
const hasTool = (runner: Machine, agent: AgentEntity, tool: CodingTool) =>
  !runner.revokedAt &&
  !runner.hosted &&
  (!runner.ownerId || runner.ownerId === agent.ownerId) &&
  runner.harnesses.some((h) => h.id === harnessOf(tool));

export function modelOffers(
  agent: AgentEntity,
  connections: readonly ModelConnectionView[],
  runners: readonly Machine[],
  userId: string,
): ModelOffer[] {
  const own = toolOf(toolIn({}, agent));
  return usableConnections(connections, userId).flatMap((connection) => {
    const speaks = (tool: CodingTool) =>
      connection.compatibleTools.includes(tool);
    const codingTool =
      own && speaks(own)
        ? own
        : toolPriority.find(
            (tool) =>
              speaks(tool) && runners.some((r) => hasTool(r, agent, tool)),
          );
    if (!codingTool) return [];
    const models =
      connection.provider === "plan"
        ? [{ id: "", label: tr("Name a model…") }]
        : connection.models;
    return models.map((model) => ({
      choice: { codingTool, model: model.id, connectionId: connection.id },
      label: model.label ?? model.id,
      connection,
      otherTool: codingTool !== own,
    }));
  });
}

export const offerOf = (
  offers: readonly ModelOffer[],
  choice: ModelChoice,
): ModelOffer | undefined =>
  offers.find(
    (o) =>
      o.choice.connectionId === choice.connectionId &&
      o.choice.codingTool === choice.codingTool &&
      (o.choice.model === choice.model || !o.choice.model),
  );

// What the agent works with when nobody chooses, and why it would wait.
export function ownModel(
  agent: AgentEntity,
  connections: readonly ModelConnectionView[],
  userId: string,
): { label: string | null; problem?: string } {
  const tool = toolOf(agent.harness);
  const labelIn = (connection: ModelConnectionView | undefined) => {
    const model =
      agent.model ??
      (connection?.provider === "plan" ? null : connection?.models[0]?.id);
    return (
      connection?.models.find((m) => m.id === model)?.label ??
      model ??
      connection?.name ??
      null
    );
  };
  const lists = (connection: ModelConnectionView) =>
    connection.provider === "plan" ||
    !agent.model ||
    connection.models.some((m) => m.id === agent.model);
  if (agent.modelConnectionId) {
    const named = connections.find((c) => c.id === agent.modelConnectionId);
    const label = labelIn(named);
    if (!named)
      return { label, problem: tr("its model connection was removed") };
    if (named.owner && named.owner.id !== userId)
      return {
        label,
        problem: tr("it uses a connection of {name}", {
          name: named.owner.name,
        }),
      };
    if (!named.enabled)
      return {
        label,
        problem: tr("{connection} is turned off", { connection: named.name }),
      };
    if (agent.model && !lists(named))
      return {
        label,
        problem: tr("{connection} no longer has {model}", {
          connection: named.name,
          model: agent.model,
        }),
      };
    return { label };
  }
  const fitting = usableConnections(connections, userId).filter(
    (c) => !!tool && c.compatibleTools.includes(tool) && lists(c),
  );
  if (fitting.length || !agent.model) return { label: labelIn(fitting[0]) };
  return {
    label: agent.model,
    problem: tool
      ? tr("no connection has {model} for {tool}", {
          model: agent.model,
          tool: codingTools[tool].label,
        })
      : tr("no connection has {model} for its coding tool", {
          model: agent.model,
        }),
  };
}
