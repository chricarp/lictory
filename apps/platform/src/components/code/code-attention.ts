import { useMemo } from "react";
import {
  defaultAutonomyPolicy,
  effectiveAutonomy,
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
  const { userId, view, projects, capabilitiesIn, memberName } = useWorkspace();
  const { repositories, identities, myLogins } = useCodeHosts();
  const { rows: pullRequests } = useCodeList("codePullRequest", "open");
  const { agentById } = useFactory();

  return useMemo(() => {
    const activeProjects = new Set(projects.map((p) => p.id));
    const repoProjects = new Map(repositories.map((r) => [r.id, r.projectIds]));
    const loginOwners = new Map(
      identities.map((i) => [i.login.toLowerCase(), i.userId]),
    );
    const autonomyByProject = new Map(
      byType(Object.values(view.entities), "autonomyPolicy").map((p) => [
        p.projectId,
        effectiveAutonomy(p).level,
      ]),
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
    }).map((entry) => {
      const pr = entry.pullRequest;
      const agentName =
        (pr.agentId ? agentById.get(pr.agentId)?.name : undefined) ??
        pr.openedVia;
      const authorId =
        (pr.authorLogin
          ? loginOwners.get(pr.authorLogin.toLowerCase())
          : undefined) ?? pr.openedById;
      const authorLabel =
        agentName ?? (authorId ? memberName(authorId) : pr.authorLogin);
      return { ...entry, authorLabel };
    });
  }, [
    pullRequests,
    userId,
    myLogins,
    repositories,
    identities,
    view.entities,
    projects,
    capabilitiesIn,
    memberName,
    agentById,
  ]);
}
