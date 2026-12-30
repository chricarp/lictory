import { useId, useState, type ReactNode } from "react";
import {
  ArrowRight,
  Check,
  ChevronDown,
  FilePenLine,
  GitCompareArrows,
  ListTree,
  TriangleAlert,
} from "lucide-react";
import { useKeepFocus } from "@lictory/platform/lib/keep-focus";
import { Link } from "@lictory/platform/lib/navigation";
import { cn } from "@lictory/core/lib/utils";
import { paths } from "@lictory/core/lib/paths";
import {
  identifier,
  isTopLevel,
  refinementMeta,
  refinementOrder,
} from "@lictory/core/lib/work-items";
import { isCarriedApproval } from "@lictory/core/contracts/decomposition";
import { pullRequestIsActive } from "@lictory/core/contracts/state-machines";
import {
  isAmended,
  lifecycleStage,
  nextRefinementAction,
  type LifecycleStage,
} from "@lictory/core/lib/lifecycle";
import { Button } from "@lictory/ui/button";
import { useItem } from "@lictory/platform/components/items/item-context";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import { StatusIcon } from "@lictory/platform/components/items/status";
import {
  RequestReview,
  useMyReview,
} from "@lictory/platform/components/review/review-panel";
import { msg, tr, trc, type Message } from "@lictory/core/i18n/text";
import { rich } from "@lictory/core/i18n/rich";

const labels: Record<LifecycleStage, Message> = {
  proposal: msg("Shape the proposal"),
  refinement: msg("Agree on what to build"),
  review: msg("Review the current specification"),
  ready: msg("Ready for delivery"),
  committed: msg("Accepted for delivery"),
  // Not "In progress": that is a delivery status name in most workflows.
  underway: msg("Delivery underway"),
  completed: msg("Delivered"),
  canceled: msg("Canceled"),
};

