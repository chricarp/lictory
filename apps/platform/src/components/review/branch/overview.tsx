import { useState } from "react";
import { Input } from "@ui-sdk/react/input";
import { Toggle, ToggleGroup } from "@ui-sdk/react/toggle";
import {
  ArrowRight,
  ChevronRight,
  GitBranch,
  GitPullRequest,
  LockKeyhole,
  Plus,
} from "lucide-react";
import { relativeTime } from "@lictory/core/lib/work-items";
import {
  BRANCH_NAME_MAX_LENGTH,
  branchNameProblem,
  finalizeBranchName,
  sanitizeBranchNameInput,
} from "@lictory/core/lib/branch-name";
import { pullRequestIsActive } from "@lictory/core/contracts/state-machines";
import { Button } from "@lictory/ui/button";
import {
  DropdownSelect,
  DropdownSelectOption,
} from "@lictory/ui/dropdown-select";
import { Badge, SectionLabel } from "@lictory/ui/primitives";
import { ItemScreenTitle } from "@lictory/platform/components/items/screen-title";
import {
  PrStatusIcon,
  prStatusMeta,
} from "@lictory/platform/components/review/flow-ui";
import {
  ErrorMessage,
  activePrFor,
  aheadOf,
  field,
  isMain,
  lineName,
  useAction,
  useBranchData,
  type BranchScreen,
} from "@lictory/platform/components/review/branch/shared";
import { tr, trc } from "@lictory/core/i18n/text";

