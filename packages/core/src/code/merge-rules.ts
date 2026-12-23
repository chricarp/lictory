import {
  capabilitiesOf,
  type Directory,
} from "@lictory/core/contracts/protocol";
import { codePullRequest } from "@lictory/core/contracts/state-machines";
import type { FleetReport } from "@lictory/core/factory/protocol";

// Why Lictory would not merge a pull request now, in the words the person
// reads. Shared by the merge command (which refuses with the first reason),
// the autopilot executor and the browser (which explains a disabled merge
// button). The code host's own branch protection applies on top.

export type ReviewDecision =
  "approved" | "changes_requested" | "review_required" | "none";

export type MergeCandidate = {
  state: "open" | "closed" | "merged";
  draft: boolean;
  headSha: string;
  checks: { state: "pending" | "success" | "failure" | "none" };
  // The code host's own review decision.
  reviewDecision: ReviewDecision;
  mergeable: boolean | null;
  // Reviews recorded in Lictory (people's and agents'), the latest of each
  // reviewer; only those of the head count.
  reviews?: readonly {
    decision: "approve" | "request_changes";
    headSha: string;
  }[];
  // A project this pull request delivers work for requires CI to pass in
  // its Definition of Done: no reported check is then no evidence, and the
  // merge waits for CI as Autopilot does.
  ciRequired?: boolean;
  // What the fleet that made it still requires of a person (`fleetRequires`).
  fleetBlocker?: string | null;
};

// One answer to "is it reviewed?": the host's decision and the reviews
// recorded in Lictory for the head commit. Requested changes outweigh an
// approval, as on the hosts.
export function reviewState(
  pr: Pick<MergeCandidate, "reviewDecision" | "reviews" | "headSha">,
): ReviewDecision {
  const head = (pr.reviews ?? []).filter((r) => r.headSha === pr.headSha);
  if (
    pr.reviewDecision === "changes_requested" ||
    head.some((r) => r.decision === "request_changes")
  )
    return "changes_requested";
  if (
    pr.reviewDecision === "approved" ||
    head.some((r) => r.decision === "approve")
  )
    return "approved";
  return pr.reviewDecision;
}

export function mergeBlockers(pr: MergeCandidate): string[] {
  const refusal = codePullRequest.refusal(pr.state, "merge");
  if (refusal) return [refusal];
  if (pr.state !== "open") return [];
  const blockers: string[] = [];
  if (pr.draft)
    blockers.push(
      "It is a draft. Mark it ready for review on the code host first.",
    );
  if (pr.checks.state === "failure") blockers.push("Checks are failing.");
  if (pr.checks.state === "pending") blockers.push("Checks are still running.");
  if (pr.checks.state === "none" && pr.ciRequired)
    blockers.push(
      "The Definition of Done requires CI to pass, and the code host has reported no checks for this commit yet.",
    );
  if (reviewState(pr) === "changes_requested")
    blockers.push("A reviewer requested changes.");
  if (pr.fleetBlocker) blockers.push(pr.fleetBlocker);
  if (pr.mergeable === false)
    blockers.push("It conflicts with its base branch.");
  return blockers;
}

export function canReviewCode(
  roster: Pick<Directory, "members" | "disciplines" | "projects">,
  userId: string,
  projectIds: string[],
) {
  return (
    roster.members.some((m) => m.id === userId) &&
    projectIds.some(
      (id) =>
        roster.projects.some((p) => p.id === id && !p.archivedAt) &&
        capabilitiesOf(roster.disciplines, userId, id).changeProperties,
    )
  );
}

// Host logins are preferences a member or their agent can edit. Only
// a review here identifies both the person and the commit they approved.
export const personApprovals = (pr: {
  headSha: string;
  reviews: readonly {
    decision: "approve" | "request_changes";
    headSha: string;
    agentId: string | null;
    reviewerId: string | null;
  }[];
}) =>
  pr.reviews
    .filter(
      (r) => r.decision === "approve" && r.headSha === pr.headSha && !r.agentId,
    )
    .map((r) => r.reviewerId)
    .filter((id): id is string => id !== null);

