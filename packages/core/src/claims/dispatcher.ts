import { and, asc, eq, inArray, ne, sql } from "drizzle-orm";
import * as s from "@lictory/core/db/schema";
import { claim as claimMachine } from "@lictory/core/contracts/state-machines";
import { claimability } from "@lictory/core/claims/claimability";
import {
  dispatchPolicy,
  followUpKey,
  dispatchAgents,
  planFollowUps,
  type DispatchAgents,
  settleFollowUp,
  type DispatchPolicy,
  type FollowUpPlan,
} from "@lictory/core/claims/follow-up";
import {
  claimPorts,
  type SessionLaunchResult,
} from "@lictory/core/claims/ports";
import { claimOrganizationEntities } from "@lictory/core/claims/projections";
import { followItemClaim } from "@lictory/core/claims/follow";
import {
  CLAIM_LEASE_MS,
  STARTING_LEASE_MS,
  claimDetail,
  endClaim,
  recordActivity,
} from "@lictory/core/claims/records";
import {
  derivedMutationId,
  expireStaleClaims,
  followDefinitionOfDone,
  isHeld,
  projectClaims,
  projectFacts,
  recordDispatchFailure,
  renewQueuedSessionClaims,
} from "@lictory/core/claims/service";
import { requireStep } from "@lictory/core/domain/errors";
import { partOn } from "@lictory/core/domain/part-filter";
import {
  applyMutation,
  lock,
  organizationDirectory,
  type Database,
  type Tx,
} from "@lictory/core/domain/service";
import { PROTOCOL } from "@lictory/core/contracts/protocol";
import { tr } from "@lictory/core/i18n/text";

// The factory dispatcher (docs/internals/claims.md#the-dispatcher):
// deterministic worker code, not a model. Each run, per organization under
// its lock: expire claims whose lease ran out, follow the Definition of Done
// of claimed work (completions and Autopilot merges), then reserve claimable
// items in rank order for Build and Autopilot projects up to their
// concurrency limit, and plan follow-ups on claimed work whose pull request
// fails (claims/follow-up.ts). Sessions are launched outside any transaction and each
// launch is settled in its own. A reservation is a claim, so the database's
// one-live-claim-per-item index makes a second session for one item
// impossible, whichever worker runs.

type Reservation = {
  claimId: string;
  organizationId: string;
  projectId: string;
  workItemId: string;
  itemKey: string;
  agentId: string;
  ownerId: string;
  // The policy that dispatched it and the administrator who set it: the
  // start is attributed to them, the owner stays accountable.
  policy: DispatchPolicy;
};

// Organizations with something for the dispatcher to do: live claims, or a
// project on Build or Autopilot where an agent may run. Without claims the
// dispatcher only reserves new work, and only for implementers an online
// runner can run (`dispatchPolicy`), so an organization whose runners are
// all offline is not visited: idle organizations cost nothing per round.
async function activeOrganizations(db: Database, now: Date) {
  const rows = await db.execute<{ organization_id: string; claims: boolean }>(
    sql`
    select organization_id, bool_or(claims) as claims from (
      select organization_id, true as claims from ${s.workItemClaim}
        where state in ('starting', 'active', 'waiting')
      union all
      select organization_id, false from ${s.autonomyPolicy}
        where level <> 'assist'
          and ${partOn(s.autonomyPolicy.organizationId, "factory")}) active
    group by organization_id`,
  );
  const mayRun = rows.some((r) => !r.claims)
    ? await claimPorts().agents.mayRun?.(db, now)
    : undefined;
  return [...rows]
    .filter((r) => r.claims || !mayRun || mayRun.has(r.organization_id))
    .map((r) => r.organization_id);
}

