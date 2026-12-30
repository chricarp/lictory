import { useState } from "react";
import {
  Bot,
  CircleAlert,
  CircleCheck,
  CircleDashed,
  ExternalLink,
  GitPullRequest,
} from "lucide-react";
import { Textarea } from "@ui-sdk/react/textarea";
import { callCapability } from "@lictory/core/capabilities/client";
import {
  autonomyLevelMeta,
  type ClaimEntity,
  type DoneCheckResult,
  type DoneEvaluationEntity,
} from "@lictory/core/claims/contracts";
import { canOverrideDoneCheck } from "@lictory/core/contracts/protocol";
import { cn } from "@lictory/core/lib/utils";
import { paths } from "@lictory/core/lib/paths";
import { relativeTime } from "@lictory/core/lib/work-items";
import { Button } from "@lictory/ui/button";
import { Dialog } from "@lictory/ui/dialog";
import { SectionLabel } from "@lictory/ui/primitives";
import { StatusChip } from "@lictory/ui/status-chip";
import {
  activeStatuses,
  firstName,
  sessionState,
  type SessionState,
} from "@lictory/platform/lib/session-state";
import { SessionStateChip } from "@lictory/platform/components/shell/session-chip";
import { ClaimOwner } from "@lictory/platform/components/claims/claim-badge";
import {
  claimState,
  deliveredEvidence,
  type DeliveredEvidence,
} from "@lictory/platform/components/claims/claim-state";
import { Link } from "@lictory/platform/lib/navigation";
import { useItem } from "@lictory/platform/components/items/item-context";
import { waitsForRunner } from "@lictory/core/factory/entities";
import { factoryPaths } from "@lictory/platform/components/factory/paths";
import {
  useFactory,
  useSession,
} from "@lictory/platform/components/factory/store";
import { useAnnounceChange } from "@lictory/platform/components/shell/announcer";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import { useShell } from "@lictory/platform/components/workspace/shell";
import { startableAgents } from "@lictory/platform/components/factory/start-session-defaults";
import {
  leaseLeft,
  leaseLeftLabel,
  useAgentLabel,
  useAgents,
  useAutonomy,
  useClaimability,
  useLiveClaims,
} from "@lictory/platform/components/claims/claims";
import {
  errorText,
  msg,
  tr,
  trc,
  trServer,
  type Message,
} from "@lictory/core/i18n/text";
import { rich } from "@lictory/core/i18n/rich";

// The claim's state chip and when it changed.
function ClaimStateLine({
  claim,
  state,
}: {
  claim: ClaimEntity;
  state: SessionState;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <SessionStateChip state={state} />
      <span className="text-xs text-muted-foreground">
        {claim.sessionWaitingSince
          ? tr("since {time}", {
              time: relativeTime(claim.sessionWaitingSince),
            })
          : tr("claimed {time}", { time: relativeTime(claim.claimedAt) })}
      </span>
    </div>
  );
}

function LeaseLine({ claim }: { claim: ClaimEntity }) {
  return (
    <p className="text-xs text-muted-foreground">
      {leaseLeft(claim) > 0
        ? tr("Lease ends in {time}", { time: leaseLeftLabel(claim) })
        : tr("Lease ended; returning to the queue")}
    </p>
  );
}

// A claim held by a session: while the session runs the claim reads as it
// does; once the session completed, the claim holds the item for delivery
// (until the Definition of Done passes), so it says Completed, not Running.
function ClaimSessionState({
  claim,
  sessionId,
  state,
}: {
  claim: ClaimEntity;
  sessionId: string;
  state: SessionState;
}) {
  const { session } = useSession(sessionId);
  const ended = session && !activeStatuses.includes(session.status);
  // Still queued: it waits for a runner, so no lease counts down.
  if (session?.status === "queued")
    return (
      <>
        <ClaimStateLine claim={claim} state={state} />
        <p className="text-xs text-muted-foreground">
          <StartingSession sessionId={sessionId} />
        </p>
      </>
    );
  if (!ended)
    return (
      <>
        <ClaimStateLine claim={claim} state={state} />
        {claim.state === "active" && <LeaseLine claim={claim} />}
      </>
    );
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <SessionStateChip state={sessionState(session)} />
        <span className="text-xs text-muted-foreground">
          {session.completedAt && relativeTime(session.completedAt)}
        </span>
      </div>
      {leaseLeft(claim) > 0 && (
        <p className="text-xs text-muted-foreground">
          {tr("Held for the Definition of Done up to {time} more", {
            time: leaseLeftLabel(claim),
          })}
        </p>
      )}
    </>
  );
}