// The item stays the same artifact as its purpose changes. Keep the next step
// beside the document so a user never has to infer it from two status pickers.
export function ItemWorkflow({
  onStartRefinement,
  onReview,
  onBreakdown,
  onCompare,
  onChanges,
  onOpen,
  children,
}: {
  onStartRefinement?: () => void;
  // The card summarizes; the checks, the reviews and the discussions each
  // have one authoritative place, and each summary opens it.
  onOpen?: (place: "readiness" | "review" | "discussions") => void;
  onReview: () => void;
  onBreakdown: () => void;
  // Opens the specification's proposed changes.
  onChanges?: () => void;
  // Opens what changed between two revisions.
  onCompare?: (from: string, to: string) => void;
  children?: ReactNode;
}) {
  const {
    item,
    type,
    project,
    current,
    readOnly,
    canRequestReviews,
    entities,
    reviews,
    approvals,
    memberName,
    revisionNumber,
  } = useItem();
  // A requested reviewer sees their own step first: the decision, and
  // whether an approval they gave earlier stopped applying.
  const mine = useMyReview();
  const keepFocus = useKeepFocus<HTMLElement>();
  const { organization, delivery, items } = useWorkspace();
  const stage = lifecycleStage(item, delivery);
  const delivering = [
    "committed",
    "underway",
    "completed",
    "canceled",
  ].includes(stage);
  // A later revision is refined while the accepted one stays in delivery.
  const amendment =
    type.hasSpecification &&
    delivering &&
    stage !== "canceled" &&
    isAmended(item);
  // The stages are the refinement states, named as the Refinement property
  // and the Refinement tabs name them, then delivery: one vocabulary for
  // where an item stands. An amendment is refined while delivery continues,
  // so its stage is the current revision's refinement state.
  const steps = type.hasSpecification
    ? [
        ...refinementOrder.map((s) => tr(refinementMeta[s].label)),
        tr("Delivery"),
      ]
    : [trc("stage", "Create"), tr("Delivery")];
  // A task without a specification is created, then delivered.
  const step =
    !type.hasSpecification || (delivering && !amendment)
      ? steps.length - 1
      : Math.max(
          0,
          refinementOrder.indexOf(item.refinementState ?? "refinement"),
        );
  // Boards and backlogs show implementation work; higher levels are
  // delivered through their children.
  const container = isTopLevel(type);
  const label =
    type.hasSpecification || delivering
      ? tr(labels[stage])
      : tr("Ready to plan the work");
  const agreed = item.committedRevisionNumber;
  const description = amendment
    ? tr(
        "Delivery continues with revision {number} until this change is accepted.",
        { number: agreed ?? "—" },
      )
    : !type.hasSpecification
      ? null
      : stage === "ready"
        ? tr("Delivery starts when a person accepts it.")
        : stage === "refinement" || stage === "review"
          ? nextRefinementAction(item)
          : null;
  const destination = delivering
    ? paths.board(organization.slug, project.key)
    : paths.backlog(organization.slug, project.key);
  // The main button is the step the NEXT line names: while no required
  // review is requested, that is requesting them (which also moves a draft
  // into review). Starting refinement first is optional, so it is quieter.
  const noReviewYet = !item.reviews.some(
    (r) => r.required && r.status !== "cancelled",
  );
  const empty = !current?.content.trim();
  const requestReviews = canRequestReviews && noReviewYet && !empty && (
    <RequestReview
      align="start"
      trigger={(props) => (
        <Button {...props} size="sm">
          {tr("Request reviews")}
        </Button>
      )}
    />
  );
  // Accepting a ready scope happens in the panel below; the other
  // stages point to the place where their next step happens.
  const action = mine.review ? (
    <div className="flex flex-wrap gap-1.5">
      <Button size="sm" onClick={() => mine.decide("approve")}>
        <Check className="size-3.5" />{" "}
        {rich("Approve revision {currentNumber}", {
          currentNumber: current?.number,
        })}
      </Button>
      {mine.review.status !== "changes_requested" && (
        <Button
          size="sm"
          variant="secondary"
          onClick={() => mine.decide("changes_requested")}
        >
          {tr("Request changes")}
        </Button>
      )}
    </div>
  ) : !readOnly && stage === "proposal" && onStartRefinement ? (
    <div className="flex flex-wrap gap-1.5">
      {requestReviews}
      <Button
        size="sm"
        variant="secondary"
        title={tr("Optional: explore with the team before review")}
        onClick={onStartRefinement}
      >
        <FilePenLine className="size-3.5" /> {tr("Start refinement")}
      </Button>
    </div>
  ) : type.hasSpecification &&
    ((!delivering && stage !== "ready") || amendment) ? (
    requestReviews || (
      <Button variant="secondary" size="sm" onClick={onReview}>
        {tr("Review & checks")}
      </Button>
    )
  ) : stage === "canceled" ? null : container &&
    (stage === "ready" || delivering) ? (
    <Button variant="ghost" size="sm" onClick={onBreakdown}>
      <ListTree className="size-3.5" /> {tr("View breakdown")}
    </Button>
  ) : stage === "ready" ? null : (
    <Link
      href={destination}
      className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium text-primary focus-ring outline-none hover:bg-primary/5 max-sm:-ml-2.5"
    >
      {delivering ? tr("Open board") : tr("Open backlog")}
      <ArrowRight className="size-3.5" />
    </Link>
  );
  const stages = (
    <ol
      aria-label={tr("Workflow stages")}
      className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground max-sm:hidden"
    >
      {steps.map((name, index) => {
        const active = index === step;
        const complete = index < step;
        return (
          <li
            key={name}
            aria-current={active ? "step" : undefined}
            className="flex min-w-0 items-center gap-1.5"
          >
            {index > 0 && (
              <span
                aria-hidden
                className={cn(
                  "h-px w-3 shrink-0",
                  complete || active ? "bg-primary/40" : "bg-border",
                )}
              />
            )}
            <span
              className={cn(
                "inline-flex items-center gap-1.5",
                active && "font-medium text-foreground",
              )}
            >
              {complete ? (
                <Check className="size-3 shrink-0 text-success" aria-hidden />
              ) : (
                <span
                  className={cn(
                    "size-1.5 shrink-0 rounded-full",
                    active
                      ? "bg-primary ring-3 ring-primary/15"
                      : "bg-muted-foreground/30",
                  )}
                />
              )}
              {name}
            </span>
          </li>
        );
      })}
    </ol>
  );
  const status = delivery.statuses.get(item.statusId);
  const [decisionOpen, setDecisionOpen] = useState(false);
  const decisionId = useId();
  const refinement = item.refinementState;
  // What happens next, in one line: the specification's open concern. A
  // ready revision's delivery decision is the panel below, and a requested
  // reviewer's next step is their decision above.
  const next =
    !mine.review &&
    type.hasSpecification &&
    refinement &&
    refinement !== "ready"
      ? stage === "proposal" && empty && noReviewYet
        ? tr("Describe the intent and expected behavior, then request reviews.")
        : // Two buttons for one draft: say what the quieter one is for.
          stage === "proposal" && noReviewYet && !readOnly && onStartRefinement
          ? tr(
              "Request reviews when the intent is clear, or start refinement to explore it first.",
            )
          : nextRefinementAction(item)
      : null;
  // One dominant statement, then the evidence behind it. An amendment names
  // both revisions in one sentence: the one under refinement and the one
  // delivery still uses.
  const statement = mine.review
    ? tr("Your {responsibility} review is requested", {
        responsibility: mine.review.responsibility,
      })
    : amendment && current
      ? {
          draft: tr("Revision {number} is draft", { number: current.number }),
          refinement: tr("Revision {number} is in refinement", {
            number: current.number,
          }),
          in_review: tr("Revision {number} is in review", {
            number: current.number,
          }),
          ready: tr("Revision {number} is ready", { number: current.number }),
        }[refinement ?? "refinement"]
      : label;
  // When a NEXT line names the step, the general guidance would repeat it.
  const subline = mine.review
    ? mine.staleRevision && current
      ? tr(
          "You approved revision {number}. Revision {current} needs your review again.",
          { number: mine.staleRevision.number, current: current.number },
        )
      : null
    : amendment && agreed != null
      ? status
        ? tr("Delivery continues with revision {number} · {status}.", {
            number: agreed,
            status: status.name,
          })
        : tr("Delivery continues with revision {number}.", { number: agreed })
      : next
        ? null
        : description;
  // The reviews of the current revision, so approval state reads here
  // even while the review rail steps aside for discussions.
  const requested = reviews.filter(
    (r) => r.status !== "cancelled" && r.revisionId === current?.id,
  );
  const approvedReviews = requested.filter((r) =>
    approvals.some((a) => a.reviewId === r.id && a.status === "granted"),
  ).length;
  // Proposed changes sent for review (a suggested change on a ready
  // specification is one): findable from the card after the toast is gone.
  const inReview = entities.filter(
    (e) =>
      e.type === "pullRequest" &&
      e.workItemId === item.id &&
      pullRequestIsActive(e),
  ).length;
  // Approvals a later revision made outdated, for reviews of the current
  // revision nobody has approved yet: "Engineering approved revision 12;
  // revision 14 needs review" reads on the card, not only in the rail.
  // Two reviews of one discipline can point at the same outdated approval;
  // it is listed and counted once.
  const outdatedByApproval = requested.flatMap((r) => {
    if (approvals.some((a) => a.reviewId === r.id && a.status === "granted"))
      return [];
    const latest = approvals
      .filter(
        (a) =>
          a.status === "stale" &&
          !isCarriedApproval(a.endReason) &&
          reviews.find((x) => x.id === a.reviewId)?.responsibility ===
            r.responsibility,
      )
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
    return latest
      ? [{ responsibility: r.responsibility, approval: latest }]
      : [];
  });
  const outdated = [
    ...new Map(outdatedByApproval.map((o) => [o.approval.id, o])).values(),
  ];
  // Evidence, grouped by what it is about: the specification's refinement
  // (always the current revision) and, once a revision is accepted, delivery.
  // The statement names the stage (the refinement state's sentence), so
  // the evidence lists facts only once: what holds the revision back (the
  // specification's heading names it). Pills are states; text is metadata.
  const specEvidence = type.hasSpecification && (
    <>
      {item.readinessTotal > 0 && (
        <li>
          <Opens
            to={onOpen && (() => onOpen("readiness"))}
            hint={tr("Show the readiness checks")}
          >
            <Pill
              tone={
                item.readinessPassed === item.readinessTotal
                  ? "good"
                  : "neutral"
              }
            >
              {tr("{passed}/{total} checks", {
                passed: item.readinessPassed,
                total: item.readinessTotal,
              })}
            </Pill>
          </Opens>
        </li>
      )}
      {requested.length > 0 && (
        <li>
          <Opens
            to={onOpen && (() => onOpen("review"))}
            hint={tr("Show the reviews")}
          >
            <Pill
              tone={
                approvedReviews === requested.length
                  ? "good"
                  : outdated.length > 0
                    ? "warning"
                    : "neutral"
              }
            >
              {[
                tr("{approved}/{total} approved", {
                  approved: approvedReviews,
                  total: requested.length,
                }),
                outdated.length > 0 &&
                  tr("{count} outdated", { count: outdated.length }),
              ]
                .filter(Boolean)
                .join(" · ")}
            </Pill>
          </Opens>
        </li>
      )}
      {inReview > 0 && (
        <li>
          {onChanges ? (
            <button
              type="button"
              onClick={onChanges}
              className="rounded-full focus-ring outline-none"
            >
              <Pill tone="info">
                {tr(
                  {
                    one: "{count} change in review",
                    other: "{count} changes in review",
                  },
                  { count: inReview },
                )}
              </Pill>
            </button>
          ) : (
            <Pill tone="info">
              {tr(
                {
                  one: "{count} change in review",
                  other: "{count} changes in review",
                },
                { count: inReview },
              )}
            </Pill>
          )}
        </li>
      )}
      {item.blockingThreads > 0 && (
        <li>
          <Opens
            to={onOpen && (() => onOpen("discussions"))}
            hint={tr("Show the discussions")}
          >
            <Pill tone="danger">
              {tr(
                {
                  one: "{count} blocking discussion",
                  other: "{count} blocking discussions",
                },
                { count: item.blockingThreads },
              )}
            </Pill>
          </Opens>
        </li>
      )}
    </>
  );
  const parent = item.parentId
    ? items.find((i) => i.id === item.parentId)
    : undefined;
  const deliveryEvidence = item.committedRevisionNumber != null && (
    <>
      {status && (
        <li>
          <Pill tone={status.category === "done" ? "good" : "neutral"}>
            <StatusIcon
              category={status.category}
              color={status.color}
              className="size-3"
            />
            {status.name}
          </Pill>
        </li>
      )}
      <li className="px-1 text-muted-foreground">
        {/* Plain work without a description of its own is agreed through
              its parent's specification: an empty revision 1 is not the
              agreement. */}
        {!type.hasSpecification && parent && empty
          ? tr("Part of {key}’s accepted scope", {
              key: identifier(project, parent.number),
            })
          : item.deliveredRevisionNumber == null
            ? tr("Accepted revision {number}", {
                number: item.committedRevisionNumber,
              })
            : item.deliveredRevisionNumber === item.committedRevisionNumber
              ? tr("Delivered revision {number}", {
                  number: item.deliveredRevisionNumber,
                })
              : tr(
                  "Accepted revision {accepted} · Delivered revision {delivered}",
                  {
                    accepted: item.committedRevisionNumber,
                    delivered: item.deliveredRevisionNumber,
                  },
                )}
      </li>
    </>
  );
  const evidence = (
    <dl className="grid gap-1.5 text-[11.5px] sm:gap-2">
      {specEvidence && (
        <EvidenceRow label={tr("Spec")}>{specEvidence}</EvidenceRow>
      )}
      {deliveryEvidence && (
        <EvidenceRow label={tr("Delivery")}>{deliveryEvidence}</EvidenceRow>
      )}
    </dl>
  );
  return (
    <section
      {...keepFocus}
      aria-label={tr("Item workflow")}
      className={cn(
        "mt-5 outline-none",
        children &&
          "rounded-[1.25rem] bg-tray p-1 ring-1 ring-border/70 ring-inset",
      )}
    >
      {/* A tray when a decision sits beneath the state card; otherwise the
          card alone, without a second frame. */}
      <div className="rounded-2xl bg-card px-4 pt-3.5 pb-4 shadow-(--shadow-border)">
        {/* The decision sits beside the statement while both fit and wraps
            below it on phones and at high zoom, so neither is squeezed
            into a one-word column. */}
        <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2.5">
          <div className="min-w-0 flex-[1_1_20rem]">
            <p className="flex min-h-7 items-center gap-2 text-[15px] font-semibold tracking-[-0.015em]">
              <span
                aria-hidden
                className={cn(
                  "size-2 shrink-0 rounded-full",
                  amendment || mine.review
                    ? "bg-warning"
                    : stage === "ready" || stage === "completed"
                      ? "bg-success"
                      : "bg-foreground/70",
                )}
              />
              {statement}
            </p>
            {/* What holds the item back leads, right under the statement. */}
            {next && (
              <p className="mt-1 pl-4 text-[13px] leading-relaxed">
                <span className="sr-only">{tr("Next:")} </span>
                {next}
              </p>
            )}
            {subline && (
              <p className="mt-1 pl-4 text-[13px] leading-relaxed text-muted-foreground">
                {subline}
              </p>
            )}
            {mine.review && mine.staleRevision && current && onCompare && (
              <button
                type="button"
                onClick={() => onCompare(mine.staleRevision!.id, current.id)}
                className="mt-1.5 ml-4 inline-flex items-center gap-1.5 rounded-md text-[13px] font-medium text-primary focus-ring outline-none hover:underline"
              >
                <GitCompareArrows aria-hidden className="size-3.5" />
                {tr("What changed since revision {number}", {
                  number: mine.staleRevision.number,
                })}
              </button>
            )}
          </div>
          {action && (
            <div className="max-w-full shrink-0 max-sm:pl-4">{action}</div>
          )}
        </div>
        <div className="mt-3 pl-4 max-sm:pl-0 sm:mt-3.5">{evidence}</div>
        {!mine.review && outdated.length > 0 && current && (
          <ul className="mt-2 space-y-0.5 pl-4 text-[12.5px] max-sm:pl-0">
            {outdated.map(({ responsibility, approval }) => (
              <li
                key={approval.id}
                className="flex items-baseline gap-1.5 text-muted-foreground"
              >
                <TriangleAlert
                  aria-hidden
                  className="size-3 shrink-0 self-center text-warning"
                />
                <span>
                  {tr(
                    "{responsibility}: {name} approved revision {number}; revision {current} needs their review again.",
                    {
                      responsibility,
                      name: memberName(approval.reviewerId),
                      number: revisionNumber(approval.revisionId) ?? "?",
                      current: current.number,
                    },
                  )}
                </span>
              </li>
            ))}
          </ul>
        )}
        {/* The stages explain where a specification is on its way to
            delivery; plain work and delivered scope say it in the statement. */}
        {type.hasSpecification && (!delivering || amendment) && (
          <div className="mt-3 hidden pl-4 sm:block">{stages}</div>
        )}
      </div>
      {children && (
        <div>
          {/* Phones keep the document first: the decision folds into one
              line that still names what is pending. */}
          <button
            type="button"
            aria-expanded={decisionOpen}
            aria-controls={decisionId}
            onClick={() => setDecisionOpen((open) => !open)}
            className="flex w-full items-center gap-2 px-4 py-2.5 text-left text-[13px] focus-ring outline-none sm:hidden"
          >
            {amendment && (
              <TriangleAlert
                aria-hidden
                className="size-3.5 shrink-0 text-warning"
              />
            )}
            <span className="min-w-0 flex-1">
              {amendment && current
                ? tr("Revision {number} is not accepted for delivery", {
                    number: current.number,
                  })
                : tr("Delivery decision")}
            </span>
            <ChevronDown
              aria-hidden
              className={cn(
                "size-3.5 shrink-0 text-muted-foreground transition-transform duration-150",
                decisionOpen && "rotate-180",
              )}
            />
          </button>
          <div
            id={decisionId}
            className={cn(
              "px-4 pb-3 sm:pt-3",
              !decisionOpen && "max-sm:hidden",
            )}
          >
            {children}
          </div>
        </div>
      )}
    </section>
  );
}