async function reserve(
  tx: Tx,
  organizationId: string,
  now: Date,
  { agents, spare }: DispatchAgents,
): Promise<Reservation[]> {
  const policies = await tx
    .select()
    .from(s.autonomyPolicy)
    .where(
      and(
        eq(s.autonomyPolicy.organizationId, organizationId),
        ne(s.autonomyPolicy.level, "assist"),
      ),
    );
  if (!policies.length) return [];
  const roster = await organizationDirectory(tx, organizationId);
  const reservations: Reservation[] = [];
  for (const row of policies) {
    // Agents the policy names that can still start work here.
    const dispatching = dispatchPolicy(row, roster, agents);
    if (!dispatching) continue;
    const { policy, project, implementers, dispatchedBy } = dispatching;
    // A project whose agents are all busy has nothing to start: its live
    // claims are counted before the project is read.
    const live = (
      await claimOrganizationEntities(tx, organizationId, project.id, "claims")
    ).filter((e) => e.type === "claim");
    if (policy.maxConcurrentSessions - live.length <= 0) continue;
    const facts = await projectFacts(
      tx,
      organizationId,
      project.id,
      roster,
      now,
    );
    let capacity = policy.maxConcurrentSessions - facts.claims.length;
    if (capacity <= 0) continue;
    const waitingUntil = new Map(
      (
        await tx
          .select()
          .from(s.dispatchBackoff)
          .where(
            and(
              eq(s.dispatchBackoff.organizationId, organizationId),
              inArray(
                s.dispatchBackoff.workItemId,
                facts.items.map((i) => i.id),
              ),
            ),
          )
      ).map((b) => [b.workItemId, b]),
    );
    const load = new Map(
      implementers.map((a) => [
        a.id,
        facts.claims.filter((c) => c.agentId === a.id).length,
      ]),
    );
    const candidates = [...facts.items]
      .sort((a, b) => (a.rank < b.rank ? -1 : a.rank > b.rank ? 1 : 0))
      .filter((item) => {
        const backoff = waitingUntil.get(item.id);
        if (backoff && (isHeld(backoff) || backoff.nextAttemptAt > now))
          return false;
        return claimability(item, facts.facts).claimable;
      });
    for (const item of candidates) {
      if (capacity <= 0) break;
      // Work a person owns stays theirs: an item assigned to someone goes
      // only to an implementer acting for that person (their own agent);
      // unassigned work goes to anyone. People still start sessions on
      // assigned work themselves.
      const eligible = (
        item.assigneeId
          ? implementers.filter((a) => a.ownerId === item.assigneeId)
          : implementers
      ).filter((a) => (spare.get(a.id)?.left ?? 0) > 0);
      if (!eligible.length) continue;
      // The least busy implementer; ties go to the policy's order.
      const agent = [...eligible].sort(
        (a, b) => (load.get(a.id) ?? 0) - (load.get(b.id) ?? 0),
      )[0]!;
      const [claim] = await tx
        .insert(s.workItemClaim)
        .values({
          organizationId,
          projectId: project.id,
          workItemId: item.id,
          agentId: agent.id,
          agentName: agent.name.slice(0, 80),
          ownerId: agent.ownerId,
          source: "dispatcher",
          state: "starting",
          leaseExpiresAt: new Date(now.getTime() + STARTING_LEASE_MS),
          fromStatusId: item.statusId,
          createdAt: now,
        })
        .returning();
      load.set(agent.id, (load.get(agent.id) ?? 0) + 1);
      spare.get(agent.id)!.left--;
      capacity--;
      reservations.push({
        claimId: claim!.id,
        organizationId,
        projectId: project.id,
        workItemId: item.id,
        itemKey: facts.key(item),
        agentId: agent.id,
        ownerId: agent.ownerId,
        policy: dispatchedBy,
      });
    }
    await projectClaims(tx, organizationId, project.id, facts.entities);
  }
  return reservations;
}

