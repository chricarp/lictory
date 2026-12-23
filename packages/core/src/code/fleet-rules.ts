import { and, eq, inArray, isNotNull, isNull, or } from "drizzle-orm";
import * as s from "@lictory/core/db/schema";
import type { Database, Tx } from "@lictory/core/domain/service";
import { fleetBlocker, personApprovals } from "@lictory/core/code/merge-rules";

// What the fleets that worked on these pull requests still require of a
// person before a merge (`fleetBlocker`), by pull request.
export async function fleetBlockers(
  db: Database | Tx,
  organizationId: string,
  pullRequests: (typeof s.codePullRequest.$inferSelect)[],
) {
  const blockers = new Map<string, string>();
  const prs = pullRequests.filter((p) => p.agentSessionId);
  if (!prs.length) return blockers;
  // Revoked ones too: their rules hold for what they made.
  const fleets = await db
    .select({ id: s.runner.id, name: s.runner.name, fleet: s.runner.fleet })
    .from(s.runner)
    .where(
      and(
        eq(s.runner.organizationId, organizationId),
        isNotNull(s.runner.fleet),
      ),
    );
  if (!fleets.length) return blockers;
  const ids = prs.map((p) => p.id);
  const [sessions, reviews, identities] = await Promise.all([
    db
      .select({
        id: s.agentSession.id,
        branch: s.agentSession.branch,
        repositoryId: s.agentSession.repositoryId,
        requestedById: s.agentSession.requestedById,
        runnerId: s.agentSession.runnerId,
        readOnly: s.agentSession.readOnly,
      })
      .from(s.agentSession)
      .where(
        and(
          eq(s.agentSession.organizationId, organizationId),
          or(
            inArray(
              s.agentSession.id,
              prs.map((p) => p.agentSessionId!),
            ),
            inArray(
              s.agentSession.branch,
              prs.map((p) => p.headBranch),
            ),
          ),
        ),
      ),
    db
      .select()
      .from(s.codeReview)
      .where(
        and(
          eq(s.codeReview.organizationId, organizationId),
          inArray(s.codeReview.pullRequestId, ids),
          isNull(s.codeReview.supersededAt),
        ),
      ),
    db
      .select({
        repositoryId: s.codeRepository.id,
        login: s.codeHostIdentity.login,
        userId: s.codeHostIdentity.userId,
      })
      .from(s.codeHostIdentity)
      .innerJoin(
        s.codeRepository,
        and(
          eq(
            s.codeRepository.organizationId,
            s.codeHostIdentity.organizationId,
          ),
          eq(s.codeRepository.connectionId, s.codeHostIdentity.connectionId),
        ),
      )
      .where(
        and(
          eq(s.codeHostIdentity.organizationId, organizationId),
          inArray(
            s.codeRepository.id,
            prs.map((p) => p.repositoryId),
          ),
        ),
      ),
  ]);
  for (const pr of prs) {
    const blocker = fleetBlocker(
      pr,
      sessions,
      fleets,
      personApprovals(
        {
          ...pr,
          reviews: reviews.filter((r) => r.pullRequestId === pr.id),
        },
        (login) =>
          identities.find(
            (i) =>
              i.repositoryId === pr.repositoryId &&
              i.login.toLowerCase() === login.toLowerCase(),
          )?.userId ?? null,
      ),
    );
    if (blocker) blockers.set(pr.id, blocker);
  }
  return blockers;
}
