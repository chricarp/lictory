import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Command } from "@lictory/core/contracts/protocol";
import {
  useCanWrite,
  useWorkspace,
} from "@lictory/platform/components/workspace/provider";
import { Popover } from "@lictory/ui/popover";
import { Button } from "@lictory/ui/button";
import { PeoplePicker } from "@lictory/platform/components/ui/people-picker";
import {
  describeDiscussions,
  discussionTotal,
  type DiscussionCounts,
} from "@lictory/core/spaces/discussion-lifecycle";
import { errorText, tr, trc } from "@lictory/core/i18n/text";

export const field =
  "w-full rounded-lg border border-muted-foreground bg-card px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring";

export function useHistoryAction() {
  const { mutateConfirmed } = useWorkspace();
  const online = useCanWrite();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const run = async (command: Command, done?: () => void) => {
    if (pending || !online) return;
    setPending(true);
    setError("");
    try {
      await mutateConfirmed(command);
      done?.();
    } catch (e) {
      setError(errorText(e, tr("The change failed. Try again.")));
    } finally {
      setPending(false);
    }
  };
  return { run, pending: pending || !online, error };
}
export function ActionError({ error }: { error: string }) {
  return error ? (
    <p role="alert" className="my-3 text-sm text-destructive">
      {error}
    </p>
  ) : null;
}
export function ChoosePerson({
  label,
  onSelect,
  variant = "secondary",
}: {
  label: string;
  onSelect: (id: string) => void;
  variant?: "secondary" | "ghost";
}) {
  return (
    <Popover
      width={280}
      trigger={(props) => (
        <Button {...props} size="sm" variant={variant}>
          {label}
        </Button>
      )}
    >
      <PeoplePicker
        title={label}
        onSelect={onSelect}
        memberValue={(m) => m.id}
      />
    </Popover>
  );
}
// What deleting a branch or merging a pull request deletes besides itself:
// the discussions of the line that ends, open or resolved, blocking or not
// (docs/internals/spaces.md#when-a-line-ends). `counts` come from the
// server's projection; without them the warning stays general. `merging` is
// the source branch of a pull request being merged; without it the line is
// a branch being deleted.
export function DiscussionRemovalWarning({
  merging: branch,
  counts,
}: {
  merging?: string;
  counts: DiscussionCounts | undefined;
}) {
  if (counts && !discussionTotal(counts))
    return (
      <p>
        {branch
          ? tr(
              "There are no discussions on {branch} and this pull request to delete.",
              { branch },
            )
          : tr("There are no discussions on this branch to delete.")}
      </p>
    );
  const discussions = counts && describeDiscussions(counts);
  return (
    <p role="note" className="font-medium text-destructive">
      {branch
        ? discussions
          ? tr(
              "This permanently deletes {discussions} on {branch} and this pull request, with all their replies. This cannot be undone.",
              { discussions, branch },
            )
          : tr(
              "This permanently deletes every discussion on {branch} and this pull request, with all their replies. This cannot be undone.",
              { branch },
            )
        : discussions
          ? tr(
              "This permanently deletes {discussions} on this branch, with all their replies. This cannot be undone.",
              { discussions },
            )
          : tr(
              "This permanently deletes every discussion on this branch, with all their replies. This cannot be undone.",
            )}
    </p>
  );
}

export function pullRequestStatusText(
  status: "draft" | "open" | "merged" | "closed",
) {
  return status === "draft"
    ? tr("Draft")
    : status === "open"
      ? trc("feminine", "Open")
      : status === "merged"
        ? tr("Merged")
        : trc("feminine", "Closed");
}

// An inline confirmation. It takes focus when it opens, so keyboard and
// screen reader users land on its warning.
export function Confirmation({
  label,
  className,
  children,
}: {
  label: string;
  className?: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => ref.current?.focus(), []);
  return (
    <div
      ref={ref}
      role="group"
      aria-label={label}
      tabIndex={-1}
      className={`outline-none ${className ?? ""}`}
    >
      {children}
    </div>
  );
}

// People confirm the counts they read: captured when the confirmation
// opened. When the server's counts change meanwhile, confirming waits until
// they look again.
export const sameCounts = (a: unknown, b: unknown) =>
  JSON.stringify(a) === JSON.stringify(b);
export function CountsChanged() {
  return (
    <p role="alert" className="font-medium">
      {tr(
        "The discussions changed while this was open. Cancel and open it again.",
      )}
    </p>
  );
}
