import type { ReactNode } from "react";
import { msg, tr, trServer, type Message } from "@lictory/core/i18n/text";
import { rich } from "@lictory/core/i18n/rich";

// Item history entries of the factory loop (docs/internals/claims.md), as
// the predicate after their subject: the agent acting for its person
// ("Forge via Ada claimed this"), or the automation that acted ("Definition
// of Done completed Forge's claim · for Ada"); see review/activity-subject.

const str = (v: unknown) => (typeof v === "string" ? v : undefined);
const num = (v: unknown) => (typeof v === "number" ? v : undefined);

const releaseReasons: Record<string, Message> = {
  agent: msg("released it"),
  expired: msg("lost the claim: the lease expired"),
  item_moved: msg("ended the claim: the item left progress"),
  item_canceled: msg("ended the claim: the item was canceled"),
  item_archived: msg("ended the claim: the item was archived"),
  launch_failed: msg("could not start a session"),
  session_failed: msg("stopped: its agent session failed"),
  session_canceled: msg("stopped: its agent session was canceled"),
};

const followed = (d: Record<string, unknown>) =>
  num(d.number)
    ? `#${num(d.number)}`
    : (str(d.title) ?? tr("its pull request"));

const strings = (v: unknown) =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];

function followUpReasons(d: Record<string, unknown>) {
  const checks = strings(d.failingChecks);
  const reviewers = strings(d.reviewers);
  const shown = checks.slice(0, 3).join(", ");
  return [
    checks.length > 3
      ? tr("failing {checks} and {count} more", {
          checks: shown,
          count: checks.length - 3,
        })
      : checks.length
        ? tr("failing {checks}", { checks: shown })
        : null,
    reviewers.length
      ? tr("changes requested by {names}", { names: reviewers.join(", ") })
      : null,
    d.hostChangesRequested === true
      ? tr("changes requested on the host")
      : null,
  ]
    .filter(Boolean)
    .join("; ");
}

export function claimActivity(
  action: string,
  d: Record<string, unknown>,
): ReactNode | undefined {
  const agent = <b>{str(d.agentName) ?? tr("An agent")}</b>;
  const policy = trServer(str(d.policyLabel) ?? "");
  const reason = trServer(str(d.reason) ?? "");
  switch (action) {
    case "claimed":
      if (d.automation !== "dispatcher") return <>{tr("claimed this")}</>;
      return (
        <>
          {policy
            ? tr("claimed this, dispatched by the {policy}", { policy })
            : tr("claimed this (dispatched)")}
        </>
      );
    case "claim_released":
      return (
        <>
          {d.reason === "person"
            ? rich("released {agent}'s claim", { agent })
            : tr(releaseReasons[str(d.reason) ?? ""] ?? releaseReasons.agent!)}
          {str(d.note) ? <>: “{trServer(str(d.note)!)}”</> : null}
          {str(d.returnedTo) ? (
            <> {tr("· back to {status}", { status: str(d.returnedTo)! })}</>
          ) : null}
        </>
      );
    case "claim_completed":
      return (
        <>
          {d.reason === "definition_of_done"
            ? rich("completed {agent}'s claim", { agent })
            : rich("completed {agent}'s claim when the item moved to Done", {
                agent,
              })}
        </>
      );
    case "claim_progress":
      return <>{rich("reported: {note}", { note: str(d.note) })}</>;
    case "claim_question_asked":
      return <>{tr("asked a question about the specification")}</>;
    case "claim_question_resolved":
      return (
        <>
          {d.resumed === true
            ? rich("resolved {agent}'s question; the claim resumed", { agent })
            : rich("resolved {agent}'s question", { agent })}
        </>
      );
    case "claim_dispatch_failed":
      return (
        <>
          {d.held === true
            ? tr("could not start: {reason} Held until retried.", { reason })
            : tr("could not start: {reason}", { reason })}
        </>
      );
    case "claim_follow_up": {
      const values = {
        pullRequest: <b>{followed(d)}</b>,
        reasons: followUpReasons(d),
        round: num(d.round),
        rounds: num(d.rounds),
      };
      return (
        <>
          {policy
            ? rich(
                "went back to {pullRequest}, sent by the {policy}: {reasons} (follow-up {round} of {rounds})",
                { ...values, policy },
              )
            : rich(
                "went back to {pullRequest}: {reasons} (follow-up {round} of {rounds})",
                values,
              )}
        </>
      );
    }
    case "claim_follow_up_held":
      return (
        <>
          {rich(
            "stopped after {rounds} follow-ups on {pullRequest}: {reasons}. Held until retried.",
            {
              rounds: num(d.rounds),
              pullRequest: <b>{followed(d)}</b>,
              reasons: (str(d.reason) ?? "")
                .split("; ")
                .map(trServer)
                .join("; "),
            },
          )}
        </>
      );
    case "dispatch_retried":
      return (
        <>
          {rich(
            {
              one: "retried dispatching after {count} failed start",
              other: "retried dispatching after {count} failed starts",
            },
            { count: num(d.failures) ?? 0 },
          )}
        </>
      );
    case "definition_of_done_passed":
      // Its subject is the Definition of Done itself.
      return <>{tr("passed: every check passed")}</>;
    case "done_signed_off":
      return (
        <>
          {num(d.revision)
            ? rich("signed off {check} for revision {revision}", {
                check: <b>{str(d.label)}</b>,
                revision: num(d.revision),
              })
            : rich("signed off {check}", { check: <b>{str(d.label)}</b> })}
        </>
      );
    case "done_sign_off_withdrawn":
      return (
        <>
          {rich("withdrew the sign-off of {check}", {
            check: <b>{trServer(str(d.label) ?? "")}</b>,
          })}
        </>
      );
    case "done_check_overridden":
      return (
        <>
          {rich("passed {check} by hand: “{reason}”", {
            check: <b>{trServer(str(d.label) ?? "")}</b>,
            reason: str(d.reason),
          })}
        </>
      );
    case "done_override_withdrawn":
      return (
        <>
          {rich("withdrew the override of {check}", {
            check: <b>{trServer(str(d.label) ?? "")}</b>,
          })}
        </>
      );
    case "autopilot_merge_requested":
      return (
        <>
          {rich("requested the merge of {title} (policy version {version})", {
            title: <b>{str(d.title)}</b>,
            version: num(d.policyVersion),
          })}
        </>
      );
    case "autopilot_merge_refused":
      return (
        <>
          {rich("did not merge {title}: {reason}", {
            title: <b>{str(d.title)}</b>,
            reason,
          })}
        </>
      );
    default:
      return undefined;
  }
}
