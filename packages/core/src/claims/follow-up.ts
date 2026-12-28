import { and, asc, eq, inArray, ne, notInArray, type SQL } from "drizzle-orm";
import * as s from "@lictory/core/db/schema";
import { capabilitiesOf } from "@lictory/core/contracts/protocol";
import type { DirectoryProjection } from "@lictory/core/contracts/projection";
import { claim as claimMachine } from "@lictory/core/contracts/state-machines";
import {
  effectiveAutonomy,
  policyStarter,
} from "@lictory/core/claims/contracts";
import {
  agentNameIn,
  claimPorts,
  type FactoryAgent,
  type FollowUpLaunch,
  type SessionLaunchResult,
} from "@lictory/core/claims/ports";
import { claimOrganizationEntities } from "@lictory/core/claims/projections";
import {
  CLAIM_LEASE_MS,
  claimDetail,
  recordActivity,
  type ClaimRow,
} from "@lictory/core/claims/records";
import { DELIVERY_HOLD_MS } from "@lictory/core/claims/session-follow";
import {
  isHeld,
  projectClaims,
  recordDispatchFailure,
} from "@lictory/core/claims/service";
import { requireStep } from "@lictory/core/domain/errors";
import { lock, type Tx } from "@lictory/core/domain/service";
import { tr } from "@lictory/core/i18n/text";

// Follow-ups (docs/internals/claims.md#follow-ups): in a Build or Autopilot
// project, when the one open pull request of a claimed item has failing
// required checks or requested changes on its head, and the claim's
// session has ended, the dispatcher starts one more session for the same
// agent on the pull request's branch. One per claim and head, at most
// `MAX_FOLLOW_UPS` per claim; then the item is held until a person
// retries.

const MAX_FOLLOW_UPS = 3;

const FOLLOW_UP = "claim_follow_up";
const HELD = "claim_follow_up_held";

type Roster = DirectoryProjection;
type PolicyRow = typeof s.autonomyPolicy.$inferSelect;

export type DispatchPolicy = {
  level: "build" | "autopilot";
  setById: string;
  label: string;
};

// What an autonomy policy may start in one project: the agents it names
// that can still work there (dispatchable, an online runner may take their
// sessions and start them in the project's repository, in scope, their owner
// changes properties), and how starts are attributed. Null for Assist, an
// archived project or a policy with no such agent.
export function dispatchPolicy(
  row: PolicyRow,
  roster: Roster,
  agents: FactoryAgent[],
) {
  if (row.level === "assist") return null;
  const policy = effectiveAutonomy(row);
  const project = roster.projects.find((p) => p.id === row.projectId);
  if (!project || project.archivedAt) return null;
  const implementers = policy.implementerAgentIds
    .map((id) => agents.find((a) => a.id === id))
    .filter(
      (a): a is FactoryAgent =>
        Boolean(a) &&
        a!.dispatchable &&
        // No online runner can take its session: starting one would only
        // move the item to started (or spend a follow-up round) while
        // nothing works on it.
        a!.runnable &&
        (!a!.projectIds || a!.projectIds.includes(project.id)) &&
        capabilitiesOf(roster, a!.ownerId, project.id).changeProperties,
    );
  if (!implementers.length) return null;
  const level = row.level === "autopilot" ? "autopilot" : "build";
  const dispatchedBy: DispatchPolicy = {
    level,
    setById: row.updatedById,
    label: policyStarter(
      { level, setById: row.updatedById },
      roster.members.find((m) => m.id === row.updatedById)?.name ??
        roster.formerMembers.find((m) => m.id === row.updatedById)?.name ??
        tr("a former member"),
    ),
  };
  return { policy, project, implementers, dispatchedBy };
}

// The agents a dispatcher run may start sessions for, and how many more
// each can take before its limit of sessions at once (its queued and
// working sessions count; docs/internals/factory.md#limits). A run's
// follow-ups and new reservations draw on the same count.
export type DispatchAgents = {
  agents: FactoryAgent[];
  spare: Map<string, { left: number }>;
};

