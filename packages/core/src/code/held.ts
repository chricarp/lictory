import { and, desc, eq, isNull } from "drizzle-orm";
import * as s from "@lictory/core/db/schema";
import { DomainError } from "@lictory/core/domain/errors";
import type { Database, Tx } from "@lictory/core/domain/service";
import {
  CodeHostError,
  type CodePullRequestInfo,
} from "@lictory/core/code/provider";
import type { RepositoryRow } from "@lictory/core/code/store";
import type { Performed } from "@lictory/core/code/outbox";
import { mergeBlockers } from "@lictory/core/code/merge-rules";
import { msg, tr } from "@lictory/core/i18n/text";

export const versionOf = (
  organizationId: string,
  repositoryId: string,
  head: string,
) =>
  and(
    eq(s.codeBundle.organizationId, organizationId),
    eq(s.codeBundle.repositoryId, repositoryId),
    eq(s.codeBundle.head, head),
  );
export async function heldFiles(
  db: Database,
  repository: RepositoryRow,
  headSha: string,
) {
  const [change] = await db
    .select({ files: s.codeBundle.files })
    .from(s.codeBundle)
    .where(versionOf(repository.organizationId, repository.id, headSha));
  if (!change)
    throw new DomainError(
      "not_found",
      tr("This change is no longer available."),
    );
  return {
    headSha,
    files: change.files.map((f) => ({
      ...f,
      previousPath: f.previousPath ?? null,
      status: f.status === "deleted" ? ("removed" as const) : f.status,
      truncated: f.patch === null && !f.binary,
    })),
  };
}
const refused = (message: string) => new CodeHostError("validation", message);
const changedBase = msg(
  "Another change reached main. Send this back to the agent to merge origin/main and run the tests again.",
);

// A local write and its recorded result commit together under the same lock.
// Only a fast-forward can preserve both the checked tree and the person's decision.
export async function performHeld(
  tx: Tx,
  write: typeof s.codeWrite.$inferSelect,
): Promise<{ repository: RepositoryRow; result: Performed }> {
  const { organizationId, repositoryId, payload, kind } = write;
  const [repository] = await tx
    .select()
    .from(s.codeRepository)
    .where(
      and(
        eq(s.codeRepository.organizationId, organizationId),
        eq(s.codeRepository.id, repositoryId),
        isNull(s.codeRepository.connectionId),
      ),
    );
  if (!repository) throw refused(tr("This repository is no longer available."));
  const p = s.codePullRequest;
  const scope = and(
    eq(p.organizationId, organizationId),
    eq(p.repositoryId, repositoryId),
  );
  const opening = kind === "open_pull_request";
  const [pr] = await tx
    .select()
    .from(p)
    .where(
      and(
        scope,
        opening
          ? and(eq(p.state, "open"), eq(p.headBranch, String(payload.head)))
          : eq(p.id, write.pullRequestId ?? ""),
      ),
    );
  const now = new Date();
  let info: CodePullRequestInfo;
  if (opening) {
    const q = s.agentSession;
    const [session] = await tx
      .select({
        head: q.headSha,
        branch: q.branch,
        item: q.workItemId,
      })
      .from(q)
      .where(
        and(
          eq(q.organizationId, organizationId),
          eq(q.repositoryId, repositoryId),
          eq(q.id, write.agentSessionId ?? ""),
          eq(q.status, "completed"),
        ),
      );
    if (
      !session?.head ||
      !session.branch ||
      session.branch !== payload.head ||
      session.item !== write.workItemId ||
      payload.base !== repository.defaultBranch
    )
      throw refused(tr("Finish the task before opening a change."));
    const [last] = await tx
      .select({ number: p.number })
      .from(p)
      .where(scope)
      .orderBy(desc(p.number))
      .limit(1);
    info = {
      externalId: pr?.externalId ?? write.id,
      number: pr?.number ?? (last?.number ?? 0) + 1,
      title: String(payload.title),
      body: String(payload.body),
      state: "open",
      draft: false,
      authorLogin: null,
      authorIsBot: true,
      headBranch: session.branch,
      headSha: session.head,
      baseBranch: repository.defaultBranch,
      reviewDecision: "none",
      requestedReviewers: [],
      approvedBy: [],
      mergeable: true,
      webUrl: repository.webUrl,
      mergedAt: null,
      mergedByLogin: null,
      closedAt: null,
      createdAt: pr?.hostCreatedAt ?? now,
      updatedAt: now,
    };
  } else {
    if (!pr || !(kind === "merge" || kind === "close" || kind === "reopen"))
      throw refused(tr("This action requires a code host."));
    info = {
      ...pr,
      body: pr.bodyExcerpt,
      createdAt: pr.hostCreatedAt,
      updatedAt: now,
    };
    if (kind === "merge" && pr.state !== "open")
      throw refused(tr("Only open changes can merge."));
    if (kind === "merge" && payload.expectedHeadSha !== info.headSha)
      throw refused(
        tr("The change has new commits. Review the current change again."),
      );
    if (kind !== "merge") {
      if (pr.state === "merged")
        throw refused(tr("This change has already merged."));
      info.state = kind === "close" ? "closed" : "open";
      info.closedAt = kind === "close" ? now : null;
    }
  }
  const [version] = await tx
    .select({ base: s.codeBundle.base, passed: s.codeBundle.passed })
    .from(s.codeBundle)
    .where(versionOf(organizationId, repositoryId, info.headSha));
  if (!version)
    throw refused(tr("The machine did not save this commit. Retry the task."));
  const state = version.passed ? ("success" as const) : ("failure" as const);
  const checks = {
    state,
    runs: [{ name: "Machine · node --test", state, required: true, url: null }],
  };
  info.mergeable =
    !repository.defaultBranchHeadSha ||
    repository.defaultBranchHeadSha === version.base;
  if (kind === "merge") {
    if (!info.mergeable) throw refused(tr(changedBase));
    const reviews = await tx
      .select()
      .from(s.codeReview)
      .where(
        and(
          eq(s.codeReview.organizationId, organizationId),
          eq(s.codeReview.pullRequestId, pr!.id),
          isNull(s.codeReview.supersededAt),
        ),
      );
    const blockers = mergeBlockers({
      ...info,
      checks,
      reviews,
      provider: "lictory",
    });
    if (blockers.length) throw refused(blockers[0]!);
    await tx
      .update(s.codeRepository)
      .set({ defaultBranchHeadSha: info.headSha })
      .where(
        and(
          eq(s.codeRepository.organizationId, organizationId),
          eq(s.codeRepository.id, repositoryId),
        ),
      );
    info.state = "merged";
    info.mergedAt = now;
  }
  return {
    repository,
    result: {
      kind: "pull_request",
      info,
      checks,
      opened: opening,
      result: {
        number: info.number,
        url: info.webUrl,
        ...(kind === "merge" && { mergeSha: info.headSha }),
      },
    },
  };
}
