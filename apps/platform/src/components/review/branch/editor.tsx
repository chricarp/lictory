import { useCallback, useEffect, useState } from "react";
import { Input } from "@ui-sdk/react/input";
import {
  GitBranch,
  GitCommitHorizontal,
  GitPullRequestCreate,
  ListTree,
  Send,
  Trash2,
  Users,
} from "lucide-react";
import { cn } from "@lictory/core/lib/utils";
import { relativeTime } from "@lictory/core/lib/work-items";
import {
  isNewChild,
  proposedChildrenSchema,
  sameProposedChildren,
} from "@lictory/core/contracts/decomposition";
import type { Snapshot } from "@lictory/core/contracts/merge";
import { Button } from "@lictory/ui/button";
import {
  DropdownSelect,
  DropdownSelectOption,
} from "@lictory/ui/dropdown-select";
import { Badge, SectionLabel } from "@lictory/ui/primitives";
import { toast } from "@lictory/ui/toast";
import { Actor } from "@lictory/platform/components/identity/actor";
import type { LiveControls } from "@lictory/platform/components/items/live-specification";
import { Markdown } from "@lictory/platform/components/items/markdown";
import { ItemScreenTitle } from "@lictory/platform/components/items/screen-title";
import {
  SpecificationDraftEditor,
  useSpecificationDraft,
} from "@lictory/platform/components/items/specification-draft";
import { BreakdownProposal } from "@lictory/platform/components/review/breakdown-proposal";
import {
  FlowSteps,
  NextStep,
  PrStatusIcon,
  TabPanel,
  Tabs,
  type Step,
} from "@lictory/platform/components/review/flow-ui";
import { usePlacePeople } from "@lictory/platform/components/workspace/place";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import { SyncBranch } from "@lictory/platform/components/review/branch/conflicts";
import { CreatePR } from "@lictory/platform/components/review/branch/create-pr";
import {
  CommitHistory,
  DeletePrompt,
  ErrorMessage,
  activePrFor,
  aheadOf,
  ancestry,
  field,
  isBreakdownBranch,
  isMain,
  lineName,
  useAction,
  useBranchData,
  type Branch,
  type BranchScreen,
  type Commit,
} from "@lictory/platform/components/review/branch/shared";
import { errorText, tr } from "@lictory/core/i18n/text";
import { rich } from "@lictory/core/i18n/rich";
import { revisionSummary } from "@lictory/platform/lib/revision-summary";

// "Propose breakdown" means: edit the delivery breakdown on a branch. Rather
// than leaving the person on the branch list to name one, it reopens their
// breakdown branch or starts one from main, and the branch editor scrolls to
// the breakdown. The request is consumed once by the editor it names.
let breakdownFocus: string | null = null;

export function useProposeBreakdown(
  onNavigate: (screen: BranchScreen) => void,
) {
  const { branches, userId, base, mutateConfirmed } = useBranchData();
  return async () => {
    const mine = branches.find(
      (b) => b.authorId === userId && isBreakdownBranch(b),
    );
    if (mine) {
      breakdownFocus = mine.id;
      onNavigate({ kind: "branch", id: mine.id });
      return;
    }
    let name = "breakdown";
    for (let n = 2; branches.some((b) => b.name === name); n++)
      name = `breakdown-${n}`;
    const id = crypto.randomUUID();
    try {
      await mutateConfirmed({
        type: "createBranch",
        ...base,
        branchId: id,
        name,
      });
      breakdownFocus = id;
      onNavigate({ kind: "branch", id });
    } catch (error) {
      // Say why, then offer the branch list to start one by hand.
      toast({
        title: tr("Could not start a breakdown"),
        type: "error",
        description: errorText(error, tr("The server refused it.")),
        duration: 8000,
      });
      onNavigate({ kind: "branches" });
    }
  };
}

// "Suggest a change" on selected specification text: start a branch from
// main and open its editor with that text selected, ready to rewrite. The
// request is consumed once by the editor it names.
let suggestionFocus: { branchId: string; quote: string } | null = null;

