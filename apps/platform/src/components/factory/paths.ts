import { paths } from "@lictory/core/lib/paths";

// The Factory's addresses: agents (and one agent's page, with its
// Connection and Wake-ups sections), what they worked on, one session, and
// the machines they work on. /{org}/factory itself and the earlier
// /factory/runners forward (routes/factory.tsx).
export const factoryPaths = {
  agents: (org: string) => `/${org}/factory/agents`,
  newAgent: (org: string) => `/${org}/factory/agents?new=1`,
  agent: paths.factoryAgent,
  machines: (org: string) => `/${org}/factory/machines`,
  addMachine: (org: string) => `/${org}/factory/machines?add=1`,
  sessions: (org: string) => `/${org}/factory/sessions`,
  session: paths.factorySession,
};
