import { useMemo, useState } from "react";
import type { ReactNode } from "react";
import {
  absoluteTime,
  priorityMeta,
  refinementMeta,
  relativeTime,
} from "@lictory/core/lib/work-items";
import type {
  EntityOf,
  RefinementState,
  StatusCategory,
  WorkItemPriority,
} from "@lictory/core/contracts/protocol";
import { iterationLabel } from "@lictory/core/contracts/protocol";
import { Cog } from "lucide-react";
import { Avatar, SectionLabel } from "@lictory/ui/primitives";
import { AgentAvatar } from "@lictory/platform/components/identity/actor";
import {
  RefinementIcon,
  StatusIcon,
} from "@lictory/platform/components/items/status";
import {
  useDelivery,
  useParts,
} from "@lictory/platform/components/workspace/provider";
import { useItem } from "@lictory/platform/components/items/item-context";
import { cn } from "@lictory/core/lib/utils";
import { claimActivity } from "@lictory/platform/components/claims/activity";
import {
  activitySubject,
  foldActivity,
} from "@lictory/platform/components/review/activity-subject";
import { msg, tr, trServer, type Message } from "@lictory/core/i18n/text";
import { rich } from "@lictory/core/i18n/rich";

const str = (v: unknown) => (typeof v === "string" ? v : undefined);

// Which of the person's agents executed a delegated change. The agent's name
// is its access token's name; entries recorded before agents were named fall
// back to the self-reported client.
function agentLabel(d: Record<string, unknown>) {
  if (d.performedVia === "agent") return "Litto";
  // A runner agent's session the factory dispatcher started.
  if (d.performedVia === "runner") return str(d.agentName) ?? tr("an agent");
  const name = str(d.agentName);
  if (name) return `${name} (MCP)`;
  const client = str(d.agentClient);
  return client ? `MCP (${client})` : "MCP";
}
const num = (v: unknown) => (typeof v === "number" ? v : undefined);

// What a history entry about linked code says, by what was linked.
type LinkedCode = Record<
  "pull_request" | "commit" | "issue" | "branch",
  Message
>;
const linkedCode: LinkedCode = {
  pull_request: msg("linked pull request {ref}"),
  commit: msg("linked commit {ref}"),
  issue: msg("linked issue {ref}"),
  branch: msg("linked branch {ref}"),
};
const unlinkedCode: LinkedCode = {
  pull_request: msg("unlinked pull request {ref}"),
  commit: msg("unlinked commit {ref}"),
  issue: msg("unlinked issue {ref}"),
  branch: msg("unlinked branch {ref}"),
};
const mentionedCode: LinkedCode = {
  pull_request: msg("linked pull request {ref}, which mentions this item"),
  commit: msg("linked commit {ref}, which mentions this item"),
  issue: msg("linked issue {ref}, which mentions this item"),
  branch: msg("linked branch {ref}, which mentions this item"),
};
const openedCode: LinkedCode = {
  pull_request: msg("opened pull request {ref}"),
  commit: msg("opened commit {ref}"),
  issue: msg("opened issue {ref}"),
  branch: msg("created branch {ref}"),
};

// What planning recorded, unsaid while Work & Spaces is off.
const aboutPlanning = ({ action }: EntityOf<"activity">) =>
  ["delivery_scope_", "refinement_", "readiness_"].some((kind) =>
    action.startsWith(kind),
  );

// The story of how the requirement evolved: meaningful domain events only.
export function Activity({ title = tr("Activity") }: { title?: string }) {
  const { activity: all } = useItem();
  const { work } = useParts();
  const activity = useMemo(
    () => foldActivity(work ? all : all.filter((a) => !aboutPlanning(a))),
    [all, work],
  );
  const [expanded, setExpanded] = useState(false);
  const shown = expanded ? activity : activity.slice(0, 12);
  return (
    <div>
      <div className="mb-2 flex items-center gap-2">
        <SectionLabel>{title}</SectionLabel>
        <span className="text-xs text-muted-foreground tabular-nums">
          {activity.length}
        </span>
      </div>
      <ol className="space-y-2">
        {shown.map((a) => (
          <ActivityEntry key={a.id} entry={a} />
        ))}
      </ol>
      {activity.length > shown.length && (
        <button
          onClick={() => setExpanded(true)}
          className="mt-2 text-xs text-muted-foreground hover:text-foreground"
        >
          {tr(
            { one: "Show {count} earlier", other: "Show {count} earlier" },
            { count: activity.length - shown.length },
          )}
        </button>
      )}
    </div>
  );
}

