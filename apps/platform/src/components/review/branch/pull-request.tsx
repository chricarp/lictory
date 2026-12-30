import { useEffect, useState } from "react";
import { Tabs as TabsRoot } from "@ui-sdk/react/tabs";
import {
  GitCommitHorizontal,
  GitMerge,
  GitPullRequest,
  ListTree,
  MessageSquare,
  Undo2,
} from "lucide-react";
import { byType, relativeTime } from "@lictory/core/lib/work-items";
import type { EntityOf } from "@lictory/core/contracts/protocol";
import {
  pullRequestIsActive,
  specificationPullRequest,
} from "@lictory/core/contracts/state-machines";
import {
  pendingEntries,
  reviewResultValue,
  sameProposedChildren,
} from "@lictory/core/contracts/decomposition";
import {
  mergeBase,
  mergeSnapshot,
  type Snapshot,
} from "@lictory/core/contracts/merge";
import { Button } from "@lictory/ui/button";
import {
  DropdownSelect,
  DropdownSelectOption,
} from "@lictory/ui/dropdown-select";
import { IntelligenceMark } from "@lictory/ui/intelligence-mark";
import { Badge, SectionLabel } from "@lictory/ui/primitives";
import { MissingState } from "@lictory/ui/status-page";
import { Actor } from "@lictory/platform/components/identity/actor";
import { Markdown } from "@lictory/platform/components/items/markdown";
import {
  ActionCheckRow,
  ActionChecksPanel,
  actionCheck,
  useActionGate,
  useAiRuns,
} from "@lictory/platform/components/review/ai-review";
import { BreakdownProposal } from "@lictory/platform/components/review/breakdown-proposal";
import {
  BranchChip,
  BranchName,
  CheckIcon,
  TabPanel,
  prStatusMeta,
  type CheckState,
} from "@lictory/platform/components/review/flow-ui";
import {
  MergeBox,
  MergedNotice,
  type MergeRequirement,
} from "@lictory/platform/components/review/merge-box";
import {
  PullRequestHeader,
  PullRequestTabs,
} from "@lictory/platform/components/review/pull-request-header";
import { SpecDiff } from "@lictory/platform/components/review/spec-diff";
import {
  Thread,
  ThreadComposer,
} from "@lictory/platform/components/review/threads";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import { ConflictResolver } from "@lictory/platform/components/review/branch/conflicts";
import {
  CommitHistory,
  DeletePrompt,
  ErrorMessage,
  aheadOf,
  ancestry,
  isBreakdownBranch,
  isMain,
  lineLabel,
  lineName,
  useAction,
  useBranchData,
  type BranchScreen,
} from "@lictory/platform/components/review/branch/shared";
import { tr, trc } from "@lictory/core/i18n/text";
import { rich } from "@lictory/core/i18n/rich";

const decisionLabel = {
  approved: () => trc("feminine", "Approved"),
  changes_requested: () => tr("Changes requested"),
} as const;

function useMergeHash(snapshot: Snapshot | undefined) {
  const serialized = snapshot ? reviewResultValue(snapshot) : "";
  const [value, setValue] = useState({ serialized: "", hash: "" });
  useEffect(() => {
    let active = true;
    if (serialized)
      void crypto.subtle
        .digest("SHA-256", new TextEncoder().encode(serialized))
        .then((buffer) => {
          if (active)
            setValue({
              serialized,
              hash: Array.from(new Uint8Array(buffer), (b) =>
                b.toString(16).padStart(2, "0"),
              ).join(""),
            });
        });
    return () => {
      active = false;
    };
  }, [serialized]);
  return value.serialized === serialized ? value.hash : "";
}