export async function dispatchAgents(
  tx: Tx,
  organizationId: string,
  now: Date,
): Promise<DispatchAgents> {
  const agents = await claimPorts().agents.agents(tx, organizationId, now);
  return {
    agents,
    spare: new Map(agents.map((a) => [a.id, { left: a.spareSessions }])),
  };
}

export type FollowUpPlan = {
  claimId: string;
  organizationId: string;
  projectId: string;
  workItemId: string;
  itemKey: string;
  agentId: string;
  ownerId: string;
  policy: DispatchPolicy;
  followUp: FollowUpLaunch;
};

// The idempotency key of a follow-up: one session per claim and head.
export const followUpKey = (plan: FollowUpPlan) =>
  `follow-up:${plan.claimId}:${plan.followUp.pullRequestId}:${plan.followUp.headSha}`;

// The follow-ups a claim already had, since a person last retried.
function historyOf(
  rows: { action: string; detail: Record<string, unknown> | null }[],
  claim: ClaimRow,
) {
  let rounds = 0;
  const heads = new Set<string>();
  const hostAnswered = new Set<string>();
  for (const row of rows) {
    if (row.action === "dispatch_retried") {
      rounds = 0;
      continue;
    }
    const d = row.detail ?? {};
    if (d.claimId !== claim.id) continue;
    rounds++;
    heads.add(`${String(d.pullRequestId)}:${String(d.headSha)}`);
    if (d.hostChangesRequested === true)
      hostAnswered.add(String(d.pullRequestId));
  }
  return { rounds, heads, hostAnswered };
}

const listed = (names: string[]) =>
  names.length > 3
    ? tr("{names} and {count} more", {
        names: names.slice(0, 3).join(", "),
        count: names.length - 3,
      })
    : names.join(", ");

// One line for people: why the agent was sent back (or why it was not).
function followUpReason(followUp: FollowUpLaunch) {
  return [
    followUp.failingChecks.length
      ? tr("failing checks: {checks}", {
          checks: listed(followUp.failingChecks),
        })
      : null,
    followUp.changesRequested.length
      ? tr("changes requested by {names}", {
          names: listed([
            ...new Set(followUp.changesRequested.map((r) => r.by)),
          ]),
        })
      : null,
    followUp.hostChangesRequested
      ? tr("changes requested on the code host")
      : null,
  ]
    .filter(Boolean)
    .join("; ");
}

/**
 * Plans the follow-ups of an organization's claimed work, inside the
 * dispatcher's locked transaction (after the Definition of Done was
 * followed). Holds the items whose claim used every round. Reads only
 * Lictory's rows: the code evidence is the mirror.
 */
