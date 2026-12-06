// The rules of who may use a connector, shared by the server and the
// browser (docs/internals/agents-at-work.md#connectors).

// Connectors reach agents that work in Lictory (the hosted workplace).
// Runner harnesses configure their own MCP servers on their machine, and
// external agents are MCP clients with their own.
export function agentUsesConnectors(kind: string) {
  return kind === "hosted";
}

// Whether an administrator's restrictions admit this agent: listed by
// name, and (with projects) its scope lies inside them.
export function connectorAdmits(
  connector: { agentIds: string[] | null; projectIds: string[] | null },
  agent: { id: string; projectIds: string[] | null },
) {
  if (connector.agentIds && !connector.agentIds.includes(agent.id))
    return false;
  if (connector.projectIds) {
    if (!agent.projectIds?.length) return false;
    return agent.projectIds.every((p) => connector.projectIds!.includes(p));
  }
  return true;
}
