import { and, eq, isNull, or } from "drizzle-orm";
import * as s from "@lictory/core/db/schema";
import { recordAuditEvent } from "@lictory/core/domain/audit";
import { DomainError } from "@lictory/core/domain/errors";
import {
  authorize,
  isAdmin,
  lock,
  type Actor,
  type Database,
  type Tx,
} from "@lictory/core/domain/service";
import type { SessionActor } from "@lictory/core/factory/sessions";
import { assertPerson } from "@lictory/core/factory/authority";
import { recoverSteering } from "@lictory/core/factory/store";
import { personApprovals } from "@lictory/core/code/merge-rules";
import { msg, tr } from "@lictory/core/i18n/text";

async function requiredIn(tx: Tx, organizationId: string) {
  const [row] = await tx
    .select({ required: s.organizationParts.independentApproval })
    .from(s.organizationParts)
    .where(eq(s.organizationParts.organizationId, organizationId));
  return row?.required ?? false;
}

export async function configureApproval(
  db: Database,
  actor: SessionActor,
  organizationId: string,
  required?: boolean,
) {
  assertPerson(actor.agent, "changing approval rules");
  return db.transaction(async (tx) => {
    const check = async () => {
      if (
        !isAdmin(await authorize(tx, actor.userId, organizationId, "factory"))
      )
        throw new DomainError(
          "forbidden",
          tr("Only an organization administrator can manage approval rules."),
        );
    };
    await check();
    if (required === undefined)
      return { required: await requiredIn(tx, organizationId) };
    await lock(tx, organizationId);
    await check();
    if (required !== (await requiredIn(tx, organizationId))) {
      await tx
        .insert(s.organizationParts)
        .values({
          organizationId,
          work: true,
          factory: true,
          independentApproval: required,
        })
        .onConflictDoUpdate({
          target: s.organizationParts.organizationId,
          set: { independentApproval: required },
        });
      await recordAuditEvent(tx, {
        organizationId,
        actor: { id: actor.userId },
        action: "factory.approval_changed",
        target: { type: "organization", id: organizationId },
        detail: { required },
      });
    }
    return { required };
  });
}

const instruction = msg(
  "Anyone who started or steered the agent cannot approve or merge its work. Ask another person with review access to approve the latest commit in Lictory.",
);

export async function requireIndependentApproval(
  tx: Tx,
  pr: typeof s.codePullRequest.$inferSelect,
  actor: Actor,
  step: "approve" | "merge",
) {
  const { organizationId } = pr;
  if (!(await requiredIn(tx, organizationId))) return;
  const q = s.agentSession;
  // A continuation can publish to its parent's pull request. The host still
  // credits the original session, even when someone else steered the new one.
  const sessions = await tx
    .select({
      id: q.id,
      requestedById: q.requestedById,
      steeredBy: q.steeredBy,
    })
    .from(q)
    .where(
      and(
        eq(q.organizationId, organizationId),
        or(
          pr.agentSessionId ? eq(q.id, pr.agentSessionId) : undefined,
          and(eq(q.pullRequestId, pr.id), eq(q.readOnly, false)),
          and(
            eq(q.repositoryId, pr.repositoryId),
            eq(q.branch, pr.headBranch),
            eq(q.headSha, pr.headSha),
            eq(q.readOnly, false),
          ),
        ),
      ),
    );
  if (!sessions.length && !pr.agentSessionId && !pr.agentId) return;
  const involved = new Set<string>();
  if (!sessions.length && pr.openedById) involved.add(pr.openedById);
  for (const session of sessions) {
    involved.add(session.requestedById);
    for (const id of await recoverSteering(tx, organizationId, session))
      involved.add(id);
  }
  if (
    involved.has(actor.userId) ||
    actor.agentScope ||
    actor.agentId ||
    actor.agentSessionId ||
    (actor.surface && actor.surface !== "web")
  )
    throw new DomainError("forbidden", tr(instruction));
  if (step === "approve") return;
  const r = s.codeReview;
  const reviews = await tx
    .select({
      decision: r.decision,
      headSha: r.headSha,
      reviewerId: r.reviewerId,
      agentId: r.agentId,
    })
    .from(r)
    .innerJoin(
      s.member,
      and(
        eq(s.member.organizationId, organizationId),
        eq(s.member.userId, r.reviewerId),
      ),
    )
    .where(
      and(
        eq(r.organizationId, organizationId),
        eq(r.pullRequestId, pr.id),
        isNull(r.supersededAt),
        // A delegated review can name its caller without an agent record.
        isNull(r.agentName),
        isNull(r.agentSessionId),
      ),
    );
  if (
    !personApprovals({ headSha: pr.headSha, reviews }).some(
      (id) => !involved.has(id),
    )
  )
    throw new DomainError(
      "conflict",
      tr(instruction),
      undefined,
      "awaiting_approval",
    );
}

export async function requireQueuedApproval(
  tx: Tx,
  write: typeof s.codeWrite.$inferSelect,
  actor: Actor,
) {
  if (write.kind !== "merge" || !write.pullRequestId) return;
  const [pr] = await tx
    .select()
    .from(s.codePullRequest)
    .where(
      and(
        eq(s.codePullRequest.organizationId, write.organizationId),
        eq(s.codePullRequest.id, write.pullRequestId),
      ),
    );
  if (!pr)
    throw new DomainError("not_found", tr("This pull request is unavailable."));
  await requireIndependentApproval(tx, pr, actor, "merge");
}
