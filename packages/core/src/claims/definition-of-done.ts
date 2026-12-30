import {
  doneCheckLabel,
  effectiveDoneChecks,
  type AutonomyPolicyInput,
  type DoneCheckDefinition,
  type DoneCheckResult,
} from "@lictory/core/claims/contracts";
import type {
  CodeEvidence,
  CodePullRequestEvidence,
} from "@lictory/core/claims/ports";
import { msg, tr } from "@lictory/core/i18n/text";

// Evaluates a work item against its project's Definition of Done from
// evidence: the Code module's mirror of pull requests and checks, and
// people's sign-offs and overrides for the item's revision. Pure, so the
// rule lives in one place; an agent's report is never an input.

export type DoneSignOffRecord = {
  kind: "sign_off" | "override";
  userId: string;
  createdAt: string;
  reason: string | null;
};

export type DoneEvaluationInput = {
  checks: DoneCheckDefinition[];
  code: CodeEvidence;
  reviewerAgent: { id: string; name: string } | null;
  // Active sign-offs and overrides for the item's revision, by check id.
  signOffs: Map<string, DoneSignOffRecord>;
};

// The pull requests code checks look at: the merged ones once any merged
// (what was delivered), otherwise the open ones (what will be). Closed
// pull requests were abandoned.
export function relevantPullRequests(prs: CodePullRequestEvidence[]) {
  const merged = prs.filter((pr) => pr.state === "merged");
  return merged.length ? merged : prs.filter((pr) => pr.state === "open");
}

// The checks that apply to an item. A project that never chose its
// Definition of Done gets the default, which holds merged work to CI only
// where the repository has any (while a pull request is open, a check may
// still arrive). A definition its administrators saved is kept as is.
export function applicableDoneChecks(
  stored: { checks: DoneCheckDefinition[] } | null | undefined,
  code: CodeEvidence,
) {
  const checks = effectiveDoneChecks(stored);
  if (stored || !code.connected) return checks;
  const relevant = relevantPullRequests(code.pullRequests);
  const withoutCi =
    relevant.length > 0 &&
    relevant.every(
      (pr) =>
        pr.state === "merged" &&
        pr.checks.required === 0 &&
        pr.checks.expected === false,
    );
  return withoutCi ? checks.filter((c) => c.kind !== "checks_passed") : checks;
}

// A person merged without checks: the check stays unmet, passed by hand.
function mergedByHand(code: CodeEvidence): DoneCheckResult["override"] {
  if (!code.connected) return null;
  const relevant = relevantPullRequests(code.pullRequests);
  const unproven = relevant.filter((pr) => pr.checks.required === 0);
  const waived = unproven.map((pr) => pr.mergedWithoutChecks);
  const [first] = waived;
  return first &&
    waived.every(Boolean) &&
    relevant.every(
      (pr) => !pr.checks.failing.length && !pr.checks.pending.length,
    )
    ? {
        ...first,
        reason: tr("Merged without checks: the code host reported none."),
      }
    : null;
}

const named = (pr: CodePullRequestEvidence) => `“${pr.title}”`;
const checksOn = (checks: { check: string; pullRequest: string }[]) =>
  checks.map((values) => tr("{check} on {pullRequest}", values)).join(", ");

// Why the CI check is not met when the host reported nothing to pass.
function noChecksDetail(prs: CodePullRequestEvidence[]) {
  const optional = prs.filter((pr) => (pr.checks.reported ?? 0) > 0);
  const personMerges = prs.every(
    (pr) => pr.state === "open" && pr.checks.expected === false,
  );
  if (prs.length > 1) {
    const pullRequests = prs.map(named).join(", ");
    return personMerges
      ? tr(
          "The code host has reported no required checks for the head commits of {pullRequests}. Without CI, a person can merge without checks.",
          { pullRequests },
        )
      : tr(
          "The code host has reported no required checks for the head commits of {pullRequests}. Without CI, remove this check from the Definition of Done.",
          { pullRequests },
        );
  }
  const pullRequest = named(prs[0]!);
  if (optional.length)
    return personMerges
      ? tr(
          "The code host marks none of the checks on the head commit of {pullRequest} as required. Without CI, a person can merge without checks.",
          { pullRequest },
        )
      : tr(
          "The code host marks none of the checks on the head commit of {pullRequest} as required. Without CI, remove this check from the Definition of Done.",
          { pullRequest },
        );
  return personMerges
    ? tr(
        "The code host has reported no checks for the head commit of {pullRequest}. Without CI, a person can merge without checks.",
        { pullRequest },
      )
    : tr(
        "The code host has reported no checks for the head commit of {pullRequest}. Without CI, remove this check from the Definition of Done.",
        { pullRequest },
      );
}

