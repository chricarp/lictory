import { useId, useRef, useState, type ReactNode } from "react";
import {
  ArrowUpRight,
  Bot,
  ChevronRight,
  CircleCheck,
  CircleX,
  GitMerge,
  Loader2,
  Lock,
} from "lucide-react";
import {
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
} from "@ui-sdk/react/collapsible";
import { callCapability } from "@lictory/core/capabilities/client";
import type { CodePullRequestEntity } from "@lictory/core/code/entities";
import {
  approvalNeeded,
  mergeBlockers,
  reviewState,
} from "@lictory/core/code/merge-rules";
import { codePullRequest } from "@lictory/core/contracts/state-machines";
import { byType, relativeTime } from "@lictory/core/lib/work-items";
import { Button } from "@lictory/ui/button";
import {
  DropdownSelect,
  DropdownSelectOption,
} from "@lictory/ui/dropdown-select";
import { useKeepFocus } from "@lictory/platform/lib/keep-focus";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import {
  MarkdownEditor,
  type MarkdownEditorHandle,
} from "@lictory/platform/components/editor/markdown-editor";
import {
  MergeBox,
  MergedNotice,
  type MergeRequirement,
} from "@lictory/platform/components/review/merge-box";
import { CheckIcon } from "@lictory/platform/components/review/flow-ui";
import { Actor, AgentActor } from "@lictory/platform/components/identity/actor";
import { useFactory } from "@lictory/platform/components/factory/store";
import {
  useCodeHosts,
  useCodeWrites,
} from "@lictory/platform/components/code/store";
import {
  ChecksIcon,
  changeNoun,
  message,
  providerLabels,
  shortSha,
} from "@lictory/platform/components/code/parts";
import { WriteStatus } from "@lictory/platform/components/code/write-status";
import {
  HostLogin,
  UnlinkedLogins,
  useLoginMember,
} from "@lictory/platform/components/code/host-login";
import { Panel } from "@lictory/platform/components/shell/panel";
import {
  listText,
  msg,
  tr,
  trc,
  trServer,
  type Message,
} from "@lictory/core/i18n/text";
import { rich } from "@lictory/core/i18n/rich";

// Who merged it: the person who merged from Lictory (with the agent they
// merged through), Autopilot under its policy, or the host's login (the
// member who claimed it, when one did).
export function Merger({ pr }: { pr: CodePullRequestEntity }) {
  if (pr.mergeRequestedById) {
    if (pr.mergedVia?.startsWith("Autopilot"))
      return (
        <span
          title={trServer(pr.mergedVia)}
          className="inline-flex items-center gap-1"
        >
          <Bot aria-hidden className="size-4" />
          {tr("Autopilot")}
        </span>
      );
    return (
      <>
        {pr.mergedVia ? (
          rich("<agent>{name} via</agent>{person}", {
            name: pr.mergedVia,
            agent: (text) => <span className="mr-1">{text}</span>,
            person: <Actor userId={pr.mergeRequestedById} size={20} />,
          })
        ) : (
          <Actor userId={pr.mergeRequestedById} size={20} />
        )}
      </>
    );
  }
  if (pr.mergedByLogin)
    return <HostLogin login={pr.mergedByLogin} provider={pr.provider} />;
  return (
    <span>
      {tr("Someone on {host}", { host: providerLabels[pr.provider] })}
    </span>
  );
}