// A claim's session before it runs: starting, queued for a runner slot, or
// queued with no online runner that can run its agent (it would otherwise
// wait silently).
function StartingSession({ sessionId }: { sessionId: string }) {
  const { organization } = useWorkspace();
  const { session } = useSession(sessionId);
  const { runners, agentById } = useFactory();
  const agent = session ? agentById.get(session.agentId) : undefined;
  if (!session || !waitsForRunner(session, agent, runners))
    return session?.status === "queued"
      ? tr("Queued for a machine")
      : tr("Session starting");
  return (
    <>
      {rich("Queued: no online machine can run {name}. <link>Machines</link>", {
        name: agent?.name ?? tr("its agent"),
        link: (text) => (
          <Link
            href={factoryPaths.machines(organization.slug)}
            className="rounded-sm text-foreground underline underline-offset-2 focus-ring outline-none"
          >
            {text}
          </Link>
        ),
      })}
    </>
  );
}

const textareaClass =
  "w-full resize-y rounded-md border border-input bg-card px-3 py-2 text-[13px] outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/15";

// Who holds the item (an agent acting for a person), what the lease says
// and whether it waits on people; or, unclaimed, whether agents may claim it
// and why not.
export function ClaimPanel() {
  const { item, project, userId, canChangeProperties, readOnly } = useItem();
  const { organization, canManage, items, directory, memberName } =
    useWorkspace();
  const claim = useLiveClaims().get(item.id);
  const { sessions, runners, agentById } = useFactory();
  // Its session still queued: the claim reads Queued (or No runner), here
  // and in what is announced.
  const queuedSession = claim?.agentSessionId
    ? sessions.find(
        (s) => s.id === claim.agentSessionId && s.status === "queued",
      )
    : undefined;
  const queued = queuedSession
    ? {
        noRunner: waitsForRunner(
          queuedSession,
          agentById.get(queuedSession.agentId),
          runners,
        ),
      }
    : null;
  const label = useAgentLabel();
  const verdict = useClaimability()(item);
  const { policy } = useAutonomy(project.id);
  const [releasing, setReleasing] = useState(false);
  // An agent claiming the item, waiting on people or letting it go is
  // announced while the item is open.
  useAnnounceChange(
    item.id,
    claim
      ? `${claim.agentName}\u0000${claimState(claim, null, queued).label}`
      : "",
    (previous, next) => {
      const [agent = "", state = ""] = next.split("\u0000");
      if (!next)
        return tr("{agent} released the item", {
          agent: previous.split("\u0000")[0]!,
        });
      if (!previous) return tr("{agent} claimed the item", { agent });
      return `${agent}: ${state}`;
    },
  );
  // Work still being refined belongs to readiness and the delivery scope
  // panel; the factory speaks up once only the scope decision, a blocker or
  // a claim is left.
  if (
    !claim &&
    !verdict.claimable &&
    verdict.stage !== "blocked" &&
    !(verdict.stage === "needs_agreement" && item.refinementState === "ready")
  )
    return null;
  const canRelease =
    !readOnly &&
    (claim?.ownerId === userId || canChangeProperties || canManage(project.id));
  const keyOf = (id: string) => {
    const other = items.find((i) => i.id === id);
    const key = directory.projects.find((p) => p.id === other?.projectId)?.key;
    return other && key ? `${key}-${other.number}` : undefined;
  };
  const owner = claim ? memberName(claim.ownerId) : "";
  const state = claim ? claimState(claim, owner, queued) : null;
  const sessionId = claim?.agentSessionId;
  return (
    <section
      aria-label={tr("Agent claim")}
      data-rail-section="claim"
      className="scroll-mt-4"
    >
      <div className="mb-2 flex items-center gap-2">
        <SectionLabel>{tr("Agents")}</SectionLabel>
        <span className="text-xs text-muted-foreground">
          {tr(autonomyLevelMeta[policy.level].label)}
        </span>
        <Link
          href={paths.factoryQueue(organization.slug, project.key)}
          className="ml-auto rounded-sm text-xs text-muted-foreground focus-ring outline-none hover:text-foreground"
        >
          {tr("Queue")}
        </Link>
      </div>
      {claim && state ? (
        <div className="space-y-2 text-[13px]">
          {/* One owner line: the agent, the person it acts for and, when
              the item is someone else's, whose work it is. It wraps rather
              than truncating the agent's name. */}
          <ClaimOwnerWithAgent claim={claim} assigneeId={item.assigneeId} />
          {claim.agentSessionId && !claim.sessionWaitingSince ? (
            <ClaimSessionState
              claim={claim}
              sessionId={claim.agentSessionId}
              state={state}
            />
          ) : (
            <ClaimStateLine claim={claim} state={state} />
          )}
          {claim.sessionWaitingSince && sessionId ? (
            <p className="text-xs text-muted-foreground">
              {rich(
                "Waiting on {name}'s answer. <link>Open the session</link>",
                {
                  name: firstName(owner),
                  link: (text) => (
                    <Link
                      href={paths.factorySession(organization.slug, sessionId)}
                      className="rounded-sm text-foreground underline underline-offset-2 focus-ring outline-none"
                    >
                      {text}
                    </Link>
                  ),
                },
              )}
            </p>
          ) : claim.state === "waiting" || claim.waitingThreadIds.length ? (
            <p className="text-xs text-muted-foreground">
              {tr(
                {
                  one: "Asked a question about the specification; resumes once resolved.",
                  other:
                    "Asked {count} questions about the specification; resumes once resolved.",
                },
                { count: claim.waitingThreadIds.length },
              )}
            </p>
          ) : claim.state === "starting" ? (
            <p className="text-xs text-muted-foreground">
              {claim.agentSessionId ? (
                <StartingSession sessionId={claim.agentSessionId} />
              ) : (
                tr("Session starting")
              )}
            </p>
          ) : claim.agentSessionId ? null : (
            <LeaseLine claim={claim} />
          )}
          {claim.lastProgress && (
            <blockquote className="border-l-2 pl-2 text-xs text-foreground/80">
              {trServer(claim.lastProgress)}
              {claim.lastProgressAt && (
                <span className="block text-muted-foreground">
                  {relativeTime(claim.lastProgressAt)}
                </span>
              )}
            </blockquote>
          )}
          {canRelease && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => setReleasing(true)}
            >
              {tr("Release claim…")}
            </Button>
          )}
        </div>
      ) : verdict.claimable ? (
        <div className="space-y-2">
          <p className="flex items-start gap-1.5 text-[13px]">
            <CircleCheck
              aria-hidden
              className="mt-0.5 size-4 shrink-0 text-success"
            />
            <span>
              {tr("Agents can claim this now.")}
              {policy.level !== "assist" && (
                <span className="text-muted-foreground">
                  {" "}
                  {tr("{level} dispatches it.", {
                    level: tr(autonomyLevelMeta[policy.level].label),
                  })}
                </span>
              )}
            </span>
          </p>
          {!readOnly && !item.archivedAt && (
            <StartAgentAction itemId={item.id} userId={userId} />
          )}
        </div>
      ) : (
        <ul className="space-y-1.5">
          {verdict.reasons.map((reason) => (
            <li
              key={reason.code}
              className="flex items-start gap-1.5 text-[13px] leading-5"
            >
              <CircleDashed
                aria-hidden
                className="mt-0.5 size-4 shrink-0 text-muted-foreground"
              />
              <span className="min-w-0">
                {reason.message}
                {reason.itemIds?.map((id) => {
                  const key = keyOf(id);
                  return key ? (
                    <Link
                      key={id}
                      href={paths.itemByKey(organization.slug, key)}
                      className="ml-1 text-xs underline underline-offset-2 hover:text-foreground"
                    >
                      {tr("Open {key}", { key })}
                    </Link>
                  ) : null;
                })}
              </span>
            </li>
          ))}
        </ul>
      )}
      {releasing && claim && (
        <ReleaseDialog
          claimId={claim.id}
          agent={label(claim)}
          onClose={() => setReleasing(false)}
        />
      )}
    </section>
  );
}

