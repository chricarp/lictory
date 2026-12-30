import { useState, type ReactElement } from "react";
import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@ui-sdk/react/alert-dialog";
import { GitMerge } from "lucide-react";
import { cn } from "@lictory/core/lib/utils";
import { byType, relativeTime } from "@lictory/core/lib/work-items";
import type { Command, EntityOf } from "@lictory/core/contracts/protocol";
import { pullRequestIsActive } from "@lictory/core/contracts/state-machines";
import { buttonClass } from "@lictory/ui/button";
import { dialogBackdropClass, dialogPanelClass } from "@lictory/ui/dialog";
import { popupContainer } from "@lictory/ui/popup";
import { useItem } from "@lictory/platform/components/items/item-context";
import { errorText, tr } from "@lictory/core/i18n/text";
import { revisionSummary } from "@lictory/platform/lib/revision-summary";

export type Branch = EntityOf<"specBranch">;
export type Commit = EntityOf<"specCommit">;
type PullRequest = EntityOf<"pullRequest">;
export type BranchScreen =
  | { kind: "branches" }
  | { kind: "branch"; id: string }
  | { kind: "pr"; id: string };
export const field =
  "w-full rounded-md border border-input bg-card px-3 text-[13px] outline-none focus-ring touch:text-base";

export function useBranchData() {
  const ctx = useItem();
  return {
    ...ctx,
    branches: byType(ctx.entities, "specBranch"),
    commits: byType(ctx.entities, "specCommit"),
    prs: byType(ctx.entities, "pullRequest"),
    prReviews: byType(ctx.entities, "prReview"),
  };
}

export function useAction() {
  const { mutateConfirmed: mutate } = useItem();
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const run = async (c: Command, done?: () => void) => {
    setPending(true);
    setError("");
    try {
      await mutate(c);
      done?.();
    } catch (e) {
      setError(errorText(e, tr("The change could not be saved.")));
    } finally {
      setPending(false);
    }
  };
  return { run, pending, error };
}

export function ErrorMessage({ message }: { message: string }) {
  return message ? (
    <p
      role="alert"
      className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive-ink"
    >
      {message}
    </p>
  ) : null;
}

export const isMain = (b: Branch | undefined) => b?.name === "main";
// Specification people read a line of work in requirements words, not Git
// ones: main is the specification itself, any other branch a proposed
// change (by its name), a commit a saved version, a pull request a review,
// and a merge applies it (the lictory-product skill). Agent
// tools keep the Git names.
export const lineName = (b: Branch | undefined) =>
  !b ? tr("a deleted change") : isMain(b) ? tr("the specification") : b.name;
export const lineLabel = (b: Branch | undefined) =>
  !b ? tr("Deleted change") : isMain(b) ? tr("Current specification") : b.name;
// The pull request currently carrying a branch's work, if any.
export const activePrFor = (prs: PullRequest[], branchId: string) =>
  prs
    .filter((p) => p.sourceId === branchId && pullRequestIsActive(p))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];

export function ancestry(commits: Commit[], head: string) {
  const map = new Map(commits.map((c) => [c.id, c])),
    seen = new Set<string>(),
    queue = [head];
  for (const id of queue) {
    if (seen.has(id)) continue;
    seen.add(id);
    queue.push(...(map.get(id)?.parentIds ?? []));
  }
  return commits
    .filter((c) => seen.has(c.id))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

// Commits reachable from `head` that `target` does not contain yet.
export function aheadOf(
  commits: Commit[],
  head: string,
  target: string | undefined,
) {
  const own = ancestry(commits, head);
  if (!target) return own;
  const theirs = new Set(ancestry(commits, target).map((c) => c.id));
  return own.filter((c) => !theirs.has(c.id));
}

export const isBreakdownBranch = (branch: { name: string } | undefined) =>
  Boolean(branch && /^breakdown(-\d+)?$/.test(branch.name));

export function CommitHistory({
  commits,
  memberName,
}: {
  commits: Commit[];
  memberName: (id: string) => string;
}) {
  if (!commits.length)
    return (
      <p className="rounded-lg border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">
        {tr("No versions.")}
      </p>
    );
  return (
    <ol className="relative space-y-0 border-l pl-5">
      {commits.map((c) => (
        <li key={c.id} className="relative py-2.5">
          <span
            aria-hidden
            className="absolute top-3.5 -left-6.25 grid size-3 place-items-center rounded-full border bg-background"
          >
            {c.parentIds.length > 1 && (
              <GitMerge className="size-2 text-muted-foreground" />
            )}
          </span>
          <p className="text-sm font-medium">{revisionSummary(c.message)}</p>
          <p className="text-xs text-muted-foreground">
            {memberName(c.authorId)} · {relativeTime(c.createdAt)}
            {c.parentIds.length > 1 && ` · ${tr("Brought in newer text")}`}
          </p>
        </li>
      ))}
    </ol>
  );
}

// Asks before deleting. Confirming keeps the question open until the server
// has answered; a refusal is reported by the screen behind it.
export function DeletePrompt({
  title,
  detail,
  withdraw,
  onDelete,
  trigger,
}: {
  // The question, without its question mark.
  title: string;
  detail?: string;
  // For a review: the change itself stays.
  withdraw?: boolean;
  onDelete: () => Promise<void>;
  // The button that asks.
  trigger: ReactElement<Record<string, unknown>>;
}) {
  return (
    <AlertDialog container={popupContainer()}>
      <AlertDialogTrigger render={trigger} />
      <AlertDialogBackdrop className={dialogBackdropClass} />
      <AlertDialogContent
        className={cn(dialogPanelClass, "max-w-md gap-0 p-5")}
      >
        <AlertDialogTitle className="m-0 text-sm font-semibold">
          {title}
          <span aria-hidden>?</span>
        </AlertDialogTitle>
        <AlertDialogDescription className="mt-1 mb-0 text-[13px] leading-5 text-muted-foreground">
          {withdraw
            ? tr(
                "Reviewers are no longer asked and its open discussions are resolved.",
              )
            : tr("Saved versions and activity stay in history.")}
          {detail && ` ${detail}`}
        </AlertDialogDescription>
        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <AlertDialogClose className={buttonClass({ variant: "ghost" })}>
            {tr("Cancel")}
          </AlertDialogClose>
          <AlertDialogClose
            value="confirm"
            action={onDelete}
            className={buttonClass({ variant: "danger" })}
          >
            {withdraw ? tr("Withdraw") : tr("Delete")}
          </AlertDialogClose>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  );
}
