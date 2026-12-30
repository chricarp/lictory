import { useMemo, useState, type ReactNode } from "react";
import { ArrowUpRight, ChevronRight } from "lucide-react";
import {
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
} from "@ui-sdk/react/collapsible";
import type { SessionEntity } from "@lictory/core/factory/entities";
import type { CodePullRequestEntity } from "@lictory/core/code/entities";
import { relativeTime } from "@lictory/core/lib/work-items";
import { useElementWidth } from "@lictory/platform/components/discussions/width";
import { Markdown } from "@lictory/platform/components/items/markdown";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import {
  PullRequestHeader,
  PullRequestStateChip,
} from "@lictory/platform/components/review/pull-request-header";
import { BranchChip } from "@lictory/platform/components/review/flow-ui";
import { Actor, AgentActor } from "@lictory/platform/components/identity/actor";
import {
  useFactory,
  useWorkItemSessions,
} from "@lictory/platform/components/factory/store";
import {
  conversationsOf,
  inConversation,
} from "@lictory/platform/components/factory/conversation";
import { useDecider } from "@lictory/platform/components/factory/parts";
import { startableAgents } from "@lictory/platform/components/factory/start-session-defaults";
import { useMaySteer } from "@lictory/platform/components/shell/approval-request";
import { useLoginOwner } from "@lictory/platform/components/code/store";
import {
  changeNoun,
  providerLabels,
  shortSha,
} from "@lictory/platform/components/code/parts";
import { HostLogin } from "@lictory/platform/components/code/host-login";
import {
  pullRequestSnapshot,
  useAnnouncePullRequests,
} from "@lictory/platform/components/code/announce";
import {
  sendBackRefusal,
  useSendBack,
} from "@lictory/platform/components/code/send-back";
import {
  Merge,
  Discussion,
  Merger,
  Reviews,
  useCanWork,
} from "@lictory/platform/components/code/change-decision";
import {
  FilesChanged,
  SendBackBar,
  useFiles,
} from "@lictory/platform/components/code/change-files";
import { tr, trc } from "@lictory/core/i18n/text";
import { rich } from "@lictory/core/i18n/rich";

// From this width (`@min-[58rem]/change`) the decision stands beside the diff.
const BESIDE = 928;

// Both the item's Changes and the pull request's own page use this panel.
// Approval waits until the diff on screen belongs to the current commit.