// Settles one launch under the organization lock: a started session
// activates its claim and starts work on the item; a refusal releases the
// reservation and backs the item off.
async function settle(
  tx: Tx,
  reservation: Reservation,
  result: SessionLaunchResult,
  now: Date,
) {
  const { organizationId, projectId } = reservation;
  await lock(tx, organizationId);
  const before = await claimOrganizationEntities(tx, organizationId, projectId);
  const [claim] = await tx
    .select()
    .from(s.workItemClaim)
    .where(
      and(
        eq(s.workItemClaim.organizationId, organizationId),
        eq(s.workItemClaim.id, reservation.claimId),
      ),
    );
  if (!claim) return "missing";
  if (claim.state !== "starting") {
    // Released (or expired) while the session was starting: tell the
    // session its claim is gone.
    if (result.started)
      await claimPorts().resumer.resume(tx, {
        kind: "claim_ended",
        organizationId,
        claimId: claim.id,
        agentSessionId: result.sessionId,
        workItemId: claim.workItemId,
        state: "released",
        reason: claim.endReason ?? "released",
      });
    return "gone";
  }
  const roster = await organizationDirectory(tx, organizationId);
  const fail = async (reason: string, hold: boolean) => {
    await endClaim(tx, claim, {
      state: "released",
      reason: "launch_failed",
      note: reason,
      byId: null,
      now,
    });
    const backoff = await recordDispatchFailure(
      tx,
      organizationId,
      claim.workItemId,
      reason,
      now,
      { hold, notify: true },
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
        automation: "dispatcher",
      },
      at: now,
    });
  };
  let outcome: "started" | "refused" = "refused";
  if (!result.started) await fail(result.reason, !result.retryable);
  else {
    // The item may have changed while the session started.
    const facts = await projectFacts(
      tx,
      organizationId,
      projectId,
      roster,
      now,
      {
        ignoreClaimId: claim.id,
        itemId: claim.workItemId,
      },
    );
    const item = facts.items.find((i) => i.id === claim.workItemId);
    const verdict = item && claimability(item, facts.facts);
    if (!verdict?.claimable) {
      await fail(
        tr("It stopped being claimable while the session started: {reason}", {
          reason:
            verdict?.reasons.map((r) => r.message).join(" ") ??
            tr("the item is unavailable."),
        }),
        false,
      );
      await claimPorts().resumer.resume(tx, {
        kind: "claim_ended",
        organizationId,
        claimId: claim.id,
        agentSessionId: result.sessionId,
        workItemId: claim.workItemId,
        state: "released",
        reason: "launch_failed",
      });
    } else {
      requireStep(claimMachine, claim.state, "activate");
      const started = roster.statuses
        .filter(
          (x) =>
            x.projectId === projectId &&
            x.category === "started" &&
            !x.archivedAt,
        )
        .sort((a, b) => a.position - b.position)[0]!;
      const leaseExpiresAt = new Date(now.getTime() + CLAIM_LEASE_MS);
      try {
        await tx.transaction(async (inner) => {
          await inner
            .update(s.workItemClaim)
            .set({
              state: "active",
              agentSessionId: result.sessionId,
              startedStatusId: started.id,
              leaseExpiresAt,
            })
            .where(
              and(
                eq(s.workItemClaim.organizationId, organizationId),
                eq(s.workItemClaim.id, claim.id),
              ),
            );
          await applyMutation(
            inner,
            {
              userId: claim.ownerId,
              surface: "runner",
              agentId: claim.agentId,
              agentName: claim.agentName,
              agentSessionId: result.sessionId,
              automation: "dispatcher",
            },
            {
              protocol: PROTOCOL,
              id: derivedMutationId(claim.id, "start"),
              organizationId,
              command: {
                type: "updateWorkItem",
                workItemId: claim.workItemId,
                statusId: started.id,
              },
            },
          );
          await recordActivity(inner, {
            organizationId,
            projectId,
            workItemId: claim.workItemId,
            actorId: claim.ownerId,
            action: "claimed",
            detail: {
              ...claimDetail({ ...claim, agentSessionId: result.sessionId }),
              leaseExpiresAt: leaseExpiresAt.toISOString(),
              automation: "dispatcher",
              performedVia: "runner",
              // "dispatched by the Build policy (set by Ada)".
              policy: {
                level: reservation.policy.level,
                setById: reservation.policy.setById,
              },
              policyLabel: reservation.policy.label,
            },
            at: now,
          });
        });
        outcome = "started";
      } catch (error) {
        const reason = tr("Work could not start: {reason}", {
          reason:
            error instanceof Error
              ? error.message
              : tr("the item could not move to a started status"),
        });
        await fail(reason, true);
        await claimPorts().resumer.resume(tx, {
          kind: "claim_ended",
          organizationId,
          claimId: claim.id,
          agentSessionId: result.sessionId,
          workItemId: claim.workItemId,
          state: "released",
          reason: "launch_failed",
        });
      }
    }
  }
  await projectClaims(tx, organizationId, projectId, before);
  return outcome;
}

// Claims whose item left their reach without an item command (workflow
// configuration moved it: a status archived or recategorized) end here, the
// way `followItemClaim` ends them for every command.
async function reconcileClaims(tx: Tx, organizationId: string, now: Date) {
  const live = await tx
    .select()
    .from(s.workItemClaim)
    .where(
      and(
        eq(s.workItemClaim.organizationId, organizationId),
        inArray(s.workItemClaim.state, ["starting", "active", "waiting"]),
      ),
    );
  let ended = 0;
  for (const claim of live) {
    const before = await claimOrganizationEntities(
      tx,
      organizationId,
      claim.projectId,
    );
    const entries = await followItemClaim(tx, {
      organizationId,
      workItemId: claim.workItemId,
      userId: claim.ownerId,
      now,
      automation: "dispatcher",
    });
    if (!entries.length) continue;
    ended++;
    for (const entry of entries)
      await recordActivity(tx, {
        organizationId,
        projectId: claim.projectId,
        workItemId: claim.workItemId,
        actorId: claim.ownerId,
        action: entry.action,
        detail: { ...entry.detail, automation: "dispatcher" },
        at: now,
      });
    await projectClaims(tx, organizationId, claim.projectId, before);
  }
  return ended;
}