export async function planFollowUps(
  tx: Tx,
  organizationId: string,
  roster: Roster,
  now: Date,
  { agents, spare }: DispatchAgents,
): Promise<FollowUpPlan[]> {
  const claims = await tx
    .select()
    .from(s.workItemClaim)
    .where(
      and(
        eq(s.workItemClaim.organizationId, organizationId),
        eq(s.workItemClaim.state, "active"),
      ),
    );
  if (!claims.length) return [];
  const policyRows = await tx
    .select()
    .from(s.autonomyPolicy)
    .where(
      and(
        eq(s.autonomyPolicy.organizationId, organizationId),
        ne(s.autonomyPolicy.level, "assist"),
        inArray(s.autonomyPolicy.projectId, [
          ...new Set(claims.map((c) => c.projectId)),
        ]),
      ),
    );
  if (!policyRows.length) return [];
  const policies = new Map(
    policyRows.flatMap((row) => {
      const p = dispatchPolicy(row, roster, agents);
      return p ? [[row.projectId, p] as const] : [];
    }),
  );
  // Agents the policy still names, whose last session completed: one that
  // runs or waits is still at work, and a failed or canceled one releases
  // the claim (followSessionEnd), which a follow-up must not outrun. The
  // last session is the newest of the claim's session and the sessions
  // continuing it (a person's continuation, an earlier follow-up): while
  // one of them is queued or at work, nothing else starts on the branch.
  const named = claims.filter(
    (c) =>
      c.agentSessionId &&
      policies.get(c.projectId)?.implementers.some((a) => a.id === c.agentId),
  );
  if (!named.length) return [];
  const last = await newestSessions(
    tx,
    organizationId,
    named.map((c) => c.agentSessionId!),
  );
  const idle = named.filter((c) => {
    const session = last.get(c.agentSessionId!);
    return !session || session.status === "completed";
  });
  if (!idle.length) return [];
  const itemIds = idle.map((c) => c.workItemId);
  const [backoff, history, items, evidence] = await Promise.all([
    tx
      .select()
      .from(s.dispatchBackoff)
      .where(
        and(
          eq(s.dispatchBackoff.organizationId, organizationId),
          inArray(s.dispatchBackoff.workItemId, itemIds),
        ),
      ),
    tx
      .select({
        workItemId: s.activity.workItemId,
        action: s.activity.action,
        detail: s.activity.detail,
      })
      .from(s.activity)
      .where(
        and(
          eq(s.activity.organizationId, organizationId),
          inArray(s.activity.workItemId, itemIds),
          inArray(s.activity.action, [FOLLOW_UP, "dispatch_retried"]),
        ),
      )
      .orderBy(asc(s.activity.createdAt)),
    tx
      .select({
        id: s.workItem.id,
        number: s.workItem.number,
        key: s.project.key,
      })
      .from(s.workItem)
      .innerJoin(
        s.project,
        and(
          eq(s.project.organizationId, s.workItem.organizationId),
          eq(s.project.id, s.workItem.projectId),
        ),
      )
      .where(
        and(
          eq(s.workItem.organizationId, organizationId),
          inArray(s.workItem.id, itemIds),
        ),
      ),
    claimPorts().evidence.evidence(tx, organizationId, itemIds),
  ]);
  const plans: FollowUpPlan[] = [];
  for (const claim of idle) {
    // Backoff from before this claim (failed dispatches) is not its own.
    const waiting = backoff.find(
      (b) =>
        b.workItemId === claim.workItemId && b.updatedAt >= claim.createdAt,
    );
    if (waiting && (isHeld(waiting) || waiting.nextAttemptAt > now)) continue;
    const code = evidence.get(claim.workItemId);
    if (!code?.connected) continue;
    const open = code.pullRequests.filter((p) => p.state === "open");
    if (open.length !== 1) continue;
    const pr = open[0]!;
    // Only the agent's own pull request, ready for review, once CI on its
    // head finished.
    // The branch the claim's sessions pushed: a follow-up continues the
    // last of them there, and never another branch.
    const session = last.get(claim.agentSessionId!);
    if (
      !pr.headSha ||
      !pr.branch ||
      pr.draft ||
      pr.agentId !== claim.agentId ||
      pr.checks.pending.length ||
      (session &&
        (session.branch !== pr.branch.head ||
          (session.repositoryId !== null &&
            session.repositoryId !== pr.branch.repositoryId)))
    )
      continue;
    const past = historyOf(
      history.filter((h) => h.workItemId === claim.workItemId),
      claim,
    );
    if (past.heads.has(`${pr.id}:${pr.headSha}`)) continue;
    const changesRequested = (pr.changesRequested ?? []).map((r) => ({
      by:
        (r.agentId
          ? (agentNameIn(agents, r.agentId, claim.projectId) ?? tr("An agent"))
          : r.agentName) ??
        roster.members.find((m) => m.id === r.userId)?.name ??
        roster.formerMembers.find((m) => m.id === r.userId)?.name ??
        "A reviewer",
      body: r.body,
    }));
    // The host's decision stays "changes requested" across new commits
    // until someone reviews again: it sends the agent back once per pull
    // request.
    const hostChangesRequested =
      pr.hostChangesRequested === true && !past.hostAnswered.has(pr.id);
    if (
      !pr.checks.failing.length &&
      !changesRequested.length &&
      !hostChangesRequested
    )
      continue;
    const item = items.find((i) => i.id === claim.workItemId);
    const policy = policies.get(claim.projectId)!;
    const followUp: FollowUpLaunch = {
      continues: session?.id ?? claim.agentSessionId!,
      pullRequestId: pr.id,
      number: pr.number ?? null,
      title: pr.title,
      url: pr.url,
      headSha: pr.headSha,
      repositoryId: pr.branch.repositoryId,
      branch: pr.branch.head,
      baseBranch: pr.branch.base,
      round: past.rounds + 1,
      rounds: MAX_FOLLOW_UPS,
      failingChecks: pr.checks.failing,
      changesRequested,
      hostChangesRequested,
    };
    if (past.rounds >= MAX_FOLLOW_UPS) {
      await holdFollowUps(tx, claim, followUp, policy.dispatchedBy, now);
      continue;
    }
    // An agent working its limit of sessions at once is sent back on a
    // later run, once a session ends: the round is not used meanwhile.
    const free = spare.get(claim.agentId);
    if (!free || free.left <= 0) continue;
    free.left--;
    plans.push({
      claimId: claim.id,
      organizationId,
      projectId: claim.projectId,
      workItemId: claim.workItemId,
      itemKey: item ? `${item.key}-${item.number}` : claim.workItemId,
      agentId: claim.agentId,
      ownerId: claim.ownerId,
      policy: policy.dispatchedBy,
      followUp,
    });
  }
  return plans;
}