export function useSuggestChange(onNavigate: (screen: BranchScreen) => void) {
  const { branches, base, mutateConfirmed } = useBranchData();
  return async (quote: string) => {
    let name = "suggestion";
    for (let n = 2; branches.some((b) => b.name === name); n++)
      name = `suggestion-${n}`;
    const id = crypto.randomUUID();
    try {
      await mutateConfirmed({
        type: "createBranch",
        ...base,
        branchId: id,
        name,
      });
      suggestionFocus = { branchId: id, quote };
      onNavigate({ kind: "branch", id });
    } catch (error) {
      toast({
        title: tr("Could not start a suggestion"),
        type: "error",
        description: errorText(error, tr("The server refused it.")),
        duration: 8000,
      });
    }
  };
}

// ─── Branch: edit → commit → open pull request ─────────────────────────────
type Draft = Snapshot & { baseCommitId: string; message: string };
// The person's own part of a branch edit, kept in this browser: the
// breakdown they are changing (from `baseCommitId`) and the commit message.
// Title and content are the branch's shared live draft. A draft saved here
// before live editing whose text differs from its commit is handed to the
// live editor as kept text, never dropped.
function loadBranchDraft(key: string, head: Commit, commits: Commit[]) {
  const fresh: Draft = {
    title: head.title,
    content: head.content,
    proposedChildren: head.proposedChildren,
    baseCommitId: head.id,
    message: "",
  };
  if (typeof window === "undefined") return { draft: fresh, legacy: null };
  try {
    const raw = JSON.parse(localStorage.getItem(key) ?? "null") as Draft | null;
    if (
      raw &&
      typeof raw.title === "string" &&
      typeof raw.content === "string" &&
      typeof raw.baseCommitId === "string" &&
      typeof raw.message === "string"
    ) {
      const base = commits.find((c) => c.id === raw.baseCommitId) ?? head;
      const legacy =
        raw.content !== base.content || raw.title !== base.title
          ? { title: raw.title, content: raw.content }
          : null;
      return {
        draft: {
          ...raw,
          title: base.title,
          content: base.content,
          proposedChildren: proposedChildrenSchema.parse(
            raw.proposedChildren ?? base.proposedChildren,
          ),
        },
        legacy,
      };
    }
  } catch {}
  return { draft: fresh, legacy: null };
}
// Reports the live draft's uncommitted state to the branch screen.
function Uncommitted({
  value,
  onChange,
}: {
  value: boolean;
  onChange: (value: boolean) => void;
}) {
  useEffect(() => onChange(value), [value, onChange]);
  return null;
}

export function BranchEditor({
  branchId,
  onNavigate,
}: {
  branchId: string;
  onNavigate: (screen: BranchScreen) => void;
}) {
  const {
    branches,
    commits,
    item,
    userId,
    readOnly,
    memberName,
    capabilities,
  } = useBranchData();
  const branch = branches.find((b) => b.id === branchId);
  const head = commits.find((c) => c.id === branch?.headId);
  if (!branch || !head)
    return (
      <div className="rounded-lg border border-dashed px-6 py-10 text-center">
        <p className="text-sm font-medium">
          {tr("This proposed change is unavailable.")}
        </p>
        <Button
          className="mt-3"
          variant="secondary"
          size="sm"
          onClick={() => onNavigate({ kind: "branches" })}
        >
          {tr("See all proposed changes")}
        </Button>
      </div>
    );
  return (
    <BranchEditorBody
      branch={branch}
      head={head}
      commits={commits}
      itemId={item.id}
      organizationId={item.organizationId}
      userId={userId}
      canEdit={
        !readOnly &&
        (branch.authorId === userId || branch.collaboratorIds.includes(userId))
      }
      canDelete={
        !readOnly &&
        (branch.authorId === userId || capabilities.editSpecifications)
      }
      memberName={memberName}
      onNavigate={onNavigate}
    />
  );
}