// ─── Entry point on the specification page ─────────────────────────────────
export function BranchEntry({
  onNavigate,
}: {
  onNavigate: (screen: BranchScreen) => void;
}) {
  const { branches, prs, item, userId } = useBranchData();
  const active = prs
    .filter(pullRequestIsActive)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const mine = branches.filter(
    (b) =>
      !isMain(b) &&
      (b.authorId === userId || b.collaboratorIds.includes(userId)) &&
      !activePrFor(prs, b.id),
  );
  return (
    <div className="my-6 overflow-hidden rounded-lg border text-[13px]">
      <div className="flex flex-wrap items-center gap-2 bg-muted/20 px-3 py-2">
        <GitBranch className="size-4 text-muted-foreground" />
        <span className="font-medium">{tr("Current specification")}</span>
        {item.mainProtected && (
          <Badge>
            <LockKeyhole className="size-3" />
            {tr("Protected")}
          </Badge>
        )}
        <Button
          className="ml-auto"
          variant="secondary"
          size="sm"
          onClick={() => onNavigate({ kind: "branches" })}
        >
          <GitPullRequest className="size-3.5" />
          {tr("Proposed changes")}
          {active.length > 0 && ` (${active.length})`}
        </Button>
      </div>
      {(active.length > 0 || mine.length > 0) && (
        <ul className="divide-y border-t">
          {active.slice(0, 3).map((p) => (
            <li key={p.id}>
              <button
                type="button"
                onClick={() => onNavigate({ kind: "pr", id: p.id })}
                className="flex w-full items-center gap-2 px-3 py-2 text-left focus-ring-inset outline-none hover:bg-muted/50"
              >
                <PrStatusIcon status={p.status} />
                <span className="min-w-0 flex-1 truncate">{p.title}</span>
                <span className="text-xs text-muted-foreground">
                  {prStatusMeta[p.status].label()}
                </span>
                <ChevronRight className="size-3.5 text-muted-foreground" />
              </button>
            </li>
          ))}
          {mine.slice(0, 2).map((b) => (
            <li key={b.id}>
              <button
                type="button"
                onClick={() => onNavigate({ kind: "branch", id: b.id })}
                className="flex w-full items-center gap-2 px-3 py-2 text-left focus-ring-inset outline-none hover:bg-muted/50"
              >
                <GitBranch className="size-4 text-muted-foreground" />
                <span className="min-w-0 flex-1 truncate font-mono text-[12px]">
                  {b.name}
                </span>
                <span className="text-xs text-muted-foreground">
                  {tr("Your change · continue editing")}
                </span>
                <ChevronRight className="size-3.5 text-muted-foreground" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ─── Overview ──────────────────────────────────────────────────────────────
export function BranchOverview({
  onNavigate,
}: {
  onNavigate: (screen: BranchScreen) => void;
}) {
  const { branches, prs, commits, item, base, readOnly, memberName } =
    useBranchData();
  const { run, error, pending } = useAction();
  const [name, setName] = useState("");
  const [from, setFrom] = useState("");
  const [filter, setFilter] = useState<"active" | "merged">("active");
  const finalName = finalizeBranchName(name);
  // Only show problems that typing can't fix; trailing separators are trimmed on submit.
  const nameProblem = name
    ? (branchNameProblem(finalName) ??
      (branches.some((b) => b.name === finalName)
        ? tr("That name is already in use.")
        : null))
    : null;
  const main = branches.find(isMain);
  const listed = prs
    .filter((p) =>
      filter === "merged" ? p.status === "merged" : p.status !== "merged",
    )
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const branchName = (id: string) =>
    lineName(branches.find((b) => b.id === id));
  return (
    <>
      <ItemScreenTitle>{tr("Proposed changes")}</ItemScreenTitle>
      <ErrorMessage message={error} />
      {!readOnly && (
        <form
          className="space-y-3 rounded-lg border p-4"
          onSubmit={(e) => {
            e.preventDefault();
            setName(finalName);
            if (nameProblem) return;
            const id = crypto.randomUUID();
            void run(
              {
                type: "createBranch",
                ...base,
                branchId: id,
                name: finalName,
                fromBranchId: from || undefined,
              },
              () => onNavigate({ kind: "branch", id }),
            );
          }}
        >
          <h2 className="flex items-center gap-2 type-section">
            <Plus className="size-4" /> {tr("Start a change")}
          </h2>
          <div className="flex flex-wrap items-start gap-2">
            <label className="flex min-w-48 flex-1 flex-col gap-1 text-xs font-medium">
              {tr("Name of the change")}
              <Input
                aria-label={tr("Name of the change")}
                className={`${field} h-8`}
                value={name}
                onValueChange={(value) =>
                  setName(sanitizeBranchNameInput(value))
                }
                onBlur={() => setName((n) => finalizeBranchName(n))}
                placeholder={tr("e.g. clarify-timeout")}
                required
                aria-invalid={nameProblem ? true : undefined}
                aria-describedby={
                  nameProblem ? "new-branch-name-problem" : undefined
                }
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                maxLength={BRANCH_NAME_MAX_LENGTH}
              />
              {nameProblem && (
                <span
                  id="new-branch-name-problem"
                  className="font-normal text-destructive"
                >
                  {nameProblem}
                </span>
              )}
            </label>
            <label className="flex w-44 min-w-0 flex-col gap-1 text-xs font-medium">
              {tr("Start from")}
              <DropdownSelect
                aria-label={tr("Start from")}
                className="w-full"
                value={from}
                onValueChange={(value) => setFrom(value)}
              >
                <DropdownSelectOption value="">
                  {tr("Current specification")}
                </DropdownSelectOption>
                {branches
                  .filter((b) => !isMain(b))
                  .map((b) => (
                    <DropdownSelectOption key={b.id} value={b.id}>
                      {b.name}
                    </DropdownSelectOption>
                  ))}
              </DropdownSelect>
            </label>
            <Button
              type="submit"
              className="mt-5"
              disabled={pending || !name || !!nameProblem}
            >
              {tr("Start change")}
            </Button>
          </div>
        </form>
      )}
      <section className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <SectionLabel>{tr("Reviews")}</SectionLabel>
          <ToggleGroup<"active" | "merged">
            aria-label={tr("Review filter")}
            value={[filter]}
            onValueChange={([next]) => {
              if (next) setFilter(next);
            }}
            deselectable={false}
            className="flex rounded-md bg-muted p-0.5 text-xs"
          >
            {(
              [
                [
                  "active",
                  trc("feminine", "Open"),
                  prs.filter((p) => p.status !== "merged"),
                ],
                [
                  "merged",
                  trc("feminine", "Applied"),
                  prs.filter((p) => p.status === "merged"),
                ],
              ] as const
            ).map(([id, label, list]) => (
              <Toggle
                key={id}
                value={id}
                className="rounded-md px-2 py-0.5 text-muted-foreground data-pressed:bg-card data-pressed:font-medium data-pressed:text-foreground data-pressed:inset-ring data-pressed:inset-ring-input"
              >
                {label} {list.length}
              </Toggle>
            ))}
          </ToggleGroup>
        </div>
        <div className="divide-y rounded-lg border">
          {listed.length ? (
            listed.map((p) => (
              <button
                key={p.id}
                type="button"
                className="flex w-full items-center gap-3 px-4 py-3 text-left focus-ring-inset outline-none hover:bg-muted/50"
                onClick={() => onNavigate({ kind: "pr", id: p.id })}
              >
                <PrStatusIcon status={p.status} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">
                    {p.title}
                  </span>
                  <span className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
                    <span className="font-mono">{branchName(p.sourceId)}</span>
                    <ArrowRight className="size-3" />
                    <span>{branchName(p.targetId)}</span>
                    <span>
                      · {memberName(p.authorId)} · {relativeTime(p.createdAt)}
                    </span>
                  </span>
                </span>
                <Badge tone={p.status === "open" ? "good" : undefined}>
                  {prStatusMeta[p.status].label()}
                </Badge>
              </button>
            ))
          ) : (
            <p className="px-4 py-6 text-center text-sm text-muted-foreground">
              {filter === "merged"
                ? tr("Nothing applied yet.")
                : tr("Nothing in review.")}
            </p>
          )}
        </div>
      </section>
      <section className="space-y-2">
        <SectionLabel>{tr("Changes")}</SectionLabel>
        <div className="divide-y rounded-lg border">
          <div className="flex items-center gap-2 px-4 py-3 text-sm">
            <GitBranch className="size-4" />
            <b>{tr("Current specification")}</b>
            {item.mainProtected && (
              <Badge>
                <LockKeyhole className="size-3" />
                {tr("Protected")}
              </Badge>
            )}
            <span className="ml-auto text-xs text-muted-foreground">
              {tr("Revision {revisionNumber}", {
                revisionNumber: item.revisionNumber,
              })}
            </span>
          </div>
          {branches
            .filter((b) => !isMain(b))
            .map((b) => {
              const pr = activePrFor(prs, b.id);
              const ahead = aheadOf(commits, b.headId, main?.headId).length;
              return (
                <button
                  key={b.id}
                  type="button"
                  className="flex w-full items-center gap-2 px-4 py-3 text-left text-sm focus-ring-inset outline-none hover:bg-muted/50"
                  onClick={() => onNavigate({ kind: "branch", id: b.id })}
                >
                  <GitBranch className="size-4 text-muted-foreground" />
                  <span className="min-w-0 flex-1">
                    <b className="block truncate font-mono text-[13px] font-medium">
                      {b.name}
                    </b>
                    <span className="text-xs text-muted-foreground">
                      {[
                        memberName(b.authorId),
                        ahead
                          ? tr(
                              {
                                one: "{count} version not in the specification yet",
                                other:
                                  "{count} versions not in the specification yet",
                              },
                              { count: ahead },
                            )
                          : tr("no changes yet"),
                        tr(
                          {
                            one: "{count} collaborator",
                            other: "{count} collaborators",
                          },
                          { count: b.collaboratorIds.length },
                        ),
                      ].join(" · ")}
                    </span>
                  </span>
                  {pr ? (
                    <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                      <PrStatusIcon status={pr.status} className="size-3.5" />
                      {prStatusMeta[pr.status].label()}
                    </span>
                  ) : ahead ? (
                    <span className="text-xs text-muted-foreground">
                      {tr("Ready to send for review")}
                    </span>
                  ) : null}
                </button>
              );
            })}
          {branches.length <= 1 && (
            <p className="px-4 py-3 text-sm text-muted-foreground">
              {tr("No proposed changes yet.")}
            </p>
          )}
        </div>
      </section>
    </>
  );
}
