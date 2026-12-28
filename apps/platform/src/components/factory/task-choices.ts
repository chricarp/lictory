import type { CodeRepositoryEntity } from "@lictory/core/code/entities";
import {
  runnerCanRun,
  type AgentEntity,
  type RunnerEntity,
} from "@lictory/core/factory/entities";
import type { Project } from "@lictory/core/lib/work-items";
import { startableAgents } from "@lictory/platform/components/factory/start-session-defaults";

// What a new task goes to: the agent, the repository and the project it
// belongs to, chosen for the person as far as they can be. `missing` is the
// one thing to set up before any task can start, in the order it is set up.

// Where the browser keeps what the person chose last.
export const lastKey = (personalKey: string) =>
  `lictory:last-task:${personalKey}`;

export type TaskChoice = {
  agentId?: string | null;
  repositoryId?: string | null;
  projectId?: string | null;
};
export type TaskMissing = "machine" | "repository" | "agent" | "project";

export function taskChoices({
  agents,
  runners,
  repositories,
  projects,
  userId,
  hosted: hostedAllowed,
  picked,
  last,
  contextProjectId,
}: {
  agents: readonly AgentEntity[];
  runners: readonly RunnerEntity[];
  repositories: readonly CodeRepositoryEntity[];
  projects: readonly Pick<Project, "id" | "name" | "archivedAt">[];
  userId: string;
  // Agents that work inside Lictory need its language model.
  hosted: boolean;
  picked: TaskChoice;
  // What this person chose last time.
  last: TaskChoice;
  contextProjectId: string | undefined;
}) {
  const live = projects.filter((p) => !p.archivedAt);
  const liveIds = new Set(live.map((p) => p.id));
  const served = repositories.filter(
    (r) => !r.hostArchived && r.projectIds.some((id) => liveIds.has(id)),
  );
  const offered = startableAgents(agents, userId).filter(
    (a) => a.kind === "runner" || hostedAllowed,
  );
  const online = (agent: AgentEntity) =>
    runners.some((r) => runnerCanRun(r, agent, { requestedRunnerId: null }));
  const choose = (from: AgentEntity[]) =>
    from.find((a) => a.id === last.agentId) ??
    (served.length
      ? from.find((a) => a.kind === "runner" && online(a))
      : undefined) ??
    from.find((a) => a.kind === "hosted") ??
    from[0];
  // One that may work in the project at hand comes first: last time's agent
  // can belong to another project only.
  const agent =
    offered.find((a) => a.id === picked.agentId) ??
    choose(
      offered.filter(
        (a) =>
          !contextProjectId ||
          !a.projectIds ||
          a.projectIds.includes(contextProjectId),
      ),
    ) ??
    choose(offered);
  const inLictory = agent?.kind === "hosted";

  // An agent limited to some projects works only in their repositories.
  const allows = (id: string) =>
    liveIds.has(id) && (!agent?.projectIds || agent.projectIds.includes(id));
  const usable = inLictory
    ? []
    : served.filter((r) => r.projectIds.some(allows));
  const inContext = usable.filter((r) =>
    r.projectIds.some((id) => id === contextProjectId),
  );
  const repository =
    usable.find((r) => r.id === picked.repositoryId) ??
    inContext.find((r) => r.id === last.repositoryId) ??
    inContext.find((r) =>
      r.defaultForProjectIds.some((id) => id === contextProjectId),
    ) ??
    inContext[0] ??
    usable.find((r) => r.id === last.repositoryId) ??
    usable[0];

  const homes = live.filter(
    (p) =>
      allows(p.id) && (!repository || repository.projectIds.includes(p.id)),
  );
  const project =
    homes.find((p) => p.id === picked.projectId) ??
    homes.find((p) => p.id === contextProjectId) ??
    homes.find((p) => p.id === last.projectId) ??
    homes[0];

  const connected = runners.some((r) => !r.revokedAt && !r.hosted);
  const missing: TaskMissing | null = inLictory
    ? project
      ? null
      : "project"
    : !connected
      ? "machine"
      : !live.length
        ? "project"
        : !served.length
          ? "repository"
          : !agent
            ? "agent"
            : !repository
              ? "repository"
              : null;

  return {
    agents: offered,
    agent,
    repositories: usable,
    repository,
    projects: homes,
    project,
    missing,
    // It starts by itself when a machine that can run the agent is back.
    waits: !missing && !!agent && !inLictory && !online(agent),
  };
}