function StartAgentAction({
  itemId,
  userId,
}: {
  itemId: string;
  userId: string;
}) {
  const { openStartSession } = useShell();
  const agents = useAgents();
  const { directory, items } = useWorkspace();
  const projectId = items.find((i) => i.id === itemId)?.projectId;
  if (
    !startableAgents(agents.values(), userId, { directory, projectId }).length
  )
    return null;
  return (
    <Button
      size="sm"
      variant="outline"
      onClick={() => openStartSession(itemId)}
    >
      <Bot className="size-3.5" aria-hidden />
      {tr("Start agent")}
    </Button>
  );
}

// The claim's owner line with the agent's avatar (read only for a claimed
// item, so unclaimed items subscribe to nothing more).
function ClaimOwnerWithAgent({
  claim,
  assigneeId,
}: {
  claim: ClaimEntity;
  assigneeId: string | null;
}) {
  const agent = useAgents().get(claim.agentId);
  return (
    <ClaimOwner
      claim={claim}
      agent={agent}
      assigneeId={assigneeId}
      size={20}
      className="flex-wrap text-[13px]"
    />
  );
}

export function ReleaseDialog({
  claimId,
  agent,
  onClose,
}: {
  claimId: string;
  agent: string;
  onClose: () => void;
}) {
  const { organization } = useWorkspace();
  const [note, setNote] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  const release = async () => {
    setPending(true);
    setError(undefined);
    try {
      await callCapability("releaseClaim", {
        organizationId: organization.id,
        claimId,
        ...(note.trim() ? { note: note.trim() } : {}),
      });
      onClose();
    } catch (e) {
      setError(errorText(e, tr("The claim was not released.")));
      setPending(false);
    }
  };
  return (
    <Dialog
      title={tr("Release this claim?")}
      description={tr(
        "The item returns to its earlier status and waits for a retry; {agent}'s session keeps running.",
        { agent },
      )}
      onClose={onClose}
      onSubmit={() => void release()}
      footer={
        <>
          <Button type="button" variant="ghost" onClick={onClose}>
            {tr("Cancel")}
          </Button>
          <Button type="submit" disabled={pending}>
            {pending ? tr("Releasing…") : tr("Release claim")}
          </Button>
        </>
      }
    >
      <label className="block text-[13px]">
        <span className="font-medium">{tr("Note (optional)")}</span>
        <Textarea
          data-autofocus
          rows={3}
          maxLength={2000}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder={tr("Why it is released")}
          className={cn("mt-1", textareaClass)}
        />
      </label>
      {error && (
        <p role="alert" className="mt-2 text-xs text-destructive">
          {error}
        </p>
      )}
    </Dialog>
  );
}

