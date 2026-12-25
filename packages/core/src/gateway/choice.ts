import { and, eq, isNull } from "drizzle-orm";
import * as s from "@lictory/core/db/schema";
import type { Database, Tx } from "@lictory/core/domain/service";
import { harnessLabels, type HarnessId } from "@lictory/core/factory/protocol";
import {
  codingTools,
  pastGateway,
  providerFacts,
  type CodingTool,
  type ModelWire,
} from "@lictory/machine-protocol/profiles";

// Whose model an agent uses: the connection its owner chose, or the only one
// that fits. Lictory never goes on with another connection because one
// fails: whose model does the work is a person's choice.

export type AgentRow = typeof s.agent.$inferSelect;
export type ConnectionRow = typeof s.modelConnection.$inferSelect;
export type Choice =
  | {
      connection: ConnectionRow;
      tool: CodingTool;
      // Null: the default of a plan.
      model: string | null;
    }
  | { problem: string };

const tools: Partial<Record<HarnessId, CodingTool>> = {
  "claude-code": "claude",
  codex: "codex",
  opencode: "opencode",
};
export const toolOf = (harness: string | null): CodingTool | null =>
  tools[harness as HarnessId] ?? null;

// The protocols a coding tool and a connection have in common.
export const sharedWires = (tool: CodingTool, wires: readonly ModelWire[]) =>
  wires.filter((w) =>
    (codingTools[tool].wires as readonly ModelWire[]).includes(w),
  );

// The model an agent gets from a connection when it names none.
const modelOf = (agent: Pick<AgentRow, "model">, connection: ConnectionRow) =>
  agent.model ??
  (pastGateway(connection.provider)
    ? null
    : (connection.models[0]?.id ?? null));

const noTool = ({ name, harness }: Pick<AgentRow, "name" | "harness">) =>
  `${name} runs with ${harness ? harnessLabels[harness as HarnessId] : "a program"}, which takes no model connection. Choose Claude Code, Codex or OpenCode.`;

// Why this agent cannot use this connection, whoever asks, or null.
export function fitProblem(
  agent: Pick<AgentRow, "name" | "harness" | "model">,
  connection: ConnectionRow,
): string | null {
  const tool = toolOf(agent.harness);
  if (!tool) return noTool(agent);
  const { label } = codingTools[tool];
  if (connection.removedAt)
    return `The model connection ${connection.name} was removed. Choose another for ${agent.name}.`;
  if (!connection.enabled)
    return `The model connection ${connection.name} is turned off.`;
  if (
    providerFacts[connection.provider].secret === "required" &&
    !connection.secret
  )
    return `The model connection ${connection.name} has no key. Enter it again.`;
  if (pastGateway(connection.provider))
    return connection.codingTool === tool
      ? null
      : `${connection.name} is a plan for ${connection.codingTool ? codingTools[connection.codingTool].label : "another program"}, and ${agent.name} runs with ${label}. Choose another connection.`;
  if (!sharedWires(tool, connection.wires).length)
    return `${label} cannot talk to ${connection.name}: they share no protocol. Choose another connection.`;
  const model = modelOf(agent, connection);
  if (model === null) return `${connection.name} has no models. Add one.`;
  return connection.models.some((m) => m.id === model)
    ? null
    : `${connection.name} has no model ${model}. Add it there or choose another.`;
}

const byName = (list: ConnectionRow[]) => list.map((c) => c.name).join(", ");

// `forUserId`: whose work it is. Their own connections count when the
// organization has none that fits.
export function chooseConnection(
  agent: Pick<AgentRow, "name" | "harness" | "model" | "modelConnectionId">,
  connections: readonly ConnectionRow[],
  forUserId: string | null,
): Choice {
  const tool = toolOf(agent.harness);
  if (!tool) return { problem: noTool(agent) };
  if (agent.modelConnectionId) {
    const chosen = connections.find((c) => c.id === agent.modelConnectionId);
    const problem = chosen
      ? fitProblem(agent, chosen)
      : `The model connection of ${agent.name} was removed. Choose another.`;
    return problem === null
      ? { connection: chosen!, tool, model: modelOf(agent, chosen!) }
      : { problem };
  }
  let closest: string | null = null;
  const usable = connections.filter((c) => c.enabled && !c.removedAt);
  for (const own of [false, true]) {
    const candidates = usable.filter((c) =>
      own ? c.ownerId !== null && c.ownerId === forUserId : c.ownerId === null,
    );
    const fitting = candidates.filter((c) => fitProblem(agent, c) === null);
    const [first] = fitting;
    if (fitting.length > 1)
      return {
        problem: `Choose where ${agent.name} gets its models: ${byName(fitting)}.`,
      };
    if (first) return { connection: first, tool, model: modelOf(agent, first) };
    // It speaks with the only one there is, so the model is what is missing.
    if (
      candidates.length === 1 &&
      sharedWires(tool, candidates[0]!.wires).length
    )
      closest ??= fitProblem(agent, candidates[0]!);
  }
  return {
    problem:
      closest ??
      `Nothing connected has models for ${codingTools[tool].label}. An administrator can connect one in Organization settings → Models.`,
  };
}

export const connectionsOf = (tx: Database | Tx, organizationId: string) =>
  tx
    .select()
    .from(s.modelConnection)
    .where(
      and(
        eq(s.modelConnection.organizationId, organizationId),
        isNull(s.modelConnection.removedAt),
      ),
    )
    .orderBy(s.modelConnection.createdAt, s.modelConnection.id);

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
