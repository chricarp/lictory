import { Children, useEffect, useMemo, useState, type ReactNode } from "react";
import {
  Bot,
  CircleCheck,
  ListChecks,
  MessageCircleQuestion,
  OctagonPause,
  Settings2,
  UsersRound,
} from "lucide-react";
import { callCapability } from "@lictory/core/capabilities/client";
import type { Claimability } from "@lictory/core/claims/claimability";
import {
  autonomyLevelMeta,
  type ClaimEntity,
} from "@lictory/core/claims/contracts";
import type { WorkItem } from "@lictory/core/contracts/protocol";
import { paths } from "@lictory/core/lib/paths";
import {
  byRank,
  identifier,
  relativeTime,
  typeOf,
  type Project,
} from "@lictory/core/lib/work-items";
import { Button } from "@lictory/ui/button";
import { StatusChip } from "@lictory/ui/status-chip";
import { MissingState } from "@lictory/ui/status-page";
import { LoadingState } from "@lictory/ui/spinner";
import { Link } from "@lictory/platform/lib/navigation";
import { firstName } from "@lictory/platform/lib/session-state";
import { TypeIcon } from "@lictory/platform/components/items/icons";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import { useShell } from "@lictory/platform/components/workspace/shell";
import { useProject } from "@lictory/platform/components/workspace/project-gate";
import { PageHeader } from "@lictory/platform/components/shell/page-header";
import { Panel } from "@lictory/platform/components/shell/panel";
import { ListRow } from "@lictory/platform/components/shell/list-row";
import { ApprovalRequest } from "@lictory/platform/components/shell/approval-request";
import {
  ClaimBadge,
  ClaimOwner,
} from "@lictory/platform/components/claims/claim-badge";
import {
  claimWaitsOnPeople,
  leaseLeftLabel,
  useAgentLabel,
  useAutonomy,
  useClaimability,
  useLiveClaims,
} from "@lictory/platform/components/claims/claims";
import { ReleaseDialog } from "@lictory/platform/components/claims/item-panels";
import { useFactory } from "@lictory/platform/components/factory/store";
import { startableAgents } from "@lictory/platform/components/factory/start-session-defaults";
import { waitsForRunner } from "@lictory/core/factory/entities";
import { tr, trServer } from "@lictory/core/i18n/text";

type Dispatch = {
  workItemId: string;
  failures: number;
  held: boolean;
  nextAttemptAt: string;
  lastError: string;
  updatedAt: string;
};

// The factory's queue for one project (docs/internals/claims.md): what
// agents hold, what waits on people, what can be claimed now, what is left
// to people who already do it, and what is blocked and why. Everything here
// is computed from synchronized facts with the server's own claimability
// rule, so the queue never promises what a claim would refuse.
export function FactoryQueue() {
  const project = useProject();
  return <Queue project={project} />;
}

const PAGE = 50;