const pullRequestStateLabel: Record<"open" | "merged" | "closed", Message> = {
  open: msg("Open", "pull request"),
  merged: msg("Merged", "pull request"),
  closed: msg("Closed", "pull request"),
};

// A sign-off's name is a person's; the other checks are named by Lictory.
const checkName = (check: Pick<DoneCheckResult, "kind" | "label">) =>
  check.kind === "acceptance_verified" ? check.label : trServer(check.label);

// The delivery twin of readiness: what must be true before the item is
// Done, from evidence. Shown while work is in progress or claimed, and on a
// Done item as the evidence it was delivered on.
export function DefinitionOfDonePanel() {
  const { item, project, entities, activity } = useItem();
  const { organization, delivery } = useWorkspace();
  const evaluation = entities.find(
    (e): e is DoneEvaluationEntity =>
      e.type === "doneEvaluation" && e.workItemId === item.id,
  );
  // A check passing (or failing again) is announced while the item is open.
  useAnnounceChange(
    item.id,
    evaluation?.checks
      .map((c) => `${c.passed ? "+" : "-"}${checkName(c)}`)
      .join("\u0000"),
    (previous, next) => {
      const before = new Set(previous.split("\u0000"));
      const changed = next
        .split("\u0000")
        .filter((c) => c && !before.has(c))
        .map((c) =>
          c.startsWith("+")
            ? tr("{check}: met", { check: c.slice(1) })
            : tr("{check}: not met", { check: c.slice(1) }),
        );
      return changed.length
        ? tr("Definition of Done: {checks}", { checks: changed.join("; ") })
        : null;
    },
  );
  if (!evaluation) {
    const done = delivery.statuses.get(item.statusId)?.category === "done";
    const delivered = done ? deliveredEvidence(activity) : undefined;
    return delivered ? <DeliveredPanel evidence={delivered} /> : null;
  }
  const { checks } = evaluation;
  const passed = checks.filter((c) => c.passed).length;
  return (
    <section
      aria-label={tr("Definition of Done")}
      data-rail-section="done"
      className="scroll-mt-4"
    >
      <div className="mb-2 flex items-center gap-2">
        <SectionLabel>{tr("Definition of Done")}</SectionLabel>
        {checks.length > 0 && (
          <span
            className={cn(
              "text-xs tabular-nums",
              passed === checks.length
                ? "text-success"
                : "text-muted-foreground",
            )}
          >
            {tr("{passed} / {total} checks", { passed, total: checks.length })}
          </span>
        )}
      </div>
      {checks.length > 0 && (
        <div aria-hidden className="mb-3 flex gap-1">
          {checks.map((c) => (
            <span
              key={c.key}
              className={cn(
                "h-1.5 flex-1 rounded-full",
                c.passed ? "bg-success" : "inset-ring inset-ring-input",
              )}
            />
          ))}
        </div>
      )}
      {checks.length === 0 ? (
        <p className="text-[13px] text-muted-foreground">
          {tr("No checks: people move work to Done by hand.")}
        </p>
      ) : (
        <ul className="space-y-1.5">
          {checks.map((check) => (
            <DoneCheckRow
              key={check.key}
              check={check}
              evaluation={evaluation}
            />
          ))}
        </ul>
      )}
      {!evaluation.code.connected && evaluation.code.explanation && (
        <p className="mt-2 text-xs text-muted-foreground">
          {trServer(evaluation.code.explanation)}
        </p>
      )}
      {evaluation.code.pullRequests.length > 0 && (
        <ul className="mt-3 space-y-1">
          {evaluation.code.pullRequests.map((pr) => (
            <li
              key={pr.id}
              className="flex items-center gap-1.5 text-xs text-muted-foreground"
            >
              <GitPullRequest aria-hidden className="size-3.5 shrink-0" />
              {pr.url ? (
                <a
                  href={pr.url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex min-w-0 items-center gap-1 truncate hover:text-foreground"
                >
                  <span className="truncate">{pr.title}</span>
                  <ExternalLink aria-hidden className="size-3 shrink-0" />
                </a>
              ) : (
                <span className="truncate">{pr.title}</span>
              )}
              <StatusChip
                tone={
                  pr.state === "merged"
                    ? "merged"
                    : pr.state === "open"
                      ? "success"
                      : "neutral"
                }
                className="ml-auto"
              >
                {trc("pull request", pullRequestStateLabel[pr.state])}
              </StatusChip>
            </li>
          ))}
        </ul>
      )}
      {evaluation.held && (
        <p className="mt-2 flex items-start gap-1.5 text-xs text-foreground">
          <CircleAlert
            aria-hidden
            className="mt-px size-3.5 shrink-0 text-warning"
          />
          {trServer(evaluation.held)}
        </p>
      )}
      <p className="mt-2 text-xs text-muted-foreground">
        {evaluation.passed
          ? tr("Every check passes.")
          : tr("Moves to Done when every check passes.")}{" "}
        <Link
          href={paths.projectSettings(organization.slug, project.key, "done")}
          className="underline underline-offset-2 hover:text-foreground"
        >
          {tr("Definition of Done")}
        </Link>
      </p>
    </section>
  );
}

// A Done item: the checks that passed when its Definition of Done moved it
// to Done, and the pull requests they read. History, not a live evaluation.
function DeliveredPanel({ evidence }: { evidence: DeliveredEvidence }) {
  return (
    <section
      aria-label={tr("Definition of Done")}
      data-rail-section="done"
      className="scroll-mt-4"
    >
      <div className="mb-2 flex items-center gap-2">
        <SectionLabel>{tr("Definition of Done")}</SectionLabel>
        <span className="text-xs text-success tabular-nums">
          {tr("{passed} / {total} checks", {
            passed: evidence.checks.length,
            total: evidence.checks.length,
          })}
        </span>
      </div>
      <ul className="space-y-1.5">
        {evidence.checks.map((check) => (
          <li
            key={check.key}
            data-done-check="passed"
            className="flex items-start gap-2 text-[13px] leading-5"
          >
            <CircleCheck
              role="img"
              aria-label={tr("Passed")}
              className="mt-0.5 size-4 shrink-0 text-success"
            />
            <div className="min-w-0 flex-1">
              <p>{trServer(check.label)}</p>
              {(check.overridden || check.detail) && (
                <p className="text-xs text-muted-foreground">
                  {check.overridden
                    ? tr("Passed by hand.")
                    : trServer(check.detail ?? "")}
                </p>
              )}
            </div>
          </li>
        ))}
      </ul>
      {evidence.pullRequests.length > 0 && (
        <ul className="mt-3 space-y-1">
          {evidence.pullRequests.map((pr) => (
            <li
              key={`${pr.title}:${pr.headSha}`}
              className="flex items-center gap-1.5 text-xs text-muted-foreground"
            >
              <GitPullRequest aria-hidden className="size-3.5 shrink-0" />
              {pr.url ? (
                <a
                  href={pr.url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex min-w-0 items-center gap-1 truncate hover:text-foreground"
                >
                  <span className="truncate">{pr.title}</span>
                  <ExternalLink aria-hidden className="size-3 shrink-0" />
                </a>
              ) : (
                <span className="truncate">{pr.title}</span>
              )}
              <StatusChip
                tone={pr.state === "merged" ? "merged" : "neutral"}
                className="ml-auto"
              >
                {trc("pull request", pullRequestStateLabel[pr.state])}
              </StatusChip>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-2 text-xs text-muted-foreground">
        {tr("Every check passed {time}.", { time: relativeTime(evidence.at) })}
      </p>
    </section>
  );
}

function DoneCheckRow({
  check,
  evaluation,
}: {
  check: DoneCheckResult;
  evaluation: DoneEvaluationEntity;
}) {
  const { item, userId, readOnly, memberName, disciplineName, capabilities } =
    useItem();
  const { organization, directory } = useWorkspace();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  const [overriding, setOverriding] = useState(false);
  const signOff = check.signOff;
  const reviewers = new Set(
    signOff
      ? directory.disciplines
          .filter(
            (d) =>
              d.projectId === item.projectId &&
              !d.archivedAt &&
              (!signOff.disciplineIds.length ||
                signOff.disciplineIds.includes(d.id)),
          )
          .flatMap((d) => d.userIds)
      : [],
  );
  const eligible = reviewers.has(userId);
  const call = async (name: string, input: Record<string, unknown>) => {
    setPending(true);
    setError(undefined);
    try {
      await callCapability(name, {
        organizationId: organization.id,
        workItemId: item.id,
        checkId: check.key,
        ...input,
      });
    } catch (e) {
      setError(errorText(e, tr("The change was not saved.")));
    } finally {
      setPending(false);
    }
  };
  // Without a code host every code check fails for the same reason; the
  // panel says it once, below the list.
  const detail =
    !evaluation.code.connected && check.detail === evaluation.code.explanation
      ? undefined
      : check.detail;
  return (
    <li
      data-done-check={check.passed ? "passed" : "open"}
      className="flex items-start gap-2 text-[13px] leading-5"
    >
      {check.passed ? (
        <CircleCheck
          role="img"
          aria-label={tr("Passed")}
          className="mt-0.5 size-4 shrink-0 text-success"
        />
      ) : (
        <CircleDashed
          role="img"
          aria-label={tr("Not passed yet")}
          className="mt-0.5 size-4 shrink-0 text-muted-foreground"
        />
      )}
      <div className="min-w-0 flex-1">
        <p className={cn(!check.passed && "text-foreground")}>
          {checkName(check)}
        </p>
        {/* The evidence behind the state, passed or not ("The code host
            has reported no checks for …"), unless it only repeats the
            label; a check passed by hand says who did instead. */}
        {detail &&
          !check.override &&
          detail.replace(/\.$/, "") !== check.label && (
            <p className="text-xs text-muted-foreground">{trServer(detail)}</p>
          )}
        {check.override && (
          <p className="text-xs text-muted-foreground">
            {tr("Passed by hand by {name} · {time}: “{reason}”", {
              name: memberName(check.override.by),
              time: relativeTime(check.override.at),
              reason: trServer(check.override.reason),
            })}
          </p>
        )}
        {signOff?.signedOffBy && (
          <p className="text-xs text-muted-foreground">
            {tr("Signed off by {name}", {
              name: memberName(signOff.signedOffBy),
            })}
            {signOff.signedOffAt && ` · ${relativeTime(signOff.signedOffAt)}`}
          </p>
        )}
        {signOff && !signOff.signedOffBy && !eligible && (
          <p className="text-xs text-muted-foreground">
            {organization.parts.work
              ? signOff.disciplineIds.length
                ? tr("Signed off by {names}.", {
                    names: signOff.disciplineIds
                      .map(disciplineName)
                      .join(` ${tr("or")} `),
                  })
                : tr("Signed off by anyone with a discipline in this project.")
              : reviewers.size
                ? tr("Waiting for {names}.", {
                    names: [...reviewers]
                      .map((id) => memberName(id))
                      .join(` ${tr("or")} `),
                  })
                : tr(
                    "No reviewer is available. Ask a project administrator to review this check.",
                  )}
          </p>
        )}
        {!readOnly && (
          <div className="mt-1 flex flex-wrap gap-1.5">
            {signOff && eligible && !check.override && (
              <Button
                size="sm"
                variant={signOff.signedOffBy ? "ghost" : "outline"}
                disabled={pending}
                onClick={() =>
                  void call("signOffDoneCheck", {
                    signedOff: !signOff.signedOffBy,
                  })
                }
              >
                {signOff.signedOffBy ? tr("Withdraw sign-off") : tr("Sign off")}
              </Button>
            )}
            {canOverrideDoneCheck(capabilities) &&
              (check.override ? (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={pending}
                  onClick={() =>
                    void call("overrideDoneCheck", { overridden: false })
                  }
                >
                  {tr("Withdraw override")}
                </Button>
              ) : (
                !check.passed && (
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={pending}
                    onClick={() => setOverriding(true)}
                  >
                    {tr("Pass by hand…")}
                  </Button>
                )
              ))}
          </div>
        )}
        {error && (
          <p role="alert" className="text-xs text-destructive">
            {error}
          </p>
        )}
      </div>
      {overriding && (
        <OverrideDialog
          check={check}
          revision={evaluation.revisionId}
          onClose={() => setOverriding(false)}
          onConfirm={async (reason) => {
            await call("overrideDoneCheck", { overridden: true, reason });
            setOverriding(false);
          }}
        />
      )}
    </li>
  );
}

function OverrideDialog({
  check,
  onClose,
  onConfirm,
}: {
  check: DoneCheckResult;
  revision: string | null;
  onClose: () => void;
  onConfirm: (reason: string) => Promise<void>;
}) {
  const [reason, setReason] = useState("");
  return (
    <Dialog
      title={tr("Pass “{check}” by hand?", { check: checkName(check) })}
      description={tr(
        "Counts as passed for this revision. Your name and reason are recorded.",
      )}
      onClose={onClose}
      onSubmit={() => {
        if (reason.trim()) void onConfirm(reason.trim());
      }}
      footer={
        <>
          <Button type="button" variant="ghost" onClick={onClose}>
            {tr("Cancel")}
          </Button>
          <Button type="submit" disabled={!reason.trim()}>
            {tr("Pass by hand")}
          </Button>
        </>
      }
    >
      <label className="block text-[13px]">
        <span className="font-medium">{tr("Reason")}</span>
        <Textarea
          data-autofocus
          rows={3}
          maxLength={1000}
          required
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder={tr("Why this check cannot pass from evidence")}
          className={cn("mt-1", textareaClass)}
        />
      </label>
    </Dialog>
  );
}