// ─── Pull request ──────────────────────────────────────────────────────────
type MergeRow = MergeRequirement;
export function PullRequestView({
  id,
  onNavigate,
}: {
  id: string;
  onNavigate: (screen: BranchScreen) => void;
}) {
  const {
    prs,
    branches,
    commits,
    prReviews,
    entities,
    item,
    userId,
    capabilities,
    readOnly,
    memberName,
    activity,
  } = useBranchData();
  const { directory, projects } = useWorkspace();
  const disciplines = directory.disciplines.filter(
    (d) => d.projectId === item.projectId,
  );
  const { run, error, pending } = useAction();
  const [tab, setTab] = useState<
    "conversation" | "commits" | "checks" | "changes"
  >("conversation");
  const [roleId, setRoleId] = useState("");
  const [draft, setDraft] = useState<{
    quote?: string;
    section: string;
  } | null>(null);
  const [resolving, setResolving] = useState(false);
  const p = prs.find((p) => p.id === id),
    source = branches.find((b) => b.id === p?.sourceId),
    target = branches.find((b) => b.id === p?.targetId),
    ours = commits.find((c) => c.id === source?.headId),
    theirs = commits.find((c) => c.id === target?.headId);
  const common =
    ours && theirs ? mergeBase(commits, ours.id, theirs.id) : undefined;
  const result =
    common && ours && theirs ? mergeSnapshot(common, ours, theirs) : undefined;
  const merged = commits.find((c) => c.id === p?.mergedCommitId);
  const hash = useMergeHash(
    p?.status === "merged"
      ? merged
      : result && !result.conflicted
        ? result
        : undefined,
  );
  const actionGate = useActionGate(id, source?.headId);
  const actionRuns = useAiRuns("pr_action", id);
  if (!p)
    return (
      <MissingState
        illustration="search"
        headingLevel={2}
        title={tr("This review is unavailable")}
        action={
          <Button
            variant="secondary"
            onClick={() => onNavigate({ kind: "branches" })}
          >
            {tr("See all proposed changes")}
          </Button>
        }
      />
    );
  const mergeActivity = activity.find(
    (a) =>
      a.action === "pull_request_merged" && a.detail?.pullRequestId === p.id,
  );
  const sourceName =
    source?.name ??
    (typeof mergeActivity?.detail?.source === "string"
      ? mergeActivity.detail.source
      : tr("a deleted change"));
  const targetName = lineName(target);
  const targetLabel = lineLabel(target);
  // A breakdown into main reads as one: items proposed, reviewed, created.
  const breakdown =
    isBreakdownBranch({ name: sourceName }) && (!target || isMain(target));
  const automaticallyDeleted = activity.some(
    (a) =>
      a.action === "branch_deleted" &&
      a.detail?.automatic === true &&
      a.detail?.pullRequestId === p.id,
  );
  const reviews = prReviews.filter((r) => r.pullRequestId === p.id);
  const threads = byType(entities, "thread").filter(
    (t) => t.pullRequestId === p.id,
  );
  const openBlocking = threads.filter(
    (t) => t.blocking && t.status === "open",
  ).length;
  const manage =
    !readOnly &&
    (p.authorId === userId || source?.collaboratorIds.includes(userId));
  const required = reviews.filter((r) => r.required);
  const valid = (r: EntityOf<"prReview">) =>
    r.decision === "approved" &&
    r.resultHash === hash &&
    Boolean(hash) &&
    disciplines.some(
      (role) =>
        role.id === r.disciplineId &&
        !role.archivedAt &&
        role.capabilities.review &&
        role.userIds.includes(r.reviewerId ?? ""),
    );
  const roleName = (id: string) =>
    disciplines.find((role) => role.id === id)?.name ?? tr("Reviewer");
  const conflicted = !result || result.conflicted;
  const noChanges =
    result &&
    !result.conflicted &&
    result.title === theirs?.title &&
    result.content === theirs?.content &&
    sameProposedChildren(result.proposedChildren, theirs?.proposedChildren);
  const changesRequested = reviews.some(
    (r) => r.decision === "changes_requested" && r.resultHash === hash,
  );
  const pendingRequired = required.filter((r) => !valid(r));
  const blocked = [
    p.status === "draft",
    conflicted,
    noChanges,
    !required.length,
    pendingRequired.length,
    changesRequested,
    openBlocking,
    actionGate,
  ].some(Boolean);
  const mergedBase = merged?.parentIds[0]
    ? commits.find((c) => c.id === merged.parentIds[0])
    : undefined;
  const display = p.status === "merged" ? merged : result;
  const before = p.status === "merged" ? mergedBase : theirs;
  const canMerge =
    !readOnly &&
    source &&
    target &&
    (isMain(target)
      ? capabilities.editSpecifications
      : target.collaboratorIds.includes(userId));
  const sourceHistory = ours ? aheadOf(commits, ours.id, theirs?.id) : [];
  // A merged pull request shows the commits it brought in: those reachable
  // from the merge's source parent but not from its target parent (the
  // source branch itself is gone after the merge). Not main's whole history.
  const shownHistory =
    p.status === "merged" && merged
      ? merged.parentIds[1]
        ? aheadOf(commits, merged.parentIds[1], merged.parentIds[0])
        : ancestry(commits, merged.id)
      : sourceHistory;
  const contributed = sourceHistory.some((c) => c.authorId === userId);
  const roleOptions = disciplines.filter(
    (r) =>
      !r.archivedAt &&
      r.capabilities.review &&
      !reviews.some((review) => review.disciplineId === r.id),
  );
  const heads =
    source && target
      ? { sourceHeadId: source.headId, targetHeadId: target.headId }
      : undefined;
  const policy =
    projects.find((x) => x.id === item.projectId)?.aiActionPolicy ?? "advisory";
  const latestRun = actionRuns.find((r) => r.status !== "superseded");
  const checkState = actionCheck(latestRun, source?.headId, policy).state;
  const willDeleteSource =
    source &&
    !prs.some(
      (other) =>
        other.id !== p.id &&
        pullRequestIsActive(other) &&
        (other.sourceId === source.id || other.targetId === source.id),
    );
  const setDraftState = (draft: boolean) =>
    void run({
      type: "setPullRequestDraft",
      workItemId: item.id,
      pullRequestId: p.id,
      draft,
    });

  // GitHub-style merge box: one row per requirement, grouped by concern.
  const rows: MergeRow[] = [];
  if (!required.length)
    rows.push({
      key: "no-review",
      state: "failure",
      text: tr("Request at least one required review."),
      detail: tr("Choose who must approve in Reviewers."),
    });
  // Name the condition and who can resolve it: a stale approval needs a new
  // look at the changed result, a pending one needs a first decision.
  for (const r of pendingRequired) {
    const stale = r.decision === "approved" && r.resultHash !== hash;
    const who = r.reviewerId ? memberName(r.reviewerId) : undefined;
    rows.push({
      key: `review-${r.id}`,
      state: "pending",
      text: [
        stale
          ? tr("{discipline} approval is stale", {
              discipline: roleName(r.disciplineId),
            })
          : tr("{discipline} approval is pending", {
              discipline: roleName(r.disciplineId),
            }),
        ...(who ? [who] : []),
      ].join(" · "),
      detail: stale ? tr("Changed since the approval.") : undefined,
    });
  }
  if (changesRequested)
    rows.push({
      key: "changes",
      state: "failure",
      text: tr("A reviewer requested changes."),
    });
  if (required.length && !pendingRequired.length && !changesRequested)
    rows.push({
      key: "reviews-ok",
      state: "success",
      text: tr(
        {
          one: "{count} required review approved.",
          other: "{count} required reviews approved.",
        },
        { count: required.length },
      ),
    });
  if (actionGate)
    rows.push({
      key: "action-gate",
      state: latestRun?.status === "failed" ? "failure" : "pending",
      text: actionGate,
      action: (
        <Button size="sm" variant="ghost" onClick={() => setTab("checks")}>
          {tr("Details")}
        </Button>
      ),
    });
  rows.push(
    openBlocking
      ? {
          key: "threads",
          state: "failure",
          text: tr("Blocking discussions remain open."),
          detail: tr(
            {
              one: "{count} blocking discussion open",
              other: "{count} blocking discussions open",
            },
            { count: openBlocking },
          ),
        }
      : {
          key: "threads-ok",
          state: "success",
          text: tr("No blocking discussions."),
        },
  );
  rows.push(
    conflicted
      ? {
          key: "conflicts",
          state: "failure",
          text: tr("This change conflicts with newer text."),
          detail: tr(
            "Resolving saves a new version of {change}; reviewers approve again.",
            { change: sourceName },
          ),
          action: source && ours && theirs && manage && (
            <Button
              size="sm"
              variant="secondary"
              disabled={pending}
              onClick={() => setResolving(true)}
            >
              {tr("Resolve conflicts")}
            </Button>
          ),
        }
      : noChanges
        ? {
            key: "empty",
            state: "neutral",
            text: tr("This change has nothing left to apply."),
          }
        : {
            key: "clean",
            state: "success",
            text: tr("No conflicts with {targetName}.", { targetName }),
          },
  );
  if (p.status === "draft")
    rows.unshift({
      key: "draft",
      state: "neutral",
      text: tr("This review is a draft."),
      action: manage && (
        <Button
          size="sm"
          variant="secondary"
          disabled={pending}
          onClick={() => setDraftState(false)}
        >
          {tr("Ready for review")}
        </Button>
      ),
    });
  const mergeEffect =
    !breakdown && !isMain(target)
      ? rich("Adds a version to {branch}. The specification is not affected.", {
          branch: <BranchName>{targetName}</BranchName>,
        })
      : !breakdown && willDeleteSource
        ? rich(
            "Creates revision {number}. Approvals carry over and the change {change} is closed.",
            {
              number: item.revisionNumber + 1,
              change: <BranchName>{sourceName}</BranchName>,
            },
          )
        : tr("Creates revision {number}. Approvals carry over.", {
            number: item.revisionNumber + 1,
          });
  const sourceChip = (
    <BranchChip
      name={sourceName}
      muted={!source}
      onClick={
        source ? () => onNavigate({ kind: "branch", id: source.id }) : undefined
      }
    />
  );

  return (
    <TabsRoot
      className="block space-y-6"
      value={tab}
      onValueChange={(next: typeof tab | null) => next && setTab(next)}
    >
      <PullRequestHeader
        // The pull request takes the item's place under the item's bar.
        headingLevel={1}
        title={p.title}
        state={p.status}
        stateLabel={prStatusMeta[p.status].label()}
        author={<Actor userId={p.authorId} size={20} />}
        mergedBy={
          mergeActivity && mergeActivity.actorId !== p.authorId ? (
            <Actor userId={mergeActivity.actorId} size={20} />
          ) : undefined
        }
        commits={sourceHistory.length || shownHistory.length}
        summary={
          breakdown
            ? tr(
                p.status === "merged"
                  ? "created the breakdown of {item}"
                  : "proposes a breakdown of {item}",
                { item: item.title },
              )
            : rich(
                p.status !== "merged"
                  ? "proposes {change} for {target}"
                  : isMain(target)
                    ? "applied {change} to the specification"
                    : "applied {change} to {target}",
                { change: sourceChip, target: targetName },
              )
        }
        base={targetName}
        head={sourceName}
        headGone={!source}
        onHeadClick={
          source
            ? () => onNavigate({ kind: "branch", id: source.id })
            : undefined
        }
        tabs={
          <PullRequestTabs
            label={tr("Review views")}
            tabs={[
              {
                value: "conversation",
                label: tr("Conversation"),
                icon: <MessageSquare />,
                count: threads.length,
              },
              {
                value: "commits",
                label: tr("Versions"),
                icon: <GitCommitHorizontal />,
                count: shownHistory.length,
              },
              ...(p.status !== "merged" || actionRuns.length > 0
                ? [
                    {
                      value: "checks" as const,
                      label: tr("Checks"),
                      icon: actionRuns.length ? (
                        <CheckIcon state={checkState} />
                      ) : (
                        <IntelligenceMark />
                      ),
                    },
                  ]
                : []),
              { value: "changes", label: tr("Changes") },
            ]}
          />
        }
      />
      <ErrorMessage message={error} />
      <TabPanel value="checks">
        <ActionChecksPanel
          pullRequest={p}
          sourceHeadId={source?.headId}
          sourceName={sourceName}
          canCommit={Boolean(source?.collaboratorIds.includes(userId))}
        />
      </TabPanel>
      {/* The other views share the merge status and the reviewers. */}
      {tab !== "checks" && (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_260px]">
          <div className="min-w-0 space-y-4">
            {/* What blocks the merge comes first, before the conversation. */}
            {p.status !== "merged" ? (
              <MergeBox
                target={targetName}
                verb={breakdown ? "create" : "apply"}
                requirements={rows}
                blocked={blocked}
                before={
                  actionRuns.length > 0 &&
                  !actionGate && (
                    <ActionCheckRow
                      pullRequestId={p.id}
                      sourceHeadId={source?.headId}
                      onDetails={() => setTab("checks")}
                    />
                  )
                }
                note={
                  canMerge
                    ? mergeEffect
                    : isMain(target)
                      ? breakdown
                        ? tr(
                            "Creating the items needs permission to edit specifications.",
                          )
                        : tr(
                            "Applying needs permission to edit specifications.",
                          )
                      : tr("Only collaborators on {branch} can apply it.", {
                          branch: targetName,
                        })
                }
                action={
                  <Button
                    disabled={pending || !canMerge || blocked || !heads}
                    onClick={
                      heads &&
                      (() =>
                        void run({
                          type: "mergePullRequest",
                          workItemId: item.id,
                          pullRequestId: p.id,
                          ...heads,
                        }))
                    }
                  >
                    {breakdown ? (
                      <ListTree className="size-3.5" aria-hidden />
                    ) : (
                      <GitMerge className="size-3.5" aria-hidden />
                    )}
                    {breakdown ? tr("Create the items") : tr("Apply change")}
                  </Button>
                }
              >
                {resolving && ours && theirs && source && target && (
                  <ConflictResolver
                    key={`${ours.id}:${theirs.id}`}
                    base={common ?? { title: "", content: "" }}
                    ours={ours}
                    theirs={theirs}
                    pending={pending}
                    action={tr("Save the resolution to {change}", {
                      change: sourceName,
                    })}
                    oursLabel={tr("{change} (this change)", {
                      change: sourceName,
                    })}
                    theirsLabel={targetLabel}
                    onCancel={() => setResolving(false)}
                    onResolve={(snapshot) =>
                      void run(
                        {
                          type: "syncBranch",
                          workItemId: item.id,
                          branchId: source.id,
                          targetId: target.id,
                          sourceHeadId: source.headId,
                          targetHeadId: target.headId,
                          ...snapshot,
                        },
                        () => setResolving(false),
                      )
                    }
                  />
                )}
              </MergeBox>
            ) : (
              <MergedNotice label={trc("feminine", "Applied")}>
                {breakdown ? (
                  <p>{tr("Created. The items are below the specification.")}</p>
                ) : (
                  <p>
                    {isMain(target)
                      ? tr("Applied to the specification.")
                      : tr("Applied to {target}.", { target: targetName })}
                    {automaticallyDeleted && (
                      <>
                        {" "}
                        {rich("Lictory closed the change {change}.", {
                          change: <BranchName>{sourceName}</BranchName>,
                        })}
                      </>
                    )}
                    {source && isMain(target) && !willDeleteSource && (
                      <>
                        {" "}
                        {tr("The change is kept: another open review uses it.")}
                      </>
                    )}
                  </p>
                )}
              </MergedNotice>
            )}
            <TabPanel value="commits">
              <CommitHistory commits={shownHistory} memberName={memberName} />
            </TabPanel>
            <TabPanel value="changes" className="space-y-4">
              {display && before ? (
                <>
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="min-w-0 flex-1 text-sm">
                      {rich(
                        "<muted>Resulting work item title:</muted> {title}",
                        {
                          muted: (text) => (
                            <span className="text-muted-foreground">
                              {text}
                            </span>
                          ),
                          title: (
                            <span className="font-medium">{display.title}</span>
                          ),
                        },
                      )}
                      {display.title !== before.title && (
                        <span className="block text-xs text-muted-foreground">
                          {tr("Previous title: {before}", {
                            before: before.title,
                          })}
                        </span>
                      )}
                    </p>
                    {!readOnly && p.status !== "merged" && ours && (
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => {
                          // Stored in English; the discussion shows its
                          // translation (threads.tsx).
                          setDraft({ section: "Proposed result" });
                          setTab("conversation");
                        }}
                      >
                        <MessageSquare className="size-3.5" />
                        {tr("Discuss this change")}
                      </Button>
                    )}
                  </div>
                  {/* Changed words in context; "Show full text" reads the
                      complete merge result. */}
                  <SpecDiff
                    before={before.content}
                    after={display.content}
                    beforeLabel={targetLabel}
                    afterLabel={
                      p.status === "merged"
                        ? trc("feminine", "Applied")
                        : tr("This change")
                    }
                  />
                  <BreakdownProposal
                    includeApplied
                    created={p.status === "merged"}
                    proposals={pendingEntries(
                      display.proposedChildren,
                      before.proposedChildren,
                    )}
                  />
                </>
              ) : (
                <p className="rounded-lg border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">
                  {tr(
                    "The result is unavailable until the conflicts are resolved.",
                  )}
                </p>
              )}
            </TabPanel>
            <TabPanel value="conversation" className="space-y-4">
              <article className="overflow-hidden rounded-lg border">
                <p className="flex items-center gap-2 border-b bg-muted/30 px-4 py-2 text-xs text-muted-foreground">
                  <Actor userId={p.authorId} label="none" size={20} />
                  {rich("{name} opened this {time}", {
                    name: (
                      <span className="font-medium text-foreground">
                        {memberName(p.authorId)}
                      </span>
                    ),
                    time: relativeTime(p.createdAt),
                  })}
                </p>
                <div className="p-4">
                  <Markdown source={p.description} />
                </div>
              </article>
              {display && (
                <BreakdownProposal
                  includeApplied
                  created={p.status === "merged"}
                  proposals={pendingEntries(
                    display.proposedChildren,
                    before?.proposedChildren,
                  )}
                />
              )}
              <section className="space-y-3">
                <div className="flex items-center gap-2">
                  <SectionLabel>{tr("Discussions")}</SectionLabel>
                  <span className="text-xs text-muted-foreground">
                    {tr("{count} open", {
                      count: threads.filter((t) => t.status === "open").length,
                    })}
                  </span>
                </div>
                {threads.map((t) => (
                  <Thread key={t.id} thread={t} />
                ))}
                {!readOnly && p.status !== "merged" && ours && (
                  <ThreadComposer
                    draft={draft}
                    onDraftChange={setDraft}
                    pullRequestId={p.id}
                    commitId={ours.id}
                  />
                )}
              </section>
            </TabPanel>
          </div>
          <aside className="space-y-5 text-sm">
            <section className="space-y-2">
              <SectionLabel>{tr("Reviewers")}</SectionLabel>
              {!reviews.length && (
                <p className="text-xs text-muted-foreground">
                  {tr("No reviewers yet.")}
                </p>
              )}
              <ul className="space-y-3">
                {reviews.map((r) => {
                  const role = disciplines.find(
                      (role) => role.id === r.disciplineId,
                    ),
                    assigned =
                      role &&
                      !role.archivedAt &&
                      role.capabilities.review &&
                      role.userIds.includes(userId) &&
                      (!r.userId || r.userId === userId);
                  const stale = Boolean(
                    r.decision &&
                    p.status !== "merged" &&
                    (conflicted || (Boolean(hash) && r.resultHash !== hash)),
                  );
                  const state: CheckState = valid(r)
                    ? "success"
                    : stale
                      ? "pending"
                      : r.decision === "changes_requested"
                        ? "failure"
                        : "neutral";
                  return (
                    <li key={r.id} className="space-y-1.5">
                      <div className="flex items-start gap-2">
                        <CheckIcon state={state} className="mt-0.5" />
                        <div className="min-w-0 flex-1">
                          <p className="font-medium">
                            {role?.name ?? tr("Reviewer")}{" "}
                            <span className="text-xs font-normal text-muted-foreground">
                              {r.required
                                ? tr("Required")
                                : trc("feminine", "Optional")}
                            </span>
                          </p>
                          <p className="text-xs text-muted-foreground">
                            {r.userId
                              ? memberName(r.userId)
                              : role
                                ? tr("Any {role} member", { role: role.name })
                                : tr("Any role member")}
                          </p>
                        </div>
                        <Badge
                          tone={
                            valid(r)
                              ? "good"
                              : stale
                                ? "warning"
                                : r.decision === "changes_requested"
                                  ? "danger"
                                  : undefined
                          }
                        >
                          {stale
                            ? tr("Review required again")
                            : r.decision
                              ? decisionLabel[r.decision]()
                              : tr("Pending")}
                        </Badge>
                      </div>
                      {r.reviewerId && (
                        <p className="pl-6 text-xs text-muted-foreground">
                          {tr("Decision by {name}", {
                            name: memberName(r.reviewerId),
                          })}
                        </p>
                      )}
                      {assigned &&
                        !readOnly &&
                        specificationPullRequest.allows(p.status, "review") &&
                        heads && (
                          <div className="flex flex-wrap gap-1 pl-6">
                            {(
                              [
                                ["approve", tr("Approve")],
                                ["changes_requested", tr("Request changes")],
                                ...(r.decision
                                  ? ([["revoke", tr("Revoke")]] as const)
                                  : []),
                              ] as const
                            ).map(([decision, label]) => (
                              <Button
                                key={decision}
                                size="sm"
                                variant={
                                  decision === "approve"
                                    ? "primary"
                                    : decision === "revoke"
                                      ? "ghost"
                                      : "secondary"
                                }
                                disabled={
                                  pending ||
                                  conflicted ||
                                  (contributed && decision === "approve")
                                }
                                title={
                                  contributed && decision === "approve"
                                    ? tr(
                                        "Contributors cannot approve their own changes.",
                                      )
                                    : undefined
                                }
                                onClick={() =>
                                  void run({
                                    type: "decidePullRequest",
                                    workItemId: item.id,
                                    pullRequestId: p.id,
                                    reviewId: r.id,
                                    ...heads,
                                    decision,
                                  })
                                }
                              >
                                {label}
                              </Button>
                            ))}
                          </div>
                        )}
                      {/* Approving here approves the whole merged text,
                          which main keeps as this discipline's approval of
                          the new revision: say so before the click. */}
                      {assigned &&
                        !readOnly &&
                        specificationPullRequest.allows(p.status, "review") &&
                        heads &&
                        !contributed &&
                        !r.decision &&
                        isMain(target) && (
                          <p className="pl-6 text-xs text-muted-foreground">
                            {tr(
                              "Counts as {role}'s approval of revision {number}.",
                              {
                                role: role?.name ?? tr("this discipline"),
                                number: item.revisionNumber + 1,
                              },
                            )}
                          </p>
                        )}
                      {assigned &&
                        !readOnly &&
                        specificationPullRequest.allows(p.status, "review") &&
                        heads &&
                        contributed &&
                        !r.decision && (
                          <p className="pl-6 text-xs text-muted-foreground">
                            {tr(
                              "You contributed, so another {role} member approves it.",
                              { role: role?.name ?? tr("this discipline") },
                            )}
                          </p>
                        )}
                    </li>
                  );
                })}
              </ul>
              {manage &&
                capabilities.requestReviews &&
                specificationPullRequest.allows(p.status, "requestReview") &&
                roleOptions.length > 0 && (
                  <div className="flex gap-1.5">
                    <DropdownSelect
                      placeholder={tr("Discipline…")}
                      aria-label={tr("PR reviewing discipline")}
                      className="min-w-0 flex-1"
                      value={roleId}
                      onValueChange={(value) => setRoleId(value)}
                    >
                      {roleOptions.map((r) => (
                        <DropdownSelectOption key={r.id} value={r.id}>
                          {r.name}
                        </DropdownSelectOption>
                      ))}
                    </DropdownSelect>
                    <Button
                      size="md"
                      variant="secondary"
                      disabled={pending || !roleId}
                      aria-label={tr("Request required review")}
                      title={tr("Request required review")}
                      onClick={() =>
                        void run(
                          {
                            type: "requestPullRequestReview",
                            workItemId: item.id,
                            pullRequestId: p.id,
                            disciplineId: roleId,
                            userId: null,
                            required: true,
                          },
                          () => setRoleId(""),
                        )
                      }
                    >
                      {trc("action", "Request")}
                    </Button>
                  </div>
                )}
            </section>
            {/* Automated checks matter while the change is decided; an
                applied review that never ran any has nothing to show. */}
            {(p.status !== "merged" || actionRuns.length > 0) && (
              <section className="space-y-2">
                <SectionLabel>{tr("Checks")}</SectionLabel>
                {actionRuns.length || policy !== "on_request" ? (
                  <ActionCheckRow
                    pullRequestId={p.id}
                    sourceHeadId={source?.headId}
                    onDetails={() => setTab("checks")}
                  />
                ) : (
                  <button
                    type="button"
                    className="text-xs text-muted-foreground underline-offset-2 hover:underline"
                    onClick={() => setTab("checks")}
                  >
                    {tr("No checks ran on this review.")}
                  </button>
                )}
              </section>
            )}
            <section className="space-y-2 border-t pt-4 empty:hidden">
              {manage &&
                specificationPullRequest.allows(p.status, "markDraft") && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="w-full justify-start"
                    disabled={pending}
                    onClick={() => setDraftState(true)}
                  >
                    <GitPullRequest className="size-3.5" />
                    {tr("Convert to draft")}
                  </Button>
                )}
              {/* An applied review is the record of who approved which
                  result: it is never deleted. */}
              {!readOnly &&
                specificationPullRequest.allows(p.status, "close") &&
                (p.authorId === userId || capabilities.editSpecifications) && (
                  <DeletePrompt
                    withdraw
                    title={tr("Withdraw “{title}” from review", {
                      title: p.title,
                    })}
                    detail={tr("The change and its versions are kept.")}
                    onDelete={() =>
                      run(
                        {
                          type: "deletePullRequest",
                          workItemId: item.id,
                          pullRequestId: p.id,
                        },
                        () => onNavigate({ kind: "branches" }),
                      )
                    }
                    trigger={
                      <Button
                        variant="ghost"
                        size="sm"
                        className="w-full justify-start hover:text-destructive"
                      >
                        <Undo2 className="size-3.5" />
                        {tr("Withdraw from review")}
                      </Button>
                    }
                  />
                )}
            </section>
          </aside>
        </div>
      )}
    </TabsRoot>
  );
}
