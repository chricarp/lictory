import type { ReactNode } from "react";
import {
  Archive,
  ChevronDown,
  CornerDownRight,
  GitBranch,
  GitPullRequest,
  History,
  MoreHorizontal,
  MoveRight,
} from "lucide-react";
import { paths } from "@lictory/core/lib/paths";
import { cn } from "@lictory/core/lib/utils";
import { absoluteTime, relativeTime } from "@lictory/core/lib/work-items";
import { Button } from "@lictory/ui/button";
import { Popover, usePopover } from "@lictory/ui/popover";
import type { Space, SpacePage } from "@lictory/platform/data/spaces";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import { usePageActions } from "@lictory/platform/components/spaces/page-actions";
import {
  Menu,
  MenuContent,
  MenuItem,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
} from "@lictory/platform/components/spaces/menu";
import {
  versionOf,
  type PageHistory,
  type PageLine,
} from "@lictory/platform/components/spaces/editor/line";
import { usePageBranchSelection } from "@lictory/platform/components/spaces/history/branch-selection";
import {
  openDiscussionsLabel,
  type LineDiscussionCounts,
} from "@lictory/platform/components/spaces/comments/line-threads";
import {
  touchIcon,
  touchTarget,
} from "@lictory/platform/components/spaces/touch";
import { tr, trc } from "@lictory/core/i18n/text";
import { rich } from "@lictory/core/i18n/rich";

// The page header's statement and controls: what is on screen (the
// published version, a branch, or the live draft) in one line, and one
// toolbar beside it: the line switcher, comments, the primary action and
// everything else in a "More" menu.

function When({ at }: { at: string }) {
  return (
    <time dateTime={at} title={absoluteTime(at)}>
      {relativeTime(at)}
    </time>
  );
}

// A status in the product's grammar: a dot and a word, colored only when it
// means something.
export function StateDot({
  tone,
  children,
}: {
  tone: "published" | "draft" | "branch" | "neutral";
  children: ReactNode;
}) {
  return (
    <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
      <span
        aria-hidden
        className={cn(
          "size-2 shrink-0 rounded-full",
          tone === "published" && "bg-success",
          tone === "draft" && "bg-warning",
          tone === "branch" && "bg-info",
          tone === "neutral" && "bg-muted-foreground/60",
        )}
      />
      {children}
    </span>
  );
}

// One fact of a status line, with the separator before it: a line that
// wraps never leaves a dot dangling at its end.
export function Fact({ children }: { children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
      <span aria-hidden className="text-muted-foreground/60">
        ·
      </span>
      {children}
    </span>
  );
}