// The checks, reviews and conflicts the merge depends on, as requirements
// in words. `mergeBlockers` is the rule; these rows explain it. Reviews
// recorded in Lictory (a person's, or an agent's with the person it acts
// for) count beside the host's.
function requirements(
  pr: CodePullRequestEntity,
  memberName: (id: string | null) => string,
  reportsChecks: boolean,
  // A host login as the member who linked it, else the login itself.
  loginName: (login: string) => string = (login) => login,
  // Approving the commit, beside who approved it.
  approve?: ReactNode,
): MergeRequirement[] {
  const rows: MergeRequirement[] = [];
  if (pr.draft)
    rows.push({
      key: "draft",
      state: "failure",
      text: tr(
        "It is a draft. Mark it ready for review on the code host first.",
      ),
    });
  const runs = pr.checks.runs;
  const failing = runs.filter((r) => r.state === "failure");
  const running = runs.filter((r) => r.state === "pending");
  rows.push(
    pr.checks.state === "success"
      ? {
          key: "checks",
          state: "success",
          text: tr("Checks passed."),
          detail: runs.length > 0 && <CheckRuns runs={runs} pr={pr} />,
        }
      : pr.checks.state === "failure"
        ? {
            key: "checks",
            state: "failure",
            text: tr("Checks are failing ({count} of {total}).", {
              count: failing.length,
              total: runs.length,
            }),
            detail: <CheckRuns runs={runs} pr={pr} />,
          }
        : pr.checks.state === "pending"
          ? {
              key: "checks",
              state: "running",
              text: tr("Checks are still running ({count} of {total}).", {
                count: running.length,
                total: runs.length,
              }),
              detail: <CheckRuns runs={runs} pr={pr} />,
            }
          : {
              // No evidence, never green: a person may still decide.
              key: "checks",
              state: "neutral",
              text: tr("No checks ran."),
              detail: reportsChecks
                ? tr(
                    "{commit} has none yet. If CI is on its way, wait for it.",
                    { commit: shortSha(pr.headSha) },
                  )
                : tr("This repository has never reported any."),
            },
  );
  const reviewer = (r: CodePullRequestEntity["reviews"][number]) =>
    r.agentName
      ? tr("{agent} via {person}", {
          agent: r.agentName,
          person: memberName(r.reviewerId),
        })
      : memberName(r.reviewerId);
  const current = pr.reviews.filter((r) => r.current);
  const lictoryApprovals = current.filter((r) => r.decision === "approve");
  const lictoryChanges = current
    .filter((r) => r.decision === "request_changes")
    .map(reviewer);
  const approvers = [
    ...pr.approvedBy.map(loginName),
    ...lictoryApprovals.map(reviewer),
  ];
  // Approvals on the host are people's logins; in Lictory, a review without
  // an agent is a person's.
  const personApproved =
    pr.approvedBy.length > 0 || lictoryApprovals.some((r) => !r.agentId);
  const asked =
    pr.requestedReviewers.length > 0 &&
    tr("Asked: {names}.", {
      names: pr.requestedReviewers.map(loginName).join(", "),
    });
  const decision = reviewState(pr);
  rows.push(
    decision === "changes_requested"
      ? {
          key: "reviews",
          state: "failure",
          text: tr("A reviewer requested changes."),
          detail:
            lictoryChanges.length > 0
              ? tr("{names} requested changes at {commit}.", {
                  names: lictoryChanges.join(", "),
                  commit: shortSha(pr.headSha),
                })
              : tr("On {host}.", {
                  host: providerLabels[pr.provider],
                }),
        }
      : approvers.length > 0
        ? {
            key: "reviews",
            state: "success",
            text: tr("Approved at {commit}.", {
              commit: shortSha(pr.headSha),
            }),
            detail: [
              tr("By {names}.", { names: approvers.join(", ") }),
              // Allowed by policy, but said plainly: an agent's approval is
              // not a person reading the code.
              !personApproved && tr("No person has reviewed this code."),
              pr.reviewDecision === "review_required" &&
                tr("The code host still asks for a review of its own."),
            ]
              .filter(Boolean)
              .join(" "),
            action: personApproved ? undefined : approve,
          }
        : decision === "review_required"
          ? {
              key: "reviews",
              state: "pending",
              text: tr("The code host requires a review."),
              detail: asked || undefined,
              action: approve,
            }
          : {
              // Informative: nothing makes the merge wait for a review.
              key: "reviews",
              state: "neutral",
              text:
                pr.provider === "lictory"
                  ? tr("Nobody has reviewed this change.")
                  : tr("Nobody has reviewed this commit."),
              detail: asked || undefined,
              action: approve,
            },
  );
  rows.push(
    pr.mergeable === false
      ? {
          key: "conflicts",
          state: "failure",
          text: tr("It conflicts with its base branch."),
        }
      : pr.mergeable
        ? {
            key: "conflicts",
            state: "success",
            text: tr("No conflicts with {branch}.", {
              branch: pr.baseBranch,
            }),
          }
        : {
            key: "conflicts",
            state: "neutral",
            text: tr("The code host has not reported conflicts yet."),
          },
  );
  return rows;
}

