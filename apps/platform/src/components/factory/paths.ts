import { paths } from "@lictory/core/lib/paths";

// The Factory's addresses: agents (and one agent's page, with its
// Connection and Wake-ups sections), what they worked on, one session, and
// the machines they work on. /{org}/factory itself and the earlier
// /factory/runners forward (routes/factory.tsx).
export const factoryPaths = {
  agents: (org: string) => `/${org}/factory/agents`,
  newAgent: (org: string) => `/${org}/factory/agents?new=1`,
  // Leads back to the work once the agent is there.
  newAgentFor: (org: string, workItemId: string) =>
    `/${org}/factory/agents?new=1&role=developer&for=${workItemId}`,
  agent: paths.factoryAgent,
  machines: (org: string) => `/${org}/factory/machines`,
  codingTools: (org: string) => `/${org}/factory/machines?tools=1`,
  machine: (org: string, id: string) =>
    `/${org}/factory/machines?machine=${encodeURIComponent(id)}`,
  resolveWait: (org: string, settings?: string) =>
    settings ? paths.settings(org, settings) : factoryPaths.machines(org),
  addMachine: (org: string) => `/${org}/factory/machines?add=1`,
  sessions: (org: string) => `/${org}/factory/sessions`,
  session: paths.factorySession,
};