function approvedHead(
  pr: CodePullRequestEvidence,
  reviewer: { id: string } | null,
) {
  // With a reviewer agent named only its approval counts; otherwise any
  // approval of the head does (an agent's, a person's, or one on the host).
  return pr.approvals.some((a) =>
    reviewer
      ? a.agentId === reviewer.id
      : a.agentId !== null || Boolean(a.userId) || Boolean(a.login),
  );
}

function evaluateCode(
  check: DoneCheckDefinition,
  code: CodeEvidence,
  reviewer: { id: string; name: string } | null,
): { passed: boolean; detail: string } {
  if (!code.connected) return { passed: false, detail: code.explanation };
  const prs = code.pullRequests.filter((pr) => pr.state !== "closed");
  if (!prs.length)
    return {
      passed: false,
      detail: tr(noPullRequest),
    };
  const relevant = relevantPullRequests(prs);
  switch (check.kind) {
    case "pull_request_merged": {
      const open = prs.filter((pr) => pr.state === "open");
      const merged = prs.filter((pr) => pr.state === "merged");
      if (!merged.length)
        return {
          passed: false,
          detail: tr("Waiting for {pullRequests} to be merged.", {
            pullRequests: open.map(named).join(", "),
          }),
        };
      if (open.length)
        return {
          passed: false,
          detail: tr("{merged} merged; {open} is still open.", {
            merged: merged.map(named).join(", "),
            open: open.map(named).join(", "),
          }),
        };
      return {
        passed: true,
        detail: tr("{pullRequests} merged.", {
          pullRequests: merged.map(named).join(", "),
        }),
      };
    }
    case "checks_passed": {
      const failing = relevant.flatMap((pr) =>
        pr.checks.failing.map((check) => ({ check, pullRequest: named(pr) })),
      );
      const pending = relevant.flatMap((pr) =>
        pr.checks.pending.map((check) => ({ check, pullRequest: named(pr) })),
      );
      if (failing.length)
        return {
          passed: false,
          detail:
            failing.length === 1
              ? tr("Failing: {check} on {pullRequest}.", failing[0]!)
              : tr("Failing: {checks}.", { checks: checksOn(failing) }),
        };
      if (pending.length)
        return {
          passed: false,
          detail:
            pending.length === 1
              ? tr("Still running: {check} on {pullRequest}.", pending[0]!)
              : tr("Still running: {checks}.", { checks: checksOn(pending) }),
        };
      // No reported check is no evidence that CI passed: the check waits
      // until the code host reports one for the head commit.
      const unreported = relevant.filter((pr) => pr.checks.required === 0);
      if (unreported.length)
        return { passed: false, detail: noChecksDetail(unreported) };
      const required = relevant.reduce((n, pr) => n + pr.checks.required, 0);
      return {
        passed: true,
        // Stored: the browser recognizes one sentence, not a plural.
        detail:
          required === 1
            ? tr("1 required check passed.")
            : tr("{count} required checks passed.", { count: required }),
      };
    }
    case "code_review_approved": {
      const missing = relevant.filter((pr) => !approvedHead(pr, reviewer));
      if (missing.length)
        return {
          passed: false,
          detail: reviewer
            ? tr("{name} has not approved the head commit of {pullRequests}.", {
                name: reviewer.name,
                pullRequests: missing.map(named).join(", "),
              })
            : tr("Nobody has not approved the head commit of {pullRequests}.", {
                pullRequests: missing.map(named).join(", "),
              }),
        };
      return {
        passed: true,
        detail: reviewer
          ? tr("{name} approved the head commit.", { name: reviewer.name })
          : tr("A reviewer approved the head commit."),
      };
    }
    default:
      return { passed: false, detail: tr("Unknown check.") };
  }
}

// Without a linked pull request every code check fails for the same
// reason: the first one says it, the others stay quiet.
const noPullRequest = msg(
  "No code pull request is linked. Name the item key in one to link it.",
);

