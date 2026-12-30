import { useId, type ReactNode } from "react";
import { Clock, GitMerge } from "lucide-react";
import { cn } from "@lictory/core/lib/utils";
import {
  CheckIcon,
  type CheckState,
} from "@lictory/platform/components/review/flow-ui";
import { tr } from "@lictory/core/i18n/text";

// Whether a pull request can merge, and the merge itself, the same for code
// and specification pull requests: a heading that says ready, waiting (only
// pending requirements) or blocked,
// one row per requirement (each unmet one says why, in words), then what
// merging will do, or why this person cannot merge, beside the merge
// button. Nothing is mergeable from a summary alone: the requirements are
// always listed.

export type MergeRequirement = {
  key: string;
  // success: met; failure: blocks the merge; pending / running: not yet
  // known; neutral / skipped: informative only.
  state: CheckState;
  // What it requires, or why it is not met ("Checks are failing.").
  text: ReactNode;
  // One quieter line: which checks, who approved.
  detail?: ReactNode;
  // A small control for this requirement ("Ready for review", "Resolve").
  action?: ReactNode;
};

const unmet = (r: MergeRequirement) =>
  r.state === "failure" || r.state === "pending" || r.state === "running";

export function MergeBox({
  verb = "merge",
  requirements,
  blocked,
  readySummary,
  ready,
  note,
  noteId,
  action,
  before,
  children,
  headingLevel = 2,
  className,
}: {
  // The branch it merges into.
  target: string;
  // The act in the subject's words: code and pages merge into a branch; a
  // specification's proposed change applies to the specification; a
  // breakdown creates its items.
  verb?: "merge" | "apply" | "create";
  requirements: readonly MergeRequirement[];
  // Override when something outside the rows blocks the merge (a draft).
  // Defaults to any requirement failing, pending or running.
  blocked?: boolean;
  // Said under "Ready to merge".
  readySummary?: ReactNode;
  // Nothing blocks it, but nothing proves it either ("Ready to merge without
  // checks"): said instead of "Ready to merge", and never green.
  ready?: string;
  // Beside the merge button: what merging does, or why this person cannot
  // merge ("Merging here needs …"). Always say one of them.
  note?: ReactNode;
  // The note's id, so a disabled merge button can be described by it.
  noteId?: string;
  // The merge button, with its method or confirmation.
  action?: ReactNode;
  // A row above the requirements (a summary of running checks).
  before?: ReactNode;
  // Between the requirements and the footer (a conflict resolver, a
  // confirmation).
  children?: ReactNode;
  headingLevel?: 2 | 3;
  className?: string;
}) {
  const id = useId();
  const missing = requirements.filter(unmet).length;
  const isBlocked = blocked ?? missing > 0;
  // Blocked only by what has not reported yet (checks running, a review
  // asked for): a normal wait, said as one, not as a problem.
  const waiting =
    isBlocked &&
    missing > 0 &&
    !requirements.some((r) => r.state === "failure");
  const unproven = !isBlocked && ready !== undefined;
  const Heading = headingLevel === 2 ? "h2" : "h3";
  const words =
    verb === "apply"
      ? {
          blocked: tr("Applying is blocked"),
          waiting: tr("Waiting to apply"),
          ready: tr("Ready to apply"),
        }
      : verb === "create"
        ? {
            blocked: tr("Creating the items is blocked"),
            waiting: tr("Waiting to create the items"),
            ready: tr("Ready to create the items"),
          }
        : {
            blocked: tr("Merging is blocked"),
            waiting: tr("Waiting to merge"),
            ready: tr("Ready to merge"),
          };
  return (
    <section
      aria-labelledby={id}
      data-merge-box={
        waiting
          ? "waiting"
          : isBlocked
            ? "blocked"
            : unproven
              ? "unproven"
              : "ready"
      }
      className={cn(
        "overflow-hidden rounded-xl bg-card shadow-(--shadow-border)",
        !isBlocked && !unproven && "ring-1 ring-success/40",
        className,
      )}
    >
      <div className="flex items-start gap-3 border-b px-4 py-3">
        <span
          aria-hidden
          className={cn(
            "grid size-8 shrink-0 place-items-center rounded-full",
            waiting || unproven
              ? "bg-muted text-muted-foreground"
              : isBlocked
                ? "bg-warning/12 text-warning"
                : "bg-success text-white",
          )}
        >
          {waiting ? (
            <Clock className="size-4" />
          ) : (
            <GitMerge className="size-4" />
          )}
        </span>
        <div className="min-w-0">
          <Heading id={id} className="text-sm leading-5 font-semibold">
            {waiting
              ? words.waiting
              : isBlocked
                ? words.blocked
                : (ready ?? words.ready)}
          </Heading>
          <p className="text-xs text-muted-foreground">
            {waiting
              ? tr(
                  {
                    one: "{count} requirement pending",
                    other: "{count} requirements pending",
                  },
                  { count: missing },
                )
              : isBlocked
                ? missing > 0
                  ? tr(
                      {
                        one: "{count} requirement not met",
                        other: "{count} requirements not met",
                      },
                      { count: missing },
                    )
                  : tr("Not every requirement is met")
                : (readySummary ?? tr("Every requirement is met"))}
          </p>
        </div>
      </div>
      {before && <div className="border-b px-4 py-2.5">{before}</div>}
      {requirements.length > 0 && (
        <ul
          aria-label={
            verb === "merge" ? tr("Merge requirements") : tr("Requirements")
          }
          className="divide-y divide-border/70"
        >
          {requirements.map((r) => (
            <li
              key={r.key}
              data-requirement={r.state}
              className="flex items-start gap-2.5 px-4 py-2.5 text-[13px] leading-5"
            >
              <CheckIcon state={r.state} className="mt-0.5" />
              <div className="min-w-0 flex-1">
                <p>{r.text}</p>
                {r.detail && (
                  <div className="text-xs text-muted-foreground">
                    {r.detail}
                  </div>
                )}
              </div>
              {r.action}
            </li>
          ))}
        </ul>
      )}
      {children && <div className="border-t p-4">{children}</div>}
      {(note ?? action) && (
        <div className="flex flex-wrap items-center gap-3 border-t bg-muted/30 px-4 py-3">
          {note && (
            <p
              id={noteId}
              className="min-w-0 flex-1 basis-56 text-xs text-muted-foreground"
            >
              {note}
            </p>
          )}
          {action && (
            <div className="flex flex-wrap items-center gap-1.5">{action}</div>
          )}
        </div>
      )}
    </section>
  );
}

// A merged pull request: what happened to the change.
export function MergedNotice({
  children,
  label = tr("Merged"),
}: {
  children: ReactNode;
  label?: string;
}) {
  return (
    <section
      aria-label={label}
      className="flex items-start gap-3 rounded-xl bg-card p-4 shadow-(--shadow-border)"
    >
      <span className="grid size-8 shrink-0 place-items-center rounded-full bg-merged text-white dark:text-background">
        <GitMerge aria-hidden className="size-4" />
      </span>
      <div className="min-w-0 text-[13px] leading-5">{children}</div>
    </section>
  );
}
