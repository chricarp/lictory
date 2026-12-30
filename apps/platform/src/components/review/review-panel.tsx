import { Actor } from "@lictory/platform/components/identity/actor";
import { useState } from "react";
import {
  Check,
  ChevronDown,
  Plus,
  ShieldCheck,
  ShieldX,
  X,
} from "lucide-react";
import {
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
} from "@ui-sdk/react/collapsible";
import { cn } from "@lictory/core/lib/utils";
import type { EntityOf } from "@lictory/core/contracts/protocol";
import { isCarriedApproval } from "@lictory/core/contracts/decomposition";
import { Button } from "@lictory/ui/button";
import { Checkbox } from "@lictory/ui/checkbox";
import { Picker, Popover } from "@lictory/ui/popover";
import { Avatar, Badge, SectionLabel } from "@lictory/ui/primitives";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import { useItem } from "@lictory/platform/components/items/item-context";
import { useShell } from "@lictory/platform/components/workspace/shell";
import { PullRequestsWaiting } from "@lictory/platform/components/review/pull-requests-waiting";
import { SuggestionsWaiting } from "@lictory/platform/components/review/inline-suggestions";
import {
  errorText,
  listText,
  tr,
  trc,
  trServer,
} from "@lictory/core/i18n/text";
import { rich } from "@lictory/core/i18n/rich";

// The review asked of me on the current revision that I have not approved
// yet (a review someone else already completed for my discipline is not
// mine to give again), and my latest approval that a later revision made
// outdated. The status card leads with them.
export function useMyReview() {
  const {
    reviews,
    assignments,
    approvals,
    current,
    revisions,
    userId,
    disciplineIds,
    mutateConfirmed,
    base,
    readOnly,
  } = useItem();
  const { toast } = useShell();
  const review = readOnly
    ? undefined
    : reviews.find(
        (r) =>
          r.revisionId === current?.id &&
          r.status !== "cancelled" &&
          r.status !== "completed" &&
          assignments.some(
            (a) =>
              a.reviewId === r.id &&
              !a.withdrawnAt &&
              (a.userId === userId ||
                (a.disciplineId && disciplineIds.includes(a.disciplineId))),
          ) &&
          !approvals.some(
            (a) =>
              a.reviewId === r.id &&
              a.status === "granted" &&
              a.reviewerId === userId,
          ),
      );
  const staleRevision = approvals
    .filter(
      (a) =>
        a.reviewerId === userId &&
        a.status === "stale" &&
        !isCarriedApproval(a.endReason),
    )
    .map((a) => revisions.find((r) => r.id === a.revisionId))
    .filter(
      (r): r is NonNullable<typeof r> =>
        Boolean(r) && (current ? r!.number < current.number : false),
    )
    .sort((a, b) => b.number - a.number)[0];
  // The card's decision is confirmed in words once the server recorded
  // it: the card itself moves on to the item's next step.
  const decide = (decision: "approve" | "changes_requested") => {
    if (!review) return;
    const number = current?.number ?? "";
    mutateConfirmed({
      type: "decideReview",
      ...base,
      reviewId: review.id,
      decision,
    }).then(
      () =>
        toast(
          decision === "approve"
            ? tr("You approved revision {number} for {responsibility}", {
                number,
                responsibility: review.responsibility,
              })
            : tr(
                "You requested changes to revision {number} for {responsibility}",
                { number, responsibility: review.responsibility },
              ),
        ),
      (e: unknown) =>
        toast(errorText(e, tr("Your decision was not recorded. Try again."))),
    );
  };
  return { review, staleRevision, decide };
}

