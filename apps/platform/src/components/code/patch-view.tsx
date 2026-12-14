import { Fragment } from "react";
import { cn } from "@lictory/core/lib/utils";
import { numberPatch } from "@lictory/platform/lib/patch";

// A unified diff's hunks as a review shows them: old and new line numbers in
// a gutter, then the line. Used by the pull request page and the session
// transcript.
export function PatchView({
  patch,
  label,
  className,
}: {
  patch: string;
  label: string;
  className?: string;
}) {
  return (
    <pre
      role="group"
      aria-label={label}
      // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- a scrollable region needs a tab stop to scroll with arrow keys
      tabIndex={0}
      className={cn(
        "grid grid-cols-[auto_auto_1fr] overflow-x-auto border-t font-mono text-xs leading-5 focus-ring-inset outline-none",
        className,
      )}
    >
      {numberPatch(patch).map((line, i) => {
        const tone = cn(
          line.kind === "add" && "bg-success/10",
          line.kind === "delete" && "bg-destructive/10",
          line.kind === "hunk" && "bg-muted text-muted-foreground",
          line.kind === "note" && "text-muted-foreground",
        );
        return (
          <Fragment key={i}>
            <span
              aria-hidden
              className={cn(
                "min-w-10 pr-2 pl-3 text-right text-muted-foreground tabular-nums select-none",
                tone,
              )}
            >
              {line.old ?? ""}
            </span>
            <span
              aria-hidden
              className={cn(
                "min-w-10 border-r pr-2 text-right text-muted-foreground tabular-nums select-none",
                tone,
              )}
            >
              {line.new ?? ""}
            </span>
            <span className={cn("pr-3 pl-2 whitespace-pre", tone)}>
              {line.text || " "}
            </span>
          </Fragment>
        );
      })}
    </pre>
  );
}