function BranchEditorBody({
  branch,
  head,
  commits,
  itemId,
  organizationId,
  userId,
  canEdit,
  canDelete,
  memberName,
  onNavigate,
}: {
  branch: Branch;
  head: Commit;
  commits: Commit[];
  itemId: string;
  organizationId: string;
  userId: string;
  canEdit: boolean;
  canDelete: boolean;
  memberName: (id: string) => string;
  onNavigate: (screen: BranchScreen) => void;
}) {
  const { items: workItems } = useWorkspace();
  const people = usePlacePeople();
  const { branches, prs, item, mutateConfirmed } = useBranchData();
  const { run, error, pending } = useAction();
  // A breakdown proposal ("Propose breakdown") speaks the language of the
  // work it proposes: items sent for review, then created. The branch,
  // commit and pull request underneath keep the reviewed-breakdown rule.
  const isBreakdown = isBreakdownBranch(branch);
  // The breakdown sits below the live editor, which loads on its own: focus
  // moves there once it has mounted.
  const [focusBreakdown, setFocusBreakdown] = useState(false);
  const breakdownRequested = canEdit && breakdownFocus === branch.id;
  if (breakdownRequested && !focusBreakdown) setFocusBreakdown(true);
  useEffect(() => {
    if (focusBreakdown && breakdownFocus === branch.id) breakdownFocus = null;
  }, [focusBreakdown, branch.id]);
  const breakdownRef = useCallback(
    (section: HTMLDivElement | null) => {
      if (!section || !focusBreakdown) return;
      setFocusBreakdown(false);
      requestAnimationFrame(() => {
        section.scrollIntoView({ block: "center" });
        section
          .querySelector<HTMLInputElement>(
            "input:not([type=hidden], [aria-hidden=true])",
          )
          ?.focus({ preventScroll: true });
      });
    },
    [focusBreakdown],
  );
  // The passage from "Suggest a change", selected by the live editor once
  // it can be edited; the request is consumed only when it was selected.
  const [suggestedQuote, setSuggestedQuote] = useState(() =>
    suggestionFocus?.branchId === branch.id ? suggestionFocus.quote : undefined,
  );
  const quoteSelected = useCallback(() => {
    if (suggestionFocus?.branchId === branch.id) suggestionFocus = null;
    setSuggestedQuote(undefined);
  }, [branch.id]);
  const key = `lictory:branch-draft:${userId}:${organizationId}:${itemId}:${branch.id}`;
  const [initial] = useState(() => loadBranchDraft(key, head, commits));
  const [draft, setDraft] = useState<Draft>(initial.draft);
  const [legacy, setLegacy] = useState(initial.legacy);
  const [liveChanged, setLiveChanged] = useState(false);
  const [sealing, setSealing] = useState(false);
  const [sealError, setSealError] = useState("");
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const liveDraft = useSpecificationDraft(branch.id);
  const [opening, setOpening] = useState(false);
  const [committed, setCommitted] = useState<string | null>(null);
  const [tab, setTab] = useState<"document" | "changes" | "commits">(
    "document",
  );
  useEffect(() => {
    if (canEdit) localStorage.setItem(key, JSON.stringify(draft));
  }, [draft, key, canEdit]);
  const start = commits.find((c) => c.id === draft.baseCommitId) ?? head;
  const breakdownChanged = !sameProposedChildren(
    draft.proposedChildren,
    start.proposedChildren,
  );
  const changed = canEdit && (liveChanged || breakdownChanged);
  const resetBreakdown = () =>
    setDraft((d) => ({
      ...d,
      title: head.title,
      content: head.content,
      proposedChildren: head.proposedChildren,
      baseCommitId: head.id,
    }));
  // "Commit": seals the shared draft's stored cut, with this person's
  // breakdown edits when they made any.
  const commit = (
    controls: LiveControls,
    then?: (outcome: "saved" | "nothing") => Promise<void>,
    message = draft.message.trim(),
  ) => {
    if (!liveDraft || sealing) return;
    setSealing(true);
    setSealError("");
    void controls
      .seal((expectedSequence) => ({
        type: "commitSpecificationDraft",
        workItemId: itemId,
        draftId: liveDraft.id,
        epoch: liveDraft.epoch,
        expectedSequence,
        message,
        ...(breakdownChanged
          ? {
              proposedChildren: draft.proposedChildren,
              breakdownBaseCommitId: draft.baseCommitId,
            }
          : {}),
      }))
      .then(async (outcome) => {
        setDraft((d) => ({ ...d, message: "" }));
        if (outcome === "saved") setCommitted(message);
        setTab("document");
        await then?.(outcome);
      })
      .catch((e: unknown) =>
        setSealError(errorText(e, tr("The version could not be saved."))),
      )
      .finally(() => setSealing(false));
  };
  // Breakdown edits start from the head they were made on; an untouched
  // breakdown (or one the head now equals) follows the branch.
  if (
    head.id !== draft.baseCommitId &&
    (!breakdownChanged ||
      sameProposedChildren(head.proposedChildren, draft.proposedChildren))
  )
    setDraft((d) => ({
      ...d,
      title: head.title,
      content: head.content,
      proposedChildren: head.proposedChildren,
      baseCommitId: head.id,
    }));
  const history = ancestry(commits, head.id);
  const main = branches.find(isMain);
  const mainHead = commits.find((c) => c.id === main?.headId);
  const pr = activePrFor(prs, branch.id);
  const prTarget = branches.find((b) => b.id === pr?.targetId);
  const ahead = aheadOf(commits, head.id, (prTarget ?? main)?.headId).length;
  // Where this branch is in its lifecycle.
  const stage = pr ? (changed ? 1 : 3) : changed ? 1 : ahead > 0 ? 2 : 0;
  // A breakdown has three: propose the items, send them for review, and
  // the reviewed items are created.
  const breakdownStage = pr && !changed ? 2 : changed || ahead > 0 ? 1 : 0;
  const steps: Step[] = isBreakdown
    ? [
        tr("Propose items"),
        tr("Send for review"),
        tr("Reviewed, then created"),
      ].map((label, i) => ({
        label,
        state:
          i === breakdownStage
            ? "current"
            : i < breakdownStage
              ? "done"
              : "upcoming",
      }))
    : [
        tr("Edit"),
        tr("Save a version"),
        tr("Send for review"),
        tr("Review & apply"),
      ].map((label, i) => ({
        label,
        state:
          i === stage
            ? "current"
            : i < stage || (pr && i === 2)
              ? "done"
              : "upcoming",
      }));
  // Sends the proposed items for review in one step: saves the edits, if
  // any, and opens the review against main (the specification's reviewers
  // are asked). Later edits update the open review.
  const proposed = (draft.proposedChildren ?? [])
    .filter(isNewChild)
    .filter((child) => !workItems.some((w) => w.id === child.workItemId));
  const openReview = async () => {
    const main = branches.find(isMain);
    if (!main) throw new Error(tr("The specification is still loading."));
    const id = crypto.randomUUID();
    await mutateConfirmed({
      type: "createPullRequest",
      workItemId: itemId,
      pullRequestId: id,
      sourceId: branch.id,
      targetId: main.id,
      title: `Breakdown: ${item.title}`.slice(0, 120),
      // The items themselves are listed under it; the description says
      // what is asked, not the list again. Everyone reads it, so it is
      // written in English like the title.
      description: proposed.length
        ? `Proposes ${proposed.length} new ${proposed.length === 1 ? "item" : "items"} to deliver ${item.title}.`
        : "Changes to the delivery breakdown.",
      draft: false,
    });
    onNavigate({ kind: "pr", id });
  };
  const sendForReview = (controls: LiveControls) => {
    if (changed)
      return commit(
        controls,
        async () => {
          if (!pr) await openReview();
        },
        pr ? "Update the proposed breakdown" : "Propose breakdown",
      );
    if (!pr && ahead > 0)
      void openReview().catch((e: unknown) =>
        setSealError(errorText(e, tr("The review could not be opened."))),
      );
  };
  const openPrButton = (
    <Button
      variant={stage === 2 ? "primary" : "secondary"}
      disabled={!canEdit || pending || changed}
      title={changed ? tr("Save or discard your edits first.") : undefined}
      onClick={() => setOpening(true)}
    >
      <GitPullRequestCreate className="size-3.5" />
      {tr("Send for review")}
    </Button>
  );
  const viewPrButton = pr && (
    <Button
      variant={stage === 3 ? "primary" : "secondary"}
      onClick={() => onNavigate({ kind: "pr", id: pr.id })}
    >
      <PrStatusIcon
        status={pr.status}
        className={stage === 3 ? "text-current" : undefined}
      />
      {tr("View review")}
    </Button>
  );
  const applyTarget = prTarget ?? main;
  const targetName = lineName(applyTarget);
  const intoSpecification = isMain(applyTarget);
  const breakdownGuidance = !canEdit ? (
    <NextStep title={tr("You're viewing someone else's breakdown proposal.")}>
      {tr("Ask {name} to invite you to edit it.", {
        name: memberName(branch.authorId),
      })}
    </NextStep>
  ) : pr && !changed ? (
    <NextStep
      title={
        pr.status === "draft"
          ? tr("The breakdown is a draft.")
          : tr("The breakdown is waiting for review.")
      }
      action={viewPrButton}
    >
      {tr("Changes here update the review and ask reviewers again.")}
    </NextStep>
  ) : (
    <NextStep
      title={tr("Propose the items that deliver this specification.")}
    />
  );
  const guidance = isBreakdown ? (
    breakdownGuidance
  ) : !canEdit ? (
    <NextStep title={tr("You're viewing someone else's proposed change.")}>
      {tr("Ask {name} to invite you to edit it.", {
        name: memberName(branch.authorId),
      })}
    </NextStep>
  ) : committed && !changed ? (
    <NextStep
      tone="success"
      title={tr("Saved version “{message}”.", { message: committed })}
      action={pr ? viewPrButton : openPrButton}
    >
      {pr
        ? tr(
            "Review “{title}” now includes this version. Reviewers will be asked to approve again.",
            { title: pr.title },
          )
        : intoSpecification
          ? tr("Nothing changed in the specification yet.")
          : tr("Nothing changed in {branch} yet.", { branch: targetName })}
    </NextStep>
  ) : stage === 0 ? (
    <NextStep title={tr("Edit the specification below.")} />
  ) : stage === 1 ? (
    <NextStep tone="warning" title={tr("Your edits are not in a version yet.")}>
      {pr
        ? tr(
            "Save a version to update review “{title}”. Reviewers will be asked to approve again.",
            { title: pr.title },
          )
        : tr("Only saved versions can be sent for review.")}
    </NextStep>
  ) : stage === 2 ? (
    <NextStep
      title={tr(
        intoSpecification
          ? {
              one: "{count} saved version isn't in the specification yet.",
              other: "{count} saved versions aren't in the specification yet.",
            }
          : {
              one: "{count} saved version isn't in {branch} yet.",
              other: "{count} saved versions aren't in {branch} yet.",
            },
        { count: ahead, branch: targetName },
      )}
      action={openPrButton}
    />
  ) : (
    pr && (
      <NextStep
        title={
          pr.status === "draft"
            ? tr("Review “{title}” is a draft.", { title: pr.title })
            : tr("Review “{title}” is open.", { title: pr.title })
        }
        action={viewPrButton}
      >
        {pr.status === "draft"
          ? tr("New versions are added to it automatically.")
          : tr(
              "New versions are added to it and ask reviewers to approve again.",
            )}
      </NextStep>
    )
  );
  return (
    <>
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1 space-y-2">
          {isBreakdown ? (
            <>
              <ItemScreenTitle className="flex items-center gap-2 text-lg">
                <ListTree aria-hidden className="size-5 shrink-0" />
                <span className="truncate">
                  {tr("Breakdown of {item}", { item: item.title })}
                </span>
              </ItemScreenTitle>
              <p className="text-xs text-muted-foreground">
                {[
                  tr("Proposed by {name}", {
                    name: memberName(branch.authorId),
                  }),
                  tr("saved {time}", { time: relativeTime(head.createdAt) }),
                ].join(" · ")}
              </p>
            </>
          ) : (
            <>
              <ItemScreenTitle className="flex items-center gap-2 font-mono text-lg">
                <GitBranch aria-hidden className="size-5 shrink-0" />
                <span className="truncate">{branch.name}</span>
              </ItemScreenTitle>
              <p className="text-xs text-muted-foreground">
                {[
                  tr("{name}'s proposed change", {
                    name: memberName(branch.authorId),
                  }),
                  ahead
                    ? tr(
                        intoSpecification
                          ? {
                              one: "{count} version not in the specification yet",
                              other:
                                "{count} versions not in the specification yet",
                            }
                          : {
                              one: "{count} version not in {branch} yet",
                              other: "{count} versions not in {branch} yet",
                            },
                        { count: ahead, branch: targetName },
                      )
                    : intoSpecification
                      ? tr("matches the specification")
                      : tr("matches {branch}", { branch: targetName }),
                  tr("last saved {time}", {
                    time: relativeTime(head.createdAt),
                  }),
                ].join(" · ")}
              </p>
            </>
          )}
          <FlowSteps steps={steps} />
        </div>
        <div className="flex items-center gap-1.5">
          {pr ? viewPrButton : !isBreakdown && stage !== 2 && openPrButton}
          {canDelete && (
            <DeletePrompt
              title={tr("Delete change {name}", { name: branch.name })}
              detail={
                pr
                  ? tr("It is in review; apply or delete the review first.")
                  : changed
                    ? tr("Edits not in a version yet will be lost.")
                    : undefined
              }
              onDelete={() =>
                run(
                  {
                    type: "deleteBranch",
                    workItemId: itemId,
                    branchId: branch.id,
                  },
                  () => {
                    localStorage.removeItem(key);
                    onNavigate({ kind: "branches" });
                  },
                )
              }
              trigger={
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-8"
                  aria-label={tr("Delete change")}
                  title={tr("Delete change")}
                >
                  <Trash2 className="size-3.5" />
                </Button>
              }
            />
          )}
        </div>
      </div>
      <ErrorMessage message={error || sealError} />
      {opening ? (
        <CreatePR
          source={branch}
          onCancel={() => setOpening(false)}
          onCreated={(id) => onNavigate({ kind: "pr", id })}
        />
      ) : (
        <>
          {guidance}
          <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_240px]">
            <Tabs
              className="min-w-0 space-y-4"
              label={tr("Change views")}
              value={tab}
              onChange={setTab}
              tabs={[
                { id: "document", label: tr("Document") },
                { id: "changes", label: tr("New edits"), dot: changed },
                { id: "commits", label: tr("Versions"), count: history.length },
              ]}
            >
              {canEdit ? (
                // One panel serves both views of the editor and stays
                // mounted on every tab, so switching tabs keeps the live
                // session (and the carets) open.
                <TabPanel
                  keepMounted
                  value={tab === "changes" ? "changes" : "document"}
                  className="space-y-4"
                >
                  <SpecificationDraftEditor
                    branchId={branch.id}
                    line={{
                      headTitle: head.title,
                      headMarkdown: head.content,
                      isMain: false,
                      branchName: branch.name,
                    }}
                    label={tr("Proposed specification")}
                    titleLabel={tr("Proposed work item title")}
                    legacyText={legacy}
                    onLegacyKept={() => setLegacy(null)}
                    fileContext={{ organizationId, workItemId: itemId }}
                    minHeight="25rem"
                    view={tab === "changes" ? "changes" : "document"}
                    selectText={suggestedQuote}
                    onTextSelected={quoteSelected}
                    onClose={() => onNavigate({ kind: "branches" })}
                    footer={(controls) => (
                      <>
                        <Uncommitted
                          value={controls.uncommitted}
                          onChange={setLiveChanged}
                        />
                        <div
                          ref={breakdownRef}
                          hidden={tab !== "document"}
                          className="scroll-mt-24"
                        >
                          <BreakdownProposal
                            proposals={draft.proposedChildren ?? []}
                            accepted={mainHead?.proposedChildren}
                            onChange={(proposedChildren) => {
                              setCommitted(null);
                              setDraft((d) => ({ ...d, proposedChildren }));
                            }}
                          />
                        </div>
                        {tab === "changes" && breakdownChanged && (
                          <p className="text-sm text-muted-foreground">
                            {tr("The proposed breakdown changed too.")}
                          </p>
                        )}
                        {confirmDiscard && (
                          <div
                            role="alert"
                            className="flex flex-wrap items-center gap-2 rounded-md border border-warning/40 bg-warning/5 p-3 text-sm"
                          >
                            <p className="min-w-0 flex-1 basis-60">
                              {tr(
                                "Discard the edits not in a version yet, for everyone editing this change? Saved versions are kept.",
                              )}
                            </p>
                            <Button
                              variant="secondary"
                              size="sm"
                              disabled={sealing}
                              onClick={() => {
                                setConfirmDiscard(false);
                                resetBreakdown();
                                if (controls.uncommitted)
                                  void controls
                                    .discard()
                                    .catch((e: unknown) =>
                                      setSealError(
                                        errorText(
                                          e,
                                          tr(
                                            "The changes could not be discarded.",
                                          ),
                                        ),
                                      ),
                                    );
                              }}
                            >
                              {tr("Discard changes")}
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => setConfirmDiscard(false)}
                            >
                              {tr("Keep them")}
                            </Button>
                          </div>
                        )}
                        {isBreakdown ? (
                          <SendBreakdown
                            changed={changed}
                            inReview={Boolean(pr)}
                            items={proposed.length}
                            disabled={
                              pending ||
                              sealing ||
                              !controls.editable ||
                              (pr ? !changed : !changed && ahead === 0)
                            }
                            onDiscard={() => setConfirmDiscard(true)}
                            onSend={() => sendForReview(controls)}
                          />
                        ) : (
                          <CommitBox
                            branchName={branch.name}
                            changed={changed}
                            message={draft.message}
                            onMessage={(message) =>
                              setDraft((d) => ({ ...d, message }))
                            }
                            conflicted={false}
                            disabled={
                              pending ||
                              sealing ||
                              !changed ||
                              !controls.editable
                            }
                            onDiscard={() => setConfirmDiscard(true)}
                            onCommit={() => commit(controls)}
                            updatesPr={pr?.title}
                          />
                        )}
                      </>
                    )}
                  />
                </TabPanel>
              ) : (
                <>
                  <TabPanel value="document" className="space-y-4">
                    <h2 className="text-xl font-semibold">{head.title}</h2>
                    <Markdown source={head.content} />
                    <BreakdownProposal
                      proposals={head.proposedChildren}
                      accepted={mainHead?.proposedChildren}
                    />
                  </TabPanel>
                  <TabPanel value="changes">
                    <p className="rounded-lg border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">
                      {tr("No new edits.")}
                    </p>
                  </TabPanel>
                </>
              )}
              <TabPanel value="commits">
                <CommitHistory commits={history} memberName={memberName} />
              </TabPanel>
            </Tabs>
            <aside className="space-y-5 text-sm">
              <section className="space-y-2">
                <SectionLabel>{tr("Latest version")}</SectionLabel>
                <p className="flex gap-2 font-medium">
                  <GitCommitHorizontal className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                  <span className="min-w-0 wrap-break-word">
                    {revisionSummary(head.message)}
                  </span>
                </p>
                <p className="text-xs text-muted-foreground">
                  {memberName(head.authorId)} · {relativeTime(head.createdAt)}
                </p>
              </section>
              <section className="space-y-2">
                <SectionLabel>
                  <span className="inline-flex items-center gap-1.5">
                    <Users className="size-3" /> {tr("Collaborators")}
                  </span>
                </SectionLabel>
                <ul className="space-y-1.5">
                  {branch.collaboratorIds.map((id) => (
                    <li key={id} className="flex items-center gap-2">
                      <Actor userId={id} label="none" size={20} />
                      <span className="min-w-0 flex-1 truncate">
                        {memberName(id)}
                      </span>
                      {id === branch.authorId ? (
                        <Badge>{tr("Author")}</Badge>
                      ) : (
                        branch.authorId === userId && (
                          <Button
                            variant="ghost"
                            size="sm"
                            disabled={pending}
                            aria-label={tr("Remove {name}", {
                              name: memberName(id),
                            })}
                            onClick={() =>
                              void run({
                                type: "setBranchCollaborator",
                                workItemId: itemId,
                                branchId: branch.id,
                                userId: id,
                                assigned: false,
                              })
                            }
                          >
                            {tr("Remove")}
                          </Button>
                        )
                      )}
                    </li>
                  ))}
                </ul>
                {branch.authorId === userId && (
                  <DropdownSelect
                    placeholder={tr("Invite collaborator…")}
                    aria-label={tr("Invite collaborator")}
                    className="w-full"
                    value=""
                    disabled={pending}
                    onValueChange={(value) =>
                      void run({
                        type: "setBranchCollaborator",
                        workItemId: itemId,
                        branchId: branch.id,
                        userId: value,
                        assigned: true,
                      })
                    }
                  >
                    {people
                      .filter((m) => !branch.collaboratorIds.includes(m.id))
                      .map((m) => (
                        <DropdownSelectOption key={m.id} value={m.id}>
                          {m.name}
                        </DropdownSelectOption>
                      ))}
                  </DropdownSelect>
                )}
              </section>
              <section className="space-y-2">
                <SectionLabel>{tr("Bring in newer text")}</SectionLabel>
                <SyncBranch
                  source={branch}
                  targets={branches.filter((b) => b.id !== branch.id)}
                  disabled={!canEdit || pending || changed}
                />
              </section>
            </aside>
          </div>
        </>
      )}
    </>
  );
}