// The newest session of each chain: the session itself, or the session
// continuing it (of a continuation…), by the session the chain starts
// from. A continuation that failed or was canceled continues nothing: its
// parent can be continued again. Missing sessions are left out.
async function newestSessions(
  tx: Tx,
  organizationId: string,
  sessionIds: string[],
) {
  const sessions = (where: SQL | undefined) =>
    tx
      .select({
        id: s.agentSession.id,
        parent: s.agentSession.parentSessionId,
        status: s.agentSession.status,
        branch: s.agentSession.branch,
        repositoryId: s.agentSession.repositoryId,
      })
      .from(s.agentSession)
      .where(and(eq(s.agentSession.organizationId, organizationId), where));
  const newest = new Map(
    (await sessions(inArray(s.agentSession.id, sessionIds))).map((row) => [
      row.id,
      row,
    ]),
  );
  // Only a completed session can be continued, so only those are followed.
  let open = [...newest.keys()];
  for (let depth = 0; depth < 50 && open.length; depth++) {
    const ends = open.filter((id) => newest.get(id)!.status === "completed");
    if (!ends.length) break;
    const next = await sessions(
      and(
        inArray(
          s.agentSession.parentSessionId,
          ends.map((id) => newest.get(id)!.id),
        ),
        notInArray(s.agentSession.status, ["failed", "canceled"]),
      ),
    );
    open = [];
    for (const id of ends) {
      const child = next.find((n) => n.parent === newest.get(id)!.id);
      if (!child) continue;
      newest.set(id, child);
      open.push(id);
    }
  }
  return newest;
}