// Under "Ready to merge": what the evidence is, never more. Nothing blocks
// the merge, but missing evidence is named ("no checks reported").
function readySummary(
  rows: readonly MergeRequirement[],
  target: string,
  // Set when only agents approved: under Build a person merges, and the
  // headline they read says who approved, not "it is approved".
  agentsOnly: string | null,
): string {
  const missing: string[] = [];
  for (const r of rows) {
    if (r.state === "success") continue;
    if (r.key === "checks") missing.push(tr("no checks ran"));
    else if (r.key === "reviews")
      missing.push(
        r.state === "pending"
          ? tr("the code host still requires a review")
          : tr("nobody approved it"),
      );
    else if (r.key === "conflicts")
      missing.push(tr("conflicts are not known yet"));
  }
  if (!missing.length)
    return agentsOnly
      ? tr(
          "Checks passed and it merges cleanly into {target}. Only an agent approved it ({agents}): no person has reviewed this code.",
          { target, agents: agentsOnly },
        )
      : tr(
          "Checks passed, it is approved and it merges cleanly into {target}.",
          { target },
        );
  return tr("Nothing blocks merging into {target}, but {reasons}.", {
    target,
    reasons: listText(missing),
  });
}

// Each run links to its details on the host; a run the host gave no link
// for opens the pull request's checks there.
const runWords: Record<
  CodePullRequestEntity["checks"]["runs"][number]["state"],
  Message
> = {
  success: msg("passed", "check"),
  failure: msg("failed", "check"),
  pending: msg("running", "check"),
  neutral: msg("skipped", "check"),
};

function CheckRuns({
  runs,
  pr,
}: {
  runs: CodePullRequestEntity["checks"]["runs"];
  pr: Pick<CodePullRequestEntity, "provider" | "webUrl">;
}) {
  const fallback = hostChecksUrl(pr);
  return (
    <ul className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5">
      {runs.map((run) => (
        <li key={run.name} className="inline-flex items-center gap-1">
          <ChecksIcon
            state={run.state === "neutral" ? "none" : run.state}
            label={
              run.state === "neutral" ? trc("check", "Skipped") : undefined
            }
          />
          {(run.url ?? fallback) ? (
            // Visibly a link: the next step after a red check is its log.
            <a
              href={run.url ?? fallback}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-0.5 rounded-sm underline decoration-muted-foreground/40 underline-offset-2 focus-ring outline-none hover:text-foreground hover:decoration-current"
            >
              {run.name}
              {/* Out of context (a links list) the name still says how
                  it went and where it opens. */}
              <span className="sr-only">
                {" "}
                {run.url
                  ? tr("({state}; its run on {host})", {
                      state: trc("check", runWords[run.state]),
                      host: providerLabels[pr.provider],
                    })
                  : tr("({state}; the checks on {host})", {
                      state: trc("check", runWords[run.state]),
                      host: providerLabels[pr.provider],
                    })}
              </span>
              <ArrowUpRight aria-hidden className="size-3" />
            </a>
          ) : (
            <span>{run.name}</span>
          )}
          {run.state === "neutral" && <span>{trc("check", "(skipped)")}</span>}
        </li>
      ))}
    </ul>
  );
}

