import { useEffect } from "react";
import { paths } from "@lictory/core/lib/paths";
import { factoryPaths } from "@lictory/platform/components/factory/paths";
import { useShell } from "@lictory/platform/components/workspace/shell";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import {
  Redirect,
  useRouter,
  useSearchParams,
} from "@lictory/platform/lib/navigation";

// Agents, machines and sessions: /{org}/factory/agents (and one agent),
// /{org}/factory/machines, /{org}/factory/sessions (and one session). Data
// comes from Zero subscriptions, never a loader.

export { FactoryAgents as FactoryAgentsRoute } from "@lictory/platform/components/factory/agents";
export { AgentPage as FactoryAgentRoute } from "@lictory/platform/components/factory/agent-page";
export { FactoryMachines as FactoryMachinesRoute } from "@lictory/platform/components/factory/runners";
export { FactorySessions as FactorySessionsRoute } from "@lictory/platform/components/factory/sessions";
export { SessionView as FactorySessionRoute } from "@lictory/platform/components/factory/session-view";

// Earlier addresses. The Factory had a page of its own; what it showed is
// on Home. `?start=` still asks an agent for work, on an item or anew.
export function FactoryRoute() {
  const { organization } = useWorkspace();
  const { openNewTask, openStartSession } = useShell();
  const router = useRouter();
  const start = useSearchParams().get("start");
  useEffect(() => {
    router.replace(paths.org(organization.slug));
    if (start === "new") openNewTask();
    else if (start) openStartSession(start);
  }, [start, organization.slug, router, openNewTask, openStartSession]);
  return null;
}

export function FactoryRunnersRoute() {
  const { organization } = useWorkspace();
  const add = useSearchParams().has("add");
  return (
    <Redirect
      href={
        add
          ? factoryPaths.addMachine(organization.slug)
          : factoryPaths.machines(organization.slug)
      }
    />
  );
}