type FleetPullRequest = {
  id: string;
  agentSessionId: string | null;
  headBranch: string;
  repositoryId: string;
};
type FleetSession = {
  id: string;
  pullRequestId: string | null;
  branch: string | null;
  repositoryId: string | null;
  requestedById: string;
  steeredBy?: readonly string[] | null;
  headSha?: string | null;
  completedAt?: string | Date | null;
  runnerId: string | null;
  readOnly?: boolean;
};
type Fleet = {
  id: string;
  name: string;
  fleet?: FleetReport | null;
  revokedAt?: string | Date | null;
};

// The sessions that made a pull request, and the fleets that ran them. A
// fleet's rules end when it is disconnected. One that was connected again is
// another runner at the same address, and still answers for its earlier work.
function fleetWork(
  pr: FleetPullRequest,
  sessions: readonly FleetSession[],
  runners: readonly Fleet[],
) {
  const work = sessions.filter(
    (x) =>
      !x.readOnly &&
      (x.id === pr.agentSessionId ||
        x.pullRequestId === pr.id ||
        // An ended session that never pushed only shared the branch name.
        (!x.pullRequestId &&
          (!x.completedAt || x.headSha) &&
          x.branch === pr.headBranch &&
          x.repositoryId === pr.repositoryId)),
  );
  const ran = runners.filter((r) => work.some((x) => x.runnerId === r.id));
  const fleets = runners.filter(
    (r) =>
      !r.revokedAt &&
      ran.some(
        (x) =>
          x.id === r.id ||
          (x.revokedAt && x.fleet && x.fleet.url === r.fleet?.url),
      ),
  );
  return {
    fleets,
    fourEyes: fleets.find((r) => r.fleet?.rules.fourEyes),
    directed: (userId: string) =>
      work.some(
        (x) => x.requestedById === userId || x.steeredBy?.includes(userId),
      ),
  };
}

// Why this person may not approve what a fleet made: with four eyes, nobody
// who directed the agent does. Null: they may.
export function fleetApprovalRefusal(
  pr: FleetPullRequest,
  sessions: readonly FleetSession[],
  runners: readonly Fleet[],
  userId: string,
) {
  const { fourEyes, directed } = fleetWork(pr, sessions, runners);
  return fourEyes && directed(userId)
    ? `You started or steered the agent, so ${fourEyes.name} needs someone else's approval.`
    : null;
}

// Lictory merges what a fleet made, so it holds the merge to what the
// fleet's organization requires, however lenient the project here is.
// `merge`: the approval any merge still needs. `autopilot`: that, or what a
// person must decide because nothing here proves the fleet's checks passed
// (`checks`, of the head) and its protected paths were left alone. Null:
// nothing is missing.
export function fleetRequires(
  pr: FleetPullRequest,
  sessions: readonly FleetSession[],
  runners: readonly Fleet[],
  approvedBy: readonly string[],
  checks: readonly { name: string; state: string }[],
): { merge: string | null; autopilot: string | null } {
  const { fleets, fourEyes, directed } = fleetWork(pr, sessions, runners);
  const approved = approvedBy.some((id) => !fourEyes || !directed(id));
  if (approved) return { merge: null, autopilot: null };
  const both = (text: string) => ({ merge: text, autopilot: text });
  if (fourEyes)
    return both(
      `${fourEyes.name} requires approval by someone who did not start or steer the agent. Review this commit in Lictory.`,
    );
  const reviewed = fleets.find((r) => r.fleet?.rules.approval);
  if (reviewed)
    return both(`${reviewed.name} requires a person's approval in Lictory.`);
  for (const { name, fleet } of fleets) {
    if (!fleet) continue;
    const { rules } = fleet;
    const unproven = rules.requiredChecks?.filter((required) => {
      const runs = checks.filter((c) => c.name === required);
      return !runs.length || runs.some((c) => c.state !== "success");
    });
    const reason = rules.protectedPaths
      ? `${name} protects paths, and Lictory cannot tell whether this changes one.`
      : rules.checks && !unproven
        ? `${name} requires checks, and does not say which.`
        : unproven?.length
          ? `${name} requires these checks to pass: ${unproven.join(", ")}.`
          : null;
    if (reason)
      return {
        merge: null,
        autopilot: `${reason} A person approves or merges it.`,
      };
  }
  return { merge: null, autopilot: null };
}