function hostChecksUrl(
  pr: Pick<CodePullRequestEntity, "provider" | "webUrl">,
): string | undefined {
  if (!pr.webUrl) return undefined;
  const base = pr.webUrl.replace(/\/$/, "");
  return pr.provider === "github"
    ? `${base}/checks`
    : pr.provider === "gitlab"
      ? `${base}/pipelines`
      : base;
}

export function useCanWork(pr: CodePullRequestEntity) {
  const { capabilitiesIn } = useWorkspace();
  const { repositories } = useCodeHosts();
  const repository = repositories.find((r) => r.id === pr.repositoryId);
  return (repository?.projectIds ?? []).some(
    (id) => capabilitiesIn(id).changeProperties,
  );
}

function useCall(pr: CodePullRequestEntity) {
  const { organization } = useWorkspace();
  const [error, setError] = useState<string>();
  const call = async (name: string, input: Record<string, unknown>) => {
    setError(undefined);
    try {
      await callCapability(name, {
        organizationId: organization.id,
        pullRequestId: pr.id,
        mutationId: crypto.randomUUID(),
        ...input,
      });
      return true;
    } catch (e) {
      setError(message(e));
      return false;
    }
  };
  return { call, error };
}

export function Merge({
  pr,
  seen,
}: {
  pr: CodePullRequestEntity;
  // The commit whose files are on screen; null until they are the head's.
  seen: string | null;
}) {
  const { memberName } = useWorkspace();
  const keepFocus = useKeepFocus<HTMLDivElement>();
  const { repositories } = useCodeHosts();
  const memberOf = useLoginMember();
  const loginName = (login: string) => {
    const member = memberOf(login);
    return member ? memberName(member) : login;
  };
  // Host logins this box names that no member has linked: said once below.
  const unlinked = (
    <UnlinkedLogins
      provider={pr.provider}
      logins={[
        ...pr.approvedBy,
        ...pr.requestedReviewers,
        pr.mergeRequestedById ? null : pr.mergedByLogin,
      ]}
    />
  );
  const writes = useCodeWrites().filter((w) => w.pullRequestId === pr.id);
  const canWork = useCanWork(pr);
  const [method, setMethod] = useState<"merge" | "squash" | "rebase">(
    pr.provider === "gitlab" ? "merge" : "squash",
  );
  const [confirming, setConfirming] = useState(false);
  const noteId = useId();
  const { call, error } = useCall(pr);
  // A missing check is no evidence. A person may merge all the same, in
  // words that say so.
  const withoutChecks = pr.checks.state === "none";
  const held = pr.provider === "lictory";
  const blockers = mergeBlockers({ ...pr, withoutChecks }).filter(
    (b) => b !== tr(approvalNeeded),
  );
  const reportsChecks =
    repositories.find((r) => r.id === pr.repositoryId)?.reportsChecks ?? false;
  const approve = canWork && codePullRequest.allows(pr.state, "review") && (
    <Button
      size="sm"
      variant="secondary"
      disabled={!seen}
      focusableWhenDisabled
      onClick={() =>
        call("reviewCodePullRequest", {
          decision: "approve",
          expectedHeadSha: seen,
        })
      }
    >
      <CircleCheck aria-hidden className="size-3.5" />
      {tr("Approve")}
    </Button>
  );
  const rows = requirements(
    pr,
    memberName,
    reportsChecks,
    loginName,
    (!held && approve) || undefined,
  );
  const agentApprovals = pr.reviews.filter(
    (r) => r.current && r.decision === "approve",
  );
  const agentsOnly =
    pr.approvedBy.length === 0 &&
    agentApprovals.length > 0 &&
    agentApprovals.every((r) => r.agentId)
      ? listText([
          ...new Set(
            agentApprovals.map((r) =>
              tr("{agent} via {person}", {
                agent: r.agentName ?? tr("an agent"),
                person: memberName(r.reviewerId),
              }),
            ),
          ),
        ])
      : null;
  const autopilot = useAutopilotGoverns(pr);
  const merging = writes.some(
    (w) => w.kind === "merge" && w.status !== "failed",
  );
  const status = writes.map((w) => <WriteStatus key={w.id} write={w} />);
  if (pr.state === "merged")
    return (
      <div {...keepFocus} className="space-y-3 outline-none">
        {status}
        <MergedNotice>
          <p>
            <MergedLine pr={pr} memberName={memberName} loginName={loginName} />
          </p>
          {/* What the merge rested on: the head's checks and reviews. */}
          <ul
            aria-label={tr("Merged on")}
            className="mt-2 space-y-1 text-xs text-muted-foreground"
          >
            {requirements(pr, memberName, reportsChecks, loginName)
              .filter((r) => r.key !== "conflicts")
              .map((r) => (
                <li key={r.key} className="flex items-start gap-2">
                  <CheckIcon state={r.state} className="mt-0.5" />
                  <div className="min-w-0">
                    <p className="text-foreground">{r.text}</p>
                    {r.detail && <div>{r.detail}</div>}
                  </div>
                </li>
              ))}
          </ul>
        </MergedNotice>
        {unlinked}
      </div>
    );
  if (pr.state === "closed")
    return (
      <div {...keepFocus} className="space-y-3 outline-none">
        {status}
        <p className="rounded-xl bg-card px-4 py-3 text-[13px] text-muted-foreground shadow-(--shadow-border)">
          {pr.closedAt
            ? tr("Closed without merging {time}.", {
                time: relativeTime(pr.closedAt),
              })
            : tr("Closed without merging.")}
        </p>
      </div>
    );
  return (
    <div {...keepFocus} className="space-y-3 outline-none">
      {status}
      <MergeBox
        target={pr.baseBranch}
        requirements={rows}
        blocked={blockers.length > 0}
        ready={
          held
            ? tr("Ready for your approval")
            : withoutChecks
              ? tr("Ready to merge without checks")
              : undefined
        }
        readySummary={
          held
            ? tr("Approval adds this exact change to the project.")
            : withoutChecks
              ? tr(
                  "Nothing blocks merging into {branch}, and nothing proves it works.",
                  { branch: pr.baseBranch },
                )
              : readySummary(rows, pr.baseBranch, agentsOnly)
        }
        before={autopilot && <AutopilotWaits pr={pr} />}
        noteId={noteId}
        note={
          !canWork ? (
            tr(
              "Merging here needs “Change properties” in a project this repository serves.",
            )
          ) : held && blockers.length ? (
            blockers[0]
          ) : confirming && !held ? (
            <>
              <span className="font-medium text-foreground">
                {withoutChecks
                  ? tr("Merge exactly {commit}, which no checks ran on?", {
                      commit: shortSha(pr.headSha),
                    })
                  : tr("Merge exactly {commit}?", {
                      commit: shortSha(pr.headSha),
                    })}
              </span>{" "}
              {tr("A newer commit refuses the merge.")}
            </>
          ) : blockers.length > 0 ? (
            tr("Merge once every requirement above is met.")
          ) : !seen ? (
            tr(
              "Waits for the files of {commit}, so you decide on what you see.",
              { commit: shortSha(pr.headSha) },
            )
          ) : undefined
        }
        action={
          canWork &&
          (held ? (
            <Button
              disabled={!seen || !!blockers.length || merging || confirming}
              onClick={async () => {
                setConfirming(true);
                if (
                  await call("reviewCodePullRequest", {
                    decision: "approve",
                    expectedHeadSha: seen,
                  })
                )
                  await call("mergeCodePullRequest", { expectedHeadSha: seen });
                setConfirming(false);
              }}
            >
              {tr("Approve and merge")}
            </Button>
          ) : (
            <>
              <DropdownSelect
                aria-label={tr("Merge method")}
                value={method}
                onValueChange={(v) => setMethod(v as typeof method)}
                size="sm"
                disabled={!!blockers.length || merging}
              >
                <DropdownSelectOption value="squash">
                  {tr("Squash and merge")}
                </DropdownSelectOption>
                <DropdownSelectOption value="merge">
                  {tr("Merge commit")}
                </DropdownSelectOption>
                {pr.provider !== "gitlab" && (
                  <DropdownSelectOption value="rebase">
                    {tr("Rebase and merge")}
                  </DropdownSelectOption>
                )}
              </DropdownSelect>
              {confirming ? (
                <>
                  <Button variant="ghost" onClick={() => setConfirming(false)}>
                    {tr("Cancel")}
                  </Button>
                  <Button
                    disabled={!seen || !!blockers.length || merging}
                    onClick={async () => {
                      await call("mergeCodePullRequest", {
                        expectedHeadSha: seen,
                        method,
                        ...(withoutChecks ? { withoutChecks } : {}),
                      });
                      setConfirming(false);
                    }}
                  >
                    <GitMerge className="size-3.5" aria-hidden />
                    {tr("Merge {commit}", { commit: shortSha(pr.headSha) })}
                  </Button>
                </>
              ) : (
                <Button
                  disabled={!!blockers.length || merging || !seen}
                  // Blocked, it stays in the tab order and says why.
                  focusableWhenDisabled
                  aria-describedby={
                    blockers.length || !seen ? noteId : undefined
                  }
                  onClick={() => setConfirming(true)}
                >
                  {merging ? (
                    <Loader2 className="size-3.5 animate-spin" aria-hidden />
                  ) : blockers.length ? (
                    // Blocked reads in the shape, not only in a lighter
                    // colour: a lock instead of the merge mark.
                    <Lock className="size-3.5" aria-hidden />
                  ) : (
                    <GitMerge className="size-3.5" aria-hidden />
                  )}
                  {withoutChecks ? tr("Merge without checks") : tr("Merge")}
                </Button>
              )}
            </>
          ))
        }
      />
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
      {unlinked}
    </div>
  );
}

