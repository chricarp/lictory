import { and, eq, isNull } from "drizzle-orm";
import * as s from "@lictory/core/db/schema";
import type { Database, Tx } from "@lictory/core/domain/service";
import {
  installation,
  isInstallation,
  machineAccess,
} from "@lictory/core/gateway/models";
import { toolOf } from "@lictory/core/factory/machines/base";
import { harnessLabels, type HarnessId } from "@lictory/core/factory/protocol";
import {
  codingTools,
  pastGateway,
  providerFacts,
  type CodingTool,
  type ModelWire,
} from "@lictory/machine-protocol/profiles";
import { tr } from "@lictory/core/i18n/text";

// Whose model an agent uses: the connection its owner chose, or the only one
// that fits. Lictory never goes on with another connection because one
// fails: whose model does the work is a person's choice.

export type AgentRow = typeof s.agent.$inferSelect;
export type ConnectionRow = typeof s.modelConnection.$inferSelect;
export type Choice =
  | {
      connection: ConnectionRow;
      tool: CodingTool;
      wire: ModelWire | null;
      // Null: the default of a plan.
      model: string | null;
    }
  | { problem: string };

// The machine configures one wire per tool. Copilot prefers Responses,
// while OpenCode and Pi prefer Chat (apps/machine/src/engine/harness.ts).
function wireFor(tool: CodingTool, wires: readonly ModelWire[]) {
  if (tool === "copilot" && wires.includes("openai-responses"))
    return "openai-responses";
  return codingTools[tool].wires.find((w) => wires.includes(w));
}

// The model an agent gets from a connection when it names none.
const modelOf = (agent: Pick<AgentRow, "model">, connection: ConnectionRow) =>
  agent.model ??
  (pastGateway(connection.provider)
    ? null
    : (connection.models[0]?.id ?? null));

const noTool = ({ name, harness }: Pick<AgentRow, "name" | "harness">) => {
  const tools = new Intl.ListFormat("en", { type: "disjunction" }).format(
    Object.values(codingTools).map((t) => t.label),
  );
  return harness
    ? tr(
        "{agent} runs with {program}, which machines do not run. Choose {tools}.",
        { agent: name, program: harnessLabels[harness as HarnessId], tools },
      )
    : tr(
        "{agent} runs with a program, which machines do not run. Choose {tools}.",
        { agent: name, tools },
      );
};

// Why this agent cannot use this connection, whoever asks, or null.
export function fitProblem(
  agent: Pick<AgentRow, "name" | "harness" | "model">,
  connection: ConnectionRow,
): string | null {
  const tool = toolOf(agent.harness);
  if (!tool) return noTool(agent);
  const { label } = codingTools[tool];
  if (connection.removedAt)
    return tr(
      "The model connection {connection} was removed. Choose another for {agent}.",
      { agent: agent.name, connection: connection.name },
    );
  if (!connection.enabled)
    return tr("The model connection {connection} is turned off.", {
      connection: connection.name,
    });
  if (
    providerFacts[connection.provider].secret === "required" &&
    !isInstallation(connection) &&
    !connection.secret
  )
    return tr("The model connection {connection} has no key. Enter it again.", {
      connection: connection.name,
    });
  if (pastGateway(connection.provider))
    return connection.codingTool === tool
      ? null
      : connection.codingTool
        ? tr(
            "{connection} is a plan for {planTool}, and {agent} runs with {tool}. Choose another connection.",
            {
              connection: connection.name,
              planTool: codingTools[connection.codingTool].label,
              agent: agent.name,
              tool: label,
            },
          )
        : tr(
            "{connection} is a plan for another program, and {agent} runs with {tool}. Choose another connection.",
            { connection: connection.name, agent: agent.name, tool: label },
          );
  if (!wireFor(tool, connection.wires))
    return tr(
      "{tool} cannot talk to {connection}: they share no protocol. Choose another connection.",
      { tool: label, connection: connection.name },
    );
  const model = modelOf(agent, connection);
  if (model === null)
    return tr("{connection} has no models. Add one.", {
      connection: connection.name,
    });
  return connection.models.some((m) => m.id === model)
    ? null
    : tr("{connection} has no model {model}. Add it there or choose another.", {
        connection: connection.name,
        model,
      });
}