// Every round is used and the pull request still fails: the claim keeps
// the item (a person can push the fix, or release it), the item is held
// until a person retries, and the claim and the history say why. Once:
// a held item is not planned again.
async function holdFollowUps(
  tx: Tx,
  claim: ClaimRow,
  followUp: FollowUpLaunch,
  policy: DispatchPolicy,
  now: Date,
) {
  const before = await claimOrganizationEntities(
    tx,
    claim.organizationId,
    claim.projectId,
  );
  const values = {
    count: MAX_FOLLOW_UPS,
    reason: followUpReason(followUp),
    agent: claim.agentName,
  };
  const reason = followUp.number
    ? tr(
        "{count} follow-ups did not fix {pullRequest} ({reason}). Push a fix, or retry to send {agent} back.",
        { ...values, pullRequest: `#${followUp.number}` },
      )
    : tr(
        "{count} follow-ups did not fix the pull request ({reason}). Push a fix, or retry to send {agent} back.",
        values,
      );
  await recordDispatchFailure(
    tx,
    claim.organizationId,
    claim.workItemId,
    reason,
    now,
    { hold: true },
  );
  requireStep(claimMachine, claim.state, "report");
  await tx
    .update(s.workItemClaim)
    .set({ lastProgress: reason, lastProgressAt: now })
    .where(
      and(
        eq(s.workItemClaim.organizationId, claim.organizationId),
        eq(s.workItemClaim.id, claim.id),
      ),
    );
  await recordActivity(tx, {
    organizationId: claim.organizationId,
    projectId: claim.projectId,
    workItemId: claim.workItemId,
    actorId: claim.ownerId,
    action: HELD,
    detail: {
      ...claimDetail(claim),
      pullRequestId: followUp.pullRequestId,
      number: followUp.number,
      title: followUp.title,
      headSha: followUp.headSha,
      rounds: MAX_FOLLOW_UPS,
      reason: followUpReason(followUp),
      automation: "dispatcher",
      policy: { level: policy.level, setById: policy.setById },
      policyLabel: policy.label,
    },
    at: now,
  });
  await projectClaims(tx, claim.organizationId, claim.projectId, before);
}

/**
 * Settles one follow-up launch under the organization lock. A started
 * session becomes the claim's session (the claim follows it from now on:
 * kept when it completes, released when it fails or a person cancels it)
 * and the item's history records the round; a refusal backs the item off
 * like a failed dispatch. Idempotent per claim and head.
 */