// "Merged into main 2h ago from Lictory by Ada."
function MergedLine({
  pr,
  memberName,
  loginName,
}: {
  pr: CodePullRequestEntity;
  memberName: (id: string | null) => string;
  loginName: (login: string) => string;
}) {
  const merged = {
    branch: <code className="font-mono text-xs">{pr.baseBranch}</code>,
    time: pr.mergedAt ? ` ${relativeTime(pr.mergedAt)}` : "",
  };
  if (!pr.mergeRequestedById)
    return pr.mergedByLogin
      ? rich("Merged into {branch}{time} by {name} on the code host.", {
          ...merged,
          name: loginName(pr.mergedByLogin),
        })
      : rich("Merged into {branch}{time}.", merged);
  // Autopilot names its policy's administrator itself.
  if (pr.mergedVia?.startsWith("Autopilot"))
    return rich("Merged into {branch}{time} by {name}.", {
      ...merged,
      name: trServer(pr.mergedVia),
    });
  const name = memberName(pr.mergeRequestedById);
  return rich("Merged into {branch}{time} from Lictory by {name}.", {
    ...merged,
    name: pr.mergedVia
      ? tr("{agent} via {person}", { agent: pr.mergedVia, person: name })
      : name,
  });
}

// Whether Autopilot merges this pull request by itself: an agent's pull
// request delivering an item of a project on Autopilot.
function useAutopilotGoverns(pr: CodePullRequestEntity) {
  const { view } = useWorkspace();
  if (!(pr.agentSessionId ?? pr.agentId)) return null;
  const projectIds = new Set(pr.links.map((l) => l.projectId));
  return (
    byType(Object.values(view.entities), "autonomyPolicy").find(
      (p) => projectIds.has(p.projectId) && p.level === "autopilot",
    ) ?? null
  );
}