// Reviews live on the item. Each row is one responsibility on the current
// revision; decisions are only offered to assigned reviewers and always name
// the revision they apply to.
export function ReviewPanel() {
  const { directory } = useWorkspace();
  const {
    reviews,
    assignments,
    approvals,
    current,
    userId,
    disciplineIds,
    mutate,
    base,
    item,
    memberName,
    disciplineName,
    readOnly,
    canRequestReviews,
    revisionNumber,
  } = useItem();
  // The status card holds my decision and the count; this list says who.
  const onCard = useMyReview().review?.id;
  const active = reviews.filter(
    (r) => r.status !== "cancelled" && r.revisionId === current?.id,
  );
  const history = approvals
    .filter((a) => a.status !== "granted")
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  // Each reviewer's latest outdated approval of this responsibility.
  const outdatedFor = (review: EntityOf<"review">) => {
    const latest = new Map<string, EntityOf<"approval">>();
    for (const a of history) {
      if (a.status !== "stale" || isCarriedApproval(a.endReason)) continue;
      const of = reviews.find((r) => r.id === a.reviewId);
      if (of?.responsibility !== review.responsibility) continue;
      if (!latest.has(a.reviewerId)) latest.set(a.reviewerId, a);
    }
    return [...latest.values()];
  };
  const assigneesOf = (review: EntityOf<"review">) =>
    assignments.filter((a) => a.reviewId === review.id && !a.withdrawnAt);
  const canDecide = (review: EntityOf<"review">) =>
    assigneesOf(review).some(
      (a) =>
        a.userId === userId ||
        (a.disciplineId && disciplineIds.includes(a.disciplineId)),
    );
  return (
    <section data-rail-section="review" className="scroll-mt-4">
      <PullRequestsWaiting />
      <SuggestionsWaiting />
      <div className="mb-2 flex items-center gap-2">
        <SectionLabel>{trc("noun", "Review")}</SectionLabel>
        {canRequestReviews && (
          <RequestReview
            trigger={(props) => (
              <Button
                {...props}
                variant="ghost"
                size="sm"
                className="-mr-2 ml-auto"
                aria-label={tr("Request review")}
              >
                <Plus className="size-3.5" /> {trc("action", "Request")}
              </Button>
            )}
          />
        )}
      </div>
      {active.length === 0 ? (
        <p className="text-[13px] text-muted-foreground">
          {tr("No review requested for revision {number}.", {
            number: current?.number ?? "",
          })}
        </p>
      ) : (
        <ul aria-label={tr("Requested reviews")} className="space-y-2">
          {active.map((review) => {
            const granted = approvals.filter(
              (a) => a.reviewId === review.id && a.status === "granted",
            );
            const mine = granted.some((a) => a.reviewerId === userId);
            const decide = (
              decision: "approve" | "changes_requested" | "revoke",
            ) =>
              void mutate({
                type: "decideReview",
                ...base,
                reviewId: review.id,
                decision,
              });
            return (
              <li
                key={review.id}
                className="rounded-md border bg-card p-2 text-[13px]"
              >
                <div className="flex items-center gap-2">
                  {review.status === "completed" ? (
                    <ShieldCheck className="size-4 text-success" />
                  ) : review.status === "changes_requested" ? (
                    <ShieldX className="size-4 text-warning" />
                  ) : (
                    <span className="grid size-4 place-items-center rounded-full border border-dashed border-muted-foreground/60" />
                  )}
                  <span className="font-medium">{review.responsibility}</span>
                  {!review.required && (
                    <Badge>{trc("feminine", "Optional")}</Badge>
                  )}
                  <span className="ml-auto text-xs text-muted-foreground">
                    {review.status === "completed"
                      ? trc("feminine", "Approved")
                      : review.status === "changes_requested"
                        ? tr("Changes requested")
                        : tr("Requested")}
                  </span>
                  {canRequestReviews && review.status !== "completed" && (
                    <button
                      aria-label={tr("Cancel {responsibility} review", {
                        responsibility: review.responsibility,
                      })}
                      title={tr("Cancel this review request")}
                      className="text-muted-foreground hover:text-foreground"
                      onClick={() =>
                        void mutate({
                          type: "cancelReview",
                          workItemId: item.id,
                          reviewId: review.id,
                        })
                      }
                    >
                      <X className="size-3.5" />
                    </button>
                  )}
                </div>
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5 pl-6 text-xs text-muted-foreground">
                  {/* Who is asked, until they have answered: an approval
                      names its reviewer once, on its own line below. */}
                  {assigneesOf(review)
                    .filter((a) =>
                      a.userId
                        ? !granted.some((g) => g.reviewerId === a.userId)
                        : granted.length === 0,
                    )
                    .map((a) => (
                      <span
                        key={a.id}
                        className="inline-flex items-center gap-1"
                      >
                        {a.userId ? (
                          <Actor userId={a.userId} label="none" size={16} />
                        ) : null}
                        {a.userId
                          ? memberName(a.userId)
                          : directory.disciplines.some(
                                (d) =>
                                  d.id === a.disciplineId && !d.userIds.length,
                              )
                            ? tr("Nobody is in {discipline} yet", {
                                discipline: disciplineName(a.disciplineId),
                              })
                            : tr("Anyone in {discipline}", {
                                discipline: disciplineName(a.disciplineId),
                              })}
                      </span>
                    ))}
                  {granted.map((a) => (
                    <span
                      key={a.id}
                      className="inline-flex items-center gap-1 text-success"
                    >
                      <Check className="size-3" /> {memberName(a.reviewerId)}
                    </span>
                  ))}
                  {/* An approval of an earlier revision for the same
                      responsibility, which this revision made outdated. */}
                  {outdatedFor(review)
                    .filter(
                      (a) =>
                        !granted.some((g) => g.reviewerId === a.reviewerId),
                    )
                    .map((a) => (
                      <span
                        key={a.id}
                        title={a.endReason ? trServer(a.endReason) : undefined}
                        className="inline-flex items-center gap-1"
                      >
                        {rich(
                          "{name} approved revision {revision} · outdated",
                          {
                            name: memberName(a.reviewerId),
                            revision: revisionNumber(a.revisionId),
                          },
                        )}
                      </span>
                    ))}
                </div>
                {!readOnly && canDecide(review) && review.id !== onCard && (
                  <div className="mt-2 flex flex-wrap gap-1 pl-6">
                    {mine ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => decide("revoke")}
                      >
                        {tr("Revoke my approval")}
                      </Button>
                    ) : (
                      <>
                        <Button size="sm" onClick={() => decide("approve")}>
                          <Check className="size-3.5" />{" "}
                          {rich("Approve revision {currentNumber}", {
                            currentNumber: current?.number,
                          })}
                        </Button>
                        {review.status !== "changes_requested" && (
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => decide("changes_requested")}
                          >
                            {tr("Request changes")}
                          </Button>
                        )}
                      </>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {history.length > 0 && (
        <Collapsible className="mt-2">
          <CollapsibleTrigger className="group/history inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
            <ChevronDown className="size-3 transition-transform group-data-open/history:rotate-180" />
            {tr(
              {
                one: "{count} earlier approval",
                other: "{count} earlier approvals",
              },
              { count: history.length },
            )}
          </CollapsibleTrigger>
          <CollapsiblePanel
            render={<ul />}
            className="mt-1 space-y-1 text-xs text-muted-foreground"
          >
            {/* One entry each: who approved which revision, and a short
                outcome, wrapping rather than cutting the revision number;
                the full reason is the entry's title. */}
            {history.map((a) => {
              const review = reviews.find((r) => r.id === a.reviewId);
              const outcome = isCarriedApproval(a.endReason)
                ? tr("carried over")
                : a.status === "stale"
                  ? tr("outdated")
                  : tr("revoked");
              return (
                <li
                  key={a.id}
                  title={a.endReason ? trServer(a.endReason) : undefined}
                  className="flex min-w-0 flex-wrap items-baseline gap-x-1.5"
                >
                  <span className="min-w-0">
                    {rich(
                      "{responsibility} · {name} approved revision {revision}",
                      {
                        responsibility:
                          review?.responsibility ?? trc("noun", "Review"),
                        name: memberName(a.reviewerId),
                        revision: revisionNumber(a.revisionId),
                      },
                    )}
                  </span>
                  <span className="ml-auto shrink-0">{outcome}</span>
                </li>
              );
            })}
          </CollapsiblePanel>
        </Collapsible>
      )}
    </section>
  );
}

export function RequestReview({
  trigger,
  align = "end",
}: Pick<Parameters<typeof Popover>[0], "trigger" | "align">) {
  const { directory, memberName, userId } = useWorkspace();
  const { mutate, mutateConfirmed, base, reviews, assignments, current, item } =
    useItem();
  // Only the project's disciplines marked as reviewers can be asked.
  const reviewerRoles = directory.disciplines.filter(
    (r) =>
      r.projectId === item.projectId && !r.archivedAt && r.capabilities.review,
  );
  // Until someone picks, the suggestion follows the directory: this mounts
  // with the page, before everyone's disciplines have synced.
  const [pickedRoleId, setRoleId] = useState<string>();
  const roleId =
    pickedRoleId ??
    reviewerRoles.find(
      (r) => r.userIds.length > 0 && !r.userIds.includes(userId),
    )?.id ??
    reviewerRoles[0]?.id;
  const [reviewer, setReviewer] = useState<string>("any");
  const [required, setRequired] = useState(true);
  const [error, setError] = useState<string>();
  const role = reviewerRoles.find((r) => r.id === roleId);
  const people = (role?.userIds ?? [])
    .map((id) => directory.members.find((m) => m.id === id))
    .filter((m): m is NonNullable<typeof m> => Boolean(m));
  const open = reviews.filter(
    (r) => r.revisionId === current?.id && r.status !== "cancelled",
  );
  const used = new Set(open.map((r) => r.responsibility));
  // The server refuses asking the same target twice on one revision: it
  // would add no reviewer. Another named member of the discipline does.
  const asked =
    role !== undefined &&
    open.some(
      (r) =>
        r.responsibility === role.name &&
        assignments.some(
          (a) =>
            a.reviewId === r.id &&
            !a.withdrawnAt &&
            (reviewer === "any"
              ? a.userId == null && a.disciplineId === role.id
              : a.userId === reviewer),
        ),
    );
  // Most specifications need every other reviewing discipline: offer that
  // as one action instead of one round trip per discipline. One without
  // people is left out: nobody could approve, and the scope would wait forever.
  const missing = reviewerRoles.filter(
    (r) =>
      r.userIds.length > 0 && !used.has(r.name) && !r.userIds.includes(userId),
  );
  // The disciplines of a bulk request in flight. Captured when it starts, so
  // the shortcut stays visible (as progress) after the first review lands
  // and `missing` shrinks; the popover closes once every one is confirmed.
  const [requestingAll, setRequestingAll] = useState<string[]>();
  const requestAll = async (close: () => void) => {
    if (requestingAll) return;
    const batch = missing;
    setRequestingAll(batch.map((r) => r.name));
    setError(undefined);
    // Each request waits for the server, so a refusal is reported here and
    // the ones already accepted are named.
    const requested: string[] = [];
    try {
      for (const r of batch) {
        await mutateConfirmed({
          type: "requestReview",
          ...base,
          reviewId: crypto.randomUUID(),
          disciplineId: r.id,
          userId: null,
          required: true,
        });
        requested.push(r.name);
      }
      close();
    } catch (err) {
      const reason = errorText(err, tr("The server refused the request."));
      const failed = batch[requested.length]?.name;
      const skipped = batch.slice(requested.length + 1).map((r) => r.name);
      setError(
        [
          requested.length &&
            tr("Requested {disciplines}.", {
              disciplines: listText(requested),
            }),
          failed
            ? tr("{discipline} was not requested: {reason}", {
                discipline: failed,
                reason,
              })
            : tr("The request failed: {reason}", { reason }),
          skipped.length &&
            tr(
              {
                one: "{disciplines} was not attempted; request again to continue.",
                other:
                  "{disciplines} were not attempted; request again to continue.",
              },
              { disciplines: listText(skipped), count: skipped.length },
            ),
        ]
          .filter(Boolean)
          .join(" "),
      );
    } finally {
      setRequestingAll(undefined);
    }
  };
  const anyone = role
    ? tr("Anyone in {discipline}", { discipline: role.name })
    : tr("Anyone in the discipline");
  return (
    <Popover width={320} align={align} trigger={trigger}>
      {(close) => (
        <form
          className="space-y-3 p-3 text-[13px]"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!role) return setError(tr("Choose a reviewing discipline."));
            try {
              await mutate({
                type: "requestReview",
                ...base,
                reviewId: crypto.randomUUID(),
                disciplineId: role.id,
                userId: reviewer === "any" ? null : reviewer,
                required,
              });
              close();
            } catch (err) {
              setError(errorText(err, tr("Could not request review.")));
            }
          }}
        >
          <p className="font-medium">
            {rich("Request review of revision {number}", {
              number: current?.number,
            })}
          </p>
          {(Boolean(requestingAll) || missing.length > 1) && (
            <div className="space-y-1.5 border-b pb-3">
              <Button
                type="button"
                size="sm"
                className="w-full"
                disabled={Boolean(requestingAll)}
                onClick={() => void requestAll(close)}
              >
                {requestingAll
                  ? tr("Requesting {disciplines} reviews…", {
                      disciplines: listText(requestingAll),
                    })
                  : tr("Request {disciplines} reviews", {
                      disciplines: listText(missing.map((r) => r.name)),
                    })}
              </Button>
              <p className="text-xs text-muted-foreground">
                {tr("Required, from anyone in each discipline.")}
              </p>
            </div>
          )}
          {reviewerRoles.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              {tr(
                "No discipline can be asked to review yet. A project administrator can enable “Can be asked to review” in project settings.",
              )}
            </p>
          ) : (
            <>
              <div>
                <span className="text-xs text-muted-foreground">
                  {tr("Discipline")}
                </span>
                <Popover
                  width="trigger"
                  trigger={(props) => (
                    <button
                      {...props}
                      type="button"
                      className="mt-1 flex h-8 w-full items-center justify-between rounded-md border bg-card px-2 text-left text-sm hover:bg-muted"
                      aria-label={tr("Reviewing discipline")}
                    >
                      <span className={cn(!role && "text-muted-foreground")}>
                        {role?.name ?? tr("Choose a discipline…")}
                      </span>
                      <ChevronDown className="size-3.5 text-muted-foreground" />
                    </button>
                  )}
                >
                  {(closeRole) => (
                    <Picker
                      title={tr("Reviewing discipline")}
                      hideSearch={reviewerRoles.length < 8}
                      options={reviewerRoles.map((r) => ({
                        value: r.id,
                        label: r.name,
                        hint: tr(
                          { one: "{count} person", other: "{count} people" },
                          { count: r.userIds.length },
                        ),
                      }))}
                      value={roleId}
                      onSelect={(id) => {
                        setRoleId(id);
                        setReviewer("any");
                        closeRole();
                      }}
                    />
                  )}
                </Popover>
                {role && used.has(role.name) && !asked && (
                  <span className="mt-1 block text-xs text-muted-foreground">
                    {tr(
                      "A {role} review already exists on this revision; this adds a reviewer.",
                      { role: role.name },
                    )}
                  </span>
                )}
              </div>
              <div>
                <span className="text-xs text-muted-foreground">
                  {tr("Reviewer")}
                </span>
                <Popover
                  width="trigger"
                  trigger={(props) => (
                    <button
                      {...props}
                      type="button"
                      className="mt-1 flex h-8 w-full items-center justify-between rounded-md border bg-card px-2 text-left text-sm hover:bg-muted"
                      aria-label={tr("Reviewer")}
                    >
                      <span>
                        {reviewer === "any"
                          ? anyone
                          : reviewer === userId
                            ? tr("{name} (me)", { name: memberName(reviewer) })
                            : memberName(reviewer)}
                      </span>
                      <ChevronDown className="size-3.5 text-muted-foreground" />
                    </button>
                  )}
                >
                  {(closeReviewer) => (
                    <Picker
                      title={tr("Reviewer")}
                      hideSearch={people.length < 8}
                      options={[
                        {
                          value: "any",
                          label: anyone,
                          hint: people.length
                            ? tr(
                                {
                                  one: "{count} person",
                                  other: "{count} people",
                                },
                                { count: people.length },
                              )
                            : tr("No members yet"),
                        },
                        ...people.map((m) => ({
                          value: m.id,
                          label:
                            m.id === userId
                              ? tr("{name} (me)", { name: m.name })
                              : m.name,
                          hint: m.email,
                          keywords: m.email,
                          icon: (
                            <Avatar
                              userId={m.id}
                              image={m.image}
                              name={m.name}
                              size="xs"
                            />
                          ),
                        })),
                      ]}
                      value={reviewer}
                      onSelect={(v) => {
                        setRoleId(roleId);
                        setReviewer(v);
                        closeReviewer();
                      }}
                    />
                  )}
                </Popover>
                {role && !role.userIds.length && (
                  <span className="mt-1 block text-xs text-warning">
                    {tr(
                      "Nobody is in {role} yet, so nobody can approve. Add people in the project settings.",
                      { role: role.name },
                    )}
                  </span>
                )}
                {role && asked && (
                  <span className="mt-1 block text-xs text-warning">
                    {reviewer === "any"
                      ? tr(
                          "Anyone in {role} is already asked to review this revision. Name a member to add a reviewer.",
                          { role: role.name },
                        )
                      : tr("{name} is already asked to review this revision.", {
                          name: memberName(reviewer),
                        })}
                  </span>
                )}
              </div>
            </>
          )}
          <label className="flex items-center gap-2 text-xs">
            <Checkbox
              checked={required}
              onCheckedChange={(checked) => setRequired(checked === true)}
            />
            {tr("Required for readiness")}
          </label>
          {error && (
            <p role="alert" className="text-xs text-destructive">
              {error}
            </p>
          )}
          <div className="flex justify-end gap-1">
            <Button type="button" size="sm" variant="ghost" onClick={close}>
              {tr("Cancel")}
            </Button>
            <Button
              type="submit"
              size="sm"
              disabled={!role || asked || Boolean(requestingAll)}
            >
              {tr("Request review")}
            </Button>
          </div>
        </form>
      )}
    </Popover>
  );
}
