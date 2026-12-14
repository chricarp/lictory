import { useMemo } from "react";
import {
  defaultAutonomyPolicy,
  effectiveAutonomy,
  effectiveDoneChecks,
} from "@lictory/core/claims/contracts";
import { byType } from "@lictory/core/lib/work-items";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import {
  useCodeHosts,
  useCodeList,
} from "@lictory/platform/components/code/store";
import { useFactory } from "@lictory/platform/components/factory/store";
import { codePullRequestAttention } from "@lictory/platform/components/code/attention";

// Code pull requests waiting on me, derived from synchronized Code, Factory
// and project policy state: open pull requests requesting my review, and
// green, unblocked pull requests of an agent I own or in a Build project
// where I may merge. An entry disappears as soon as its state resolves.
export function useCodeAttention() {
  const { userId, view, projects, capabilitiesIn } = useWorkspace();
  const { repositories, myLogins } = useCodeHosts();
  const { rows: pullRequests } = useCodeList("codePullRequest", "open");
  const { agentById } = useFactory();

  return useMemo(() => {
    const entities = Object.values(view.entities);
    const activeProjects = new Set(projects.map((p) => p.id));
    const repoProjects = new Map(repositories.map((r) => [r.id, r.projectIds]));
    const autonomyByProject = new Map(
      byType(entities, "autonomyPolicy").map((p) => [
        p.projectId,
        effectiveAutonomy(p).level,
      ]),
    );
    const doneByProject = new Map(
      byType(entities, "definitionOfDone").map((d) => [d.projectId, d]),
    );
    return codePullRequestAttention({
      pullRequests,
      userId,
      myLogins,
      agentOwner: (id) => agentById.get(id)?.ownerId,
      repositoryProjectIds: (id) => repoProjects.get(id) ?? [],
      autonomyLevel: (id) =>
        autonomyByProject.get(id) ?? defaultAutonomyPolicy.level,
      canMergeProject: (id) =>
        activeProjects.has(id) && capabilitiesIn(id).changeProperties,
      ciRequired: (id) =>
        effectiveDoneChecks(doneByProject.get(id)).some(
          (c) => c.kind === "checks_passed",
        ),
    }).map((entry) => ({
      ...entry,
      agentName:
        (entry.pullRequest.agentId
          ? agentById.get(entry.pullRequest.agentId)?.name
          : undefined) ??
        entry.pullRequest.openedVia ??
        null,
    }));
  }, [
    pullRequests,
    userId,
    myLogins,
    repositories,
    view.entities,
    projects,
    capabilitiesIn,
    agentById,
  ]);
}