// What Autopilot waits for before it merges, in the merge box: a person
// sees why nothing has happened yet, and that a missing check is waited
// for, never taken as a pass.
function AutopilotWaits({ pr }: { pr: CodePullRequestEntity }) {
  const policy = useAutopilotGoverns(pr);
  const { agentById } = useFactory();
  if (!policy) return null;
  const reviewer = policy.reviewerAgentId
    ? (agentById.get(policy.reviewerAgentId)?.name ?? tr("the reviewer agent"))
    : null;
  const conditions = [
    tr("the code host reports passing checks on {commit}", {
      commit: shortSha(pr.headSha),
    }),
    policy.autopilotRequires.includes("code_review_approved") && reviewer
      ? tr("{reviewer} approves it", { reviewer })
      : null,
    policy.autopilotRequires.includes("definition_of_done")
      ? tr("every other Definition of Done check passes")
      : null,
  ].filter((c): c is string => Boolean(c));
  const waiting =
    pr.checks.state === "none"
      ? tr("Waiting: the code host has reported no checks for this commit yet.")
      : pr.checks.state === "pending"
        ? tr("Waiting: checks are still running.")
        : pr.checks.state === "failure"
          ? tr("Checks are failing.")
          : null;
  return (
    <div className="flex items-start gap-2 text-xs" data-autopilot-waits>
      <Bot aria-hidden className="mt-px size-3.5 shrink-0" />
      <p>
        {rich("<b>Autopilot</b> merges this when {conditions}.", {
          b: (text) => <span className="font-medium">{text}</span>,
          conditions: listText(conditions),
        })}
        {waiting && <span className="text-muted-foreground"> {waiting}</span>}
      </p>
    </div>
  );
}