export function PullRequestPanel({
  pr,
  workItem,
  aside,
  footer,
  seed,
  onSentBack,
}: {
  pr: CodePullRequestEntity;
  // On its item's page: the item, which already says what it is about.
  workItem?: { id: string; title: string };
  // Beside the change, under the decision: what was asked, the evidence.
  aside?: ReactNode;
  // Under the files.
  footer?: ReactNode;
  // Opens the composer with these words, when nothing is written in it yet.
  seed?: { text: string } | null;
  onSentBack: (session: SessionEntity) => void;
}) {
  const { userId } = useWorkspace();
  const { agentById } = useFactory();
  const noun = changeNoun(pr.provider);
  // Check results and the merge are announced while the change is open.
  const snapshot = useMemo(
    () => [pullRequestSnapshot(pr, noun, userId)],
    [pr, noun, userId],
  );
  useAnnouncePullRequests(snapshot);
  const files = useFiles(pr);
  const sendBack = useSendBack(
    { pullRequestId: pr.id, workItemId: workItem?.id },
    onSentBack,
  );
  const { offered, refusal, revising } = useSendBackOffer(pr, workItem?.id);
  const canSendBack = offered && !refusal;
  const agent = pr.agentId ? agentById.get(pr.agentId) : undefined;
  const agentName = agent?.name ?? tr("the agent");
  const [panel, setPanel] = useState<HTMLElement | null>(null);
  const width = useElementWidth(panel);
  const beside = width === 0 || width >= BESIDE;
  const decision = revising ? (
    <p role="status" className="p-3 text-[13px] text-muted-foreground">
      {tr("Waiting for the revised change.")}
    </p>
  ) : (
    <Merge key={pr.headSha} pr={pr} seen={files.shown} />
  );
  return (
    <div ref={setPanel} className="@container/change h-full">
      {/* Wide: the change and the decision about it scroll apart, so the
          merge is in reach from any line. Narrow: one page, which the
          decision leads, so nobody scrolls the whole diff to reach it. */}
      <div
        data-change-scroll
        className="h-full overflow-y-auto @min-[58rem]/change:flex @min-[58rem]/change:overflow-hidden"
      >
        <div className="flex min-w-0 flex-col @min-[58rem]/change:h-full @min-[58rem]/change:flex-1 @min-[58rem]/change:overflow-y-auto">
          <div className="mx-auto w-full max-w-6xl flex-1 space-y-5 px-4 py-5 sm:px-6">
            {workItem ? (
              <ChangeSummary pr={pr} title={workItem.title} />
            ) : (
              <PullRequestHeader
                title={pr.title}
                state={stateOf(pr)}
                author={<Author pr={pr} />}
                mergedBy={<Merger pr={pr} />}
                base={pr.baseBranch}
                head={pr.headBranch}
                meta={<HeadFacts pr={pr} />}
              />
            )}
            {!beside && decision}
            <Description pr={pr} open={!workItem} />
            <FilesChanged
              files={files}
              pr={pr}
              agentName={agentName}
              sendBack={canSendBack ? sendBack : null}
            />
            {footer}
          </div>
          {canSendBack && (
            <SendBackBar
              key={seed?.text}
              agentName={agentName}
              sendBack={sendBack}
              seed={seed?.text}
            />
          )}
          {offered && refusal && (
            <p
              data-send-back-refusal
              className="sticky bottom-0 z-30 border-t bg-background px-4 py-3 text-[13px] text-muted-foreground sm:px-6"
            >
              {refusal}
            </p>
          )}
        </div>
        <aside
          aria-label={tr("Decision and evidence")}
          className="space-y-4 border-t bg-shell/60 p-4 @min-[58rem]/change:h-full @min-[58rem]/change:w-80 @min-[58rem]/change:shrink-0 @min-[58rem]/change:overflow-y-auto @min-[58rem]/change:border-t-0 @min-[58rem]/change:border-l @min-[86rem]/change:w-96"
        >
          {beside && decision}
          {aside}
          <Reviews pr={pr} />
          {pr.webUrl && <Discussion pr={pr} seen={files.shown} />}
        </aside>
      </div>
    </div>
  );
}

const stateOf = (pr: CodePullRequestEntity) =>
  pr.state === "open" && pr.draft ? ("draft" as const) : pr.state;

function Author({ pr }: { pr: CodePullRequestEntity }) {
  const { agentById } = useFactory();
  const agent = pr.agentId ? agentById.get(pr.agentId) : undefined;
  const member = useLoginOwner(pr.authorLogin);
  return agent ? (
    <AgentActor agent={agent} ownerId={pr.openedById} size={20} />
  ) : !member && pr.openedById ? (
    <Actor userId={pr.openedById} size={20} />
  ) : (
    <HostLogin login={pr.authorLogin} provider={pr.provider} />
  );
}

// Each dot travels with the fact after it, so a wrap never leaves a dot
// dangling at a line's end.
function HeadFacts({ pr }: { pr: CodePullRequestEntity }) {
  return (
    <>
      {/* Lictory keeps this change itself: there is nowhere to look a commit
          up. */}
      {pr.provider !== "lictory" && (
        <span className="whitespace-nowrap max-sm:hidden">
          <span aria-hidden>· </span>
          {rich("commit {commit}", {
            commit: (
              <code className="font-mono text-xs">{shortSha(pr.headSha)}</code>
            ),
          })}
        </span>
      )}
      <span className="whitespace-nowrap">
        <span aria-hidden className="max-sm:hidden">
          ·{" "}
        </span>
        {trc("feminine", "updated {time}", {
          time: relativeTime(pr.hostUpdatedAt),
        })}
      </span>
    </>
  );
}