// Outside any transaction, like a first start; the session's id derives
// from the claim and the pull request's head, so a retry finds it.
async function launchFollowUp(
  plan: FollowUpPlan,
): Promise<SessionLaunchResult> {
  try {
    return await claimPorts().launcher.launch({
      organizationId: plan.organizationId,
      projectId: plan.projectId,
      workItemId: plan.workItemId,
      itemKey: plan.itemKey,
      claimId: plan.claimId,
      agentId: plan.agentId,
      ownerId: plan.ownerId,
      idempotencyKey: followUpKey(plan),
      followUp: plan.followUp,
    });
  } catch (error) {
    return {
      started: false,
      reason: tr("The session could not be started: {reason}", {
        reason: error instanceof Error ? error.message : String(error),
      }),
      retryable: true,
    };
  }
}

export type DispatchResult = {
  organizations: number;
  expired: number;
  completed: number;
  merges: number;
  reserved: number;
  started: number;
  refused: number;
  followUps: number;
  failedOrganizations: number;
};

// One dispatcher run. Idempotent and safe to run concurrently in several
// workers: every decision is made under the organization lock from stored
// state and `now`.
export async function runDispatcher(
  db: Database,
  options: { now?: () => Date; signal?: AbortSignal } = {},
): Promise<DispatchResult> {
  const clock = options.now ?? (() => new Date());
  const result: DispatchResult = {
    organizations: 0,
    expired: 0,
    completed: 0,
    merges: 0,
    reserved: 0,
    started: 0,
    refused: 0,
    followUps: 0,
    failedOrganizations: 0,
  };
  for (const organizationId of await activeOrganizations(db, clock())) {
    if (options.signal?.aborted) break;
    result.organizations++;
    try {
      const planned = await db.transaction(async (tx) => {
        await lock(tx, organizationId);
        const now = clock();
        const roster = await organizationDirectory(tx, organizationId);
        // A dispatched session waiting for a runner slot keeps its claim.
        await renewQueuedSessionClaims(tx, organizationId, now);
        result.expired += await expireStaleClaims(
          tx,
          organizationId,
          roster,
          now,
        );
        result.expired += await reconcileClaims(tx, organizationId, now);
        const claimed = await tx
          .select({ workItemId: s.workItemClaim.workItemId })
          .from(s.workItemClaim)
          .where(
            and(
              eq(s.workItemClaim.organizationId, organizationId),
              inArray(s.workItemClaim.state, ["starting", "active", "waiting"]),
            ),
          )
          .orderBy(asc(s.workItemClaim.createdAt));
        const followed = await followDefinitionOfDone(
          tx,
          organizationId,
          claimed.map((c) => c.workItemId),
          roster,
        );
        result.completed += followed.completed;
        result.merges += followed.merges;
        // With the Factory off or stopped, claims still expire but nothing starts.
        if (roster.agentsStopped || roster.parts?.factory === false)
          return { followUps: [], reservations: [] };
        // Follow-ups and new work draw on one count of the sessions each
        // agent can still take; claimed work goes first.
        const agents = await dispatchAgents(tx, organizationId, now);
        return {
          followUps: await planFollowUps(
            tx,
            organizationId,
            roster,
            now,
            agents,
          ),
          reservations: await reserve(tx, organizationId, now, agents),
        };
      });
      const { reservations, followUps } = planned;
      result.reserved += reservations.length;
      for (const reservation of reservations) {
        let launched: SessionLaunchResult;
        try {
          launched = await claimPorts().launcher.launch({
            organizationId,
            projectId: reservation.projectId,
            workItemId: reservation.workItemId,
            itemKey: reservation.itemKey,
            claimId: reservation.claimId,
            agentId: reservation.agentId,
            ownerId: reservation.ownerId,
            idempotencyKey: reservation.claimId,
          });
        } catch (error) {
          launched = {
            started: false,
            reason: tr("The session could not be started: {reason}", {
              reason: error instanceof Error ? error.message : String(error),
            }),
            retryable: true,
          };
        }
        const settled = await db.transaction((tx) =>
          settle(tx, reservation, launched, clock()),
        );
        if (settled === "started") result.started++;
        else if (settled === "refused") result.refused++;
      }
      for (const plan of followUps) {
        const launched = await launchFollowUp(plan);
        const settled = await db.transaction((tx) =>
          settleFollowUp(tx, plan, launched, clock()),
        );
        if (settled === "started") result.followUps++;
        else if (settled === "refused") result.refused++;
      }
    } catch (error) {
      result.failedOrganizations++;
      console.error(
        JSON.stringify({
          event: "dispatcher.organization_failed",
          organizationId,
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    }
  }
  return result;
}