// A comment for the code host, written in the shared editor and signed
// with the person's name there, or the person's review of the head commit:
// recorded in Lictory (as agents' reviews are) and shown on the host,
// signed. Closing and reopening sit beside it.
export function Discussion({
  pr,
  seen,
}: {
  pr: CodePullRequestEntity;
  seen: string | null;
}) {
  const canWork = useCanWork(pr);
  // The host shows the connection's account as the author; Lictory signs
  // the text with the person's name.
  const { repositories, connections } = useCodeHosts();
  const account = connections.find(
    (c) =>
      c.id === repositories.find((r) => r.id === pr.repositoryId)?.connectionId,
  )?.accountLabel;
  const [comment, setComment] = useState("");
  const { call, error } = useCall(pr);
  const editor = useRef<MarkdownEditorHandle>(null);
  if (!canWork) return null;
  const noun = changeNoun(pr.provider);
  const host = providerLabels[pr.provider];
  const canReview = codePullRequest.allows(pr.state, "review");
  const send = async () => {
    if (!comment.trim()) return;
    if (await call("commentOnCodePullRequest", { body: comment.trim() }))
      setComment("");
  };
  const requestChanges = async () => {
    if (
      await call("reviewCodePullRequest", {
        decision: "request_changes",
        body: comment.trim(),
        // The head the person read: a newer one refuses the review.
        expectedHeadSha: seen,
      })
    )
      setComment("");
  };
  return (
    <Collapsible>
      <CollapsibleTrigger className="group flex h-8 items-center gap-1.5 rounded-md pr-2 text-[13px] text-muted-foreground focus-ring outline-none hover:text-foreground">
        <ChevronRight
          aria-hidden
          className="size-3.5 transition-transform group-data-open:rotate-90"
        />
        {codePullRequest.allows(pr.state, "close")
          ? tr("Comment or close")
          : tr("Comment on {host}", { host })}
      </CollapsibleTrigger>
      <CollapsiblePanel className="pt-1">
        <form
          aria-label={tr("Comment or review")}
          className="space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            void send();
          }}
        >
          {/* The shared composer's frame: the rich editor with its toolbar. */}
          <div className="rounded-xl border border-input bg-card shadow-xs transition-shadow focus-within:border-primary/60 focus-within:ring-3 focus-within:ring-primary/10">
            <MarkdownEditor
              ref={editor}
              value={comment}
              onValueChange={setComment}
              onSubmit={() => void send()}
              references={false}
              compact
              minHeight="3rem"
              maxHeight="20rem"
              // One short line: a longer prompt wrapped under the toolbar on
              // phones.
              placeholder={tr("Comment on {host}", { host })}
              aria-label={tr("Comment")}
              aria-describedby="code-comment-hint"
              containerClassName="rounded-xl border-0 bg-transparent ring-0 focus-within:border-transparent focus-within:ring-0"
            />
          </div>
          {/* A full-width line on where it goes and how it is signed, then one
          decision row: closing apart on the left, the review decisions
          alike, and posting the comment as the one primary action. */}
          <p
            id="code-comment-hint"
            className="px-1 text-xs text-muted-foreground"
          >
            {account
              ? tr("Posted on {host} as {account}, signed with your name.", {
                  host,
                  account: trServer(account),
                })
              : tr("Posted on {host}, signed with your name.", { host })}
            {canReview && ` ${tr("Request changes needs a comment.")}`}
          </p>
          <div className="flex flex-wrap items-center justify-end gap-1.5">
            {codePullRequest.allows(pr.state, "close") && (
              <Button
                variant="ghost"
                type="button"
                className="mr-auto"
                onClick={() =>
                  call("setCodePullRequestState", { state: "closed" })
                }
              >
                {tr("Close {noun}", { noun })}
              </Button>
            )}
            {codePullRequest.allows(pr.state, "reopen") &&
              pr.provider !== "bitbucket" && (
                <Button
                  variant="ghost"
                  type="button"
                  className="mr-auto"
                  onClick={() =>
                    call("setCodePullRequestState", { state: "open" })
                  }
                >
                  {tr("Reopen")}
                </Button>
              )}
            {canReview && (
              <Button
                variant="secondary"
                type="button"
                // Changes are requested with what must change; until then it
                // stays in the tab order, described by the line that says so.
                disabled={!comment.trim() || !seen}
                focusableWhenDisabled
                aria-describedby="code-comment-hint"
                onClick={() => void requestChanges()}
              >
                <CircleX aria-hidden className="size-3.5" />
                {tr("Request changes")}
              </Button>
            )}
            <Button type="submit" disabled={!comment.trim()}>
              {tr("Comment")}
            </Button>
          </div>
          {error && (
            <p role="alert" className="text-xs text-destructive">
              {error}
            </p>
          )}
        </form>
      </CollapsiblePanel>
    </Collapsible>
  );
}