// An inline-flex box takes its baseline from its first item, and an icon's
// baseline is its bottom edge. Let the label set the baseline so the chip
// sits on the same line as the surrounding sentence.
function IconLabel({
  icon,
  className,
  children,
}: {
  icon: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <span className={cn("inline-flex items-baseline gap-1", className)}>
      {icon && <span className="flex self-center">{icon}</span>}
      <span>{children}</span>
    </span>
  );
}

export function ActivityEntry({ entry }: { entry: EntityOf<"activity"> }) {
  const { memberName, disciplineName, project } = useItem();
  const delivery = useDelivery();
  const { work } = useParts();
  const iterationName = (id: string | undefined) => {
    const it = id ? delivery.iterations.get(id) : undefined;
    return it
      ? iterationLabel(it, project.iterationMode)
      : tr("an earlier sprint");
  };
  const d = entry.detail ?? {};
  const auto = d.automatic === true;
  const client = str(d.agentClient);
  const person = memberName(entry.actorId);
  const subject = activitySubject(entry.action, d, person);
  const actor = subject.name;
  const bold = (text: ReactNode) => <b>{text}</b>;
  const muted = (text: ReactNode) => (
    <span className="text-muted-foreground">{text}</span>
  );
  // People name sign-offs; an overridden check has Lictory's own name.
  const checkLabel = (
    <b>{d.override ? trServer(str(d.label) ?? "") : str(d.label)}</b>
  );
  let body: ReactNode;
  switch (entry.action) {
    case "created": {
      const type = (str(d.type) ?? str(d.kind))?.toLowerCase();
      body = (
        <>
          {type ? tr("created this {type}", { type }) : tr("created this item")}
        </>
      );
      break;
    }
    case "revised": {
      // What the revision did to the approvals in force (recorded since
      // round 3; older entries carry neither).
      const outdated = Array.isArray(d.outdatedApprovals)
        ? (d.outdatedApprovals as Record<string, unknown>[])
        : [];
      const carried = num(d.carriedApprovals) ?? 0;
      body = !work ? (
        <>{tr("changed the description")}</>
      ) : (
        <>
          {rich("saved <b>revision {number}</b>", {
            b: bold,
            number: num(d.number),
          })}
          {str(d.summary) ? <> — {str(d.summary)}</> : null}
          {outdated.length > 0 && (
            <span className="block text-xs text-muted-foreground">
              {tr("Now outdated: {approvals}", {
                approvals: outdated
                  .map((a) => {
                    const responsibility = str(a.responsibility);
                    const values = {
                      name: memberName(str(a.reviewerId)),
                      revision: num(a.revision) ?? "?",
                    };
                    return responsibility
                      ? tr(
                          "{responsibility} approval by {name} (revision {revision})",
                          { responsibility, ...values },
                        )
                      : tr(
                          "an approval by {name} (revision {revision})",
                          values,
                        );
                  })
                  .join(", "),
              })}
            </span>
          )}
          {carried > 0 && (
            <span className="block text-xs text-muted-foreground">
              {tr(
                {
                  one: "The text did not change, so its approval carries over to this revision.",
                  other:
                    "The text did not change, so its approvals carry over to this revision.",
                },
                { count: carried },
              )}
            </span>
          )}
        </>
      );
      break;
    }
    case "delivery_scope_committed":
      body = (
        <>
          {rich("accepted <b>revision {revision}</b> for delivery", {
            b: bold,
            revision: num(d.revision),
          })}
          {Array.isArray(d.failingChecks) && d.failingChecks.length > 0 && (
            <span className="text-warning">
              {" "}
              {tr("before all readiness checks passed")}
            </span>
          )}
        </>
      );
      break;
    case "delivery_scope_completed":
      body = (
        <>
          {rich("recorded <b>revision {revision}</b> as delivered", {
            b: bold,
            revision: num(d.revision),
          })}
        </>
      );
      break;
    case "decision_recorded":
      body = (
        <>
          {rich("recorded decision {title}", { title: <b>{str(d.title)}</b> })}
        </>
      );
      break;
    case "decision_archive_changed":
      body = (
        <>
          {rich(
            d.archived
              ? "archived decision {title}"
              : "restored decision {title}",
            { title: <b>{str(d.title)}</b> },
          )}
        </>
      );
      break;
    // Status names are recorded at the time of the change, so history keeps
    // reading correctly after a team renames or archives a status.
    case "status_changed": {
      const category = str(d.category) as StatusCategory | undefined;
      const early = Array.isArray(d.startedBeforeReady);
      const to = (
        <IconLabel icon={category && <StatusIcon category={category} />}>
          <b>{str(d.to)}</b>
        </IconLabel>
      );
      body = (
        <>
          {str(d.from)
            ? rich("moved this <muted>from {from}</muted> to {to}", {
                muted,
                from: str(d.from),
                to,
              })
            : rich("moved this to {to}", { to })}
          {d.reason === "status_archived" && (
            <span className="text-muted-foreground">
              {" "}
              {tr("(the previous status was archived)")}
            </span>
          )}
          {early && (
            <span className="text-warning">
              {" "}
              {tr("before the specification was ready")}
            </span>
          )}
        </>
      );
      break;
    }
    case "refinement_changed": {
      const from = str(d.from) as RefinementState | undefined;
      const to = str(d.to) as RefinementState | undefined;
      const change = (
        <>
          {from && refinementMeta[from] && (
            <>
              <IconLabel
                icon={<RefinementIcon state={from} />}
                className="text-muted-foreground"
              >
                {tr(refinementMeta[from].label)}
              </IconLabel>{" "}
              →{" "}
            </>
          )}
          {to && refinementMeta[to] && (
            <IconLabel icon={<RefinementIcon state={to} />}>
              {tr(refinementMeta[to].label)}
            </IconLabel>
          )}
        </>
      );
      body = (
        <>
          {!auto
            ? rich("changed refinement {change}", { change })
            : d.reason === "readiness_checks_published"
              ? rich(
                  "refinement became {change} <muted>automatically when Definition of Ready version {version} was published</muted>",
                  { change, muted, version: num(d.readinessRevision) },
                )
              : d.reason === "intelligence_review_completed"
                ? rich(
                    "refinement became {change} <muted>automatically when a Lictory Intelligence review completed</muted>",
                    { change, muted },
                  )
                : rich(
                    "refinement became {change} <muted>automatically</muted>",
                    { change, muted },
                  )}
        </>
      );
      break;
    }
    case "readiness_signed_off":
      body = (
        <>
          {rich(
            d.override
              ? "overrode {label} for revision {revision}"
              : "signed off {label} for revision {revision}",
            { label: checkLabel, revision: num(d.revision) },
          )}
        </>
      );
      break;
    case "readiness_sign_off_withdrawn": {
      const name = <b>{memberName(str(d.signedOffBy))}</b>;
      body = (
        <>
          {str(d.signedOffBy) && str(d.signedOffBy) !== entry.actorId
            ? rich(
                d.override
                  ? "withdrew {name}’s override of {label}"
                  : "withdrew {name}’s sign-off of {label}",
                { name, label: checkLabel },
              )
            : rich(
                d.override
                  ? "withdrew the override of {label}"
                  : "withdrew the sign-off of {label}",
                { label: checkLabel },
              )}
        </>
      );
      break;
    }
    case "readiness_checks_followed":
      body = (
        <>
          {rich(
            num(d.to)
              ? "moved to Definition of Ready <b>version {to}</b><muted> after it was no longer ready (it was ready under version {from})</muted>"
              : "moved to Definition of Ready <b>defaults</b><muted> after it was no longer ready (it was ready under version {from})</muted>",
            { b: bold, muted, to: num(d.to), from: num(d.from) },
          )}
        </>
      );
      break;
    case "type_changed":
      body = (
        <>
          {rich("changed the type from {from} to {to}", {
            from: str(d.from),
            to: <b>{str(d.to)}</b>,
          })}
        </>
      );
      break;
    case "team_changed":
      body = str(d.to) ? (
        <>
          {rich("moved this to {name}", {
            name: (
              <b>
                {delivery.teams.get(str(d.to) ?? "")?.name ??
                  str(d.toName) ??
                  tr("another team")}
              </b>
            ),
          })}
        </>
      ) : (
        <>{tr("removed this from its team")}</>
      );
      break;
    case "iteration_changed": {
      const sprint = <b>{iterationName(str(d.to))}</b>;
      const carriedOver = d.reason === "carried_over";
      body = (
        <>
          {str(d.to)
            ? rich(
                carriedOver
                  ? "carried this over to {sprint}"
                  : "planned this for {sprint}",
                { sprint },
              )
            : carriedOver
              ? tr("returned unfinished work to the backlog")
              : tr("moved this to the backlog")}
        </>
      );
      break;
    }
    case "estimate_changed":
      body =
        d.to === null ? (
          <>{tr("removed the estimate")}</>
        ) : (
          <>{rich("estimated this at {to}", { to: <b>{num(d.to)}</b> })}</>
        );
      break;
    case "relation_added":
      body = (
        <>
          {str(d.kind) === "blocks"
            ? tr("linked a blocked item")
            : str(d.kind) === "duplicates"
              ? tr("linked a duplicate item")
              : tr("linked a related item")}
        </>
      );
      break;
    case "relation_removed":
      body = <>{tr("removed a relation")}</>;
      break;
    case "priority_changed": {
      const priority =
        priorityMeta[(str(d.to) as WorkItemPriority) ?? "none"] ??
        priorityMeta.none;
      body = (
        <>
          {rich("set priority to {label}", {
            label: <b>{tr(priority.label)}</b>,
          })}
        </>
      );
      break;
    }
    case "assignee_changed":
      body = (
        <>
          {str(d.to) ? (
            <>
              {rich("assigned {name}", {
                name: <b>{memberName(str(d.to))}</b>,
              })}
            </>
          ) : (
            tr("removed the owner")
          )}
        </>
      );
      break;
    case "parent_changed":
      body = (
        <>
          {str(d.to)
            ? tr("moved this under another parent")
            : tr("removed this from its parent")}
        </>
      );
      break;
    case "archived":
      body = <>{tr("archived this item")}</>;
      break;
    case "restored":
      body = <>{tr("restored this item")}</>;
      break;
    case "thread_opened":
      body = (
        <>
          {d.blocking
            ? rich("opened a <b>blocking</b> discussion", { b: bold })
            : tr("opened a discussion")}
        </>
      );
      break;
    case "thread_resolved":
      body = <>{tr("resolved a discussion")}</>;
      break;
    case "thread_reopened":
      body = <>{tr("reopened a discussion")}</>;
      break;
    case "thread_blocking_changed":
      body = (
        <>
          {d.blocking
            ? tr("marked a discussion blocking")
            : tr("marked a discussion non-blocking")}
        </>
      );
      break;
    case "suggestion_created":
      body = (
        <>
          {d.draft === true
            ? tr("drafted a suggestion")
            : tr("opened a suggestion for review")}
        </>
      );
      break;
    case "suggestion_opened":
      body = <>{tr("opened their suggestion for review")}</>;
      break;
    case "suggestion_drafted":
      body = <>{tr("converted their suggestion back to a draft")}</>;
      break;
    case "suggestion_updated":
      body = (
        <>
          {d.rebased === true
            ? rich("updated their suggestion against revision {revision}", {
                revision: num(d.revision),
              })
            : tr("updated their suggestion")}{" "}
          <b>(v{num(d.version)})</b>
        </>
      );
      break;
    case "suggestion_closed":
      body = (
        <>
          {str(d.authorId) === entry.actorId
            ? tr("closed their suggestion")
            : rich("closed {name}’s suggestion", {
                name: <b>{memberName(str(d.authorId))}</b>,
              })}
        </>
      );
      break;
    case "suggestion_reopened":
      body = <>{tr("reopened their suggestion")}</>;
      break;
    case "suggestion_reviewer_assigned":
      body = (
        <>
          {rich("asked {name} to review their suggestion", {
            name: <b>{memberName(str(d.userId))}</b>,
          })}
        </>
      );
      break;
    case "suggestion_reviewer_unassigned":
      body = (
        <>
          {rich("removed {name} as suggestion reviewer", {
            name: <b>{memberName(str(d.userId))}</b>,
          })}
        </>
      );
      break;
    case "suggestion_approved":
      body = (
        <>
          {rich("<b>approved</b> {name}’s suggestion", {
            b: (text) => <b className="text-success">{text}</b>,
            name: <b>{memberName(str(d.authorId))}</b>,
          })}
          {num(d.version) !== undefined && num(d.version)! > 1 && (
            <> {rich("(version {version})", { version: num(d.version) })}</>
          )}
        </>
      );
      break;
    case "delivery_breakdown_accepted":
      body = (
        <>
          {rich(
            {
              one: "created <b>{count} item</b> from the approved breakdown",
              other: "created <b>{count} items</b> from the approved breakdown",
            },
            { b: bold, count: num(d.count) ?? 0 },
          )}
        </>
      );
      break;
    case "delivery_breakdown_changes_accepted":
      body = (
        <>
          {rich(
            {
              one: "applied the approved breakdown’s changes to <b>{count} item</b>",
              other:
                "applied the approved breakdown’s changes to <b>{count} items</b>",
            },
            { b: bold, count: num(d.count) ?? 0 },
          )}
        </>
      );
      break;
    case "suggestion_changes_requested":
      body = (
        <>
          {rich(
            "<b>requested changes</b> on v{version} of {name}’s suggestion",
            {
              b: (text) => <b className="text-warning">{text}</b>,
              version: num(d.version),
              name: <b>{memberName(str(d.authorId))}</b>,
            },
          )}
        </>
      );
      break;
    case "suggestion_decision_revoked":
      body = <>{tr("revoked their suggestion decision")}</>;
      break;
    case "suggestion_merged":
    case "suggestion_accepted":
      body = (
        <>
          {rich("accepted {name}’s suggestion", {
            name: <b>{memberName(str(d.authorId))}</b>,
          })}
        </>
      );
      break;
    case "suggestion_rejected":
      body = (
        <>
          {rich("rejected {name}’s suggestion", {
            name: <b>{memberName(str(d.authorId))}</b>,
          })}
        </>
      );
      break;
    case "review_requested": {
      const responsibility = str(d.responsibility);
      body = (
        <>
          {rich("requested {responsibility} review from {reviewer}", {
            responsibility: <b>{responsibility}</b>,
            reviewer: (
              <b>
                {d.targetType === "discipline"
                  ? disciplineName(str(d.targetId))
                  : d.targetType === "role" || d.targetType === "group"
                    ? rich("anyone in {responsibility}", { responsibility })
                    : memberName(str(d.targetId))}
              </b>
            ),
          })}
        </>
      );
      break;
    }
    case "review_cancelled":
      body = (
        <>
          {rich("cancelled the {responsibility} review", {
            responsibility: <b>{str(d.responsibility)}</b>,
          })}
        </>
      );
      break;
    case "approved":
      body = (
        <>
          {rich("<b>approved</b> revision {revision} for {responsibility}", {
            b: (text) => <b className="text-success">{text}</b>,
            revision: num(d.revision),
            responsibility: str(d.responsibility),
          })}
        </>
      );
      break;
    case "changes_requested":
      body = (
        <>
          {rich(
            "<b>requested changes</b> on revision {revision} ({responsibility})",
            {
              b: (text) => <b className="text-warning">{text}</b>,
              revision: num(d.revision),
              responsibility: str(d.responsibility),
            },
          )}
        </>
      );
      break;
    case "approval_revoked":
      body = (
        <>
          {rich("revoked their approval of revision {revision}", {
            revision: num(d.revision),
          })}
        </>
      );
      break;
    case "legacy":
      body = (
        <>
          {str(d.text)
            ?.replace(/([A-Z])/g, " $1")
            .toLowerCase()}
        </>
      );
      break;
    case "code_review_approved":
    case "code_review_changes_requested":
    case "code_pull_request_merged": {
      const ref = <PullRequestRef url={str(d.url)} number={num(d.number)} />;
      body =
        entry.action === "code_pull_request_merged" ? (
          <>
            {rich("merged pull request {ref}", { ref })}
            {str(d.login) && (
              <span className="text-muted-foreground">
                {" "}
                {rich("as {login} on the code host", { login: str(d.login) })}
              </span>
            )}
          </>
        ) : (
          <>
            {rich(
              entry.action === "code_review_approved"
                ? "approved pull request {ref}"
                : "requested changes on pull request {ref}",
              { ref },
            )}
            {str(d.headSha) && (
              <span className="text-muted-foreground">
                {" "}
                {rich("at {commit}", {
                  commit: (
                    <code className="font-mono text-xs">
                      {str(d.headSha)!.slice(0, 7)}
                    </code>
                  ),
                })}
              </span>
            )}
          </>
        );
      break;
    }
    case "code_pull_request_refused":
      body = (
        <>
          {rich(
            "could not open {agentName}'s pull request for {branch}: {reason}",
            {
              agentName: str(d.agentName) ?? tr("the agent"),
              branch: <b>{str(d.branch)}</b>,
              reason: trServer(str(d.reason) ?? ""),
            },
          )}
        </>
      );
      break;
    case "code_linked":
    case "code_unlinked": {
      const target =
        d.target === "pull_request" ||
        d.target === "commit" ||
        d.target === "issue"
          ? d.target
          : "branch";
      const ref = str(d.url) ? (
        <a
          href={str(d.url)}
          target="_blank"
          rel="noreferrer"
          className="font-medium underline-offset-2 hover:underline"
        >
          {str(d.ref)}
        </a>
      ) : (
        <b>{str(d.ref)}</b>
      );
      body = (
        <>
          {entry.action === "code_unlinked"
            ? rich(unlinkedCode[target], { ref })
            : d.source === "key"
              ? rich(mentionedCode[target], { ref })
              : d.source === "import"
                ? rich("imported this from issue {ref}", { ref })
                : d.source === "lictory" || d.source === "agent_session"
                  ? rich(openedCode[target], { ref })
                  : rich(linkedCode[target], { ref })}
        </>
      );
      break;
    }
    case "branch_created":
      body = (
        <>
          {rich("started the proposed change {branch}", {
            branch: <b>{str(d.branch)}</b>,
          })}
        </>
      );
      break;
    case "branch_committed":
      body = (
        <>
          {rich("saved a version of {branch} — {message}", {
            branch: <b>{str(d.branch)}</b>,
            message: str(d.message),
          })}
        </>
      );
      break;
    case "branch_deleted":
      body = (
        <>
          {rich(
            !auto
              ? "deleted the change {branch}"
              : d.reason === "pull_request_merged"
                ? "closed the change {branch} after it was applied to the specification"
                : "closed the change {branch}",
            { branch: <b>{str(d.branch)}</b> },
          )}
        </>
      );
      break;
    case "branch_collaborator_changed":
      body = (
        <>
          {rich(
            d.assigned
              ? "invited {name} to the change {branch}"
              : "removed {name} from the change {branch}",
            {
              name: <b>{memberName(str(d.userId))}</b>,
              branch: <b>{str(d.branch)}</b>,
            },
          )}
        </>
      );
      break;
    case "pull_request_created":
      body = (
        <>
          {rich(
            d.draft ? "drafted a review of {title}" : "sent for review {title}",
            { title: <b>{str(d.title)}</b> },
          )}
          {str(d.target) && str(d.target) !== "main" && (
            <> {rich("· to apply to {target}", { target: str(d.target) })}</>
          )}
        </>
      );
      break;
    case "pull_request_ready_to_merge":
      body = (
        <>
          {rich("found {title} ready to apply: every requirement is met", {
            title: <b>{str(d.title)}</b>,
          })}
        </>
      );
      break;
    case "pull_request_deleted":
      body = (
        <>
          {rich("deleted the review {title}", { title: <b>{str(d.title)}</b> })}
        </>
      );
      break;
    case "pull_request_merged":
      body = (
        <>
          {rich(
            str(d.target) === "main"
              ? "applied {title} to the specification"
              : "applied {title} to {target}",
            { title: <b>{str(d.title)}</b>, target: str(d.target) },
          )}
        </>
      );
      break;
    case "pull_request_review_requested":
      body = (
        <>
          {rich("requested {discipline} review of {title}", {
            discipline: str(d.discipline) ?? str(d.role),
            title: <b>{str(d.title)}</b>,
          })}
        </>
      );
      break;
    case "pull_request_review_decided":
      body = (
        <>
          {rich(
            str(d.decision) === "approve"
              ? "approved {title} for {discipline}"
              : str(d.decision) === "revoke"
                ? "revoked their review of {title} for {discipline}"
                : "requested changes to {title} for {discipline}",
            {
              title: <b>{str(d.title)}</b>,
              discipline: str(d.discipline) ?? str(d.role),
            },
          )}
        </>
      );
      break;
    case "pull_request_draft_changed":
      body = (
        <>
          {rich(
            d.draft
              ? "converted to draft: {title}"
              : "marked ready for review: {title}",
            { title: <b>{str(d.title)}</b> },
          )}
        </>
      );
      break;
    case "pull_request_approval_invalidated":
      body = (
        <>
          {rich("outdated the approvals of {title} by changing its result", {
            title: <b>{str(d.title)}</b>,
          })}
        </>
      );
      break;
    case "revision_restored":
      body = (
        <>
          {rich("restored revision {revision} as a new revision", {
            revision: <b>{num(d.revision)}</b>,
          })}
        </>
      );
      break;
    case "ai_review_requested":
      body = <>{tr("requested a Lictory Intelligence review")}</>;
      break;
    case "ai_review_completed":
      body = (
        <>
          {rich(
            {
              one: "proposed <b>{count} concern</b> in an AI assessment",
              other: "proposed <b>{count} concerns</b> in an AI assessment",
            },
            { b: bold, count: num(d.findings) },
          )}
          {str(d.requestedById) && (
            <>
              {" "}
              {tr("(requested by {name})", {
                name: memberName(str(d.requestedById)),
              })}
            </>
          )}
        </>
      );
      break;
    case "ai_corrective_pr_created":
      body = (
        <>
          {rich(
            {
              one: "proposed a change that fixes {count} concern",
              other: "proposed a change that fixes {count} concerns",
            },
            { count: num(d.findings) },
          )}
        </>
      );
      break;
    case "ai_action_requested":
      body = (
        <>{tr("re-ran the Lictory Intelligence review of a proposed change")}</>
      );
      break;
    case "ai_action_completed":
      body = (
        <>
          {rich(
            {
              one: "reviewed a version of a proposed change: {score} with {count} finding",
              other:
                "reviewed a version of a proposed change: {score} with {count} findings",
            },
            { score: <b>{num(d.score)}/100</b>, count: num(d.findings) },
          )}
        </>
      );
      break;
    case "ai_suggestion_applied":
      body = (
        <>
          {tr("applied a Lictory Intelligence suggestion to a proposed change")}
        </>
      );
      break;
    default:
      body = claimActivity(entry.action, d) ?? (
        <>{entry.action.replaceAll("_", " ")}</>
      );
  }
  return (
    <li className="flex items-start gap-2 text-[13px] leading-5">
      {subject.kind === "agent" ? (
        <AgentAvatar
          agent={{ id: str(d.agentId) ?? subject.agent, name: subject.agent }}
          size={16}
          className="mt-0.5"
        />
      ) : subject.kind === "system" ? (
        <span
          aria-hidden
          className="mt-0.5 grid size-4 shrink-0 place-items-center rounded-full bg-muted text-muted-foreground"
        >
          <Cog className="size-2.5" />
        </span>
      ) : (
        <Avatar
          userId={entry.actorId}
          name={actor}
          size="xs"
          className="mt-0.5"
        />
      )}
      <p className="min-w-0 flex-1">
        <span className="font-medium">{actor}</span> {body}
        {subject.after && (
          <span className="ml-1 text-xs text-muted-foreground">
            · {subject.after}
          </span>
        )}
        {subject.kind === "person" &&
          (d.performedVia === "agent" ||
            d.performedVia === "mcp" ||
            d.performedVia === "runner") && (
            <span
              className="ml-1 text-xs text-muted-foreground"
              title={client && tr("Client: {client}", { client })}
            >
              {tr("via {name}", { name: agentLabel(d) })}
            </span>
          )}
        {/* Lictory acted by itself for the person (the dispatcher, the
            Definition of Done, an expired lease). */}
        {str(d.automation) &&
          subject.kind !== "system" &&
          // "claimed this, dispatched by the Build policy" says it already.
          entry.action !== "claimed" && (
            <span className="ml-1 text-xs text-muted-foreground">
              {tr("· automatically")}
            </span>
          )}
      </p>
      <time
        className="shrink-0 text-xs text-muted-foreground"
        title={absoluteTime(entry.createdAt)}
      >
        {relativeTime(entry.createdAt)}
      </time>
    </li>
  );
}

function PullRequestRef({ url, number }: { url?: string; number?: number }) {
  const label = number !== undefined ? `#${number}` : "";
  return url ? (
    <a
      href={url}
      target="_blank"
      rel="noreferrer"
      className="font-medium underline-offset-2 hover:underline"
    >
      {label}
    </a>
  ) : (
    <b>{label}</b>
  );
}