export function evaluateDefinitionOfDone(
  input: DoneEvaluationInput,
): DoneCheckResult[] {
  let saidNoPullRequest = false;
  return input.checks.map((check) => {
    const record = input.signOffs.get(check.id);
    const override =
      record?.kind === "override"
        ? {
            by: record.userId,
            at: record.createdAt,
            reason: record.reason ?? "",
          }
        : check.kind === "checks_passed"
          ? mergedByHand(input.code)
          : null;
    const label = doneCheckLabel(check, input.reviewerAgent?.name);
    if (check.kind === "acceptance_verified") {
      const signed = record?.kind === "sign_off" ? record : undefined;
      return {
        key: check.id,
        kind: check.kind,
        label,
        passed: Boolean(signed) || Boolean(override),
        detail: signed ? undefined : tr("Waiting for a sign-off."),
        signOff: {
          disciplineIds: check.disciplineIds,
          signedOffBy: signed?.userId ?? null,
          signedOffAt: signed?.createdAt ?? null,
        },
        override,
      };
    }
    const result = evaluateCode(check, input.code, input.reviewerAgent);
    const none = result.detail === tr(noPullRequest);
    const repeated = none && saidNoPullRequest;
    if (none) saidNoPullRequest = true;
    return {
      key: check.id,
      kind: check.kind,
      label,
      passed: result.passed || Boolean(override),
      detail: repeated ? undefined : result.detail,
      override,
    };
  });
}

export const definitionPasses = (results: DoneCheckResult[]) =>
  results.length > 0 && results.every((check) => check.passed);

// Autopilot: everything but the merge itself passes on exactly one open
// pull request, per the policy's requirements. Returns the pull request to
// merge, or why not.
export function autopilotMergeCandidate(
  results: DoneCheckResult[],
  code: CodeEvidence,
  policy: AutonomyPolicyInput,
  reviewer: { id: string; name: string } | null,
):
  | { ready: true; pullRequest: CodePullRequestEvidence }
  | { ready: false; reason: string } {
  if (policy.level !== "autopilot")
    return { ready: false, reason: tr("The project is not on Autopilot.") };
  if (!code.connected) return { ready: false, reason: code.explanation };
  const open = code.pullRequests.filter((pr) => pr.state === "open");
  if (!open.length)
    return { ready: false, reason: tr("No open code pull request to merge.") };
  if (open.length > 1)
    return {
      ready: false,
      reason: tr(
        "Several code pull requests are open; Autopilot merges only one. Merge them by hand.",
      ),
    };
  const pr = open[0]!;
  if (!pr.headSha)
    return { ready: false, reason: tr("The head commit is not known yet.") };
  if (pr.mergeable === false)
    return {
      ready: false,
      reason: tr(
        "{pullRequest} cannot be merged on the code host (conflicts or branch protection).",
        { pullRequest: named(pr) },
      ),
    };
  for (const requirement of policy.autopilotRequires) {
    if (requirement === "checks_passed") {
      if (pr.checks.failing.length || pr.checks.pending.length)
        return {
          ready: false,
          reason: tr("Required checks have not passed on {pullRequest}.", {
            pullRequest: named(pr),
          }),
        };
      // Autopilot never merges a commit CI has not reported on.
      if (pr.checks.required === 0)
        return {
          ready: false,
          reason: tr(
            "The code host has reported no checks for the head commit of {pullRequest}. Autopilot merges only after CI passes.",
            { pullRequest: named(pr) },
          ),
        };
    } else if (requirement === "code_review_approved") {
      if (!reviewer)
        return {
          ready: false,
          reason: tr("No reviewer agent is set in the autonomy policy."),
        };
      if (!approvedHead(pr, reviewer))
        return {
          ready: false,
          reason: tr(
            "{name} has not approved the head commit of {pullRequests}.",
            {
              name: reviewer.name,
              pullRequests: named(pr),
            },
          ),
        };
    } else {
      const failing = results.filter(
        (check) => !check.passed && check.kind !== "pull_request_merged",
      );
      if (failing.length)
        return {
          ready: false,
          reason: tr("Definition of Done checks still failing: {checks}.", {
            checks: failing.map((c) => c.label).join("; "),
          }),
        };
    }
  }
  return { ready: true, pullRequest: pr };
}
