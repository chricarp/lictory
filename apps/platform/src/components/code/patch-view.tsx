import { Fragment } from "react";
import { cn } from "@lictory/core/lib/utils";
import { numberPatch, type PatchLine } from "@lictory/platform/lib/patch";

export const patchTone = (kind: PatchLine["kind"]) =>
  cn(
    kind === "add" && "bg-success/10",
    kind === "delete" && "bg-destructive/10",
    kind === "hunk" && "bg-muted text-muted-foreground",
    kind === "note" && "text-muted-foreground",
  );

// A unified diff's hunks as a review shows them: old and new line numbers in
// a gutter, then the line. Used by a change's files and the transcript.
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
        const tone = patchTone(line.kind);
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