// The breakdown's one action: send the proposed items for review (or
// update the review already open), without commit messages.
function SendBreakdown({
  changed,
  inReview,
  items,
  disabled,
  onDiscard,
  onSend,
}: {
  changed: boolean;
  inReview: boolean;
  items: number;
  disabled: boolean;
  onDiscard: () => void;
  onSend: () => void;
}) {
  return (
    <form
      aria-label={tr("Send breakdown for review")}
      className={cn(
        "sticky bottom-3 z-10 flex flex-wrap items-center gap-2 rounded-lg border bg-card p-3 shadow-(--shadow-panel) max-sm:static max-sm:shadow-none",
        !changed && "shadow-none",
      )}
      onSubmit={(e) => {
        e.preventDefault();
        if (!disabled) onSend();
      }}
    >
      <p className="min-w-0 flex-1 basis-60 text-xs text-muted-foreground">
        {inReview
          ? changed
            ? tr("Your changes are not in the review yet.")
            : tr("The review has every change.")
          : tr(
              { one: "{count} proposed item", other: "{count} proposed items" },
              { count: items },
            )}
      </p>
      <Button variant="ghost" size="sm" disabled={!changed} onClick={onDiscard}>
        {tr("Discard changes")}
      </Button>
      <Button type="submit" size="sm" disabled={disabled}>
        <Send aria-hidden className="size-3.5" />
        {inReview ? tr("Update the review") : tr("Send for review")}
      </Button>
    </form>
  );
}

