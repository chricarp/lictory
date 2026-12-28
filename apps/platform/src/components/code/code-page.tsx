import { useMemo, useState, useSyncExternalStore } from "react";
import {
  ArrowUpRight,
  FolderGit2,
  GitPullRequest,
  RefreshCw,
  Settings2,
} from "lucide-react";
import { Tabs, TabsPanel } from "@ui-sdk/react/tabs";
import { callCapability } from "@lictory/core/capabilities/client";
import type {
  CodeConnectionEntity,
  CodeIssueEntity,
  CodeLinkRef,
  CodePullRequestEntity,
  CodeRepositoryEntity,
} from "@lictory/core/code/entities";
import { cn } from "@lictory/core/lib/utils";
import { paths } from "@lictory/core/lib/paths";
import { identifier, relativeTime } from "@lictory/core/lib/work-items";
import { Button } from "@lictory/ui/button";
import {
  DropdownSelect,
  DropdownSelectOption,
} from "@lictory/ui/dropdown-select";
import { Badge, EmptyState } from "@lictory/ui/primitives";
import { Segmented, SegmentedItem } from "@lictory/ui/segmented";
import { LoadingState } from "@lictory/ui/spinner";
import { toast } from "@lictory/ui/toast";
import {
  Link,
  useRouter,
  useSearchParams,
} from "@lictory/platform/lib/navigation";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import {
  useCodeHosts,
  useCodeList,
  useCodeWrites,
} from "@lictory/platform/components/code/store";
import { reviewState } from "@lictory/core/code/merge-rules";
import {
  ChecksBadge,
  ChecksIcon,
  PullRequestIcon,
  ReviewBadge,
  TargetIcon,
  changeNoun,
  codePaths,
  message,
  providerLabels,
  visibilityWords,
  webhookRefusal,
} from "@lictory/platform/components/code/parts";
import { useChangePlace } from "@lictory/platform/components/code/change-href";
import { WriteStatus } from "@lictory/platform/components/code/write-status";
import { readChoice, useListParams } from "@lictory/platform/lib/list-params";
import {
  PageHeader,
  PageTabs,
} from "@lictory/platform/components/shell/page-header";
import { ListRow } from "@lictory/platform/components/shell/list-row";
import { Actor, AgentActor } from "@lictory/platform/components/identity/actor";
import { useFactory } from "@lictory/platform/components/factory/store";
import { msg, tr, trc, trServer } from "@lictory/core/i18n/text";
import { rich } from "@lictory/core/i18n/rich";

// /$org/code: pull requests, issues and repositories from the connected
// code hosts, live. The hosts own all of it; Lictory adds the links to
// work items and the people behind agent-authored changes.

type Tab = "pull-requests" | "issues" | "repositories";

// Phones (under Tailwind's `sm`): the header keeps the title and the tabs
// take a row of their own, as in the Inbox. One tab list, placed by width.
const phoneQuery = "(max-width: 639px)";
function usePhone() {
  return useSyncExternalStore(
    (change) => {
      const query = window.matchMedia(phoneQuery);
      query.addEventListener("change", change);
      return () => query.removeEventListener("change", change);
    },
    () => window.matchMedia(phoneQuery).matches,
    () => false,
  );
}
const whoValues = ["all", "mine", "review", "agents"] as const;
type Who = (typeof whoValues)[number];
const pullRequestStates = ["open", "merged", "closed"] as const;
const issueStates = ["open", "closed"] as const;
const noPullRequests = {
  open: msg("No open changes"),
  merged: msg("No merged changes"),
  closed: msg("No closed changes"),
};
const noIssues = {
  open: msg("No open issues"),
  closed: msg("No closed issues"),
};