function EvidenceRow({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    // The label aligns with the first line of chips when they wrap.
    <div className="flex items-start gap-2">
      <dt className="w-12 shrink-0 text-xs leading-6 font-medium text-muted-foreground sm:w-16">
        {label}
      </dt>
      <dd>
        <ul className="flex flex-wrap items-center gap-1.5">{children}</ul>
      </dd>
    </div>
  );
}

// A summary chip that opens the place where its facts are kept.
function Opens({
  to,
  hint,
  children,
}: {
  to?: () => void;
  hint: string;
  children: ReactNode;
}) {
  if (!to) return children;
  return (
    <button
      type="button"
      onClick={to}
      title={hint}
      className="rounded-full focus-ring outline-none hover:brightness-95"
    >
      {children}
      <span className="sr-only">. {hint}</span>
    </button>
  );
}

// Evidence chips share the status grammar: a tint, a hairline ring of the
// same hue, and color only when it means something.
function Pill({
  tone,
  mono = false,
  children,
}: {
  tone: "neutral" | "good" | "info" | "warning" | "danger";
  mono?: boolean;
  children: ReactNode;
}) {
  return (
    <span
      className={cn(
        "inline-flex h-6 items-center gap-1.5 rounded-full px-2.5 font-medium whitespace-nowrap ring-1 ring-inset",
        mono && "font-mono text-[11px] tracking-[0.02em]",
        tone === "neutral" && "bg-muted text-foreground/80 ring-foreground/8",
        tone === "good" && "bg-success/8 text-success ring-success/20",
        tone === "info" && "bg-ring/8 text-ring ring-ring/20",
        tone === "warning" &&
          "bg-warning/10 text-[color-mix(in_oklab,var(--warning)_70%,var(--foreground))] ring-warning/30",
        tone === "danger" &&
          "bg-destructive/8 text-destructive ring-destructive/20",
      )}
    >
      {children}
    </span>
  );
}