function CommitBox({
  branchName,
  changed,
  message,
  onMessage,
  conflicted,
  disabled,
  onDiscard,
  onCommit,
  updatesPr,
}: {
  branchName: string;
  changed: boolean;
  message: string;
  onMessage: (message: string) => void;
  conflicted: boolean;
  disabled: boolean;
  onDiscard: () => void;
  onCommit: () => void;
  updatesPr: string | undefined;
}) {
  const ready = !disabled && message.trim().length > 0;
  return (
    <form
      aria-label={tr("Save a version")}
      className={cn(
        // Sticky where there is room beside the fields; on phones the bar
        // would cover the field being edited, so it ends the form instead.
        "sticky bottom-3 z-10 space-y-2 rounded-lg border bg-card p-3 shadow-(--shadow-panel) max-sm:static max-sm:shadow-none",
        !changed && "shadow-none",
      )}
      onSubmit={(e) => {
        e.preventDefault();
        if (ready) onCommit();
      }}
    >
      <div className="flex items-center gap-2 text-xs">
        <GitCommitHorizontal className="size-4 text-muted-foreground" />
        <span className="font-medium">
          {rich("Save a version of {branch}", {
            branch: <span className="font-mono">{branchName}</span>,
          })}
        </span>
        <span className="ml-auto text-muted-foreground">
          {changed ? (
            <span className="inline-flex items-center gap-1.5">
              <span className="size-1.5 rounded-full bg-warning" />
              {tr("Not in a version yet")}
            </span>
          ) : (
            tr("Nothing new to save")
          )}
        </span>
      </div>
      <Input
        aria-label={tr("What changed?")}
        className={`${field} h-8`}
        value={message}
        onValueChange={(value) => onMessage(value)}
        placeholder={tr("Summarize what changed and why")}
        maxLength={500}
      />
      <div className="flex flex-wrap items-center gap-2">
        <p className="min-w-0 flex-1 text-xs text-muted-foreground">
          {updatesPr && tr("Updates review “{title}”.", { title: updatesPr })}
        </p>
        <Button
          variant="ghost"
          size="sm"
          disabled={!changed}
          onClick={onDiscard}
        >
          {tr("Discard changes")}
        </Button>
        <Button type="submit" size="sm" disabled={!ready}>
          <GitCommitHorizontal className="size-3.5" />
          {conflicted ? tr("Resolve & save") : tr("Save version")}
        </Button>
      </div>
    </form>
  );
}