export function CodePage() {
  const { organization, isAdmin } = useWorkspace();
  const router = useRouter();
  const searchParams = useSearchParams();
  const tab: Tab =
    searchParams.get("tab") === "issues"
      ? "issues"
      : searchParams.get("tab") === "repositories"
        ? "repositories"
        : "pull-requests";
  const { connections, repositories, complete } = useCodeHosts();
  const phone = usePhone();
  const header = (tabs?: React.ReactNode) => (
    <PageHeader
      title={tr("Changes")}
      icon={<GitPullRequest />}
      tabs={tabs}
      actions={
        <Button
          variant="ghost"
          size="sm"
          render={<Link href={paths.settings(organization.slug, "code")} />}
          aria-label={tr("Code hosts")}
        >
          <Settings2 className="size-3.5" aria-hidden />
          <span className="max-sm:hidden">{tr("Code hosts")}</span>
        </Button>
      }
    />
  );
  if (complete && connections.length === 0 && !repositories.length)
    return (
      <div className="flex h-full flex-col">
        {/* The page keeps its heading before a host is connected, like every
            module page. */}
        {header()}
        <div className="min-h-0 flex-1 overflow-y-auto">
          <EmptyState
            illustration="planning"
            title={tr("Connect a code host")}
            action={
              isAdmin ? (
                <Button
                  render={
                    <Link href={paths.settings(organization.slug, "code")} />
                  }
                >
                  {tr("Connect GitHub, GitLab or Bitbucket")}
                </Button>
              ) : undefined
            }
          >
            {!isAdmin &&
              tr("Ask an organization administrator to connect one.")}
          </EmptyState>
        </div>
      </div>
    );
  const tabs = (
    <PageTabs
      label={tr("Changes view")}
      tabs={[
        { value: "pull-requests", label: tr("Changes") },
        { value: "issues", label: tr("Issues") },
        { value: "repositories", label: tr("Repositories") },
      ]}
    />
  );
  return (
    <Tabs
      value={tab}
      onValueChange={(next) => {
        if (next === null || next === tab) return;
        router.replace(codePaths.index(organization.slug, next));
      }}
      className="flex h-full flex-col"
    >
      {header(phone ? undefined : tabs)}
      {phone && (
        <div className="flex h-10 shrink-0 items-center border-b px-2">
          {tabs}
        </div>
      )}
      <TabsPanel value="pull-requests" className="min-h-0 flex-1">
        {tab === "pull-requests" && <PullRequests />}
      </TabsPanel>
      <TabsPanel value="issues" className="min-h-0 flex-1">
        {tab === "issues" && <Issues />}
      </TabsPanel>
      <TabsPanel value="repositories" className="min-h-0 flex-1">
        {tab === "repositories" && <Repositories />}
      </TabsPanel>
    </Tabs>
  );
}

function useItemKeys() {
  const { items, projects } = useWorkspace();
  return useMemo(() => {
    const byId = new Map(items.map((i) => [i.id, i]));
    const projectById = new Map(projects.map((p) => [p.id, p]));
    return (link: CodeLinkRef) => {
      const item = byId.get(link.workItemId);
      return item
        ? {
            key: identifier(projectById.get(item.projectId), item.number),
            title: item.title,
            project: projectById.get(item.projectId),
            id: item.id,
          }
        : undefined;
    };
  }, [items, projects]);
}

function ItemChips({ links }: { links: CodeLinkRef[] }) {
  const { organization } = useWorkspace();
  const keyOf = useItemKeys();
  const shown = links.flatMap((l) => {
    const k = keyOf(l);
    return k?.project ? [k] : [];
  });
  if (!shown.length) return null;
  return (
    <span className="flex shrink-0 gap-1">
      {shown.slice(0, 3).map((k) => (
        <Link
          key={k.id}
          href={paths.item(organization.slug, k.project!.key, k.key)}
          title={k.title}
          className="relative z-10 rounded-md bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground focus-ring outline-none hover:text-foreground"
        >
          {k.key}
        </Link>
      ))}
      {shown.length > 3 && (
        <span className="text-xs text-muted-foreground">
          +{shown.length - 3}
        </span>
      )}
    </span>
  );
}

// The lists sit in the same centred column as every other index (Home,
// Inbox), so a row's state is not a screen's width from its title.
const column = "mx-auto w-full max-w-5xl";

function Toolbar({ children }: { children: React.ReactNode }) {
  return (
    <div className="border-b">
      <div
        className={cn(column, "flex flex-wrap items-center gap-2 px-4 py-2")}
      >
        {children}
      </div>
    </div>
  );
}

