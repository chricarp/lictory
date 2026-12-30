import type { ReactNode } from "react";
import { ArrowLeft, ChevronRight } from "lucide-react";
import { cn } from "@lictory/core/lib/utils";
import { Button } from "@lictory/ui/button";
import { BranchEditor } from "@lictory/platform/components/review/branch/editor";
import { BranchOverview } from "@lictory/platform/components/review/branch/overview";
import { PullRequestView } from "@lictory/platform/components/review/branch/pull-request";
import {
  useBranchData,
  type BranchScreen,
} from "@lictory/platform/components/review/branch/shared";
import { tr } from "@lictory/core/i18n/text";

export { ConflictResolver } from "@lictory/platform/components/review/branch/conflicts";
export {
  useProposeBreakdown,
  useSuggestChange,
} from "@lictory/platform/components/review/branch/editor";
export { BranchEntry } from "@lictory/platform/components/review/branch/overview";
export {
  isBreakdownBranch,
  type BranchScreen,
} from "@lictory/platform/components/review/branch/shared";

// ─── Workspace shell ───────────────────────────────────────────────────────
export function BranchWorkspace({
  screen,
  onNavigate,
  onMain,
  nav,
}: {
  screen: BranchScreen;
  onNavigate: (screen: BranchScreen) => void;
  onMain: () => void;
  // The specification's history views, above the branch list.
  nav?: ReactNode;
}) {
  const data = useBranchData();
  const current =
    screen.kind === "branch"
      ? data.branches.find((b) => b.id === screen.id)?.name
      : screen.kind === "pr"
        ? data.prs.find((p) => p.id === screen.id)?.title
        : undefined;
  return (
    <div className="space-y-6">
      {screen.kind === "branches" && nav}
      {/* One line at every width: on phones the current change's name,
          which the heading below repeats, gives way rather than wrapping
          the trail into two rows. */}
      <div className="flex min-w-0 items-center gap-1.5 border-b pb-3 text-[13px]">
        <Button variant="ghost" size="sm" className="shrink-0" onClick={onMain}>
          <ArrowLeft className="size-3.5" />
          {tr("Revision {revisionNumber}", {
            revisionNumber: data.item.revisionNumber,
          })}
        </Button>
        <ChevronRight
          aria-hidden
          className="size-3.5 shrink-0 text-muted-foreground"
        />
        {/* Inside the item's page, whose header holds the page's own
            breadcrumb: this one is named for what it walks. */}
        <nav
          aria-label={tr("Specification changes")}
          className="flex min-w-0 items-center gap-1.5"
        >
          <Button
            variant="ghost"
            size="sm"
            aria-current={screen.kind === "branches" ? "page" : undefined}
            className={cn(
              "shrink-0",
              screen.kind === "branches" && "text-foreground",
            )}
            onClick={() => onNavigate({ kind: "branches" })}
          >
            {tr("Proposed changes")}
          </Button>
          {current && (
            <>
              <ChevronRight
                aria-hidden
                className="hidden size-3.5 shrink-0 text-muted-foreground sm:block"
              />
              <span
                aria-current="page"
                className="hidden max-w-64 min-w-0 truncate px-1 font-medium sm:block"
              >
                {current}
              </span>
            </>
          )}
        </nav>
      </div>
      {screen.kind === "branches" ? (
        <BranchOverview onNavigate={onNavigate} />
      ) : screen.kind === "branch" ? (
        <BranchEditor
          key={screen.id}
          branchId={screen.id}
          onNavigate={onNavigate}
        />
      ) : (
        <PullRequestView
          key={screen.id}
          id={screen.id}
          onNavigate={onNavigate}
        />
      )}
    </div>
  );
}