// Reviews recorded in Lictory, people's and agents', each for the commit it
// read: one of an earlier commit no longer counts.
export function Reviews({ pr }: { pr: CodePullRequestEntity }) {
  const { agentById } = useFactory();
  const { memberName } = useWorkspace();
  return (
    <Panel title={tr("Reviews")} count={pr.reviews.length}>
      {pr.reviews.map((review) => {
        const agent = review.agentId ? agentById.get(review.agentId) : null;
        return (
          <li key={review.id} className="px-3.5 py-2.5 text-[13px] leading-5">
            <p className="flex min-w-0 flex-wrap items-center gap-x-1.5">
              {agent ? (
                <AgentActor
                  agent={agent}
                  ownerId={review.reviewerId}
                  size={16}
                />
              ) : (
                <span className="font-medium">
                  {review.agentName
                    ? tr("{agent} via {person}", {
                        agent: review.agentName,
                        person: memberName(review.reviewerId),
                      })
                    : memberName(review.reviewerId)}
                </span>
              )}
              <span className="text-muted-foreground">
                {rich(
                  review.decision === "approve"
                    ? review.current
                      ? "approved {commit}"
                      : "approved an earlier commit {commit}"
                    : review.current
                      ? "requested changes {commit}"
                      : "requested changes an earlier commit {commit}",
                  {
                    commit: (
                      <code className="font-mono text-xs">
                        {shortSha(review.headSha)}
                      </code>
                    ),
                  },
                )}
              </span>
            </p>
            {review.body && (
              <p className="mt-0.5 line-clamp-6 text-xs whitespace-pre-wrap text-muted-foreground">
                {review.body}
              </p>
            )}
          </li>
        );
      })}
    </Panel>
  );
}