// "Published version 3 · by Maria Chen · 2 min ago" ("Published v3 · Maria
// Chen · 2 min ago" on phones, details on tap), or the branch on screen
// with its latest commit.
export function PageStatement({
  space,
  page,
  line,
  history,
}: {
  space: Space;
  page: SpacePage;
  line: PageLine;
  history: PageHistory;
}) {
  const { memberName } = useWorkspace();
  const head = line.head;
  const version = head ? versionOf(history.commits, head.id) : undefined;
  const row = "flex flex-wrap items-center gap-x-1.5 gap-y-1";
  if (!line.isMain && line.branch) {
    const pullRequest = history.pullRequests.some(
      (p) => p.sourceBranchId === line.branch?.id && p.status !== "merged",
    );
    return (
      <p className={row}>
        <StateDot tone="branch">
          {tr("Branch {name}", { name: line.branch.name })}
        </StateDot>
        <Fact>
          <span>
            {tr("by {name}", { name: memberName(line.branch.authorId) })}
          </span>
        </Fact>
        {head && (
          <Fact>
            <span>
              {version
                ? rich("version {version}, committed {time}", {
                    version,
                    time: <When at={head.createdAt} />,
                  })
                : rich("committed {time}", {
                    time: <When at={head.createdAt} />,
                  })}
            </span>
          </Fact>
        )}
        {pullRequest && (
          <Fact>
            <span>{tr("pull request open")}</span>
          </Fact>
        )}
      </p>
    );
  }
  const approved =
    space.publishing === "reviewed" &&
    head !== undefined &&
    head.approverIds.length > 0 &&
    page.approvedCommitId === head.id;
  // A new page's first version is empty: calling it published contradicts
  // the empty page under it.
  const blank =
    head !== undefined && (version ?? 1) <= 1 && !head.markdown.trim();
  const published = blank
    ? tr("Not published yet")
    : version
      ? tr("Published version {version}", { version })
      : trc("feminine", "Published");
  const author = memberName(head?.authorId ?? page.createdById);
  const at = head?.createdAt ?? page.updatedAt;
  const unpublished = Boolean(
    !line.reviewed && line.canEditSpace && line.draft?.uncommittedChanges,
  );
  // An unpublished live draft is not a fact of the version on screen: it
  // is said by the primary action ("Edit unpublished draft").
  return (
    <>
      <p className={cn(row, "max-sm:hidden")}>
        <StateDot tone={blank ? "neutral" : "published"}>{published}</StateDot>
        {approved && (
          <span
            title={tr("Approved by {names}", {
              names: head.approverIds.map(memberName).join(", "),
            })}
            className="inline-flex h-5 items-center rounded-sm bg-success/8 px-2 text-[11px] font-medium text-success-ink ring-1 ring-success/20 ring-inset"
          >
            {trc("feminine", "Approved")}
          </span>
        )}
        <Fact>
          <span>{tr("by {name}", { name: author })}</span>
        </Fact>
        <Fact>
          <When at={at} />
        </Fact>
      </p>
      {/* Phones: one short line; its details open on tap. */}
      <Popover
        width={264}
        trigger={(props) => (
          <button
            {...props}
            type="button"
            aria-label={tr(
              "{published}, created by {author}, {time}. Show details",
              { published, author, time: relativeTime(at) },
            )}
            className={cn(
              row,
              "-mx-1.5 -my-1 rounded-md px-1.5 py-1 text-left focus-ring outline-none sm:hidden",
            )}
          >
            <StateDot tone={blank ? "neutral" : "published"}>
              {blank
                ? published
                : version
                  ? tr("Published v{version}", { version })
                  : trc("feminine", "Published")}
            </StateDot>
            <Fact>
              <span>{author}</span>
            </Fact>
            <Fact>
              <span>{relativeTime(at)}</span>
            </Fact>
            <ChevronDown
              aria-hidden
              className="size-3.5 shrink-0 text-muted-foreground/70"
            />
          </button>
        )}
      >
        <StatementDetails
          title={published}
          facts={[
            tr("By {name}", { name: author }),
            absoluteTime(at),
            approved
              ? tr("Approved by {names}", {
                  names: head.approverIds.map(memberName).join(", "),
                })
              : null,
            unpublished ? tr("The live draft has unpublished changes.") : null,
          ]}
        />
      </Popover>
    </>
  );
}

function StatementDetails({
  title,
  facts,
}: {
  title: string;
  facts: (string | null)[];
}) {
  const labelId = usePopover()?.labelId;
  return (
    <div className="space-y-1 px-3 py-2.5 text-[13px]">
      <h2 id={labelId} className="font-medium">
        {title}
      </h2>
      {facts.filter(Boolean).map((fact) => (
        <p key={fact} className="text-muted-foreground">
          {fact}
        </p>
      ))}
    </div>
  );
}

