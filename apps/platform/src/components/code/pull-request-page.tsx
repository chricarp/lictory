import { useCallback } from "react";
import { ArrowUpRight } from "lucide-react";
import type { SessionEntity } from "@lictory/core/factory/entities";
import { paths } from "@lictory/core/lib/paths";
import { identifier } from "@lictory/core/lib/work-items";
import { Button } from "@lictory/ui/button";
import { LoadingState } from "@lictory/ui/spinner";
import { MissingState } from "@lictory/ui/status-page";
import {
  Link,
  Redirect,
  useParams,
  useRouter,
} from "@lictory/platform/lib/navigation";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import { PageHeader } from "@lictory/platform/components/shell/page-header";
import {
  changeNoun,
  codePaths,
  providerLabels,
} from "@lictory/platform/components/code/parts";
import { PullRequestEvidence } from "@lictory/platform/components/code/pull-request-evidence";
import { PullRequestPanel } from "@lictory/platform/components/code/pull-request-panel";
import { useCodePullRequest } from "@lictory/platform/components/code/store";
import { tr } from "@lictory/core/i18n/text";

// The page of a pull request that delivers no item, or several: one that
// delivers a single item opens that item's Changes, where its work is.
export function PullRequestPage() {
  const { pr: pullRequestId = "" } = useParams<{ pr: string }>();
  const { organization, items, projects, view } = useWorkspace();
  const router = useRouter();
  const { pullRequest: pr, complete } = useCodePullRequest(pullRequestId);
  const org = organization.slug;
  const openSession = useCallback(
    (session: SessionEntity) =>
      router.push(paths.factorySession(org, session.id)),
    [router, org],
  );
  const back = { label: tr("Back to Code"), href: codePaths.index(org) };
  const linked = [...new Set(pr?.links.map((l) => l.workItemId))];
  const item =
    linked.length === 1 ? items.find((i) => i.id === linked[0]) : undefined;
  const project = projects.find((p) => p.id === item?.projectId);
  if (pr && item && project)
    return (
      <Redirect
        href={paths.item(
          org,
          project.key,
          identifier(project, item.number),
          new URLSearchParams({ tab: "changes", change: pr.id }),
        )}
      />
    );
  // Its item may still be on its way.
  if (!pr || (linked.length === 1 && view.status === "hydrating"))
    return (
      <div className="flex h-full flex-col">
        <PageHeader title={tr("Pull request")} back={back} />
        {complete && !pr ? (
          <MissingState
            illustration="search"
            headingLevel={2}
            title={tr("This pull request is unavailable")}
            action={
              <Button variant="secondary" render={<Link href={back.href} />}>
                {tr("Back to Code")}
              </Button>
            }
          />
        ) : (
          <LoadingState label={tr("Loading the pull request")} />
        )}
      </div>
    );
  const noun = changeNoun(pr.provider);
  return (
    <div className="flex h-full flex-col">
      <PageHeader
        title={`${noun.charAt(0).toUpperCase()}${noun.slice(1)} #${pr.number}`}
        back={back}
        meta={
          <span className="truncate font-mono text-xs">
            {pr.repositoryFullName}
          </span>
        }
        actions={
          // On phones the link is its icon, so the bar never wraps.
          pr.webUrl && (
            <a
              href={pr.webUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs font-medium text-muted-foreground focus-ring outline-none hover:bg-muted hover:text-foreground max-sm:size-8 max-sm:justify-center max-sm:px-0"
            >
              <span className="max-sm:sr-only">
                {tr("Open on {host}", { host: providerLabels[pr.provider] })}
              </span>
              <ArrowUpRight className="size-3.5" aria-hidden />
            </a>
          )
        }
      />
      <div className="min-h-0 flex-1">
        <PullRequestPanel
          key={pr.id}
          pr={pr}
          aside={<PullRequestEvidence pr={pr} />}
          onSentBack={openSession}
        />
      </div>
    </div>
  );
}