function Queue({ project }: { project: Project }) {
  const {
    items,
    view,
    organization,
    capabilitiesIn,
    canManage,
    userId,
    memberName,
    delivery,
  } = useWorkspace();
  const { agents, agentById, runnerById, runners, sessions } = useFactory();
  const { openStartSession } = useShell();
  const canStartAgent = startableAgents(agents, userId).length > 0;
  const claims = useLiveClaims();
  const verdictOf = useClaimability();
  const label = useAgentLabel();
  const { policy, stored } = useAutonomy(project.id);
  const [dispatch, setDispatch] = useState<Map<string, Dispatch>>(new Map());
  // Agents of the policy that could not start anything here now.
  const [releasing, setReleasing] = useState<ClaimEntity>();
  const canAct =
    capabilitiesIn(project.id).changeProperties || canManage(project.id);
  const [dispatchVersion, setDispatchVersion] = useState(0);
  // A claim that stays live can still become held (follow-ups used up):
  // its progress note changes with it.
  const claimProgress = [...claims.values()]
    .map((c) => `${c.id}:${c.lastProgressAt ?? ""}`)
    .join(",");
  // Backoff is the dispatcher's state, not synchronized: read it again when
  // claims change or after a retry.
  useEffect(() => {
    let current = true;
    callCapability<{ items: Dispatch[] }>("getDispatchState", {
      organizationId: organization.id,
      projectId: project.id,
    })
      .then((result) => {
        if (!current) return;
        setDispatch(new Map(result.items.map((d) => [d.workItemId, d])));
      })
      .catch(() => current && setDispatch(new Map()));
    return () => {
      current = false;
    };
  }, [
    organization.id,
    project.id,
    claims.size,
    claimProgress,
    dispatchVersion,
  ]);
  const groups = useMemo(() => {
    const claimed: { item: WorkItem; claim: ClaimEntity }[] = [];
    const waiting: { item: WorkItem; claim: ClaimEntity }[] = [];
    const agreement: { item: WorkItem; verdict: Claimability }[] = [];
    const claimable: WorkItem[] = [];
    const blocked: { item: WorkItem; verdict: Claimability }[] = [];
    for (const item of [...items].sort(byRank)) {
      if (item.projectId !== project.id || item.archivedAt) continue;
      const claim = claims.get(item.id);
      if (claim) {
        (claimWaitsOnPeople(claim) ? waiting : claimed).push({ item, claim });
        continue;
      }
      const verdict = verdictOf(item);
      if (verdict.claimable) claimable.push(item);
      else if (verdict.stage === "blocked") blocked.push({ item, verdict });
      // Agreement waits on people when the specification is ready and only
      // the scope decision is missing; earlier refinement is not the
      // factory's queue.
      else if (
        verdict.stage === "needs_agreement" &&
        item.refinementState === "ready"
      )
        agreement.push({ item, verdict });
    }
    return { claimed, waiting, agreement, claimable, blocked };
  }, [items, claims, verdictOf, project.id]);
  const live = groups.claimed.length + groups.waiting.length;
  // A claim whose session is still queued waits for a runner slot, or for
  // a runner at all when no online runner can take it: its row says so
  // instead of counting down a lease.
  const queuedOf = (claim: ClaimEntity) => {
    const session = claim.agentSessionId
      ? sessions.find((s) => s.id === claim.agentSessionId)
      : undefined;
    if (session?.status !== "queued") return null;
    return {
      noRunner: waitsForRunner(
        session,
        agentById.get(session.agentId),
        runners,
      ),
    };
  };
  const queuedLine = (claim: ClaimEntity) => {
    const queued = queuedOf(claim);
    if (!queued) return null;
    if (!queued.noRunner) return tr("Queued for a machine");
    const name = agentById.get(claim.agentId)?.name;
    return name
      ? tr("Queued: no online machine can run {name}", { name })
      : tr("Queued: no online machine can run its agent");
  };
  // Work a person owns stays theirs: the dispatcher gives an assigned item
  // only to an implementer acting for its assignee.
  const implementerOwners = new Set(
    policy.implementerAgentIds.map((id) => agentById.get(id)?.ownerId),
  );
  const leftTo = (item: WorkItem) =>
    policy.level !== "assist" &&
    item.assigneeId &&
    !implementerOwners.has(item.assigneeId)
      ? tr("Assigned to {name}", { name: memberName(item.assigneeId) })
      : undefined;
  // Work people already do, apart from what is blocked: an item the
  // policy leaves to its assignee, or one a person's pull request covers.
  // The strongest reason leads: whose it is, then the pull request, then
  // anything else that would also have to clear.
  const peopleOwn: { item: WorkItem; reason: string }[] = [];
  const claimableNow: WorkItem[] = [];
  const blockedNow: { item: WorkItem; reason: string }[] = [];
  for (const item of groups.claimable) {
    const why = leftTo(item);
    if (why) peopleOwn.push({ item, reason: why });
    else claimableNow.push(item);
  }
  for (const { item, verdict } of groups.blocked) {
    const linked = verdict.reasons.filter(
      (r) => r.code === "pull_request_linked",
    );
    if (!linked.length) {
      blockedNow.push({
        item,
        reason: verdict.reasons.map((r) => r.message).join(" "),
      });
      continue;
    }
    peopleOwn.push({
      item,
      reason: [
        ...(item.assigneeId
          ? [tr("Assigned to {name}.", { name: memberName(item.assigneeId) })]
          : []),
        ...linked,
        ...verdict.reasons.filter((r) => r.code !== "pull_request_linked"),
      ]
        .map((r) => (typeof r === "string" ? r : r.message))
        .join(" "),
    });
  }
  // Long reasons wrap to a second line on phones instead of being cut.
  const reasonText = (reason?: string) =>
    reason && (
      <span className="min-w-0 truncate max-sm:line-clamp-2 max-sm:whitespace-normal">
        {reason}
      </span>
    );
  const key = (item: WorkItem) => identifier(project, item.number);
  const href = (item: WorkItem) =>
    paths.item(organization.slug, project.key, key(item));
  const retry = async (workItemId: string) => {
    await callCapability("retryDispatch", {
      organizationId: organization.id,
      workItemId,
    }).catch(() => undefined);
    setDispatchVersion((v) => v + 1);
  };
  const loading = view.status === "hydrating" && items.length === 0;
  const settings = paths.projectSettings(
    organization.slug,
    project.key,
    "autonomy",
  );
  const sessionById = new Map(sessions.map((x) => [x.id, x]));
  const level = autonomyLevelMeta[policy.level];
  const nothing =
    live +
      groups.agreement.length +
      groups.claimable.length +
      groups.blocked.length ===
    0;
  const header = (
    <PageHeader
      title={tr("Agent queue")}
      icon={<ListChecks />}
      breadcrumbs={[
        {
          label: project.name,
          href: paths.project(organization.slug, project.key),
        },
      ]}
      description={[
        tr(level.summary),
        stored &&
          tr("Set {time} by {name}.", {
            time: relativeTime(stored.updatedAt),
            name: memberName(stored.updatedById),
          }),
      ]
        .filter(Boolean)
        .join(" ")}
      meta={
        <>
          <StatusChip tone={policy.level === "assist" ? "neutral" : "info"}>
            {tr(level.label)}
          </StatusChip>
          {policy.level !== "assist" && (
            <span className="tabular-nums">
              {tr("{live} of {total} sessions", {
                live,
                total: policy.maxConcurrentSessions,
              })}
            </span>
          )}
        </>
      }
      actions={
        <Button
          variant="ghost"
          size="sm"
          render={<Link href={settings} />}
          aria-label={tr("Autonomy settings")}
        >
          <Settings2 className="size-3.5" />
          <span className="max-sm:hidden">{tr("Autonomy settings")}</span>
        </Button>
      }
    />
  );
  if (loading)
    return (
      <div className="flex h-full flex-col">
        {header}
        <LoadingState label={tr("Opening the factory queue")} />
      </div>
    );
  if (nothing)
    return (
      <div className="flex h-full flex-col">
        {header}
        <div className="min-h-0 flex-1 overflow-y-auto">
          {policy.level === "assist" ? (
            <MissingState
              headingLevel={2}
              illustration="planning"
              icon={Bot}
              title={tr("Agents work here when asked")}
              action={
                <Button variant="secondary" render={<Link href={settings} />}>
                  {tr("Autonomy settings")}
                </Button>
              }
            >
              {tr(
                "Build dispatches ready work to agents; Autopilot also merges it.",
              )}
            </MissingState>
          ) : (
            <MissingState
              headingLevel={2}
              illustration="planning"
              icon={Bot}
              title={tr("Nothing to dispatch yet")}
              action={
                <Button
                  variant="secondary"
                  render={
                    <Link
                      href={
                        organization.parts.work
                          ? paths.backlog(organization.slug, project.key)
                          : paths.items(organization.slug, project.key)
                      }
                    />
                  }
                >
                  {organization.parts.work
                    ? tr("Open the backlog")
                    : tr("Open tasks")}
                </Button>
              }
            >
              {organization.parts.work
                ? tr("Ready work with accepted scope appears here.")
                : tr("Tasks ready for agents appear here.")}
            </MissingState>
          )}
        </div>
      </div>
    );
  const typeIcon = (item: WorkItem) => (
    <TypeIcon type={typeOf(delivery, item)} />
  );
  return (
    <div className="flex h-full flex-col">
      {header}
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-4xl space-y-4 px-4 py-6 sm:px-6">
          <Group
            title={tr("Waiting on people")}
            icon={<MessageCircleQuestion />}
            count={groups.waiting.length + groups.agreement.length}
          >
            {groups.waiting.map(({ item, claim }) => {
              const session = claim.agentSessionId
                ? sessionById.get(claim.agentSessionId)
                : undefined;
              const approval = session?.approvals[0];
              // An approval request reads the same as on Home and in the
              // Factory: what is asked, by whom, with Review to open the
              // evidence before deciding.
              if (session && approval && claim.sessionWaitingSince)
                return (
                  <ApprovalRequest
                    key={item.id}
                    compact
                    session={session}
                    approval={approval}
                    agent={agentById.get(session.agentId)}
                    runner={
                      session.runnerId
                        ? runnerById.get(session.runnerId)
                        : undefined
                    }
                  />
                );
              return (
                <ListRow
                  key={item.id}
                  href={href(item)}
                  leading={typeIcon(item)}
                  identifier={key(item)}
                  title={item.title}
                  meta={
                    claim.state === "waiting" || claim.waitingThreadIds.length
                      ? tr(
                          {
                            one: "{agent} asked a question about the specification",
                            other:
                              "{agent} asked {count} questions about the specification",
                          },
                          {
                            agent: claim.agentName,
                            count: claim.waitingThreadIds.length,
                          },
                        )
                      : tr("{agent} waits on {name}'s answer since {time}", {
                          agent: claim.agentName,
                          name: firstName(memberName(claim.ownerId)),
                          time: relativeTime(
                            claim.sessionWaitingSince ?? claim.claimedAt,
                          ),
                        })
                  }
                  chips={
                    <ClaimBadge claim={claim} assigneeId={item.assigneeId} />
                  }
                  actions={
                    claim.agentSessionId && (
                      <Button
                        size="sm"
                        variant="ghost"
                        render={
                          <Link
                            href={paths.factorySession(
                              organization.slug,
                              claim.agentSessionId,
                            )}
                          />
                        }
                      >
                        {tr("Open session")}
                      </Button>
                    )
                  }
                />
              );
            })}
            {groups.agreement.map(({ item, verdict }) => (
              <ListRow
                key={item.id}
                href={href(item)}
                leading={typeIcon(item)}
                identifier={key(item)}
                title={item.title}
                meta={reasonText(verdict.reasons[0]?.message)}
                chips={
                  <StatusChip tone="attention">{tr("Accept scope")}</StatusChip>
                }
              />
            ))}
          </Group>
          <Group
            title={tr("Claimed")}
            icon={<Bot />}
            count={groups.claimed.length}
          >
            {groups.claimed.map(({ item, claim }) => {
              // Every follow-up round is used: a person retries or pushes.
              const backoff = dispatch.get(item.id);
              const held =
                backoff?.held === true && backoff.updatedAt >= claim.claimedAt;
              const canRelease = canAct || claim.ownerId === userId;
              return (
                <ListRow
                  key={item.id}
                  href={href(item)}
                  leading={typeIcon(item)}
                  identifier={key(item)}
                  title={item.title}
                  meta={
                    <>
                      <ClaimOwner
                        claim={claim}
                        agent={agentById.get(claim.agentId)}
                        assigneeId={item.assigneeId}
                        className="shrink-0"
                      />
                      <span className="min-w-0 truncate">
                        {queuedLine(claim) ??
                          (claim.lastProgress
                            ? `${trServer(claim.lastProgress)} · ${relativeTime(claim.lastProgressAt ?? claim.claimedAt)}`
                            : claim.state === "active"
                              ? tr("Lease ends in {time}", {
                                  time: leaseLeftLabel(claim),
                                })
                              : tr("Claimed {time}", {
                                  time: relativeTime(claim.claimedAt),
                                }))}
                      </span>
                    </>
                  }
                  chips={
                    <>
                      {held && (
                        <StatusChip tone="attention">
                          {tr("Follow-ups held")}
                        </StatusChip>
                      )}
                      <ClaimBadge
                        claim={claim}
                        assigneeId={item.assigneeId}
                        queued={queuedOf(claim)}
                      />
                    </>
                  }
                  actions={
                    ((held && canAct) || canRelease) && (
                      <>
                        {held && canAct && (
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => void retry(item.id)}
                          >
                            {tr("Retry")}
                          </Button>
                        )}
                        {canRelease && (
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => setReleasing(claim)}
                          >
                            {tr("Release claim…")}
                          </Button>
                        )}
                      </>
                    )
                  }
                />
              );
            })}
          </Group>
          <Group
            title={tr("Claimable now")}
            icon={<CircleCheck />}
            count={claimableNow.length}
          >
            {claimableNow.map((item) => {
              const held = dispatch.get(item.id);
              return (
                <ListRow
                  key={item.id}
                  href={href(item)}
                  leading={typeIcon(item)}
                  identifier={key(item)}
                  title={item.title}
                  meta={
                    held &&
                    reasonText(
                      tr(
                        {
                          one: "{reason} ({count} failed start)",
                          other: "{reason} ({count} failed starts)",
                        },
                        {
                          reason: trServer(held.lastError),
                          count: held.failures,
                        },
                      ),
                    )
                  }
                  chips={
                    held &&
                    (held.held ? (
                      <StatusChip tone="attention">
                        {tr("Dispatch held")}
                      </StatusChip>
                    ) : (
                      <StatusChip>
                        {tr("Retrying {time}", {
                          time: relativeTime(held.nextAttemptAt),
                        })}
                      </StatusChip>
                    ))
                  }
                  actions={
                    (canStartAgent || (held && canAct)) && (
                      <>
                        {held && canAct && (
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => void retry(item.id)}
                          >
                            {tr("Retry")}
                          </Button>
                        )}
                        {canStartAgent && (
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => openStartSession(item.id)}
                          >
                            {tr("Start agent")}
                          </Button>
                        )}
                      </>
                    )
                  }
                />
              );
            })}
          </Group>
          <Group
            title={tr("Left to people")}
            icon={<UsersRound />}
            count={peopleOwn.length}
            note={tr(
              "A person can still start an agent on any of these from the item.",
            )}
          >
            {peopleOwn.map(({ item, reason }) => (
              <ListRow
                key={item.id}
                href={href(item)}
                leading={typeIcon(item)}
                identifier={key(item)}
                title={item.title}
                meta={reasonText(reason)}
              />
            ))}
          </Group>
          <Group
            title={tr("Blocked")}
            icon={<OctagonPause />}
            count={blockedNow.length}
          >
            {blockedNow.map(({ item, reason }) => (
              <ListRow
                key={item.id}
                href={href(item)}
                leading={typeIcon(item)}
                identifier={key(item)}
                title={item.title}
                meta={reasonText(reason)}
              />
            ))}
          </Group>
        </div>
      </div>
      {releasing && (
        <ReleaseDialog
          claimId={releasing.id}
          agent={label(releasing)}
          onClose={() => setReleasing(undefined)}
        />
      )}
    </div>
  );
}

// A panel of the queue. Empty groups are not shown (the page says when
// nothing at all is queued); long ones show the first page of rows.
function Group({
  title,
  icon,
  count,
  note,
  children,
}: {
  title: string;
  icon: ReactNode;
  count: number;
  // One line under the rows that holds for all of them, said once
  // instead of on every row.
  note?: string;
  children: ReactNode;
}) {
  const [all, setAll] = useState(false);
  const rows = Children.toArray(children);
  const shown = all ? rows : rows.slice(0, PAGE);
  return (
    <Panel title={title} icon={icon} count={count}>
      {rows.length > 0 && shown}
      {rows.length > shown.length && (
        <li className="px-3.5 py-2">
          <Button size="sm" variant="ghost" onClick={() => setAll(true)}>
            {tr("Show all {count}", { count: rows.length })}
          </Button>
        </li>
      )}
      {note && rows.length > 0 && (
        <li className="px-3.5 py-2 text-xs text-muted-foreground">{note}</li>
      )}
    </Panel>
  );
}
