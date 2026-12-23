import { and, eq, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import { recoverSteering } from "@lictory/core/factory/store";
import * as s from "@lictory/core/db/schema";
import {
  organizationDirectory,
  type Database,
  type Tx,
} from "@lictory/core/domain/service";
import {
  canReviewCode,
  fleetApprovalRefusal,
  fleetRequires,
  personApprovals,
} from "@lictory/core/code/merge-rules";

type PullRequest = typeof s.codePullRequest.$inferSelect;

// The organization's fleets and the sessions behind these pull requests.
// Null without a fleet. A person may have opened a pull request before a
// fleet worked on it.
async function fleetFacts(
  db: Database | Tx,
  organizationId: string,
  prs: PullRequest[],
) {
  if (!prs.length) return null;
  // Revoked ones too: one that was connected again answers for their work.
  const fleets = await db
    .select({
      id: s.runner.id,
      name: s.runner.name,
      fleet: s.runner.fleet,
      revokedAt: s.runner.revokedAt,
    })
    .from(s.runner)
    .where(
      and(
        eq(s.runner.organizationId, organizationId),
        isNotNull(s.runner.fleet),
      ),
    );
  if (!fleets.some((r) => !r.revokedAt)) return null;
  const sessions = await db
    .select({
      id: s.agentSession.id,
      branch: s.agentSession.branch,
      pullRequestId: s.agentSession.pullRequestId,
      repositoryId: s.agentSession.repositoryId,
      requestedById: s.agentSession.requestedById,
      steeredBy: s.agentSession.steeredBy,
      runnerId: s.agentSession.runnerId,
      readOnly: s.agentSession.readOnly,
      headSha: s.agentSession.headSha,
      completedAt: s.agentSession.completedAt,
    })
    .from(s.agentSession)
    .where(
      and(
        eq(s.agentSession.organizationId, organizationId),
        or(
          inArray(
            s.agentSession.pullRequestId,
            prs.map((p) => p.id),
          ),
          inArray(
            s.agentSession.id,
            prs.flatMap((p) => p.agentSessionId ?? []),
          ),
          inArray(
            s.agentSession.branch,
            prs.map((p) => p.headBranch),
          ),
        ),
      ),
    );
  if (!sessions.some((row) => fleets.some((f) => f.id === row.runnerId)))
    return null;
  for (const row of sessions)
    row.steeredBy ??= await recoverSteering(db, organizationId, row);
  const logins = prs.flatMap((p) =>
    p.authorIsBot ? [] : (p.authorLogin?.toLowerCase() ?? []),
  );
  const identities = logins.length
    ? await db
        .select({
          repositoryId: s.codeRepository.id,
          userId: s.codeHostIdentity.userId,
          login: sql<string>`lower(${s.codeHostIdentity.login})`,
        })
        .from(s.codeHostIdentity)
        .innerJoin(
          s.codeRepository,
          and(
            eq(s.codeRepository.organizationId, organizationId),
            eq(s.codeRepository.connectionId, s.codeHostIdentity.connectionId),
          ),
        )
        .where(
          and(
            eq(s.codeHostIdentity.organizationId, organizationId),
            inArray(sql`lower(${s.codeHostIdentity.login})`, logins),
            inArray(
              s.codeRepository.id,
              prs.map((p) => p.repositoryId),
            ),
          ),
        )
    : [];
  // A login is only what a member says it is. It can keep them out, never in.
  const authored = <P extends PullRequest>(pr: P) => ({
    ...pr,
    authorIds: identities
      .filter(
        (i) =>
          i.repositoryId === pr.repositoryId &&
          i.login === pr.authorLogin?.toLowerCase(),
      )
      .map((i) => i.userId),
  });
  return { fleets, sessions, authored };
}

// What the fleets that worked on these pull requests still require before a
// merge (`fleetRequires`), by pull request.
export async function fleetRequirements(
  db: Database | Tx,
  organizationId: string,
  prs: PullRequest[],
) {
  const required = new Map<string, ReturnType<typeof fleetRequires>>();
  const facts = await fleetFacts(db, organizationId, prs);
  if (!facts) return required;
  const [reviews, checks] = await Promise.all([
    db
      .select()
      .from(s.codeReview)
      .where(
        and(
          eq(s.codeReview.organizationId, organizationId),
          inArray(
            s.codeReview.pullRequestId,
            prs.map((p) => p.id),
          ),
          isNull(s.codeReview.supersededAt),
        ),
      ),
    db
      .select()
      .from(s.codeCommitChecks)
      .where(
        and(
          eq(s.codeCommitChecks.organizationId, organizationId),
          inArray(
            s.codeCommitChecks.sha,
            prs.map((p) => p.headSha),
          ),
        ),
      ),
  ]);
  const access = reviews.some((r) => !r.agentId && r.decision === "approve")
    ? await Promise.all([
        organizationDirectory(db, organizationId),
        db
          .select()
          .from(s.codeRepositoryProject)
          .where(
            and(
              eq(s.codeRepositoryProject.organizationId, organizationId),
              inArray(
                s.codeRepositoryProject.repositoryId,
                prs.map((p) => p.repositoryId),
              ),
            ),
          ),
      ])
    : null;
  for (const pr of prs) {
    const projects =
      access?.[1]
        .filter((r) => r.repositoryId === pr.repositoryId)
        .map((r) => r.projectId) ?? [];
    required.set(
      pr.id,
      fleetRequires(
        facts.authored(pr),
        facts.sessions,
        facts.fleets,
        personApprovals({
          headSha: pr.headSha,
          reviews: reviews.filter((r) => r.pullRequestId === pr.id),
        }).filter((id) => access && canReviewCode(access[0], id, projects)),
        checks.find(
          (c) => c.repositoryId === pr.repositoryId && c.sha === pr.headSha,
        )?.runs ?? [],
      ),
    );
  }
  return required;
}

// Why this person may not approve this pull request (`fleetApprovalRefusal`).
export async function approvalRefusal(
  db: Database | Tx,
  organizationId: string,
  pr: PullRequest,
  userId: string,
) {
  const facts = await fleetFacts(db, organizationId, [pr]);
  return (
    facts &&
    fleetApprovalRefusal(
      facts.authored(pr),
      facts.sessions,
      facts.fleets,
      userId,
    )
  );
}
