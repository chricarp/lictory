import { mergeBlockers } from "@lictory/core/code/merge-rules";
import type { AutonomyLevel } from "@lictory/core/claims/contracts";
import type { CodePullRequestEntity } from "@lictory/core/code/entities";

export type CodePullRequestAttentionReason =
  "review_requested" | "ready_to_merge";

type CodePullRequestCandidate = Pick<
  CodePullRequestEntity,
  | "id"
  | "repositoryId"
  | "state"
  | "draft"
  | "headSha"
  | "checks"
  | "reviewDecision"
  | "requestedReviewers"
  | "mergeable"
  | "hostUpdatedAt"
  | "openedById"
  | "agentId"
  | "agentSessionId"
  | "agentAuthored"
  | "reviews"
  | "links"
>;

export type CodePullRequestAttention<
  PR extends CodePullRequestCandidate = CodePullRequestEntity,
> = {
  pullRequest: PR;
  reason: CodePullRequestAttentionReason;
};

/**
 * Code pull requests waiting on the signed-in person, derived from their
 * current state (each pull request appears at most once and disappears once
 * resolved):
 * - open non-draft pull requests requesting their review (by linked code host
 *   login) that they have not already reviewed on the current head in Lictory;
 * - open non-draft agent pull requests owned by them, or in a Build project
 *   where they may merge, whose required checks are green with no merge
 *   blocker (Autopilot-governed pull requests merge automatically and do not
 *   wait here).
 */
export function codePullRequestAttention<PR extends CodePullRequestCandidate>({
  pullRequests,
  userId,
  myLogins,
  agentOwner,
  repositoryProjectIds,
  autonomyLevel,
  canMergeProject,
  fleetApproval,
}: {
  pullRequests: readonly PR[];
  userId: string;
  myLogins: ReadonlySet<string>;
  agentOwner: (agentId: string) => string | null | undefined;
  repositoryProjectIds: (repositoryId: string) => readonly string[];
  autonomyLevel: (projectId: string) => AutonomyLevel;
  canMergeProject: (projectId: string) => boolean;
  // What the fleet that made it requires of a person before a merge and
  // before Autopilot's, and whether my approval would do.
  fleetApproval?: (pr: PR) => {
    merge: string | null;
    autopilot: string | null;
    mine: boolean;
  };
}): CodePullRequestAttention<PR>[] {
  const logins = new Set([...myLogins].map((login) => login.toLowerCase()));
  const out: CodePullRequestAttention<PR>[] = [];
  for (const pr of pullRequests) {
    if (pr.state !== "open" || pr.draft) continue;

    // A person's own review on the current head in Lictory answers the
    // request, even before the code host removes them from requestedReviewers.
    // An agent's review never answers a review requested of a person.
    const reviewedHead = pr.reviews.some(
      (r) => !r.agentId && r.reviewerId === userId && r.headSha === pr.headSha,
    );
    if (
      !reviewedHead &&
      pr.requestedReviewers.some((login) => logins.has(login.toLowerCase()))
    ) {
      out.push({ pullRequest: pr, reason: "review_requested" });
      continue;
    }

    const linkedProjects = [...new Set(pr.links.map((l) => l.projectId))];
    const repoProjects = repositoryProjectIds(pr.repositoryId);
    const governingProjects =
      linkedProjects.length > 0 ? linkedProjects : repoProjects;
    const isAgentPr =
      pr.agentAuthored || Boolean(pr.agentId ?? pr.agentSessionId);
    // Autopilot merges linked agent pull requests itself once required checks
    // pass, matching `useAutopilotGoverns`.
    const onAutopilot =
      Boolean(pr.agentSessionId ?? pr.agentId) &&
      linkedProjects.some((id) => autonomyLevel(id) === "autopilot");
    // Its fleet waits for a person's approval, on Autopilot too: it waits on
    // everyone who may give it.
    const fleet = fleetApproval?.(pr);
    if (fleet?.merge || (onAutopilot && fleet?.autopilot)) {
      if (
        pr.checks.state === "success" &&
        governingProjects.some(canMergeProject)
      ) {
        if (fleet.mine)
          out.push({ pullRequest: pr, reason: "review_requested" });
        // A check it names never passed, and no approval changes that.
        else if (!fleet.merge && !mergeBlockers(pr).length)
          out.push({ pullRequest: pr, reason: "ready_to_merge" });
      }
      continue;
    }
    if (!isAgentPr || onAutopilot) continue;

    const ownerId =
      (pr.agentId ? agentOwner(pr.agentId) : undefined) ?? pr.openedById;
    const ownsAgent = ownerId === userId;

    const canMergeRepo = repoProjects.some((id) => canMergeProject(id));
    if (!canMergeRepo) continue;

    const inBuildWhereCanMerge = governingProjects.some(
      (id) => autonomyLevel(id) === "build" && canMergeProject(id),
    );
    if (!ownsAgent && !inBuildWhereCanMerge) continue;

    if (pr.checks.state !== "success") continue;
    if (mergeBlockers(pr).length > 0) continue;

    out.push({ pullRequest: pr, reason: "ready_to_merge" });
  }
  return out;
}

// The code pull requests' part of what waits on me, said as a part of the
// one total Home, the Inbox and the sidebar's Inbox count show ("2 of the
// 5 waiting on you are pull requests"), so Code never doubles the Inbox's
// count or the desktop dock badge. Null when no pull request waits on me.
export function pullRequestsWaitingLabel(pullRequests: number, total: number) {
  if (pullRequests <= 0) return null;
  if (pullRequests >= total)
    return pullRequests === 1
      ? "1 waiting on you, a pull request"
      : `${pullRequests} waiting on you, all pull requests`;
  return `${pullRequests} of the ${total} waiting on you ${pullRequests === 1 ? "is a pull request" : "are pull requests"}`;
}
