import { useMemo, useState } from "react";
import {
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
} from "@ui-sdk/react/collapsible";
import { Input } from "@ui-sdk/react/input";
import { Textarea } from "@ui-sdk/react/textarea";
import {
  ArrowLeft,
  ChevronRight,
  GitMerge,
  GitPullRequestCreate,
} from "lucide-react";
import {
  pendingEntries,
  sameProposedChildren,
} from "@lictory/core/contracts/decomposition";
import { mergeBase, mergeSnapshot } from "@lictory/core/contracts/merge";
import { Button } from "@lictory/ui/button";
import {
  DropdownSelect,
  DropdownSelectOption,
} from "@lictory/ui/dropdown-select";
import { SectionLabel } from "@lictory/ui/primitives";
import { BreakdownProposal } from "@lictory/platform/components/review/breakdown-proposal";
import {
  BranchChip,
  NextStep,
  plural,
} from "@lictory/platform/components/review/flow-ui";
import { SpecDiff } from "@lictory/platform/components/review/spec-diff";
import {
  CommitHistory,
  ErrorMessage,
  aheadOf,
  field,
  isMain,
  lineLabel,
  lineName,
  useAction,
  useBranchData,
  type Branch,
} from "@lictory/platform/components/review/branch/shared";

// ─── Send for review (a pull request): a compare view, not an inline form ──
export function CreatePR({
  source,
  onCreated,
  onCancel,
}: {
  source: Branch;
  onCreated: (id: string) => void;
  onCancel: () => void;
}) {
  const { branches, commits, item, memberName } = useBranchData();
  const { run, pending, error } = useAction();
  const [target, setTarget] = useState(branches.find(isMain)?.id ?? "");
  const targetBranch = branches.find((b) => b.id === target);
  const included = aheadOf(commits, source.headId, targetBranch?.headId);
  const [title, setTitle] = useState(
    included.length === 1 ? included[0]!.message.slice(0, 120) : "",
  );
  const [description, setDescription] = useState(
    included.length > 1
      ? included
          .slice()
          .reverse()
          .map((c) => `- ${c.message}`)
          .join("\n")
      : "",
  );
  const ours = commits.find((c) => c.id === source.headId);
  const theirs = commits.find((c) => c.id === targetBranch?.headId);
  const preview = useMemo(() => {
    if (!ours || !theirs) return undefined;
    const common = mergeBase(commits, ours.id, theirs.id);
    return common ? mergeSnapshot(common, ours, theirs) : undefined;
  }, [commits, ours, theirs]);
  const noChanges =
    preview &&
    !preview.conflicted &&
    preview.title === theirs?.title &&
    preview.content === theirs?.content &&
    sameProposedChildren(preview.proposedChildren, theirs?.proposedChildren);
  const submit = (draft: boolean) => {
    const id = crypto.randomUUID();
    void run(
      {
        type: "createPullRequest",
        workItemId: item.id,
        pullRequestId: id,
        sourceId: source.id,
        targetId: target,
        title,
        description,
        draft,
      },
      () => onCreated(id),
    );
  };
  const disabled =
    pending || !title.trim() || !description.trim() || Boolean(noChanges);
  return (
    <section aria-labelledby="open-pr-heading" className="space-y-4">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <h2 id="open-pr-heading" className="text-lg font-semibold">
            Send for review
          </h2>
        </div>
        <Button variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted/20 px-3 py-2 text-[13px]">
        <GitMerge className="size-4 text-muted-foreground" />
        <span className="text-muted-foreground">Apply to</span>
        <DropdownSelect
          aria-label="Apply to"
          className="w-48"
          value={target}
          onValueChange={(value) => setTarget(value)}
        >
          {branches
            .filter((b) => b.id !== source.id)
            .map((b) => (
              <DropdownSelectOption key={b.id} value={b.id}>
                {lineLabel(b)}
              </DropdownSelectOption>
            ))}
        </DropdownSelect>
        <ArrowLeft className="size-3.5 text-muted-foreground" />
        <span className="text-muted-foreground">from</span>
        <BranchChip name={source.name} />
        <span className="ml-auto text-xs">
          {noChanges ? (
            <span className="text-muted-foreground">Nothing to compare</span>
          ) : preview?.conflicted ? (
            <span className="text-warning">
              Conflicts with newer text — resolve them after sending
            </span>
          ) : (
            <span className="text-success">Applies cleanly</span>
          )}
        </span>
      </div>
      {noChanges ? (
        <NextStep
          title={`${source.name} has no changes compared to ${lineName(targetBranch)}.`}
        >
          Save a version of this change, or choose a different target.
        </NextStep>
      ) : (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_260px]">
          <div className="space-y-3">
            <ErrorMessage message={error} />
            <label className="block space-y-1 text-xs font-medium">
              Title
              <Input
                aria-label="Review title"
                className={`${field} h-9 text-sm`}
                value={title}
                onValueChange={(value) => setTitle(value)}
                placeholder="What does this change do?"
                maxLength={120}
                autoFocus
              />
            </label>
            <label className="block space-y-1 text-xs font-medium">
              Description{" "}
              <span className="font-normal text-muted-foreground">
                (required)
              </span>
              <Textarea
                aria-label="Review description"
                required
                className={`${field} py-2`}
                rows={5}
                value={description}
                onValueChange={(value) => setDescription(value)}
                maxLength={10000}
                placeholder="Why is this change needed? What should reviewers focus on?"
              />
            </label>
            <div className="flex flex-wrap items-center justify-end gap-2">
              <p className="mr-auto text-xs text-muted-foreground">
                Drafts can&apos;t be approved until marked ready.
              </p>
              <Button
                variant="secondary"
                disabled={disabled}
                onClick={() => submit(true)}
              >
                Save as draft
              </Button>
              <Button disabled={disabled} onClick={() => submit(false)}>
                <GitPullRequestCreate className="size-3.5" />
                Send for review
              </Button>
            </div>
            {preview && theirs && (
              <Collapsible className="rounded-lg border">
                <CollapsibleTrigger className="group/preview flex w-full cursor-pointer items-center gap-1.5 rounded-lg px-3 py-2 text-left text-[13px] font-medium">
                  <ChevronRight
                    aria-hidden
                    className="size-3.5 text-muted-foreground transition-transform group-data-open/preview:rotate-90"
                  />
                  Preview the change
                </CollapsibleTrigger>
                <CollapsiblePanel className="space-y-2 border-t p-3">
                  {preview.title !== theirs.title && (
                    <p className="text-sm">
                      Title: {theirs.title} → {preview.title}
                    </p>
                  )}
                  <SpecDiff
                    before={theirs.content}
                    after={preview.content}
                    beforeLabel={lineLabel(targetBranch)}
                    afterLabel="This change"
                  />
                  <BreakdownProposal
                    includeApplied
                    proposals={pendingEntries(
                      preview.proposedChildren,
                      theirs.proposedChildren,
                    )}
                  />
                </CollapsiblePanel>
              </Collapsible>
            )}
          </div>
          <aside className="space-y-2">
            <SectionLabel>
              {plural(included.length, "version")} included
            </SectionLabel>
            <CommitHistory commits={included} memberName={memberName} />
          </aside>
        </div>
      )}
    </section>
  );
}