// Which line of the page is on screen: main (what readers get) or one of
// its branches. Shown once a page has branches.
export function LineSwitcher({
  page,
  history,
  discussions,
}: {
  page: SpacePage;
  history: PageHistory;
  // Open discussions per line, so they can be found before switching.
  discussions: LineDiscussionCounts;
}) {
  const { memberName, organization } = useWorkspace();
  const { space } = usePageActions();
  const { branchId, branch, setBranch } = usePageBranchSelection();
  const branches = [...history.branches].sort(
    (a, b) =>
      Number(b.isMain) - Number(a.isMain) || a.name.localeCompare(b.name),
  );
  if (branches.length < 2 || !branch) return null;
  const historyHref = `${paths.spacePage(organization.slug, space.slug, page.id)}/history`;
  const openPulls = history.pullRequests.filter((p) => p.status !== "merged");
  return (
    <Menu>
      <MenuTrigger
        render={
          <Button
            variant="secondary"
            size="sm"
            aria-label={tr("Branch: {branch}", { branch: branch.name })}
            className={cn("max-w-44 pr-2.5", touchTarget)}
          />
        }
      >
        <GitBranch className="size-3.5 shrink-0" aria-hidden />
        <span className="truncate">{branch.name}</span>
        <ChevronDown
          className="size-3.5 shrink-0 text-muted-foreground"
          aria-hidden
        />
      </MenuTrigger>
      <MenuContent
        align="end"
        width={300}
        aria-label={tr("Branches of this page")}
      >
        <MenuRadioGroup<string>
          value={branchId ?? null}
          onValueChange={(id) => setBranch(id)}
        >
          {branches.map((b) => {
            const open = openPulls.some((p) => p.sourceBranchId === b.id);
            const discussed =
              b.id === branchId
                ? discussions.open
                : (discussions.others.find((o) => o.branch.id === b.id)?.open ??
                  0);
            const talk = discussed ? openDiscussionsLabel(discussed) : null;
            const facts = b.isMain
              ? [
                  trc("feminine", "Published"),
                  space.publishing === "reviewed"
                    ? tr("changes by review")
                    : b.draft?.uncommittedChanges
                      ? tr("draft has unpublished changes")
                      : null,
                  talk,
                ]
              : [
                  tr("by {name}", { name: memberName(b.authorId) }),
                  b.draft?.uncommittedChanges
                    ? tr("uncommitted changes")
                    : null,
                  open ? trc("pull request", "pull request") : null,
                  talk,
                ];
            return (
              <MenuRadioItem
                key={b.id}
                value={b.id}
                label={b.name}
                icon={
                  b.id === branchId ? (
                    <span className="size-2 rounded-full bg-foreground" />
                  ) : (
                    <GitBranch />
                  )
                }
              >
                <span className="block truncate font-medium">{b.name}</span>
                <span className="block truncate text-xs text-muted-foreground">
                  {facts.filter(Boolean).join(" · ")}
                </span>
              </MenuRadioItem>
            );
          })}
        </MenuRadioGroup>
        <MenuSeparator />
        <MenuItem icon={<GitBranch />} href={`${historyHref}?view=branches`}>
          {tr("All branches")}
        </MenuItem>
        <MenuItem
          icon={<GitPullRequest />}
          href={`${historyHref}?view=pulls`}
          hint={openPulls.length || undefined}
        >
          {tr("Pull requests")}
        </MenuItem>
      </MenuContent>
    </Menu>
  );
}

// Everything that is not the primary action: page structure, history and
// review, and the page's facts.
export function PageMoreMenu({
  page,
  history,
}: {
  page: SpacePage;
  history: PageHistory;
}) {
  const { organization, memberName } = useWorkspace();
  const { space, canEdit, createPage, movePage, archivePage } =
    usePageActions();
  const href = `${paths.spacePage(organization.slug, space.slug, page.id)}/history`;
  const openPulls = history.pullRequests.filter(
    (p) => p.status !== "merged",
  ).length;
  const branches = history.branches.filter((b) => !b.isMain).length;
  const versions = history.commits.length;
  const editable = canEdit && !page.archivedAt;
  return (
    <Menu>
      <MenuTrigger
        render={
          <Button
            variant="ghost"
            size="icon"
            aria-label={tr("More page actions")}
            title={tr("More page actions")}
            className={touchIcon}
          />
        }
      >
        <MoreHorizontal className="size-4" aria-hidden />
      </MenuTrigger>
      <MenuContent align="end" width={248} aria-label={tr("Page actions")}>
        {editable && (
          <>
            <MenuItem
              icon={<CornerDownRight />}
              onSelect={() => createPage(page.id)}
            >
              {tr("New subpage")}
            </MenuItem>
            <MenuItem icon={<MoveRight />} onSelect={() => movePage(page)}>
              {tr("Move…")}
            </MenuItem>
            <MenuItem icon={<Archive />} onSelect={() => archivePage(page)}>
              {tr("Archive")}
            </MenuItem>
            <MenuSeparator />
          </>
        )}
        <MenuItem icon={<History />} href={href}>
          {tr("Version history")}
        </MenuItem>
        <MenuItem
          icon={<GitBranch />}
          href={`${href}?view=branches`}
          hint={branches || undefined}
        >
          {tr("Branches")}
        </MenuItem>
        <MenuItem
          icon={<GitPullRequest />}
          href={`${href}?view=pulls`}
          hint={openPulls || undefined}
        >
          {tr("Pull requests")}
        </MenuItem>
        <p className="-mx-1 mt-1 -mb-1 border-t px-3 py-2 text-xs leading-5 text-muted-foreground">
          {rich("Created by {name}, {time}", {
            name: memberName(page.createdById),
            time: <When at={page.createdAt} />,
          })}
          {history.loaded || versions ? (
            <>
              <br />
              {tr(
                { one: "{count} version", other: "{count} versions" },
                { count: versions },
              )}
            </>
          ) : null}
        </p>
      </MenuContent>
    </Menu>
  );
}