function PullRequests() {
  const { userId, projects } = useWorkspace();
  const { repositories, myLogins, identities } = useCodeHosts();
  const owners = useMemo(
    () => new Map(identities.map((i) => [i.login.toLowerCase(), i.userId])),
    [identities],
  );
  // The filters live in the URL, so Back from a pull request returns to
  // them; a repository's "open pull requests" links here with `repository`.
  const [params, setParams] = useListParams();
  const state = readChoice(params, "state", pullRequestStates);
  const who = readChoice(params, "who", whoValues);
  // An id that names no choice (a removed repository, an archived project)
  // reads as unset rather than as a filter the picker cannot show.
  const repositoryParam = params.get("repository");
  const repositoryId = repositories.some((r) => r.id === repositoryParam)
    ? repositoryParam!
    : "";
  const projectParam = params.get("project");
  const projectId = projects.some((p) => p.id === projectParam && !p.archivedAt)
    ? projectParam!
    : "";
  const setState = (next: (typeof pullRequestStates)[number]) =>
    setParams({ state: next === "open" ? undefined : next });
  const setWho = (next: Who) =>
    setParams({ who: next === "all" ? undefined : next });
  const setRepositoryId = (next: string) => setParams({ repository: next });
  const setProjectId = (next: string) => setParams({ project: next });
  const { rows, complete } = useCodeList("codePullRequest", state);
  const writes = useCodeWrites();
  const failed = writes.filter(
    (w) => w.status === "failed" && w.requestedById === userId,
  );
  const shown = rows
    .filter(
      (p) =>
        (!repositoryId || p.repositoryId === repositoryId) &&
        (!projectId || p.links.some((l) => l.projectId === projectId)) &&
        (who === "all" ||
          (who === "mine" &&
            (p.openedById === userId ||
              (!!p.authorLogin &&
                myLogins.has(p.authorLogin.toLowerCase())))) ||
          (who === "review" &&
            p.requestedReviewers.some((r) => myLogins.has(r.toLowerCase()))) ||
          (who === "agents" && p.agentAuthored)),
    )
    .sort((a, b) => b.hostUpdatedAt.localeCompare(a.hostUpdatedAt));
  return (
    <div className="flex h-full flex-col">
      <Toolbar>
        <Segmented
          aria-label={tr("State")}
          value={state}
          onValueChange={setState}
        >
          <SegmentedItem value="open">
            {trc("pull requests", "Open")}
          </SegmentedItem>
          <SegmentedItem value="merged">
            {trc("pull requests", "Merged")}
          </SegmentedItem>
          <SegmentedItem value="closed">
            {trc("pull requests", "Closed")}
          </SegmentedItem>
        </Segmented>
        <Segmented aria-label={tr("Whose")} value={who} onValueChange={setWho}>
          <SegmentedItem value="all">
            {trc("pull requests", "All")}
          </SegmentedItem>
          <SegmentedItem value="mine">
            {trc("pull requests", "Mine")}
          </SegmentedItem>
          <SegmentedItem value="review">{tr("Review requested")}</SegmentedItem>
          <SegmentedItem value="agents">{tr("Agent-authored")}</SegmentedItem>
        </Segmented>
        <span className="ml-auto flex gap-1.5">
          <DropdownSelect
            aria-label={tr("Repository")}
            value={repositoryId}
            onValueChange={setRepositoryId}
            placeholder={tr("All repositories")}
            size="sm"
          >
            <DropdownSelectOption value="">
              {tr("All repositories")}
            </DropdownSelectOption>
            {repositories.map((r) => (
              <DropdownSelectOption key={r.id} value={r.id}>
                {r.fullName}
              </DropdownSelectOption>
            ))}
          </DropdownSelect>
          <DropdownSelect
            aria-label={tr("Project")}
            value={projectId}
            onValueChange={setProjectId}
            placeholder={tr("All projects")}
            size="sm"
          >
            <DropdownSelectOption value="">
              {tr("All projects")}
            </DropdownSelectOption>
            {projects
              .filter((p) => !p.archivedAt)
              .map((p) => (
                <DropdownSelectOption key={p.id} value={p.id}>
                  {p.name}
                </DropdownSelectOption>
              ))}
          </DropdownSelect>
        </span>
      </Toolbar>
      {failed.length > 0 && (
        <div className="space-y-1 border-b px-4 py-2">
          {failed.slice(0, 5).map((w) => (
            <WriteStatus key={w.id} write={w} />
          ))}
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto">
        {!complete && rows.length === 0 ? (
          <LoadingState label={tr("Loading changes")} />
        ) : shown.length === 0 ? (
          <EmptyState title={tr(noPullRequests[state])}>
            {(who === "mine" || who === "review") &&
              tr(
                "Set your code host login in Organization settings → Code hosts.",
              )}
          </EmptyState>
        ) : (
          <ul
            aria-label={tr("Changes")}
            className={cn(column, "divide-y divide-border/70")}
          >
            {shown.map((p) => (
              <PullRequestRow key={p.id} pullRequest={p} owners={owners} />
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function PullRequestRow({
  pullRequest: p,
  owners,
}: {
  pullRequest: CodePullRequestEntity;
  // Members by their code host login (lowercase).
  owners: ReadonlyMap<string, string>;
}) {
  const place = useChangePlace()(p);
  const { agentById } = useFactory();
  const agent = p.agentId ? agentById.get(p.agentId) : undefined;
  const author = owners.get(p.authorLogin?.toLowerCase() ?? "") ?? p.openedById;
  return (
    <ListRow
      href={place.href}
      className="[contain-intrinsic-size:auto_52px] [content-visibility:auto]"
      leading={<PullRequestIcon state={p.state} draft={p.draft} />}
      title={p.title}
      meta={
        <>
          {agent ? (
            <AgentActor
              agent={agent}
              ownerId={p.openedById}
              size={16}
              className="shrink-0"
            />
          ) : author ? (
            <Actor userId={author} size={16} className="shrink-0" />
          ) : (
            // A host login no member has claimed (Code hosts settings).
            <span
              title={tr("{login} on {host}, not linked to a member", {
                login: p.authorLogin ?? tr("Unknown"),
                host: providerLabels[p.provider],
              })}
              className="inline-flex shrink-0"
            >
              <Actor
                person={{
                  id: `login:${p.authorLogin ?? "unknown"}`,
                  name: p.authorLogin ?? tr("Unknown author"),
                }}
                size={16}
              />
            </span>
          )}
          <span className="truncate">
            <span className="font-mono">
              {p.repositoryFullName.split("/").pop()}#{p.number}
            </span>{" "}
            · <span className="font-mono">{p.headBranch}</span> →{" "}
            <span className="font-mono">{p.baseBranch}</span>
          </span>
        </>
      }
      chips={
        <>
          <ItemChips links={p.links} />
          <span className="max-md:hidden">
            {p.state === "open" && <ReviewBadge decision={reviewState(p)} />}
          </span>
          {/* Checks in words beside the icon; phones keep the icon in a
              fixed column, so the checks line up down the list. */}
          <span className="max-md:hidden">
            <ChecksBadge checks={p.checks} />
          </span>
          <span className="grid w-5 place-items-center md:hidden">
            <ChecksIcon state={p.checks.state} />
          </span>
        </>
      }
      time={p.hostUpdatedAt}
    />
  );
}

function Issues() {
  const [params, setParams] = useListParams();
  const state = readChoice(params, "state", issueStates);
  const setState = (next: (typeof issueStates)[number]) =>
    setParams({ state: next === "open" ? undefined : next });
  const { rows, complete } = useCodeList("codeIssue", state);
  const shown = [...rows].sort((a, b) =>
    b.hostUpdatedAt.localeCompare(a.hostUpdatedAt),
  );
  return (
    <div className="flex h-full flex-col">
      <Toolbar>
        <Segmented
          aria-label={tr("State")}
          value={state}
          onValueChange={setState}
        >
          <SegmentedItem value="open">{trc("issues", "Open")}</SegmentedItem>
          <SegmentedItem value="closed">
            {trc("issues", "Closed")}
          </SegmentedItem>
        </Segmented>
      </Toolbar>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {!complete && rows.length === 0 ? (
          <LoadingState label={tr("Loading issues")} />
        ) : shown.length === 0 ? (
          <EmptyState title={tr(noIssues[state])} />
        ) : (
          <ul aria-label={tr("Issues")} className={cn(column, "divide-y")}>
            {shown.map((i) => (
              <IssueRow key={i.id} issue={i} />
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function IssueRow({ issue }: { issue: CodeIssueEntity }) {
  const { organization, projects, capabilitiesIn, items } = useWorkspace();
  const { repositories } = useCodeHosts();
  const router = useRouter();
  const serving = (
    repositories.find((r) => r.id === issue.repositoryId)?.projectIds ?? []
  )
    .map((id) => projects.find((p) => p.id === id))
    .filter(
      (p): p is NonNullable<typeof p> =>
        !!p && !p.archivedAt && capabilitiesIn(p.id).changeProperties,
    );
  const [projectId, setProjectId] = useState(serving[0]?.id ?? "");
  const imported = issue.importedWorkItemId
    ? items.find((i) => i.id === issue.importedWorkItemId)
    : undefined;
  const importedProject =
    imported && projects.find((p) => p.id === imported.projectId);
  return (
    <li className="flex flex-wrap items-center gap-3 px-4 py-2.5 [contain-intrinsic-size:auto_56px] [content-visibility:auto] hover:bg-muted/50">
      <TargetIcon
        target="issue"
        className={issue.state === "open" ? "text-success" : ""}
      />
      <div className="min-w-0 flex-1">
        <a
          href={issue.webUrl}
          target="_blank"
          rel="noreferrer"
          className="inline-flex max-w-full items-center gap-1 truncate text-[13px] font-medium underline-offset-2 hover:underline"
        >
          <span className="truncate">{issue.title}</span>
          <ArrowUpRight className="size-3 shrink-0" />
        </a>
        <p className="truncate text-xs text-muted-foreground">
          {[
            `${issue.repositoryFullName}#${issue.number}`,
            issue.authorLogin ?? tr("unknown"),
            trc("feminine", "updated {time}", {
              time: relativeTime(issue.hostUpdatedAt),
            }),
            ...(issue.labels.length ? [issue.labels.join(", ")] : []),
          ].join(" · ")}
        </p>
      </div>
      <ItemChips links={issue.links} />
      {imported && importedProject ? (
        <Link
          href={paths.item(organization.slug, importedProject.key, imported.id)}
          className="text-xs text-muted-foreground underline-offset-2 hover:underline"
        >
          {trc("feminine", "Imported as {item}", {
            item: identifier(importedProject, imported.number),
          })}
        </Link>
      ) : (
        serving.length > 0 && (
          <span className="flex items-center gap-1.5">
            {serving.length > 1 && (
              <DropdownSelect
                aria-label={tr("Import into project")}
                value={projectId}
                onValueChange={setProjectId}
                size="sm"
              >
                {serving.map((p) => (
                  <DropdownSelectOption key={p.id} value={p.id}>
                    {p.name}
                  </DropdownSelectOption>
                ))}
              </DropdownSelect>
            )}
            <Button
              size="sm"
              variant="secondary"
              onClick={async () => {
                try {
                  const result = await callCapability<{ workItemId: string }>(
                    "importCodeIssue",
                    {
                      organizationId: organization.id,
                      issueId: issue.id,
                      projectId,
                      mutationId: crypto.randomUUID(),
                    },
                  );
                  const project = projects.find((p) => p.id === projectId)!;
                  router.push(
                    paths.item(
                      organization.slug,
                      project.key,
                      result.workItemId,
                    ),
                  );
                } catch (e) {
                  toast({
                    title: tr("Not imported"),
                    description: message(e),
                    type: "error",
                  });
                }
              }}
            >
              {tr("Import as work item")}
            </Button>
          </span>
        )
      )}
    </li>
  );
}

function Repositories() {
  const { organization } = useWorkspace();
  const { repositories, connections } = useCodeHosts();
  const { rows: open } = useCodeList("codePullRequest", "open");
  if (!repositories.length)
    return (
      <EmptyState
        title={tr("No repository serves a project yet")}
        action={
          <Button
            variant="secondary"
            render={<Link href={paths.settings(organization.slug, "code")} />}
          >
            <FolderGit2 className="size-3.5" /> {tr("Link a repository")}
          </Button>
        }
      />
    );
  return (
    <div className="h-full overflow-y-auto">
      <ul aria-label={tr("Repositories")} className={cn(column, "divide-y")}>
        {repositories.map((r) => (
          <RepositoryRow
            key={r.id}
            repository={r}
            connection={connections.find((c) => c.id === r.connectionId)}
            openPullRequests={
              open.filter((p) => p.repositoryId === r.id).length
            }
          />
        ))}
      </ul>
    </div>
  );
}

// One repository and how well Lictory keeps up with it, in facts: the
// connection's webhooks (without them Lictory still reads every ten
// minutes), when it was last read, whether CI reports, and its open pull
// requests. Nothing here is guessed from silence.
function RepositoryRow({
  repository: r,
  connection,
  openPullRequests,
}: {
  repository: CodeRepositoryEntity;
  connection: CodeConnectionEntity | undefined;
  openPullRequests: number;
}) {
  const { organization, projects, directory, isAdmin, capabilitiesIn } =
    useWorkspace();
  const serves = r.projectIds.filter((id) =>
    directory.projects.some((p) => p.id === id),
  );
  const canRefresh =
    isAdmin || r.projectIds.some((id) => capabilitiesIn(id).changeProperties);
  if (r.provider === "lictory")
    return (
      <li className="px-4 py-3 text-[13px]">
        <p className="font-medium">{r.fullName}</p>
        <p className="mt-1 text-xs text-muted-foreground">
          {tr("Kept in Lictory · Tested on your machine")}
        </p>
      </li>
    );
  const host = providerLabels[r.provider];
  const refresh = async () => {
    try {
      await callCapability("syncCodeRepository", {
        organizationId: organization.id,
        repositoryId: r.id,
      });
      toast({
        title: tr("Reading {repository} again", { repository: r.fullName }),
        type: "success",
      });
    } catch (e) {
      toast({
        title: tr("Not refreshed"),
        description: message(e),
        type: "error",
      });
    }
  };
  const refusal = connection ? webhookRefusal(connection) : null;
  // Readable warning text: the chip tone's mix, contrast-safe.
  const attention =
    "text-[color-mix(in_oklab,var(--warning)_80%,var(--foreground))]";
  return (
    <li className="px-4 py-3 text-[13px]">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <FolderGit2 aria-hidden className="size-4 text-muted-foreground" />
        <a
          href={r.webUrl}
          target="_blank"
          rel="noreferrer"
          className="inline-flex min-w-0 items-center gap-1 font-medium underline-offset-2 hover:underline"
        >
          <span className="truncate">{r.fullName}</span>
          <ArrowUpRight aria-hidden className="size-3 shrink-0" />
        </a>
        <span className="flex flex-wrap gap-1">
          {serves.map((id) => (
            <Badge key={id} tone="info">
              {projects.find((p) => p.id === id)?.name ??
                tr("Archived project")}
            </Badge>
          ))}
        </span>
        <span className="ml-auto flex items-center gap-1.5">
          {openPullRequests > 0 && (
            <Button
              size="sm"
              variant="ghost"
              render={
                <Link
                  href={`${codePaths.index(organization.slug)}?repository=${encodeURIComponent(r.id)}`}
                />
              }
            >
              {tr(
                {
                  one: "{count} open {noun}",
                  other: "{count} open {noun}s",
                },
                { count: openPullRequests, noun: changeNoun(r.provider) },
              )}
            </Button>
          )}
          {canRefresh && (
            <Button
              size="sm"
              variant="ghost"
              aria-label={tr("Refresh {repository} now", {
                repository: r.fullName,
              })}
              onClick={() => void refresh()}
            >
              <RefreshCw aria-hidden className="size-3.5" /> {tr("Refresh")}
            </Button>
          )}
        </span>
      </div>
      <dl className="mt-1.5 grid gap-x-6 gap-y-0.5 pl-7 text-xs text-muted-foreground sm:grid-cols-2">
        <RepositoryFact label={tr("Host")}>
          {host}
          {connection && ` · ${connection.name}`}
          {` · ${tr(visibilityWords[r.visibility])} · `}
          {rich("default {branch}", {
            branch: <span className="font-mono">{r.defaultBranch}</span>,
          })}
        </RepositoryFact>
        <RepositoryFact label={tr("Read")}>
          {r.lastSyncedAt
            ? relativeTime(r.lastSyncedAt)
            : tr("Reading its history…")}
        </RepositoryFact>
        <RepositoryFact label={tr("Webhooks")}>
          {connection?.status === "invalid" ? (
            <span className="text-destructive">
              {connection.lastError
                ? tr("The connection needs attention: {error}", {
                    error: trServer(connection.lastError),
                  })
                : tr("The connection needs attention.")}
            </span>
          ) : refusal ? (
            <span className="text-destructive">
              {tr("Last refused {time}: {reason}", {
                time: relativeTime(refusal.at),
                reason: refusal.text,
              })}
            </span>
          ) : connection?.lastWebhookAt ? (
            tr("last received {time}", {
              time: relativeTime(connection.lastWebhookAt),
            })
          ) : (
            <span className={attention}>
              {tr("None received yet; changes arrive every ten minutes")}
            </span>
          )}
        </RepositoryFact>
        <RepositoryFact label={tr("CI")}>
          {r.reportsChecks
            ? tr("{host} reports checks here", { host })
            : tr("No check reported for any commit yet")}
        </RepositoryFact>
      </dl>
      {r.lastSyncError && (
        <p className="mt-1 pl-7 text-xs text-destructive">
          {tr("Last read failed: {error}", {
            error: trServer(r.lastSyncError),
          })}
        </p>
      )}
    </li>
  );
}

function RepositoryFact({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex min-w-0 gap-2">
      <dt className="w-16 shrink-0">{label}</dt>
      <dd className="min-w-0">{children}</dd>
    </div>
  );
}
