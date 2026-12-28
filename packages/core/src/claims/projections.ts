import { and, asc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import * as s from "@lictory/core/db/schema";
import type { Entity, StatusCategory } from "@lictory/core/contracts/protocol";
import {
  effectiveAutonomy,
  liveClaimStates,
  type DoneEvaluationEntity,
} from "@lictory/core/claims/contracts";
import {
  definitionPasses,
  applicableDoneChecks,
  evaluateDefinitionOfDone,
  type DoneSignOffRecord,
} from "@lictory/core/claims/definition-of-done";
import {
  agentNameIn,
  claimPorts,
  type CodeEvidence,
} from "@lictory/core/claims/ports";
import { writeOperations } from "@lictory/core/domain/projections";
import { projectionRow } from "@lictory/core/contracts/projection";
import type { Tx } from "@lictory/core/domain/service";
import {
  entry,
  fetchEntries,
  type ScopeReads,
} from "@lictory/core/domain/scope-reads";
import { compiledRead, typedSql } from "@lictory/core/db/compiled-reads";
import { anyOf } from "@lictory/core/db/any-of";
import { tr } from "@lictory/core/i18n/text";

// Read projections of the claims module (docs/internals/claims.md). They
// are part of every snapshot, so `applyMutation`, `rebuildProjections` and
// this module's own writers keep them in the same transaction as the
// domain rows they show.

// The projections of live claims, with the threads of their open questions.
export function liveClaimEntities(
  organizationId: string,
  claims: (typeof s.workItemClaim.$inferSelect)[],
  questions: { claimId: string; threadId: string }[],
): Entity[] {
  return claims.map(
    (c) =>
      ({
        type: "claim",
        id: c.id,
        organizationId,
        projectId: c.projectId,
        workItemId: c.workItemId,
        agentId: c.agentId,
        agentName: c.agentName,
        agentSessionId: c.agentSessionId,
        ownerId: c.ownerId,
        source: c.source as "agent" | "dispatcher",
        state: c.state as "starting" | "active" | "waiting",
        leaseExpiresAt: c.leaseExpiresAt.toISOString(),
        claimedAt: c.createdAt.toISOString(),
        waitingThreadIds: questions
          .filter((q) => q.claimId === c.id)
          .map((q) => q.threadId),
        lastProgress: c.lastProgress,
        lastProgressAt: c.lastProgressAt?.toISOString() ?? null,
        sessionWaitingSince: c.sessionWaitingSince?.toISOString() ?? null,
      }) satisfies Entity,
  );
}

// The reads of `claimOrganizationEntities`, for one project or the whole
// organization.
const claimReads = (scope: "project" | "organization") => ({
  claims: entry(
    compiledRead(`claims.${scope}.claims`, (q, p) =>
      q
        .select()
        .from(s.workItemClaim)
        .where(
          and(
            eq(s.workItemClaim.organizationId, p.organizationId!),
            inArray(s.workItemClaim.state, [...liveClaimStates]),
            scope === "project"
              ? eq(s.workItemClaim.projectId, p.projectId!)
              : undefined,
          ),
        )
        .orderBy(asc(s.workItemClaim.createdAt)),
    ),
    [s.workItemClaim],
  ),
  policies: entry(
    compiledRead(`claims.${scope}.policies`, (q, p) =>
      q
        .select()
        .from(s.autonomyPolicy)
        .where(
          and(
            eq(s.autonomyPolicy.organizationId, p.organizationId!),
            scope === "project"
              ? eq(s.autonomyPolicy.projectId, p.projectId!)
              : undefined,
          ),
        ),
    ),
    [s.autonomyPolicy],
  ),
  definitions: entry(
    compiledRead(`claims.${scope}.definitions`, (q, p) =>
      q
        .select()
        .from(s.definitionOfDone)
        .where(
          and(
            eq(s.definitionOfDone.organizationId, p.organizationId!),
            scope === "project"
              ? eq(s.definitionOfDone.projectId, p.projectId!)
              : undefined,
          ),
        ),
    ),
    [s.definitionOfDone],
  ),
  // The open questions of the same live claims, in the same statement.
  questions: entry(
    compiledRead(`claims.${scope}.questions`, (q, p) =>
      q
        .select({
          claimId: s.claimQuestion.claimId,
          threadId: s.claimQuestion.threadId,
        })
        .from(s.claimQuestion)
        .where(
          and(
            eq(s.claimQuestion.organizationId, p.organizationId!),
            isNull(s.claimQuestion.resolvedAt),
            inArray(
              s.claimQuestion.claimId,
              q
                .select({ id: s.workItemClaim.id })
                .from(s.workItemClaim)
                .where(
                  and(
                    eq(s.workItemClaim.organizationId, p.organizationId!),
                    inArray(s.workItemClaim.state, [...liveClaimStates]),
                    scope === "project"
                      ? eq(s.workItemClaim.projectId, p.projectId!)
                      : undefined,
                  ),
                ),
            ),
          ),
        )
        .orderBy(asc(s.claimQuestion.askedAt), asc(s.claimQuestion.id)),
    ),
    [s.claimQuestion, s.workItemClaim],
  ),
});
const projectEntries = claimReads("project");
const organizationEntries = claimReads("organization");

// Live claims, autonomy policies and Definitions of Done of an organization
// (or one project). Only stored rows are projected: a project without a
// policy shows Lictory's defaults in every client.
// `only: "claims"` leaves out policies and definitions, for a writer that
// cannot change them. Claims are never narrowed further: a command on one
// item can move the claim of another (resolving a question on a parent
// resumes the claim on its child), and live claims are few.
export async function claimOrganizationEntities(
  tx: Tx,
  organizationId: string,
  projectId?: string,
  only?: "claims",
  // A command's reads, for its second snapshot to reuse (`scope-reads.ts`).
  reads?: ScopeReads,
): Promise<Entity[]> {
  // One statement for the claims, their open questions, the policies and
  // the definitions (`compiled-reads.ts`).
  const e = projectId ? projectEntries : organizationEntries;
  const values = { organizationId, projectId: projectId ?? null };
  const rows = await fetchEntries(
    tx,
    reads,
    {
      claims: e.claims,
      questions: e.questions,
      policies: !only && e.policies,
      definitions: !only && e.definitions,
    },
    values,
  );
  const claims = rows.claims as (typeof s.workItemClaim.$inferSelect)[];
  const questions = rows.questions as { claimId: string; threadId: string }[];
  const policies = rows.policies as (typeof s.autonomyPolicy.$inferSelect)[];
  const definitions =
    rows.definitions as (typeof s.definitionOfDone.$inferSelect)[];
  return [
    ...liveClaimEntities(organizationId, claims, questions),
    ...policies.map(
      (p) =>
        ({
          type: "autonomyPolicy",
          id: p.projectId,
          organizationId,
          projectId: p.projectId,
          level: p.level,
          implementerAgentIds: p.implementerAgentIds,
          reviewerAgentId: p.reviewerAgentId,
          reportingChannelId: p.reportingChannelId,
          maxConcurrentSessions: p.maxConcurrentSessions,
          autopilotRequires: p.autopilotRequires,
          version: p.version,
          updatedById: p.updatedById,
          updatedAt: p.updatedAt.toISOString(),
        }) satisfies Entity,
    ),
    ...definitions.map(
      (d) =>
        ({
          type: "definitionOfDone",
          id: d.projectId,
          organizationId,
          projectId: d.projectId,
          checks: d.checks,
          version: d.version,
          updatedById: d.updatedById,
          updatedAt: d.updatedAt.toISOString(),
        }) satisfies Entity,
    ),
  ];
}

// What the Definition of Done is evaluated from, per item.
export type DoneSubject = {
  id: string;
  projectId: string;
  category: StatusCategory | undefined;
  committedRevisionId: string | null;
  currentRevisionId: string | null;
};

// What the Definition of Done is evaluated with, for the items in
// `p.itemIds` of the projects in `p.projectIds`.
const doneEntries = {
  definitions: entry(
    compiledRead("done.definitions", (q, p) =>
      q
        .select()
        .from(s.definitionOfDone)
        .where(
          and(
            eq(s.definitionOfDone.organizationId, p.organizationId!),
            anyOf(s.definitionOfDone.projectId, p.projectIds!),
          ),
        ),
    ),
    [s.definitionOfDone],
  ),
  policies: entry(
    compiledRead("done.policies", (q, p) =>
      q
        .select()
        .from(s.autonomyPolicy)
        .where(
          and(
            eq(s.autonomyPolicy.organizationId, p.organizationId!),
            anyOf(s.autonomyPolicy.projectId, p.projectIds!),
          ),
        ),
    ),
    [s.autonomyPolicy],
  ),
  signOffs: entry(
    compiledRead("done.signOffs", (q, p) =>
      q
        .select()
        .from(s.doneSignOff)
        .where(
          and(
            eq(s.doneSignOff.organizationId, p.organizationId!),
            anyOf(s.doneSignOff.workItemId, p.itemIds!),
            isNull(s.doneSignOff.withdrawnAt),
          ),
        )
        .orderBy(asc(s.doneSignOff.createdAt)),
    ),
    [s.doneSignOff],
  ),
  items: entry(
    compiledRead("done.items", (q, p) =>
      q
        .select({
          id: s.workItem.id,
          assigneeId: s.workItem.assigneeId,
          hasSpecification: s.workItemType.hasSpecification,
        })
        .from(s.workItem)
        .innerJoin(
          s.workItemType,
          and(
            eq(s.workItemType.organizationId, s.workItem.organizationId),
            eq(s.workItemType.id, s.workItem.typeId),
          ),
        )
        .where(
          and(
            eq(s.workItem.organizationId, p.organizationId!),
            anyOf(s.workItem.id, p.itemIds!),
          ),
        ),
    ),
    [s.workItem, s.workItemType],
  ),
  // People who can change properties in a project (the accountable person
  // moving an item to Done needs it).
  changers: entry(
    compiledRead("done.changers", (q, p) =>
      q
        .select({
          projectId: s.discipline.projectId,
          userId: s.disciplineMember.userId,
        })
        .from(s.disciplineMember)
        .innerJoin(
          s.discipline,
          and(
            eq(s.discipline.organizationId, s.disciplineMember.organizationId),
            eq(s.discipline.id, s.disciplineMember.disciplineId),
          ),
        )
        .innerJoin(
          s.projectMember,
          and(
            eq(s.projectMember.projectId, s.discipline.projectId),
            eq(s.projectMember.userId, s.disciplineMember.userId),
          ),
        )
        .innerJoin(
          s.member,
          and(
            eq(s.member.organizationId, s.disciplineMember.organizationId),
            eq(s.member.userId, s.disciplineMember.userId),
          ),
        )
        .where(
          and(
            eq(s.disciplineMember.organizationId, p.organizationId!),
            anyOf(s.discipline.projectId, p.projectIds!),
            isNull(s.discipline.archivedAt),
            eq(s.discipline.canChangeProperties, true),
          ),
        ),
    ),
    [s.disciplineMember, s.discipline, s.projectMember, s.member],
  ),
  // Without Work & Spaces no one holds a discipline and every member may
  // (`capabilitiesOf`): the members these items could be attributed to (their
  // assignee, their claim's owner, who opened their pull request).
  factoryOnly: entry(
    compiledRead("done.factoryOnly", (q, p) =>
      q
        .select({ userId: s.member.userId })
        .from(s.organizationParts)
        .innerJoin(
          s.member,
          eq(s.member.organizationId, s.organizationParts.organizationId),
        )
        .where(
          and(
            eq(s.organizationParts.organizationId, p.organizationId!),
            eq(s.organizationParts.work, false),
            or(
              inArray(
                s.member.userId,
                q
                  .select({ id: s.workItem.assigneeId })
                  .from(s.workItem)
                  .where(
                    and(
                      eq(s.workItem.organizationId, p.organizationId!),
                      anyOf(s.workItem.id, p.itemIds!),
                    ),
                  ),
              ),
              inArray(
                s.member.userId,
                q
                  .select({ id: s.workItemClaim.ownerId })
                  .from(s.workItemClaim)
                  .where(
                    and(
                      eq(s.workItemClaim.organizationId, p.organizationId!),
                      anyOf(s.workItemClaim.workItemId, p.itemIds!),
                    ),
                  ),
              ),
            ),
          ),
        ),
    ),
    [s.organizationParts, s.member, s.workItem, s.workItemClaim],
  ),
};

export type DoneEvaluation = {
  entity: DoneEvaluationEntity;
  // Who Done is attributed to when the item moves by itself: the live
  // claim's owner, else the assignee, else who opened the merged change. Null
  // when nobody can (see `held`).
  accountableId: string | null;
  claimId: string | null;
  // Merged while nobody had started it.
  unstarted: boolean;
  code: CodeEvidence;
};

// Items the Definition of Done is evaluated for: work in progress
// (started), held by a live claim, or merged before anybody started it. Done
// items leave the projection; the completion is recorded in their activity.
export async function evaluateDone(
  tx: Tx,
  organizationId: string,
  subjects: DoneSubject[],
  // A command's reads, for its second snapshot to reuse (`scope-reads.ts`).
  // Code evidence and agents come from their own modules and are always read.
  reads?: ScopeReads,
  // The live claims of the subjects' projects, when the caller read them in
  // the same snapshot.
  liveClaims?: { id: string; workItemId: string; ownerId: string }[],
): Promise<Map<string, DoneEvaluation>> {
  const results = new Map<string, DoneEvaluation>();
  if (!subjects.length) return results;
  const ids = subjects.map((x) => x.id);
  const read = <T>(
    name: string,
    parameters: unknown,
    tables: Parameters<ScopeReads["read"]>[2],
    run: () => PromiseLike<T>,
  ): Promise<T> =>
    reads
      ? reads.read(name, [organizationId, parameters], tables, run)
      : Promise.resolve(run());
  const subjectIds = new Set(ids);
  const claims = liveClaims
    ? liveClaims.filter((c) => subjectIds.has(c.workItemId))
    : await read("doneClaims", ids, [s.workItemClaim], () =>
        tx
          .select({
            id: s.workItemClaim.id,
            workItemId: s.workItemClaim.workItemId,
            ownerId: s.workItemClaim.ownerId,
          })
          .from(s.workItemClaim)
          .where(
            and(
              eq(s.workItemClaim.organizationId, organizationId),
              inArray(s.workItemClaim.workItemId, ids),
              inArray(s.workItemClaim.state, [...liveClaimStates]),
            ),
          ),
      );
  const claimed = new Map(claims.map((c) => [c.workItemId, c]));
  const open = subjects.filter(
    (x) =>
      (x.category === "backlog" || x.category === "unstarted") &&
      !claimed.has(x.id),
  );
  const merged = new Set(
    open.length
      ? await claimPorts().evidence.merged?.(
          tx,
          organizationId,
          open.map((x) => x.id),
        )
      : [],
  );
  const evaluated = subjects.filter(
    (x) => x.category === "started" || claimed.has(x.id) || merged.has(x.id),
  );
  if (!evaluated.length) return results;
  const evaluatedIds = evaluated.map((x) => x.id);
  const projectIds = [...new Set(evaluated.map((x) => x.projectId))];
  // The Definition of Done's own reads as one statement
  // (`compiled-reads.ts`); agents and code evidence come from their modules.
  const [rows, agents, evidence] = await Promise.all([
    fetchEntries(tx, reads, doneEntries, {
      organizationId,
      projectIds,
      itemIds: evaluatedIds,
    }),
    claimPorts().agents.agents(tx, organizationId),
    claimPorts().evidence.evidence(tx, organizationId, evaluatedIds),
  ]);
  const { definitions, policies, signOffs, items } = rows;
  const changers = new Set(
    rows.changers.map((r) => `${r.projectId}:${r.userId}`),
  );
  const anyone = new Set(rows.factoryOnly.map((r) => r.userId));
  const definitionOf = new Map(definitions.map((d) => [d.projectId, d]));
  const policyOf = new Map(policies.map((p) => [p.projectId, p]));
  const itemOf = new Map(items.map((i) => [i.id, i]));
  for (const subject of evaluated) {
    const revisionId =
      subject.committedRevisionId ?? subject.currentRevisionId ?? null;
    const records = new Map<string, DoneSignOffRecord>();
    for (const row of signOffs)
      if (row.workItemId === subject.id && row.revisionId === revisionId)
        records.set(row.checkId, {
          kind: row.kind as "sign_off" | "override",
          userId: row.userId,
          createdAt: row.createdAt.toISOString(),
          reason: row.reason,
        });
    const policy = effectiveAutonomy(policyOf.get(subject.projectId));
    const reviewer = policy.reviewerAgentId
      ? {
          id: policy.reviewerAgentId,
          name:
            agentNameIn(agents, policy.reviewerAgentId, subject.projectId) ??
            tr("The reviewer agent"),
        }
      : null;
    const code: CodeEvidence = evidence.get(subject.id) ?? {
      connected: false,
      explanation: tr("No code evidence is available for this item."),
    };
    const checks = evaluateDefinitionOfDone({
      checks: applicableDoneChecks(definitionOf.get(subject.projectId), code),
      code,
      reviewerAgent: reviewer,
      signOffs: records,
    });
    const passed = definitionPasses(checks);
    const claim = claimed.get(subject.id);
    const item = itemOf.get(subject.id);
    const candidate =
      claim?.ownerId ??
      item?.assigneeId ??
      (code.connected
        ? code.pullRequests.find((p) => p.state === "merged" && p.authorId)
            ?.authorId
        : null) ??
      null;
    const accountableId =
      candidate &&
      (anyone.has(candidate) ||
        changers.has(`${subject.projectId}:${candidate}`))
        ? candidate
        : null;
    const held = !passed
      ? null
      : item?.hasSpecification && !subject.committedRevisionId
        ? tr(
            "Every check passes, but no revision is accepted for delivery. A person accepts the scope or moves the item to Done.",
          )
        : !candidate
          ? tr(
              "Every check passes, but the item was assigned to nobody. Someone moves it to Done.",
            )
          : !accountableId
            ? tr(
                "Every check passes, but the accountable person cannot change properties in this project. Someone who can moves it to Done.",
              )
            : null;
    results.set(subject.id, {
      entity: {
        type: "doneEvaluation",
        id: subject.id,
        organizationId,
        projectId: subject.projectId,
        workItemId: subject.id,
        checks,
        passed,
        revisionId,
        code: code.connected
          ? {
              connected: true,
              explanation: null,
              pullRequests: code.pullRequests.map((pr) => ({
                id: pr.id,
                title: pr.title,
                url: pr.url,
                state: pr.state,
                headSha: pr.headSha,
                checks: pr.checks.failing.length
                  ? "failing"
                  : pr.checks.pending.length
                    ? "pending"
                    : pr.checks.required
                      ? "passing"
                      : "none",
              })),
            }
          : {
              connected: false,
              explanation: code.explanation,
              pullRequests: [],
            },
        held,
      },
      accountableId: held ? null : accountableId,
      claimId: claim?.id ?? null,
      unstarted: merged.has(subject.id),
      code,
    });
  }
  return results;
}

export async function doneEvaluationEntities(
  tx: Tx,
  organizationId: string,
  subjects: DoneSubject[],
  reads?: ScopeReads,
  liveClaims?: Parameters<typeof evaluateDone>[4],
): Promise<Entity[]> {
  const evaluated = await evaluateDone(
    tx,
    organizationId,
    subjects,
    reads,
    liveClaims,
  );
  return [...evaluated.values()].map((e) => e.entity);
}

// The subjects of the given items (or every item with a live claim or in a
// started status), read from the domain tables.
export async function doneSubjects(
  tx: Tx,
  organizationId: string,
  workItemIds?: string[],
): Promise<DoneSubject[]> {
  if (workItemIds?.length === 0) return [];
  const rows = await tx
    .select({
      id: s.workItem.id,
      projectId: s.workItem.projectId,
      category: s.workflowStatus.category,
      committedRevisionId: s.workItem.committedRevisionId,
      archivedAt: s.workItem.archivedAt,
      currentRevisionId: sql<string | null>`(
        select r.id from ${s.specificationRevision} r
        where r.organization_id = ${s.workItem.organizationId}
          and r.work_item_id = ${s.workItem.id}
        order by r.number desc limit 1)`,
    })
    .from(s.workItem)
    .innerJoin(
      s.workflowStatus,
      and(
        eq(s.workflowStatus.organizationId, s.workItem.organizationId),
        eq(s.workflowStatus.id, s.workItem.statusId),
      ),
    )
    .where(
      and(
        eq(s.workItem.organizationId, organizationId),
        workItemIds
          ? inArray(s.workItem.id, workItemIds)
          : sql`(${s.workflowStatus.category} = 'started' or exists (
              select 1 from ${s.workItemClaim} c
              where c.organization_id = ${s.workItem.organizationId}
                and c.work_item_id = ${s.workItem.id}
                and c.state in ('starting', 'active', 'waiting')))`,
      ),
    );
  return rows.map((r) => ({
    id: r.id,
    projectId: r.projectId,
    category: r.category,
    committedRevisionId: r.committedRevisionId,
    currentRevisionId: r.currentRevisionId,
  }));
}

// The subjects of the given items and their live claims, as one statement
// (`compiled-reads.ts`).
const subjectEntries = {
  subjects: entry(
    compiledRead("done.subjects", (q, p) =>
      q
        .select({
          id: s.workItem.id,
          projectId: s.workItem.projectId,
          category: s.workflowStatus.category,
          committedRevisionId: s.workItem.committedRevisionId,
          currentRevisionId: typedSql<string | null>(
            "text",
            sql`select r.id from ${s.specificationRevision} r
              where r.organization_id = ${s.workItem.organizationId}
                and r.work_item_id = ${s.workItem.id}
              order by r.number desc limit 1`,
          ),
        })
        .from(s.workItem)
        .innerJoin(
          s.workflowStatus,
          and(
            eq(s.workflowStatus.organizationId, s.workItem.organizationId),
            eq(s.workflowStatus.id, s.workItem.statusId),
          ),
        )
        .where(
          and(
            eq(s.workItem.organizationId, p.organizationId!),
            anyOf(s.workItem.id, p.itemIds!),
          ),
        ),
    ),
    [s.workItem, s.workflowStatus, s.specificationRevision],
  ),
  claims: entry(
    compiledRead("done.subjectClaims", (q, p) =>
      q
        .select({
          id: s.workItemClaim.id,
          workItemId: s.workItemClaim.workItemId,
          ownerId: s.workItemClaim.ownerId,
        })
        .from(s.workItemClaim)
        .where(
          and(
            eq(s.workItemClaim.organizationId, p.organizationId!),
            anyOf(s.workItemClaim.workItemId, p.itemIds!),
            inArray(s.workItemClaim.state, [...liveClaimStates]),
          ),
        ),
    ),
    [s.workItemClaim],
  ),
};

// Writes the Definition of Done evaluations of the given items (or every
// item in progress or claimed): evidence changes outside any command (code
// host events), and commands that change many items at once (workflow
// configuration). An evaluation equal to its stored row is not written
// (`writeOperations`), and an item no longer evaluated loses its row.
// Returns the evaluations.
export async function syncDoneProjections(
  tx: Tx,
  organizationId: string,
  workItemIds?: string[],
) {
  let subjects: DoneSubject[];
  let liveClaims: { id: string; workItemId: string; ownerId: string }[] = [];
  if (workItemIds) {
    if (!workItemIds.length) return new Map<string, DoneEvaluation>();
    const rows = await fetchEntries(tx, undefined, subjectEntries, {
      organizationId,
      itemIds: workItemIds,
    });
    subjects = rows.subjects;
    liveClaims = rows.claims;
  } else subjects = await doneSubjects(tx, organizationId);
  const evaluations = await evaluateDone(
    tx,
    organizationId,
    subjects,
    undefined,
    workItemIds ? liveClaims : undefined,
  );
  await writeOperations(tx, organizationId, [
    ...[...evaluations.values()].map(({ entity }) => ({
      operation: "upsert" as const,
      row: projectionRow(entity, {
        projectId: entity.projectId,
        workItemId: entity.workItemId,
      }),
    })),
    ...subjects
      .filter((x) => !evaluations.has(x.id))
      .map((x) => ({
        operation: "delete" as const,
        key: `doneEvaluation:${x.id}`,
      })),
  ]);
  return evaluations;
}
