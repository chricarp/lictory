import { sql } from "drizzle-orm";
import * as s from "@lictory/core/db/schema";
import { DomainError } from "@lictory/core/domain/errors";
import type { Tx } from "@lictory/core/domain/service";
import { harnessOf } from "@lictory/core/factory/protocol";
import { chooseConnection, connectionsOf } from "@lictory/core/gateway/choice";
import type { ModelChoice } from "@lictory/machine-protocol/events";
import { tr } from "@lictory/core/i18n/text";

// The model a person chose for one task. The agent stays who it is: only its
// model changes, and the coding tool when the model needs another one.

type AgentRow = typeof s.agent.$inferSelect;
type Profile = Pick<
  AgentRow,
  "harness" | "model" | "modelConnectionId" | "toolOptions"
>;
type Chooses = Pick<typeof s.agentSession.$inferSelect, "chosenModel">;

// The agent as this session runs it.
export function asChosen<A extends Partial<Profile>>(
  agent: A,
  { chosenModel }: Chooses,
): A & { chosen?: true } {
  if (!chosenModel) return agent;
  const harness = harnessOf(chosenModel.codingTool);
  return {
    ...agent,
    chosen: true,
    // What its owner set for one model may not exist for another.
    toolOptions:
      chosenModel.options ??
      (agent.harness === harness && agent.model === chosenModel.model
        ? agent.toolOptions
        : {}),
    harness,
    model: chosenModel.model,
    modelConnectionId: chosenModel.connectionId ?? null,
  };
}

// The same for a query over `agent_session` and `agent`.
export const sessionHarness = sql<string | null>`coalesce(
  case ${s.agentSession.chosenModel}->>'codingTool'
    when 'claude' then ${sql.raw(`'${harnessOf("claude")}'`)}
    else ${s.agentSession.chosenModel}->>'codingTool' end,
  ${s.agent.harness})`;

// Refuses what this person cannot use now, and names the connection, so that
// adding another later never changes whose model does the work.
export async function resolveModel(
  tx: Tx,
  agent: AgentRow,
  userId: string,
  choice: ModelChoice,
): Promise<ModelChoice> {
  if (agent.kind !== "runner")
    throw new DomainError(
      "validation",
      tr(
        "{agent} works in Lictory with the organization's own model. Choose a model for an agent that works on a machine.",
        { agent: agent.name },
      ),
    );
  const connections = await connectionsOf(tx, agent.organizationId);
  const named = connections.find((c) => c.id === choice.connectionId);
  // Somebody else's own connection does not exist for this person.
  if (choice.connectionId && (!named || (named.ownerId ?? userId) !== userId))
    throw new DomainError(
      "validation",
      tr("This model is no longer available to you. Choose another."),
    );
  const found = chooseConnection(
    { ...asChosen(agent, { chosenModel: choice }), chosen: undefined },
    connections,
    userId,
  );
  if ("problem" in found) throw new DomainError("validation", found.problem);
  return { ...choice, connectionId: found.connection.id };
}