// The change under its item's title: one quiet line, and its own title only
// when that says something else.
function ChangeSummary({
  pr,
  title,
}: {
  pr: CodePullRequestEntity;
  title: string;
}) {
  return (
    <header
      data-pull-request-header
      className="flex min-w-0 items-start gap-3 text-xs text-muted-foreground"
    >
      <div className="min-w-0 flex-1">
        {!pr.title.toLowerCase().includes(title.toLowerCase()) && (
          <p className="mb-1.5 text-[15px] leading-6 font-semibold wrap-break-word text-foreground">
            {pr.title}
          </p>
        )}
        <div className="flex min-h-6 flex-wrap items-center gap-x-2 gap-y-1.5 [--actor-ring:var(--background)]">
          <PullRequestStateChip state={stateOf(pr)} />
          <h2 className="font-medium text-foreground">
            <span className="sr-only">
              {pr.provider === "lictory"
                ? trc("noun", "Change")
                : tr("Pull request")}{" "}
            </span>
            #{pr.number}
          </h2>
          <span className="inline-flex min-w-0 items-center font-medium text-foreground">
            <Author pr={pr} />
          </span>
          {pr.provider !== "lictory" && (
            <span className="inline-flex min-w-0 items-center gap-1.5">
              <BranchChip name={pr.headBranch} />
              <span aria-label={tr("into")}>→</span>
              <BranchChip name={pr.baseBranch} />
            </span>
          )}
          <span className="inline-flex flex-wrap items-center gap-x-1.5">
            <HeadFacts pr={pr} />
          </span>
        </div>
      </div>
      {pr.webUrl && (
        <a
          href={pr.webUrl}
          target="_blank"
          rel="noreferrer"
          className="inline-flex h-6 shrink-0 items-center gap-1 rounded-md px-1.5 font-medium focus-ring outline-none hover:bg-muted hover:text-foreground"
        >
          <span className="max-sm:sr-only">
            {tr("Open on {host}", { host: providerLabels[pr.provider] })}
          </span>
          <ArrowUpRight className="size-3.5" aria-hidden />
        </a>
      )}
    </header>
  );
}

function Description({
  pr,
  open,
}: {
  pr: CodePullRequestEntity;
  open: boolean;
}) {
  if (!pr.bodyExcerpt)
    return open ? (
      <p className="text-[13px] text-muted-foreground">
        {tr("No description.")}
      </p>
    ) : null;
  const text = (
    <Markdown source={pr.bodyExcerpt} className="text-sm leading-6" />
  );
  if (open) return <section aria-label={tr("Description")}>{text}</section>;
  return (
    <Collapsible>
      <CollapsibleTrigger className="group flex h-7 items-center gap-1.5 rounded-md pr-2 text-[13px] text-muted-foreground focus-ring outline-none hover:text-foreground">
        <ChevronRight
          aria-hidden
          className="size-3.5 transition-transform group-data-open:rotate-90"
        />
        {tr("Description")}
      </CollapsibleTrigger>
      <CollapsiblePanel className="pt-2 pl-5">{text}</CollapsiblePanel>
    </Collapsible>
  );
}

// Offered where an agent wrote it, it is open, and this person works in its
// project; refused, in words, while the agent would not take it from them.
function useSendBackOffer(
  pr: CodePullRequestEntity,
  workItemId: string | undefined,
) {
  const canWork = useCanWork(pr);
  const { userId } = useWorkspace();
  const { agentById, sessions: known } = useFactory();
  const ofItem = useWorkItemSessions(workItemId ?? "", !!workItemId);
  const decider = useDecider();
  const maySteer = useMaySteer();
  const agent = pr.agentId ? agentById.get(pr.agentId) : undefined;
  const conversation = conversationsOf(
    workItemId ? ofItem.sessions : known,
  ).find((c) => inConversation(c, pr.agentSessionId));
  const latest = conversation?.latest;
  return {
    revising:
      pr.provider === "lictory" &&
      pr.state === "open" &&
      latest &&
      (!latest.completedAt ||
        (latest.status === "completed" &&
          latest.headSha &&
          latest.headSha !== pr.headSha)),
    offered: canWork && pr.state === "open" && Boolean(agent ?? latest),
    refusal: sendBackRefusal({
      sessions: conversation?.sessions ?? [],
      agentName: agent?.name ?? tr("The agent"),
      mine: (session) => maySteer(session, agent),
      decider: (session) => decider(session, agent),
      canStart: !!agent && startableAgents([agent], userId).length > 0,
    }),
  };
}
