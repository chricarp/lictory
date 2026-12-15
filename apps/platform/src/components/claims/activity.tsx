import type { ReactNode } from "react";

// Item history entries of the factory loop (docs/internals/claims.md), as
// the predicate after their subject: the agent acting for its person
// ("Forge via Ada claimed this"), or the automation that acted ("Definition
// of Done completed Forge's claim · for Ada"); see review/activity-subject.

const str = (v: unknown) => (typeof v === "string" ? v : undefined);
const num = (v: unknown) => (typeof v === "number" ? v : undefined);

const releaseReasons: Record<string, string> = {
  agent: "released it",
  expired: "lost the claim: the lease expired",
  item_moved: "ended the claim: the item left progress",
  item_canceled: "ended the claim: the item was canceled",
  item_archived: "ended the claim: the item was archived",
  launch_failed: "could not start a session",
  session_failed: "stopped: its agent session failed",
  session_canceled: "stopped: its agent session was canceled",
};

const followed = (d: Record<string, unknown>) =>
  num(d.number) ? `#${num(d.number)}` : (str(d.title) ?? "its pull request");

const strings = (v: unknown) =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];

function followUpReasons(d: Record<string, unknown>) {
  const checks = strings(d.failingChecks);
  const reviewers = strings(d.reviewers);
  return [
    checks.length
      ? `failing ${checks.slice(0, 3).join(", ")}${checks.length > 3 ? ` and ${checks.length - 3} more` : ""}`
      : null,
    reviewers.length ? `changes requested by ${reviewers.join(", ")}` : null,
    d.hostChangesRequested === true ? "changes requested on the host" : null,
  ]
    .filter(Boolean)
    .join("; ");
}

export function claimActivity(
  action: string,
  d: Record<string, unknown>,
): ReactNode | undefined {
  const agent = <b>{str(d.agentName) ?? "An agent"}</b>;
  switch (action) {
    case "claimed":
      return (
        <>
          claimed this
          {d.automation === "dispatcher"
            ? str(d.policyLabel)
              ? `, dispatched by the ${str(d.policyLabel)}`
              : " (dispatched)"
            : ""}
        </>
      );
    case "claim_released":
      return (
        <>
          {d.reason === "person" ? (
            <>released {agent}&apos;s claim</>
          ) : (
            (releaseReasons[str(d.reason) ?? ""] ?? "released it")
          )}
          {str(d.note) ? <>: “{str(d.note)}”</> : null}
          {str(d.returnedTo) ? <> · back to {str(d.returnedTo)}</> : null}
        </>
      );
    case "claim_completed":
      return (
        <>
          completed {agent}&apos;s claim
          {d.reason === "definition_of_done"
            ? ""
            : " when the item moved to Done"}
        </>
      );
    case "claim_progress":
      return <>reported: {str(d.note)}</>;
    case "claim_question_asked":
      return <>asked a question about the specification</>;
    case "claim_question_resolved":
      return (
        <>
          resolved {agent}&apos;s question
          {d.resumed === true ? "; the claim resumed" : ""}
        </>
      );
    case "claim_dispatch_failed":
      return (
        <>
          could not start: {str(d.reason)}
          {d.held === true ? " Held until retried." : ""}
        </>
      );
    case "claim_follow_up":
      return (
        <>
          went back to <b>{followed(d)}</b>
          {str(d.policyLabel)
            ? `, sent by the ${str(d.policyLabel)}`
            : ""}: {followUpReasons(d)} (follow-up {num(d.round)} of{" "}
          {num(d.rounds)})
        </>
      );
    case "claim_follow_up_held":
      return (
        <>
          stopped after {num(d.rounds)} follow-ups on <b>{followed(d)}</b>:{" "}
          {str(d.reason)}. Held until retried.
        </>
      );
    case "dispatch_retried":
      return (
        <>
          retried dispatching after {num(d.failures)} failed{" "}
          {num(d.failures) === 1 ? "start" : "starts"}
        </>
      );
    case "definition_of_done_passed":
      // Its subject is the Definition of Done itself.
      return <>passed: every check passed</>;
    case "done_signed_off":
      return (
        <>
          signed off <b>{str(d.label)}</b>
          {num(d.revision) ? ` for revision ${num(d.revision)}` : ""}
        </>
      );
    case "done_sign_off_withdrawn":
      return (
        <>
          withdrew the sign-off of <b>{str(d.label)}</b>
        </>
      );
    case "done_check_overridden":
      return (
        <>
          passed <b>{str(d.label)}</b> by hand: “{str(d.reason)}”
        </>
      );
    case "done_override_withdrawn":
      return (
        <>
          withdrew the override of <b>{str(d.label)}</b>
        </>
      );
    case "autopilot_merge_requested":
      return (
        <>
          requested the merge of <b>{str(d.title)}</b> (policy version{" "}
          {num(d.policyVersion)})
        </>
      );
    case "autopilot_merge_refused":
      return (
        <>
          did not merge <b>{str(d.title)}</b>: {str(d.reason)}
        </>
      );
    default:
      return undefined;
  }
}