const byName = (list: ConnectionRow[]) => list.map((c) => c.name).join(", ");

type Chooser = Pick<
  AgentRow,
  "name" | "harness" | "model" | "modelConnectionId"
>;

// `chosen`: a person chose this model for the one task, so nothing changed at
// the agent helps it.
export function chooseConnection(
  agent: Chooser & { chosen?: boolean },
  connections: readonly ConnectionRow[],
  forUserId: string | null,
): Choice {
  const choice = choose(agent, connections, forUserId);
  return agent.chosen && "problem" in choice
    ? {
        problem: tr(
          "{problem} It was chosen for this task alone: start the task again with another model.",
          { problem: choice.problem },
        ),
      }
    : choice;
}

// `forUserId`: whose work it is. Their own connections count when the
// organization has none that fits, and the installation's model when neither
// has: turning it on must not make a choice of theirs ambiguous.
function choose(
  agent: Chooser,
  connections: readonly ConnectionRow[],
  forUserId: string | null,
): Choice {
  const tool = toolOf(agent.harness);
  if (!tool) return { problem: noTool(agent) };
  const selected = (connection: ConnectionRow): Choice => ({
    connection,
    tool,
    model: modelOf(agent, connection),
    wire: wireFor(tool, connection.wires) ?? null,
  });
  if (agent.modelConnectionId) {
    const chosen = connections.find((c) => c.id === agent.modelConnectionId);
    if (chosen?.ownerId && chosen.ownerId !== forUserId)
      return {
        problem: tr(
          "This agent uses another person's connection. Choose an organization connection or ask its owner to start the work.",
        ),
      };
    const problem = chosen
      ? fitProblem(agent, chosen)
      : tr("The model connection of {agent} was removed. Choose another.", {
          agent: agent.name,
        });
    return problem === null ? selected(chosen!) : { problem };
  }
  let closest: string | null = null;
  const usable = connections.filter((c) => c.enabled && !c.removedAt);
  for (const candidates of [
    usable.filter((c) => c.ownerId === null && !isInstallation(c)),
    usable.filter((c) => c.ownerId !== null && c.ownerId === forUserId),
    usable.filter(isInstallation),
  ]) {
    const fitting = candidates.filter((c) => fitProblem(agent, c) === null);
    const [first] = fitting;
    if (fitting.length > 1)
      return {
        problem: tr("Choose where {agent} gets its models: {connections}.", {
          agent: agent.name,
          connections: byName(fitting),
        }),
      };
    if (first) return selected(first);
    // It speaks with the only one there is, so the model is what is missing.
    if (candidates.length === 1 && wireFor(tool, candidates[0]!.wires))
      closest ??= fitProblem(agent, candidates[0]!);
  }
  return {
    problem:
      closest ??
      tr(
        "Nothing connected has models for {tool}. An administrator can connect one in Organization settings → Models.",
        { tool: codingTools[tool].label },
      ),
  };
}

export async function connectionsOf(tx: Database | Tx, organizationId: string) {
  const rows = await tx
    .select()
    .from(s.modelConnection)
    .where(
      and(
        eq(s.modelConnection.organizationId, organizationId),
        isNull(s.modelConnection.removedAt),
      ),
    )
    .orderBy(s.modelConnection.createdAt, s.modelConnection.id);
  const shared = installation(organizationId, await machineAccess(tx));
  return shared?.enabled ? [...rows, shared] : rows;
}

// What each agent that can run on a machine gets for its owner's work.
export async function agentChoices(
  tx: Database | Tx,
  organizationId: string,
  agents: readonly AgentRow[],
) {
  const connections = await connectionsOf(tx, organizationId);
  return agents
    .filter((a) => a.kind === "runner" && !a.archivedAt && toolOf(a.harness))
    .map((agent) => ({
      agent,
      choice: chooseConnection(agent, connections, agent.ownerId),
    }));
}