export async function settleFollowUp(
  tx: Tx,
  plan: FollowUpPlan,
  result: SessionLaunchResult,
  now: Date,
): Promise<"started" | "refused" | "gone" | "duplicate"> {
  const { organizationId, projectId, followUp } = plan;
  await lock(tx, organizationId);
  const [claim] = await tx
    .select()
    .from(s.workItemClaim)
    .where(
      and(
        eq(s.workItemClaim.organizationId, organizationId),
        eq(s.workItemClaim.id, plan.claimId),
      ),
    );
  if (claim?.state !== "active") {
    // Released while the session started: tell the session.
    if (claim && result.started)
      await claimPorts().resumer.resume(tx, {
        kind: "claim_ended",
        organizationId,
        claimId: claim.id,
        agentSessionId: result.sessionId,
        workItemId: claim.workItemId,
        state: claim.state === "completed" ? "completed" : "released",
        reason: claim.endReason ?? "released",
      });
    return "gone";
  }
  const recorded = await tx
    .select({ detail: s.activity.detail })
    .from(s.activity)
    .where(
      and(
        eq(s.activity.organizationId, organizationId),
        eq(s.activity.workItemId, claim.workItemId),
        eq(s.activity.action, FOLLOW_UP),
      ),
    );
  if (
    recorded.some(
      (r) =>
        r.detail?.claimId === claim.id &&
        r.detail?.pullRequestId === followUp.pullRequestId &&
        r.detail?.headSha === followUp.headSha,
    )
  )
    return "duplicate";
  const before = await claimOrganizationEntities(tx, organizationId, projectId);
  const pullRequest = followUp.number ? `#${followUp.number}` : null;
  // The session may have moved before this transaction: read it under the
  // lock. One that already ended unsuccessfully never becomes the claim's
  // (followSessionEnd found no claim for it): it counts as a refusal, and
  // a person's cancel holds the item.
  const [session] = result.started
    ? await tx
        .select({ status: s.agentSession.status })
        .from(s.agentSession)
        .where(
          and(
            eq(s.agentSession.organizationId, organizationId),
            eq(s.agentSession.id, result.sessionId),
          ),
        )
    : [];
  const refusal = !result.started
    ? { reason: result.reason, hold: !result.retryable }
    : session?.status === "canceled"
      ? {
          reason: tr("its session was canceled. Retry to send the agent back."),
          hold: true,
        }
      : session?.status === "failed"
        ? { reason: tr("its session failed."), hold: false }
        : null;
  if (refusal) {
    const reason = pullRequest
      ? tr("Follow-up on {pullRequest}: {reason}", {
          pullRequest,
          reason: refusal.reason,
        })
      : tr("Follow-up on its pull request: {reason}", {
          reason: refusal.reason,
        });
    const backoff = await recordDispatchFailure(
      tx,
      organizationId,
      claim.workItemId,
      reason,
      now,
      { hold: refusal.hold },
    );
    requireStep(claimMachine, claim.state, "report");
    await tx
      .update(s.workItemClaim)
      .set({ lastProgress: reason.slice(0, 2000), lastProgressAt: now })
      .where(
        and(
          eq(s.workItemClaim.organizationId, organizationId),
          eq(s.workItemClaim.id, claim.id),
        ),
      );
    await recordActivity(tx, {
      organizationId,
      projectId,
      workItemId: claim.workItemId,
      actorId: claim.ownerId,
      action: "claim_dispatch_failed",
      detail: {
        ...claimDetail(claim),
        reason,
        failures: backoff.failures,
        held: backoff.held,
        nextAttemptAt: backoff.held
          ? null
          : backoff.nextAttemptAt.toISOString(),
        pullRequestId: followUp.pullRequestId,
        headSha: followUp.headSha,
        automation: "dispatcher",
      },
      at: now,
    });
    await projectClaims(tx, organizationId, projectId, before);
    return "refused";
  }
  if (!result.started) return "refused";
  requireStep(claimMachine, claim.state, "renew");
  const note = pullRequest
    ? tr("Following up on {pullRequest}: {reason}.", {
        pullRequest,
        reason: followUpReason(followUp),
      })
    : tr("Following up on its pull request: {reason}.", {
        reason: followUpReason(followUp),
      });
  // The claim follows the new session from here: its runner renews a
  // working lease as for a first start; a session that already completed
  // gets the delivery hold followSessionEnd would have given it.
  const status = session?.status;
  await tx
    .update(s.workItemClaim)
    .set({
      agentSessionId: result.sessionId,
      lastProgress: note,
      lastProgressAt: now,
      leaseExpiresAt: new Date(
        now.getTime() +
          (status === "completed" ? DELIVERY_HOLD_MS : CLAIM_LEASE_MS),
      ),
      sessionWaitingSince: status === "waiting" ? now : null,
    })
    .where(
      and(
        eq(s.workItemClaim.organizationId, organizationId),
        eq(s.workItemClaim.id, claim.id),
      ),
    );
  await recordActivity(tx, {
    organizationId,
    projectId,
    workItemId: claim.workItemId,
    actorId: claim.ownerId,
    action: FOLLOW_UP,
    detail: {
      ...claimDetail({ ...claim, agentSessionId: result.sessionId }),
      previousSessionId: claim.agentSessionId,
      pullRequestId: followUp.pullRequestId,
      number: followUp.number,
      title: followUp.title,
      url: followUp.url,
      headSha: followUp.headSha,
      round: followUp.round,
      rounds: followUp.rounds,
      failingChecks: followUp.failingChecks,
      reviewers: [...new Set(followUp.changesRequested.map((r) => r.by))],
      hostChangesRequested: followUp.hostChangesRequested,
      automation: "dispatcher",
      performedVia: "runner",
      policy: { level: plan.policy.level, setById: plan.policy.setById },
      policyLabel: plan.policy.label,
    },
    at: now,
  });
  // A started round ends the claim's run of refused starts.
  await tx
    .delete(s.dispatchBackoff)
    .where(
      and(
        eq(s.dispatchBackoff.organizationId, organizationId),
        eq(s.dispatchBackoff.workItemId, claim.workItemId),
      ),
    );
  await projectClaims(tx, organizationId, projectId, before);
  return "started";
}
