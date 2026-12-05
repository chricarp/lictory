import { createHash } from "node:crypto";
import {
  and,
  asc,
  desc,
  eq,
  gt,
  ilike,
  inArray,
  isNull,
  ne,
  or,
  sql,
  type Table,
} from "drizzle-orm";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import * as s from "@lictory/core/db/schema";
import { anyOf } from "@lictory/core/db/any-of";
import { ScopeReads } from "@lictory/core/domain/scope-reads";
import { typeLevels } from "@lictory/core/lib/work-items";
import {
  PROTOCOL,
  applicationRoleOf,
  canManageProject,
  canReviewSuggestions,
  capabilitiesOf,
  entityKey,
  entitySchema,
  estimateOptions,
  isKnowledgeCommand,
  isChannelCommand,
  isProjectConfigurationCommand,
  isSpaceCommand,
  isTypeCommand,
  noCapabilities,
  type Capabilities,
  type Directory,
  type Discipline,
  type Entity,
  type EntityOf,
  type Mutation,
  type ReadinessCheck,
  type ReadinessRevision,
  type Scope,
  type Iteration,
  type IterationReport,
  type RefinementState,
  type StatusCategory,
  type WorkflowStatus,
  type WorkItemType,
} from "@lictory/core/contracts/protocol";
import { commandSummary } from "@lictory/core/domain/mutation-summary";
import { rankBetween } from "@lictory/core/contracts/rank";
import {
  carriedApprovalReason,
  type ProposedChild,
} from "@lictory/core/contracts/decomposition";
import {
  applyChildChange,
  inspectChildChange,
} from "@lictory/core/domain/breakdown-changes";
import {
  checksFor,
  evaluateReadiness,
  sectionContent,
  type ReadinessCheckDefinition,
  type ReadinessImpact,
  type ReadinessRules,
  type ReadinessSignOff,
  type IntelligenceReviewEvidence,
  sameReadinessChecks,
} from "@lictory/core/contracts/readiness";
import {
  applyProjectCommand,
  applyTypeCommand,
  normalizeReadinessRules,
  seedProject,
} from "@lictory/core/domain/projects";
import { auditConfiguration } from "@lictory/core/domain/audit";
import { applySpaceCommand } from "@lictory/core/spaces/commands";
import { refreshSpaceAccess } from "@lictory/core/spaces/access";
import {
  applyKnowledgeCommand,
  recordWorkItemSource,
} from "@lictory/core/spaces/knowledge-commands";
import { indexSpecificationRevisions } from "@lictory/core/spaces/knowledge";
import { applyDecisionCommand } from "@lictory/core/domain/decisions";
import {
  canonicalJson,
  refreshDirectoryProjection,
  writeDirectoryProjection,
  writeEntities,
  writeProjections,
  type KnownDirectory,
} from "@lictory/core/domain/projections";
import type { DirectoryProjection } from "@lictory/core/contracts/projection";
import {
  applyBranchCommand,
  branchCommands,
  recordMain,
  pullRequestResultHash,
  resultHash,
} from "@lictory/core/domain/branches";
import {
  followSpecificationDrafts,
  markSealed,
  openSpecificationDraft,
  requireOpenDraft,
  sealedSpecificationDraft,
  specificationDraftEntities,
} from "@lictory/core/domain/specification-drafts";
import { signalSpaceAccess } from "@lictory/core/spaces/signals";
import { becameMergeable } from "@lictory/core/contracts/merge-readiness";
import { notifyItemActivity } from "@lictory/core/notifications/server";
import {
  actionCheckProblem,
  aiCommands,
  aiServerState,
  aiPolicy,
  aiRunEntities,
  aiRunEntity,
  applyAiCommand,
  invalidateItemReviews,
  runsById,
  scheduleActionRuns,
  setAiPolicy,
} from "@lictory/core/domain/ai";

export type Database = PostgresJsDatabase<typeof s>;
export type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
import { DomainError, requireStep } from "@lictory/core/domain/errors";
import { applyChannelCommand } from "@lictory/core/channels/commands";
import {
  chosenRefinementStates,
  iteration as iterationMachine,
  refinement as refinementMachine,
  review as reviewMachine,
  specificationPullRequest,
  suggestion as suggestionMachine,
  type StateOf,
} from "@lictory/core/contracts/state-machines";
import {
  isTwoFactorHeld,
  twoFactorRequiredError,
} from "@lictory/core/domain/two-factor-policy";
import {
  assertOrganizationAccess,
  deletionScheduledError,
  isOwnerRole,
} from "@lictory/core/domain/organization-access";
import { logoUrl, type LogoKind } from "@lictory/core/branding/logo";
import {
  claimOrganizationEntities,
  doneEvaluationEntities,
  syncDoneProjections,
} from "@lictory/core/claims/projections";
import { claimQuestionResolved } from "@lictory/core/claims/questions";
import {
  followItemClaim,
  refuseClaimedCompletion,
} from "@lictory/core/claims/follow";
import { signalWork } from "@lictory/core/jobs/signal";
import {
  assertAgentOrganization,
  assertAgentProject,
  type AgentScope,
} from "@lictory/core/factory/authority";
import {
  advanceProjectSchedule,
  automaticProjects,
  iterationReportRows,
} from "@lictory/core/domain/delivery";
export { DomainError };
// A missing entity is not_found (404). That is distinct from forbidden, so a
// stale link never looks like a revoked membership, and from unavailable,
// which means a service is not configured. Organization access stays forbidden.
function requireValue<T>(
  v: T | undefined,
  message = "This item is unavailable.",
  category: "forbidden" | "unavailable" | "not_found" = "not_found",
): T {
  if (!v) throw new DomainError(category, message);
  return v;
}
export function serialize(type: Entity["type"], row: unknown): Entity {
  return entitySchema.parse({
    ...(JSON.parse(JSON.stringify(row)) as Record<string, unknown>),
    type,
  });
}
// The suggestion row keeps legacy columns; the wire shape names the merge result.
function serializeSuggestion(row: SuggestionRow): Entity {
  const { anchor, threadId, acceptedRevisionId, ...rest } = row;
  void anchor;
  void threadId;
  return serialize("suggestion", {
    ...rest,
    mergedRevisionId: acceptedRevisionId,
  });
}
// Membership counts only while the organization's two-factor requirement is
// met (see two-factor-policy.ts) and the organization is not scheduled for
// deletion (organization-access.ts); one query answers all three.
export async function authorize(
  tx: Database | Tx,
  userId: string,
  organizationId: string,
) {
  const row = requireValue(
    (
      await tx
        .select({
          member: s.member,
          requireTwoFactor: s.organizationSecurityPolicy.requireTwoFactor,
          twoFactorEnabled: s.user.twoFactorEnabled,
          deleteAfter: s.organizationDeletion.deleteAfter,
          organizationName: s.organization.name,
        })
        .from(s.member)
        .innerJoin(s.user, eq(s.user.id, s.member.userId))
        .innerJoin(
          s.organization,
          eq(s.organization.id, s.member.organizationId),
        )
        .leftJoin(
          s.organizationSecurityPolicy,
          eq(
            s.organizationSecurityPolicy.organizationId,
            s.member.organizationId,
          ),
        )
        .leftJoin(
          s.organizationDeletion,
          eq(s.organizationDeletion.organizationId, s.member.organizationId),
        )
        .where(
          and(
            eq(s.member.organizationId, organizationId),
            eq(s.member.userId, userId),
          ),
        )
    )[0],
    "You are not a member of this organization.",
    "forbidden",
  );
  if (isTwoFactorHeld(row.requireTwoFactor, row.twoFactorEnabled))
    throw twoFactorRequiredError();
  if (row.deleteAfter)
    throw deletionScheduledError(
      row.organizationName,
      row.deleteAfter,
      isOwnerRole(row.member.role),
    );
  return row.member;
}
export async function lock(tx: Tx, organizationId: string) {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${organizationId}, 0))`,
  );
}
export async function directory(
  db: Database | Tx,
  userId: string,
  organizationId?: string,
  // The caller holds the member to the organization's two-factor requirement
  // and deletion lock in the same transaction (`authorize`).
  options: { accessChecked?: boolean } = {},
) {
  const memberOf = db
    .select({ id: s.member.organizationId })
    .from(s.member)
    .where(eq(s.member.userId, userId));
  const [joined, logos, colors] = await Promise.all([
    db
      .select({
        id: s.organization.id,
        name: s.organization.name,
        slug: s.organization.slug,
        role: s.member.role,
      })
      .from(s.organization)
      .innerJoin(
        s.member,
        and(
          eq(s.member.organizationId, s.organization.id),
          eq(s.member.userId, userId),
        ),
      ),
    db
      .select({
        organizationId: s.organizationLogo.organizationId,
        kind: s.organizationLogo.kind,
        sha256: s.organizationLogo.sha256,
      })
      .from(s.organizationLogo)
      .where(inArray(s.organizationLogo.organizationId, memberOf)),
    db
      .select({
        organizationId: s.organizationBranding.organizationId,
        brandColor: s.organizationBranding.brandColor,
      })
      .from(s.organizationBranding)
      .where(inArray(s.organizationBranding.organizationId, memberOf)),
  ]);
  const organizations = joined.map((o) => {
    const url = (kind: LogoKind) => {
      const logo = logos.find(
        (l) => l.organizationId === o.id && l.kind === kind,
      );
      return logo ? logoUrl(o.id, kind, logo.sha256) : null;
    };
    return {
      ...o,
      logos: { mark: url("mark"), full: url("full"), icon: url("icon") },
      brandColor:
        colors.find((c) => c.organizationId === o.id)?.brandColor ?? null,
    };
  });
  if (!organizationId)
    return {
      organizations,
      projects: [],
      members: [],
      formerMembers: [],
      projectMembers: [],
      disciplines: [],
      teams: [],
      types: [],
      projectTypes: [],
      statuses: [],
      iterations: [],
      delivery: { connections: [], targets: [] },
      readiness: [],
      ai: { enabled: false, ...aiServerState() },
    };
  requireValue(
    organizations.find((o) => o.id === organizationId),
    "You are not a member of this organization.",
    "forbidden",
  );
  if (!options.accessChecked)
    await assertOrganizationAccess(db, userId, organizationId);
  return {
    organizations,
    ...(await organizationDirectory(db, organizationId)),
  };
}

// The organization's shared directory: everything but the per-user
// organization list. Synchronized as the `directory` projection.
export async function organizationDirectory(
  db: Database | Tx,
  organizationId: string,
): Promise<DirectoryProjection> {
  // Independent reads are issued together; inside a transaction postgres.js
  // pipelines them on one connection, so the directory costs one round trip.
  const [
    projectRows,
    memberRows,
    formerMemberRows,
    projectMemberRows,
    disciplineMembers,
    disciplineRows,
    configurationRows,
    delivery,
    ai,
    readinessRows,
  ] = await Promise.all([
    db
      .select()
      .from(s.project)
      .where(eq(s.project.organizationId, organizationId))
      .orderBy(asc(s.project.createdAt), asc(s.project.id)),
    db
      .select({
        id: s.user.id,
        name: s.user.name,
        image: s.user.image,
        email: s.user.email,
        handle: s.user.handle,
        memberId: s.member.id,
        rawRole: s.member.role,
      })
      .from(s.member)
      .innerJoin(s.user, eq(s.member.userId, s.user.id))
      .where(eq(s.member.organizationId, organizationId))
      .orderBy(asc(s.user.name), asc(s.user.email), asc(s.user.id)),
    db
      .select({ id: s.user.id, name: s.user.name })
      .from(s.formerMember)
      .innerJoin(s.user, eq(s.formerMember.userId, s.user.id))
      .where(eq(s.formerMember.organizationId, organizationId))
      .orderBy(asc(s.user.name), asc(s.user.id)),
    db
      .select()
      .from(s.projectMember)
      .where(eq(s.projectMember.organizationId, organizationId))
      .orderBy(
        asc(s.projectMember.createdAt),
        asc(s.projectMember.projectId),
        asc(s.projectMember.userId),
      ),
    db
      .select()
      .from(s.disciplineMember)
      .where(eq(s.disciplineMember.organizationId, organizationId)),
    db
      .select()
      .from(s.discipline)
      .where(eq(s.discipline.organizationId, organizationId))
      .orderBy(asc(s.discipline.createdAt), asc(s.discipline.id)),
    deliveryDirectoryRows(db, organizationId),
    deliveryConfiguration(db, organizationId),
    aiPolicy(db, organizationId),
    db
      .selectDistinctOn([s.readinessRevision.projectId])
      .from(s.readinessRevision)
      .where(eq(s.readinessRevision.organizationId, organizationId))
      .orderBy(s.readinessRevision.projectId, desc(s.readinessRevision.number)),
  ]);
  const projects = projectRows.map((row) =>
    serialize("project", row),
  ) as Directory["projects"];
  const members = memberRows.map(({ rawRole, ...m }) => ({
    ...m,
    role: applicationRoleOf(rawRole),
    owner: rawRole.split(",").includes("owner"),
  }));
  const memberIds = new Set(members.map((m) => m.id));
  // Someone who rejoined is a member again, not a former one.
  const formerMembers = formerMemberRows.filter((m) => !memberIds.has(m.id));
  // Project and discipline memberships never outlive organization membership.
  const projectMembers = projectMemberRows
    .filter((m) => memberIds.has(m.userId))
    .map((m) => ({ projectId: m.projectId, userId: m.userId, role: m.role }));
  const projectMemberKeys = new Set(
    projectMembers.map((m) => `${m.projectId}:${m.userId}`),
  );
  // Archived disciplines stay in the directory so historical reviews keep
  // their name and an administrator can restore them; they grant nothing.
  const disciplines: Discipline[] = disciplineRows.map((d) => ({
    id: d.id,
    projectId: d.projectId,
    name: d.name,
    description: d.description,
    capabilities: {
      editSpecifications: d.canEditSpecifications,
      changeProperties: d.canChangeProperties,
      requestReviews: d.canRequestReviews,
      review: d.canReview,
      publishDelivery: d.canPublishDelivery,
    },
    userIds: disciplineMembers
      .filter(
        (m) =>
          m.disciplineId === d.id &&
          projectMemberKeys.has(`${d.projectId}:${m.userId}`),
      )
      .map((m) => m.userId)
      .sort(),
    archivedAt: d.archivedAt?.toISOString() ?? null,
  }));
  const configuration = deliveryDirectory(configurationRows, memberIds);
  const latestReadiness = new Map(readinessRows.map((r) => [r.projectId, r]));
  return {
    projects,
    members,
    formerMembers,
    projectMembers,
    disciplines,
    ...configuration,
    delivery,
    readiness: projects.map((p) =>
      readinessRevisionSummary(p.id, latestReadiness.get(p.id)),
    ),
    ai,
  };
}

// The wire shape of a readiness checks revision; no row means the defaults.
export function readinessRevisionSummary(
  projectId: string,
  row: typeof s.readinessRevision.$inferSelect | undefined,
): ReadinessRevision {
  return row
    ? {
        id: row.id,
        projectId,
        number: row.number,
        rules: row.rules,
        summary: row.summary,
        authorId: row.authorId,
        createdAt: row.createdAt.toISOString(),
      }
    : {
        id: null,
        projectId,
        number: 0,
        rules: {},
        summary: null,
        authorId: null,
        createdAt: null,
      };
}

// Connections and targets, never credentials.
async function deliveryConfiguration(
  db: Database | Tx,
  organizationId: string,
): Promise<Directory["delivery"]> {
  const [connections, targetRows] = await Promise.all([
    db
      .select({
        id: s.deliveryConnection.id,
        provider: s.deliveryConnection.provider,
        name: s.deliveryConnection.name,
        baseUrl: s.deliveryConnection.baseUrl,
        accountLabel: s.deliveryConnection.accountLabel,
        status: s.deliveryConnection.status,
        lastError: s.deliveryConnection.lastError,
      })
      .from(s.deliveryConnection)
      .where(
        and(
          eq(s.deliveryConnection.organizationId, organizationId),
          isNull(s.deliveryConnection.archivedAt),
        ),
      )
      .orderBy(
        asc(s.deliveryConnection.createdAt),
        asc(s.deliveryConnection.id),
      ),
    db
      .select({
        id: s.deliveryTarget.id,
        connectionId: s.deliveryTarget.connectionId,
        projectId: s.deliveryTarget.projectId,
        externalProjectId: s.deliveryTarget.externalProjectId,
        externalProjectKey: s.deliveryTarget.externalProjectKey,
        typeMapping: s.deliveryTarget.typeMapping,
      })
      .from(s.deliveryTarget)
      .where(eq(s.deliveryTarget.organizationId, organizationId))
      .orderBy(asc(s.deliveryTarget.createdAt), asc(s.deliveryTarget.id)),
  ]);
  const active = new Set(connections.map((c) => c.id));
  const targets = targetRows.filter((t) => active.has(t.connectionId));
  return { connections, targets };
}

// Delivery configuration is small and read on every sync, like disciplines,
// so its commands need no entity changes: the refreshed directory carries them.
async function deliveryDirectoryRows(
  db: Database | Tx,
  organizationId: string,
) {
  const [
    teamRows,
    teamMembers,
    projectTypes,
    statuses,
    typeRows,
    iterationRows,
  ] = await Promise.all([
    db
      .select()
      .from(s.team)
      .where(eq(s.team.organizationId, organizationId))
      .orderBy(asc(s.team.createdAt), asc(s.team.name), asc(s.team.id)),
    db
      .select()
      .from(s.teamMember)
      .where(eq(s.teamMember.organizationId, organizationId)),
    db
      .select({
        projectId: s.projectWorkItemType.projectId,
        typeId: s.projectWorkItemType.typeId,
      })
      .from(s.projectWorkItemType)
      .where(eq(s.projectWorkItemType.organizationId, organizationId))
      .orderBy(
        asc(s.projectWorkItemType.projectId),
        asc(s.projectWorkItemType.typeId),
      ),
    db
      .select()
      .from(s.workflowStatus)
      .where(eq(s.workflowStatus.organizationId, organizationId))
      .orderBy(
        asc(s.workflowStatus.position),
        asc(s.workflowStatus.createdAt),
        asc(s.workflowStatus.id),
      ),
    db
      .select()
      .from(s.workItemType)
      .where(eq(s.workItemType.organizationId, organizationId))
      .orderBy(
        asc(s.workItemType.position),
        asc(s.workItemType.createdAt),
        asc(s.workItemType.id),
      ),
    // Completed iterations are bounded to the most recent per project; reports
    // for older ones are fetched on demand.
    db
      .select()
      .from(s.iteration)
      .where(
        and(
          eq(s.iteration.organizationId, organizationId),
          or(
            sql`${s.iteration.state} <> 'completed'`,
            sql`${s.iteration.number} > (select coalesce(max(i2.number), 0) - 12 from ${s.iteration} i2 where i2.organization_id = ${s.iteration.organizationId} and i2.project_id = ${s.iteration.projectId} and i2.state = 'completed')`,
          ),
        ),
      )
      .orderBy(asc(s.iteration.projectId), asc(s.iteration.number)),
  ]);
  return {
    teamRows,
    teamMembers,
    projectTypes,
    statuses,
    typeRows,
    iterationRows,
  };
}

function deliveryDirectory(
  {
    teamRows,
    teamMembers,
    projectTypes,
    statuses,
    typeRows,
    iterationRows,
  }: Awaited<ReturnType<typeof deliveryDirectoryRows>>,
  memberIds: Set<string>,
) {
  const iso = (d: Date | null) => d?.toISOString() ?? null;
  return {
    teams: teamRows.map((t) => ({
      id: t.id,
      projectId: t.projectId,
      name: t.name,
      description: t.description,
      memberIds: teamMembers
        .filter((m) => m.teamId === t.id && memberIds.has(m.userId))
        .map((m) => m.userId)
        .sort(),
      archivedAt: iso(t.archivedAt),
    })),
    types: typeRows.map((t) => ({
      id: t.id,
      name: t.name,
      icon: t.icon as WorkItemType["icon"],
      color: t.color as WorkItemType["color"],
      level: t.level,
      hasSpecification: t.hasSpecification,
      position: t.position,
      archivedAt: iso(t.archivedAt),
    })) satisfies WorkItemType[],
    projectTypes,
    statuses: statuses.map((x) => ({
      id: x.id,
      projectId: x.projectId,
      name: x.name,
      color: x.color as WorkflowStatus["color"],
      category: x.category,
      position: x.position,
      archivedAt: iso(x.archivedAt),
    })) satisfies WorkflowStatus[],
    iterations: iterationRows.map((i) => ({
      id: i.id,
      projectId: i.projectId,
      number: i.number,
      name: i.name,
      goal: i.goal,
      startsAt: i.startsAt.toISOString(),
      endsAt: i.endsAt.toISOString(),
      state: i.state,
      startedAt: iso(i.startedAt),
      completedAt: iso(i.completedAt),
    })) satisfies Iteration[],
  };
}
export function isAdmin(membership: { role: string }) {
  return applicationRoleOf(membership.role) === "admin";
}
function require(
  allowed: boolean,
  message: string,
  category: "forbidden" | "validation" | "conflict" = "forbidden",
) {
  if (!allowed) throw new DomainError(category, message);
}
function article(name: string) {
  return /^[aeiou]/i.test(name.trim()) ? "An" : "A";
}
function rejectEstimate(
  scale: keyof typeof estimateOptions,
  value: number | null,
) {
  if (value === null || scale === "none") return;
  const options = estimateOptions[scale];
  if (options.some((option) => option.value === value)) return;
  const list = options
    .map((option) =>
      option.label === String(option.value)
        ? option.label
        : `${option.label} (${option.value})`,
    )
    .join(", ");
  throw new DomainError(
    "validation",
    `Estimate ${value} is not on the ${scale} scale. Allowed values: ${list}.`,
  );
}
// Capability failures name the missing capability so a project administrator
// knows which discipline to adjust, rather than a generic "not allowed".
const capabilityMessages: Record<keyof Capabilities, string> = {
  editSpecifications:
    "Your disciplines in this project cannot edit specifications directly. Create a branch and pull request instead.",
  changeProperties:
    "Your disciplines in this project cannot change item properties such as status, priority, owner, labels or milestones.",
  requestReviews:
    "Your disciplines in this project cannot request or cancel reviews.",
  review: "Your disciplines in this project cannot be asked to review.",
  publishDelivery:
    "Your disciplines in this project cannot hand work off to external delivery tools. Ask a project administrator to grant “Hand off to delivery tools”.",
};
function requireCapability(
  capabilities: Capabilities,
  key: keyof Capabilities,
) {
  require(capabilities[key], capabilityMessages[key]);
}
export async function searchMembers(
  db: Database | Tx,
  userId: string,
  organizationId: string,
  query = "",
  offset = 0,
  limit = 20,
) {
  const organizations = await db
    .select({ id: s.organization.id })
    .from(s.organization)
    .innerJoin(
      s.member,
      and(
        eq(s.member.organizationId, s.organization.id),
        eq(s.member.userId, userId),
      ),
    )
    .where(eq(s.organization.id, organizationId));
  requireValue(
    organizations[0],
    "You are not a member of this organization.",
    "forbidden",
  );
  const raw = query.trim();
  // "@alex" searches handles only; plain text also matches name and email.
  const handleOnly = raw.startsWith("@");
  const term = raw.replace(/^@+/, "").replace(/[%_\\]/g, (c) => `\\${c}`);
  const rows = await db
    .select({
      id: s.user.id,
      name: s.user.name,
      image: s.user.image,
      email: s.user.email,
      handle: s.user.handle,
    })
    .from(s.member)
    .innerJoin(s.user, eq(s.member.userId, s.user.id))
    .where(
      and(
        eq(s.member.organizationId, organizationId),
        term
          ? handleOnly
            ? ilike(s.user.handle, `${term}%`)
            : or(
                ilike(s.user.handle, `${term}%`),
                ilike(s.user.name, `%${term}%`),
                ilike(s.user.email, `%${term}%`),
              )
          : undefined,
      ),
    )
    .orderBy(
      sql`case when ${s.user.id} = ${userId} then 0 else 1 end`,
      asc(s.user.name),
      asc(s.user.email),
    )
    .limit(limit + 1)
    .offset(offset);
  return {
    members: rows.slice(0, limit),
    hasMore: rows.length > limit,
  };
}
export async function searchEpics(
  db: Database | Tx,
  userId: string,
  organizationId: string,
  projectId: string,
  query = "",
  offset = 0,
  limit = 20,
  childTypeId?: string,
) {
  const membership = await db
    .select({ id: s.member.id })
    .from(s.member)
    .where(
      and(
        eq(s.member.organizationId, organizationId),
        eq(s.member.userId, userId),
      ),
    );
  requireValue(
    membership[0],
    "You are not a member of this organization.",
    "forbidden",
  );
  requireValue(
    (
      await db
        .select({ id: s.project.id })
        .from(s.project)
        .where(
          and(
            eq(s.project.organizationId, organizationId),
            eq(s.project.id, projectId),
            isNull(s.project.archivedAt),
          ),
        )
    )[0],
  );
  const childType = childTypeId
    ? requireValue(
        (
          await db
            .select({ level: s.workItemType.level })
            .from(s.workItemType)
            .where(
              and(
                eq(s.workItemType.organizationId, organizationId),
                eq(s.workItemType.id, childTypeId),
              ),
            )
        )[0],
      )
    : undefined;
  const term = query.trim().replace(/[%_]/g, "");
  const numberText = /(?:^|-)(\d+)$/.exec(term)?.[1];
  const candidateNumber = numberText ? Number(numberText) : undefined;
  const numberMatch =
    candidateNumber !== undefined &&
    Number.isSafeInteger(candidateNumber) &&
    candidateNumber > 0 &&
    candidateNumber <= 2_147_483_647
      ? candidateNumber
      : undefined;
  const rows = await db
    .select({
      id: s.workItem.id,
      projectId: s.workItem.projectId,
      number: s.workItem.number,
      title: s.workItem.title,
      typeId: s.workItem.typeId,
    })
    .from(s.workItem)
    .where(
      and(
        eq(s.workItem.organizationId, organizationId),
        eq(s.workItem.projectId, projectId),
        inArray(
          s.workItem.typeId,
          db
            .select({ id: s.workItemType.id })
            .from(s.workItemType)
            .where(
              and(
                eq(s.workItemType.organizationId, organizationId),
                // Without a child type: grouping types (Epic and above).
                gt(s.workItemType.level, childType?.level ?? typeLevels.story),
              ),
            ),
        ),
        isNull(s.workItem.archivedAt),
        term
          ? or(
              ilike(s.workItem.title, `%${term}%`),
              numberMatch === undefined
                ? undefined
                : eq(s.workItem.number, numberMatch),
            )
          : undefined,
      ),
    )
    .orderBy(asc(s.workItem.title), asc(s.workItem.number))
    .limit(limit + 1)
    .offset(offset);
  return {
    epics: rows.slice(0, limit),
    hasMore: rows.length > limit,
  };
}

type ItemRow = typeof s.workItem.$inferSelect;
type RevisionRow = typeof s.specificationRevision.$inferSelect;
type ReviewRow = typeof s.review.$inferSelect;
type AssignmentRow = typeof s.reviewAssignment.$inferSelect;
type ApprovalRow = typeof s.approval.$inferSelect;
type ThreadRow = typeof s.thread.$inferSelect;
type SuggestionRow = typeof s.suggestion.$inferSelect;
type SuggestionReviewerRow = typeof s.suggestionReviewer.$inferSelect;
type SuggestionDecisionRow = typeof s.suggestionDecision.$inferSelect;
type ReadinessRevisionRow = typeof s.readinessRevision.$inferSelect;
type SignOffRow = Omit<ReadinessSignOff, "createdAt"> & {
  workItemId: string;
  createdAt: Date;
};
type IntelligenceReviewRow = {
  id: string;
  workItemId: string;
  revisionId: string | null;
  severities: string[];
  score: number | null;
  model: string | null;
  completedAt: Date | null;
};

// The organization's configuration that summaries and readiness depend on.
type ReadinessPolicyRevision = Pick<
  ReadinessRevisionRow,
  "id" | "number" | "rules"
>;
type ItemConfiguration = {
  types: Map<string, { hasSpecification: boolean }>;
  categories: Map<string, StatusCategory>;
  // Readiness revisions by id, and each project's latest.
  readinessRevisions: Map<string, ReadinessPolicyRevision>;
  latestReadiness: Map<string, ReadinessPolicyRevision>;
  disciplineNames: Map<string, string>;
};
async function itemConfiguration(
  tx: Tx,
  organizationId: string,
  reads?: ScopeReads,
): Promise<ItemConfiguration> {
  const read = scopeRead(reads, { organizationId });
  const [typeRows, categoryRows, readinessRows, disciplineRows] =
    await Promise.all([
      read("types", null, [s.workItemType], () =>
        tx
          .select()
          .from(s.workItemType)
          .where(eq(s.workItemType.organizationId, organizationId)),
      ),
      read("categories", null, [s.workflowStatus], () =>
        tx
          .select({
            id: s.workflowStatus.id,
            category: s.workflowStatus.category,
          })
          .from(s.workflowStatus)
          .where(eq(s.workflowStatus.organizationId, organizationId)),
      ),
      // Readiness revisions are few per project: latest ones and those
      // pinned items keep are both needed.
      read("readinessRevisions", null, [s.readinessRevision], () =>
        tx
          .select()
          .from(s.readinessRevision)
          .where(eq(s.readinessRevision.organizationId, organizationId)),
      ),
      read("disciplineNames", null, [s.discipline], () =>
        tx
          .select({ id: s.discipline.id, name: s.discipline.name })
          .from(s.discipline)
          .where(eq(s.discipline.organizationId, organizationId)),
      ),
    ]);
  const latestReadiness = new Map<string, ReadinessRevisionRow>();
  for (const r of readinessRows)
    if ((latestReadiness.get(r.projectId)?.number ?? 0) < r.number)
      latestReadiness.set(r.projectId, r);
  return {
    types: new Map(typeRows.map((t) => [t.id, t])),
    categories: new Map(categoryRows.map((x) => [x.id, x.category])),
    readinessRevisions: new Map(readinessRows.map((r) => [r.id, r])),
    latestReadiness,
    disciplineNames: new Map(disciplineRows.map((d) => [d.id, d.name])),
  };
}
// The same configuration from a directory read in this transaction, for a
// writer that changes none of it: types, workflow statuses, disciplines and
// each project's latest readiness checks are all listed there.
function directoryItemConfiguration(
  directory: DirectoryProjection,
): ItemConfiguration {
  const latest = directory.readiness.flatMap((r) =>
    r.id
      ? [{ projectId: r.projectId, id: r.id, number: r.number, rules: r.rules }]
      : [],
  );
  return {
    types: new Map(directory.types.map((t) => [t.id, t])),
    categories: new Map(directory.statuses.map((x) => [x.id, x.category])),
    readinessRevisions: new Map(latest.map((r) => [r.id, r])),
    latestReadiness: new Map(latest.map((r) => [r.projectId, r])),
    disciplineNames: new Map(directory.disciplines.map((d) => [d.id, d.name])),
  };
}

// The directory every member shares: without the reader's own organizations.
// The directory and organization profile a command read at its start, for a
// command that changes none of their inputs. The profile is the reader's
// entry in its own organization list; the command got this far, so the
// organization is not scheduled for deletion (`authorize`).
function knownDirectory(
  directory: Directory,
  organizationId: string,
): KnownDirectory | undefined {
  const shared: Partial<Directory> = { ...directory };
  delete shared.organizations;
  const own = directory.organizations.find((o) => o.id === organizationId);
  if (!own) return undefined;
  return {
    directory: shared as DirectoryProjection,
    profile: {
      id: own.id,
      name: own.name,
      slug: own.slug,
      logos: own.logos,
      brandColor: own.brandColor,
      deletion: null,
    },
  };
}

// Everything a list, inbox or readiness evaluation needs about a set of items.
// Lists and readiness need only each item's current revision; the full history
// (with its content) is loaded only for `historyFor`, the items being opened.
async function loadItemContext(
  tx: Tx,
  organizationId: string,
  items: ItemRow[],
  historyFor: string[] = [],
  // The organization's configuration when the caller already holds it.
  known?: ItemConfiguration,
  reads?: ScopeReads,
) {
  const read = scopeRead(reads, { organizationId });
  const ids = items.map((i) => i.id);
  const historyIds = historyFor.filter((id) => ids.includes(id));
  const baselineIds = [
    ...new Set(
      items.flatMap((item) =>
        [item.committedRevisionId, item.deliveredRevisionId].filter(
          (id): id is string => Boolean(id),
        ),
      ),
    ),
  ];
  const [base, baselineRows] = await Promise.all([
    known ?? itemConfiguration(tx, organizationId, reads),
    baselineIds.length
      ? read("baselines", baselineIds, [s.specificationRevision], () =>
          tx
            .select({
              id: s.specificationRevision.id,
              number: s.specificationRevision.number,
            })
            .from(s.specificationRevision)
            .where(
              and(
                eq(s.specificationRevision.organizationId, organizationId),
                anyOf(s.specificationRevision.id, baselineIds),
              ),
            ),
        )
      : Promise.resolve([]),
  ]);
  // A directory lists each project's latest readiness checks only; items
  // still pinned to earlier ones name them.
  const pinnedIds = [
    ...new Set(
      items.flatMap((item) =>
        item.readinessRevisionId &&
        !base.readinessRevisions.has(item.readinessRevisionId)
          ? [item.readinessRevisionId]
          : [],
      ),
    ),
  ];
  const pinned = pinnedIds.length
    ? await read("pinnedReadiness", pinnedIds, [s.readinessRevision], () =>
        tx
          .select({
            id: s.readinessRevision.id,
            number: s.readinessRevision.number,
            rules: s.readinessRevision.rules,
          })
          .from(s.readinessRevision)
          .where(
            and(
              eq(s.readinessRevision.organizationId, organizationId),
              anyOf(s.readinessRevision.id, pinnedIds),
            ),
          ),
      )
    : [];
  const configuration = {
    ...base,
    readinessRevisions: pinned.length
      ? new Map([
          ...base.readinessRevisions,
          ...pinned.map((r) => [r.id, r] as const),
        ])
      : base.readinessRevisions,
    baselineNumbers: new Map(baselineRows.map((r) => [r.id, r.number])),
  };
  if (ids.length === 0)
    return indexItemContext({
      ...configuration,
      revisions: new Map<string, RevisionRow[]>(),
      threads: [] as ThreadRow[],
      suggestions: [] as SuggestionRow[],
      suggestionReviewers: [] as SuggestionReviewerRow[],
      suggestionDecisions: [] as SuggestionDecisionRow[],
      reviews: [] as ReviewRow[],
      assignments: [] as AssignmentRow[],
      approvals: [] as ApprovalRow[],
      labels: [] as (typeof s.workItemLabel.$inferSelect)[],
      signOffs: [] as SignOffRow[],
      intelligenceReviews: [] as IntelligenceReviewRow[],
    });
  const where = (t: { organizationId: AnyPgColumn; workItemId: AnyPgColumn }) =>
    and(eq(t.organizationId, organizationId), anyOf(t.workItemId, ids));
  const revisionColumns = {
    id: s.specificationRevision.id,
    organizationId: s.specificationRevision.organizationId,
    workItemId: s.specificationRevision.workItemId,
    number: s.specificationRevision.number,
    title: s.specificationRevision.title,
    content: s.specificationRevision.content,
    changeSummary: s.specificationRevision.changeSummary,
    authorId: s.specificationRevision.authorId,
    createdAt: s.specificationRevision.createdAt,
  };
  const [
    currentRevisions,
    history,
    threads,
    suggestions,
    suggestionReviewers,
    suggestionDecisions,
    reviews,
    assignments,
    approvals,
    labels,
    signOffs,
    intelligenceReviews,
  ] = await Promise.all([
    read("currentRevisions", ids, [s.specificationRevision], () =>
      tx
        .selectDistinctOn([s.specificationRevision.workItemId], revisionColumns)
        .from(s.specificationRevision)
        .where(where(s.specificationRevision))
        .orderBy(
          s.specificationRevision.workItemId,
          desc(s.specificationRevision.number),
        ),
    ),
    historyIds.length
      ? read("history", historyIds, [s.specificationRevision], () =>
          tx
            .select(revisionColumns)
            .from(s.specificationRevision)
            .where(
              and(
                eq(s.specificationRevision.organizationId, organizationId),
                anyOf(s.specificationRevision.workItemId, historyIds),
              ),
            )
            .orderBy(desc(s.specificationRevision.number)),
        )
      : Promise.resolve([] as RevisionRow[]),
    read("threads", ids, [s.thread], () =>
      tx.select().from(s.thread).where(where(s.thread)),
    ),
    read("suggestions", ids, [s.suggestion], () =>
      tx.select().from(s.suggestion).where(where(s.suggestion)),
    ),
    read("suggestionReviewers", ids, [s.suggestionReviewer], () =>
      tx.select().from(s.suggestionReviewer).where(where(s.suggestionReviewer)),
    ),
    read("suggestionDecisions", ids, [s.suggestionDecision], () =>
      tx.select().from(s.suggestionDecision).where(where(s.suggestionDecision)),
    ),
    read("reviews", ids, [s.review], () =>
      tx.select().from(s.review).where(where(s.review)),
    ),
    read("assignments", ids, [s.reviewAssignment, s.review], () =>
      tx
        .select()
        .from(s.reviewAssignment)
        .where(
          and(
            eq(s.reviewAssignment.organizationId, organizationId),
            inArray(
              s.reviewAssignment.reviewId,
              tx
                .select({ id: s.review.id })
                .from(s.review)
                .where(where(s.review)),
            ),
          ),
        ),
    ),
    read("approvals", ids, [s.approval], () =>
      tx.select().from(s.approval).where(where(s.approval)),
    ),
    read("itemLabels", ids, [s.workItemLabel], () =>
      tx.select().from(s.workItemLabel).where(where(s.workItemLabel)),
    ),
    read("signOffs", ids, [s.readinessSignOff, s.specificationRevision], () =>
      tx
        .select({
          workItemId: s.readinessSignOff.workItemId,
          checkId: s.readinessSignOff.checkId,
          userId: s.readinessSignOff.userId,
          revisionId: s.readinessSignOff.revisionId,
          revisionNumber: s.specificationRevision.number,
          createdAt: s.readinessSignOff.createdAt,
        })
        .from(s.readinessSignOff)
        .innerJoin(
          s.specificationRevision,
          and(
            eq(
              s.specificationRevision.organizationId,
              s.readinessSignOff.organizationId,
            ),
            eq(s.specificationRevision.id, s.readinessSignOff.revisionId),
          ),
        )
        .where(
          and(
            where(s.readinessSignOff),
            isNull(s.readinessSignOff.withdrawnAt),
          ),
        )
        .orderBy(asc(s.readinessSignOff.createdAt)),
    ),
    // The latest completed Lictory Intelligence review of each item: only the
    // revision it analysed and the severities of its findings about the item,
    // never the findings themselves.
    read("intelligenceReviews", ids, [s.aiRun], () =>
      tx
        .selectDistinctOn([s.aiRun.workItemId], {
          id: s.aiRun.id,
          workItemId: s.aiRun.workItemId,
          revisionId: sql<
            string | null
          >`${s.aiRun.contextRevisions} ->> ${s.aiRun.workItemId}`,
          severities: sql<string[]>`coalesce((
            select jsonb_agg(f ->> 'severity')
            from jsonb_array_elements(${s.aiRun.findings}) f
            where f ->> 'workItemId' = ${s.aiRun.workItemId}
          ), '[]'::jsonb)`,
          score: s.aiRun.score,
          model: s.aiRun.model,
          completedAt: s.aiRun.completedAt,
        })
        .from(s.aiRun)
        .where(
          and(
            where(s.aiRun),
            eq(s.aiRun.kind, "item_review"),
            eq(s.aiRun.status, "completed"),
          ),
        )
        .orderBy(s.aiRun.workItemId, desc(s.aiRun.createdAt)),
    ),
  ]);
  const revisions = new Map<string, RevisionRow[]>();
  for (const r of currentRevisions) revisions.set(r.workItemId, [r]);
  for (const [workItemId, rows] of groupBy(history, (r) => r.workItemId))
    revisions.set(workItemId, rows);
  return indexItemContext({
    ...configuration,
    revisions,
    threads,
    suggestions,
    suggestionReviewers,
    suggestionDecisions,
    reviews,
    assignments,
    approvals,
    labels,
    signOffs,
    intelligenceReviews,
  });
}
function groupBy<T>(rows: T[], key: (row: T) => string) {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const k = key(row);
    const list = groups.get(k);
    if (list) list.push(row);
    else groups.set(k, [row]);
  }
  return groups;
}
// Lookups built once per context so summaries stay linear in the item count.
function indexItemContext<
  T extends {
    threads: ThreadRow[];
    suggestions: SuggestionRow[];
    suggestionReviewers: SuggestionReviewerRow[];
    suggestionDecisions: SuggestionDecisionRow[];
    reviews: ReviewRow[];
    assignments: AssignmentRow[];
    approvals: ApprovalRow[];
    labels: (typeof s.workItemLabel.$inferSelect)[];
    signOffs: SignOffRow[];
    intelligenceReviews: IntelligenceReviewRow[];
  },
>(ctx: T) {
  // Latest active sign-off of each manual check, per item.
  const signOffsByItem = new Map<string, Map<string, ReadinessSignOff>>();
  for (const row of ctx.signOffs) {
    const checks =
      signOffsByItem.get(row.workItemId) ?? new Map<string, ReadinessSignOff>();
    checks.set(row.checkId, {
      checkId: row.checkId,
      userId: row.userId,
      revisionId: row.revisionId,
      revisionNumber: row.revisionNumber,
      createdAt: row.createdAt.toISOString(),
    });
    signOffsByItem.set(row.workItemId, checks);
  }
  return {
    ...ctx,
    signOffsByItem,
    intelligenceReviewByItem: new Map(
      ctx.intelligenceReviews.map((r) => [r.workItemId, r]),
    ),
    threadsByItem: groupBy(ctx.threads, (t) => t.workItemId),
    suggestionsByItem: groupBy(ctx.suggestions, (x) => x.workItemId),
    reviewersBySuggestion: groupBy(
      ctx.suggestionReviewers,
      (r) => r.suggestionId,
    ),
    approvedSuggestionVersions: new Set(
      ctx.suggestionDecisions
        .filter((d) => d.decision === "approved" && !d.supersededAt)
        .map((d) => `${d.suggestionId}:${d.reviewerId}:${d.version}`),
    ),
    reviewsByItem: groupBy(ctx.reviews, (r) => r.workItemId),
    assignmentsByReview: groupBy(ctx.assignments, (a) => a.reviewId),
    approvalsByReview: groupBy(ctx.approvals, (a) => a.reviewId),
    labelsByItem: groupBy(ctx.labels, (l) => l.workItemId),
    children: new WeakMap<ItemRow[], Map<string, ItemRow[]>>(),
  };
}
type ItemContext = Awaited<ReturnType<typeof loadItemContext>>;
const closedCategories: StatusCategory[] = ["done", "canceled"];
function isSpecBacked(item: ItemRow, ctx: ItemContext) {
  return ctx.types.get(item.typeId)?.hasSpecification ?? false;
}
function isClosed(item: ItemRow, ctx: ItemContext) {
  const category = ctx.categories.get(item.statusId);
  return category !== undefined && closedCategories.includes(category);
}
function activeChildren(item: ItemRow, all: ItemRow[], ctx: ItemContext) {
  let byParent = ctx.children.get(all);
  if (!byParent) {
    byParent = groupBy(
      all.filter(
        (c) =>
          c.parentId !== null &&
          !c.archivedAt &&
          ctx.categories.get(c.statusId) !== "canceled",
      ),
      (c) => c.parentId!,
    );
    ctx.children.set(all, byParent);
  }
  return byParent.get(item.id) ?? [];
}

// Reviewers of open suggestions still waiting to approve the current version.
function pendingSuggestionReviewers(itemId: string, ctx: ItemContext) {
  const ids = new Set<string>();
  for (const x of ctx.suggestionsByItem.get(itemId) ?? [])
    if (x.status === "open")
      for (const r of ctx.reviewersBySuggestion.get(x.id) ?? [])
        if (
          !r.withdrawnAt &&
          !ctx.approvedSuggestionVersions.has(
            `${x.id}:${r.userId}:${x.version}`,
          )
        )
          ids.add(r.userId);
  return [...ids].sort();
}

function summarize(
  item: ItemRow,
  all: ItemRow[],
  ctx: ItemContext,
): EntityOf<"workItem"> {
  const current = ctx.revisions.get(item.id)?.[0];
  // Discussions about a suggestion belong to that suggestion's review.
  const threads = (ctx.threadsByItem.get(item.id) ?? []).filter(
    (t) => !t.suggestionId && !t.pullRequestId,
  );
  const reviews = (ctx.reviewsByItem.get(item.id) ?? []).filter(
    (r) => r.status !== "cancelled" && r.revisionId === current?.id,
  );
  const children = activeChildren(item, all, ctx);
  const checks = readiness(item, all, ctx);
  return entitySchema.parse({
    type: "workItem",
    id: item.id,
    organizationId: item.organizationId,
    projectId: item.projectId,
    teamId: item.teamId,
    typeId: item.typeId,
    parentId: item.parentId,
    number: item.number,
    title: item.title,
    statusId: item.statusId,
    refinementState: item.refinementState,
    mainProtected: item.mainProtected,
    priority: item.priority,
    assigneeId: item.assigneeId,
    milestoneId: item.milestoneId,
    iterationId: item.iterationId,
    estimate: item.estimate,
    labelIds: (ctx.labelsByItem.get(item.id) ?? [])
      .map((l) => l.labelId)
      .sort(),
    position: item.position,
    rank: item.rank,
    sourceRevisionId: item.sourceRevisionId,
    committedRevisionId: item.committedRevisionId,
    committedRevisionNumber:
      (item.committedRevisionId &&
        ctx.baselineNumbers.get(item.committedRevisionId)) ??
      null,
    deliveredRevisionId: item.deliveredRevisionId,
    deliveredRevisionNumber:
      (item.deliveredRevisionId &&
        ctx.baselineNumbers.get(item.deliveredRevisionId)) ??
      null,
    createdById: item.createdById,
    createdAt: item.createdAt.toISOString(),
    updatedAt: item.updatedAt.toISOString(),
    archivedAt: item.archivedAt?.toISOString() ?? null,
    revisionId: current?.id ?? "",
    revisionNumber: current?.number ?? 0,
    openThreads: threads.filter((t) => t.status === "open").length,
    blockingThreads: threads.filter((t) => t.status === "open" && t.blocking)
      .length,
    openSuggestions: (ctx.suggestionsByItem.get(item.id) ?? []).filter(
      (x) => x.status === "open",
    ).length,
    suggestionReviewerIds: pendingSuggestionReviewers(item.id, ctx),
    reviews: reviews.map((r) => ({
      id: r.id,
      responsibility: r.responsibility,
      status: r.status,
      required: r.required,
      assigneeIds: (ctx.assignmentsByReview.get(r.id) ?? [])
        .filter((a) => !a.withdrawnAt)
        .map((a) => a.userId ?? a.disciplineId!)
        .filter(Boolean),
      approved: (ctx.approvalsByReview.get(r.id) ?? []).some(
        (a) => a.status === "granted",
      ),
      requestedById: r.requestedById ?? null,
    })),
    readinessPassed: checks.filter((c) => c.passed).length,
    readinessTotal: checks.length,
    childCount: children.length,
    childReadyCount: children.filter((c) => c.refinementState === "ready")
      .length,
    childDoneCount: children.filter((c) => isClosed(c, ctx)).length,
    childEstimate: children.reduce((sum, c) => sum + (c.estimate ?? 0), 0),
  }) as EntityOf<"workItem">;
}

// The checks an item is evaluated under: the revision it is pinned to (it was
// ready or done when newer checks were published), else the project's latest,
// else Lictory's defaults.
function readinessPolicy(item: ItemRow, ctx: ItemContext) {
  const pinned = item.readinessRevisionId
    ? ctx.readinessRevisions.get(item.readinessRevisionId)
    : undefined;
  const revision = pinned ?? ctx.latestReadiness.get(item.projectId);
  return {
    revisionId: revision?.id ?? null,
    number: revision?.number ?? 0,
    pinned: Boolean(pinned),
    checks: checksFor(revision?.rules ?? {}, item.typeId),
  };
}

function readiness(
  item: ItemRow,
  all: ItemRow[],
  ctx: ItemContext,
  definitions?: ReadinessCheckDefinition[],
): ReadinessCheck[] {
  // Readiness is evidence about a specification; plain work has none.
  if (!isSpecBacked(item, ctx)) return [];
  const current = ctx.revisions.get(item.id)?.[0];
  const threads = (ctx.threadsByItem.get(item.id) ?? []).filter(
    (t) => !t.suggestionId && !t.pullRequestId,
  );
  const reviews = (ctx.reviewsByItem.get(item.id) ?? []).filter(
    (r) => r.status !== "cancelled",
  );
  const approvedOnCurrent = (r: ReviewRow) =>
    r.revisionId === current?.id &&
    r.status === "completed" &&
    (ctx.approvalsByReview.get(r.id) ?? []).some(
      (a) => a.status === "granted" && a.revisionId === current?.id,
    );
  const responsibilities = [
    ...new Set(reviews.filter((r) => r.required).map((r) => r.responsibility)),
  ];
  const missing = responsibilities.filter((responsibility) => {
    const candidates = reviews.filter(
      (r) =>
        r.required &&
        r.revisionId === current?.id &&
        r.responsibility === responsibility,
    );
    return candidates.length === 0 || !candidates.every(approvedOnCurrent);
  });
  // Only spec-backed children carry readiness; plain tasks never block it.
  const children = activeChildren(item, all, ctx).filter((c) =>
    isSpecBacked(c, ctx),
  );
  return evaluateReadiness(definitions ?? readinessPolicy(item, ctx).checks, {
    content: current?.content ?? "",
    revisionId: current?.id ?? null,
    revisionNumber: current?.number ?? null,
    blockingThreads: threads.filter((t) => t.status === "open" && t.blocking)
      .length,
    requiredResponsibilities: responsibilities,
    missingResponsibilities: missing,
    approvedResponsibilities: [
      ...new Set(
        reviews.filter(approvedOnCurrent).map((r) => r.responsibility),
      ),
    ],
    disciplineNames: ctx.disciplineNames,
    childSpecifications: children.length,
    childSpecificationsNotReady: children.filter(
      (c) => c.refinementState !== "ready",
    ).length,
    signOffs:
      ctx.signOffsByItem.get(item.id) ?? new Map<string, ReadinessSignOff>(),
    intelligenceReview: intelligenceEvidence(
      ctx.intelligenceReviewByItem.get(item.id),
    ),
  });
}

function intelligenceEvidence(
  row: IntelligenceReviewRow | undefined,
): IntelligenceReviewEvidence | null {
  if (!row) return null;
  return {
    runId: row.id,
    revisionId: row.revisionId,
    severities: row.severities,
    score: row.score,
    model: row.model,
    completedAt: row.completedAt?.toISOString() ?? null,
  };
}

function readinessEntity(
  item: ItemRow,
  all: ItemRow[],
  ctx: ItemContext,
): EntityOf<"readiness"> {
  const policy = readinessPolicy(item, ctx);
  return {
    type: "readiness",
    id: item.id,
    organizationId: item.organizationId,
    workItemId: item.id,
    checks: readiness(item, all, ctx),
    policyRevisionId: policy.revisionId,
    policyRevisionNumber: policy.number,
    pinned: policy.pinned,
  };
}

export function snapshot(tx: Tx, scope: Scope): Promise<Entity[]> {
  return snapshotItems(tx, scope, scope.workItemId ? [scope.workItemId] : []);
}

// A project snapshot with the item-scope detail of several items, read once.
// Batch writers (an accepted breakdown) use it instead of one snapshot per item.
async function snapshotItems(
  tx: Tx,
  scope: Pick<Scope, "organizationId" | "projectId">,
  workItemIds: string[],
): Promise<Entity[]> {
  return (await readScope(tx, scope, workItemIds)).entities;
}

// The part of a project a command can change, when that is less than all of
// it. A command that names it is snapshotted before and after over this part
// only, so its cost follows what it touches instead of the size of its
// project. What makes that safe is in the entities' inputs: an item's summary
// and readiness are computed from its own rows and its children's, so a
// change to an item can move its own entities and its parent's, never those
// of the rest of the project.
type ScopeSelection = {
  // Items whose summaries (and readiness) the command can change.
  itemIds: string[];
  // Project labels and milestones, for the commands that read or write them.
  labels: boolean;
  milestones: boolean;
  // Relations the command can add or remove: by id, or leaving these items.
  relations?: { ids?: string[]; fromIds?: string[] };
  // The project's live claims: always for the command's own read, left out
  // of the reads that only add items to it.
  claims: boolean;
  // The project and the organization's configuration, which the command
  // read at its start and does not change.
  project: typeof s.project.$inferSelect;
  configuration: ItemConfiguration;
};

// A read through the command's memo when there is one (`scope-reads.ts`),
// named by everything it depends on: the scope, its parameters and every
// table it reads.
function scopeRead(reads: ScopeReads | undefined, scope: object) {
  return <T>(
    name: string,
    parameters: unknown,
    tables: readonly Table[],
    run: () => PromiseLike<T>,
  ): Promise<T> =>
    reads
      ? reads.read(name, [scope, parameters], tables, run)
      : Promise.resolve(run());
}

// The entities of a scope, and with a selection the readiness of every
// selected item (the command's own item's is among the entities as well).
async function readScope(
  tx: Tx,
  scope: Pick<Scope, "organizationId" | "projectId">,
  workItemIds: string[],
  selection?: ScopeSelection,
  // The command's reads, for the snapshot after it to reuse what did not
  // change (`scope-reads.ts`).
  reads?: ScopeReads,
  // Every item's readiness as well, for a whole project.
  options: { readiness?: boolean } = {},
): Promise<{
  entities: Entity[];
  readiness: Map<string, EntityOf<"readiness">>;
}> {
  const { organizationId, projectId } = scope;
  const selected = selection?.itemIds;
  const none = Promise.resolve([] as never[]);
  const read = scopeRead(reads, { organizationId, projectId });
  const entity = (type: Entity["type"], row: object) =>
    reads
      ? reads.entity(row, type, () => serialize(type, row))
      : serialize(type, row);
  const projectFilter = <
    T extends { organizationId: AnyPgColumn; projectId: AnyPgColumn },
  >(
    t: T,
  ) =>
    and(
      eq(t.organizationId, organizationId),
      projectId ? eq(t.projectId, projectId) : undefined,
    );
  // Pull requests, their reviews and relations are read only for items in scope.
  const scopeItemIds = () =>
    tx
      .select({ id: s.workItem.id })
      .from(s.workItem)
      .where(projectFilter(s.workItem));
  const scopePullRequests = () =>
    and(
      eq(s.specificationPullRequest.organizationId, organizationId),
      isNull(s.specificationPullRequest.deletedAt),
      selected
        ? anyOf(s.specificationPullRequest.workItemId, selected)
        : projectId
          ? inArray(s.specificationPullRequest.workItemId, scopeItemIds())
          : undefined,
    );
  // A relation is projected in the project of the item it leaves.
  const relationIds = selection?.relations?.ids ?? [];
  const relationFromIds = selection?.relations?.fromIds ?? [];
  const [
    projects,
    items,
    childRows,
    pullRequests,
    prReviews,
    labels,
    milestones,
    relationRows,
    links,
  ] = await Promise.all([
    selection
      ? [selection.project]
      : read("project", null, [s.project], () =>
          tx
            .select()
            .from(s.project)
            .where(
              and(
                eq(s.project.organizationId, organizationId),
                projectId ? eq(s.project.id, projectId) : undefined,
              ),
            ),
        ),
    selected && !selected.length
      ? none
      : read("items", selected ?? null, [s.workItem], () =>
          tx
            .select()
            .from(s.workItem)
            .where(
              and(
                projectFilter(s.workItem),
                selected ? anyOf(s.workItem.id, selected) : undefined,
              ),
            )
            .orderBy(asc(s.workItem.createdAt)),
        ),
    // Summaries count an item's children; a whole project already holds them.
    selected?.length
      ? read("children", selected, [s.workItem], () =>
          tx
            .select()
            .from(s.workItem)
            .where(
              and(
                eq(s.workItem.organizationId, organizationId),
                anyOf(s.workItem.parentId, selected),
              ),
            ),
        )
      : none,
    selected && !selected.length
      ? none
      : read(
          "pullRequests",
          selected ?? null,
          // With a selection, by item; otherwise every item of the project.
          selected
            ? [s.specificationPullRequest]
            : [s.specificationPullRequest, s.workItem],
          () =>
            tx
              .select()
              .from(s.specificationPullRequest)
              .where(scopePullRequests()),
        ),
    selected && !selected.length
      ? none
      : read(
          "pullRequestReviews",
          selected ?? null,
          selected
            ? [s.pullRequestReview, s.specificationPullRequest]
            : [s.pullRequestReview, s.specificationPullRequest, s.workItem],
          () =>
            tx
              .select()
              .from(s.pullRequestReview)
              .where(
                and(
                  eq(s.pullRequestReview.organizationId, organizationId),
                  inArray(
                    s.pullRequestReview.pullRequestId,
                    tx
                      .select({ id: s.specificationPullRequest.id })
                      .from(s.specificationPullRequest)
                      .where(scopePullRequests()),
                  ),
                ),
              ),
        ),
    selection && !selection.labels
      ? none
      : read("labels", null, [s.label], () =>
          tx.select().from(s.label).where(projectFilter(s.label)),
        ),
    selection && !selection.milestones
      ? none
      : read("milestones", null, [s.milestone], () =>
          tx.select().from(s.milestone).where(projectFilter(s.milestone)),
        ),
    selection
      ? relationIds.length || relationFromIds.length
        ? read(
            "relations",
            { relationIds, relationFromIds },
            [s.workItemRelation, s.workItem],
            () =>
              tx
                .select({
                  relation: s.workItemRelation,
                  projectId: s.workItem.projectId,
                })
                .from(s.workItemRelation)
                .innerJoin(
                  s.workItem,
                  and(
                    eq(
                      s.workItem.organizationId,
                      s.workItemRelation.organizationId,
                    ),
                    eq(s.workItem.id, s.workItemRelation.fromId),
                  ),
                )
                .where(
                  and(
                    eq(s.workItemRelation.organizationId, organizationId),
                    or(
                      relationIds.length
                        ? anyOf(s.workItemRelation.id, relationIds)
                        : undefined,
                      relationFromIds.length
                        ? anyOf(s.workItemRelation.fromId, relationFromIds)
                        : undefined,
                    ),
                  ),
                )
                .orderBy(asc(s.workItemRelation.createdAt))
                .then((rows) =>
                  rows.map((row) => ({
                    ...row.relation,
                    projectId: row.projectId,
                  })),
                ),
          )
        : none
      : read("relations", null, [s.workItemRelation, s.workItem], () =>
          tx
            .select()
            .from(s.workItemRelation)
            .where(
              and(
                eq(s.workItemRelation.organizationId, organizationId),
                projectId
                  ? inArray(s.workItemRelation.fromId, scopeItemIds())
                  : undefined,
              ),
            )
            .orderBy(asc(s.workItemRelation.createdAt))
            .then((rows) => rows.map((row) => ({ ...row, projectId: "" }))),
        ),
    // External links change with delivery exports, never with a command.
    selection ? none : externalLinks(tx, organizationId, { projectId }, reads),
  ]);
  if (projectId) requireValue(projects[0]);
  // The rows summaries are computed from: the scope's items and, for a
  // selection, their children.
  const known = new Set(items.map((item) => item.id));
  const family = selection
    ? [...items, ...childRows.filter((child) => !known.has(child.id))]
    : items;
  // Result hashes need the commit graph of items with an open pull request.
  const openPrItemIds = [
    ...new Set(
      pullRequests.filter((p) => p.status === "open").map((p) => p.workItemId),
    ),
  ];
  const [ctx, prBranches, prCommits, disciplineMemberships] = await Promise.all(
    [
      loadItemContext(
        tx,
        organizationId,
        items,
        workItemIds,
        selection?.configuration,
        reads,
      ),
      openPrItemIds.length
        ? read("prBranches", openPrItemIds, [s.specificationBranch], () =>
            tx
              .select()
              .from(s.specificationBranch)
              .where(
                and(
                  eq(s.specificationBranch.organizationId, organizationId),
                  anyOf(s.specificationBranch.workItemId, openPrItemIds),
                  isNull(s.specificationBranch.deletedAt),
                ),
              ),
          )
        : Promise.resolve([]),
      openPrItemIds.length
        ? read("prCommits", openPrItemIds, [s.specificationCommit], () =>
            tx
              .select()
              .from(s.specificationCommit)
              .where(
                and(
                  eq(s.specificationCommit.organizationId, organizationId),
                  anyOf(s.specificationCommit.workItemId, openPrItemIds),
                ),
              ),
          )
        : Promise.resolve([]),
      prReviews.length
        ? read("disciplineMembers", null, [s.disciplineMember], () =>
            tx
              .select()
              .from(s.disciplineMember)
              .where(eq(s.disciplineMember.organizationId, organizationId)),
          )
        : Promise.resolve([]),
    ],
  );
  const itemProject = new Map(items.map((i) => [i.id, i.projectId]));
  const relations = selection
    ? relationRows
    : relationRows.flatMap((r) => {
        const fromProject = itemProject.get(r.fromId);
        return fromProject ? [{ ...r, projectId: fromProject }] : [];
      });
  const openPullRequests = groupBy(
    pullRequests.filter((p) => p.status === "open"),
    (p) => p.workItemId,
  );
  const reviewsByPullRequest = groupBy(prReviews, (r) => r.pullRequestId);
  const membersByDiscipline = groupBy(
    disciplineMemberships,
    (m) => m.disciplineId,
  );
  const resultHashes = new Map<string, string | null>();
  const resultHash = (pr: (typeof pullRequests)[number]) => {
    if (!resultHashes.has(pr.id))
      resultHashes.set(pr.id, pullRequestResultHash(pr, prBranches, prCommits));
    return resultHashes.get(pr.id);
  };
  const pendingReviewersOf = (pr: (typeof pullRequests)[number]) => [
    ...new Set(
      (reviewsByPullRequest.get(pr.id) ?? [])
        .filter(
          (r) => r.decision !== "approved" || r.resultHash !== resultHash(pr),
        )
        .flatMap((r) =>
          r.userId
            ? [r.userId]
            : (membersByDiscipline.get(r.disciplineId) ?? []).map(
                (m) => m.userId,
              ),
        ),
    ),
  ];
  const entities: Entity[] = [
    ...projects.map((p) => entity("project", p)),
    ...labels.map((l) => entity("label", l)),
    ...milestones.map((m) => entity("milestone", m)),
    ...items.map((item) => {
      const summary = summarize(item, family, ctx);
      const active = openPullRequests.get(item.id) ?? [];
      return {
        ...summary,
        openSuggestions: summary.openSuggestions + active.length,
        suggestionReviewerIds: [
          ...new Set([
            ...summary.suggestionReviewerIds,
            ...active.flatMap(pendingReviewersOf),
          ]),
        ],
      };
    }),
    ...relations.map((r) => entity("relation", r)),
    ...links,
    // Live claims, autonomy policies and Definitions of Done
    // (docs/internals/claims.md). A selection reads the project's live claims
    // all the same: a command can move the claim of another item than its
    // own. Policies and definitions have their own writers.
    ...(selection
      ? selection.claims
        ? await claimOrganizationEntities(
            tx,
            organizationId,
            projectId,
            "claims",
            reads,
          )
        : []
      : await claimOrganizationEntities(
          tx,
          organizationId,
          projectId,
          undefined,
          reads,
        )),
  ];
  const readinessOf = new Map(
    selection || options.readiness
      ? items.map((item) => [item.id, readinessEntity(item, family, ctx)])
      : [],
  );
  if (!workItemIds.length) return { entities, readiness: readinessOf };
  const detailItems = workItemIds.map((id) =>
    requireValue(items.find((p) => p.id === id)),
  );
  const inDetail = new Set(workItemIds);
  const revisions = workItemIds.flatMap((id) => ctx.revisions.get(id) ?? []);
  const itemPullRequests = pullRequests.filter((p) =>
    inDetail.has(p.workItemId),
  );
  const activePrIds = new Set(itemPullRequests.map((p) => p.id));
  const threads = ctx.threads.filter(
    (t) =>
      inDetail.has(t.workItemId) &&
      (!t.pullRequestId || activePrIds.has(t.pullRequestId)),
  );
  const threadIds = threads.map((t) => t.id);
  const [branchRows, commitRows, messages, activity, runs, decisions] =
    await Promise.all([
      read("branches", workItemIds, [s.specificationBranch], () =>
        tx
          .select()
          .from(s.specificationBranch)
          .where(
            and(
              eq(s.specificationBranch.organizationId, organizationId),
              anyOf(s.specificationBranch.workItemId, workItemIds),
              isNull(s.specificationBranch.deletedAt),
            ),
          ),
      ),
      read("commits", workItemIds, [s.specificationCommit], () =>
        tx
          .select()
          .from(s.specificationCommit)
          .where(
            and(
              eq(s.specificationCommit.organizationId, organizationId),
              anyOf(s.specificationCommit.workItemId, workItemIds),
            ),
          ),
      ),
      threadIds.length
        ? read("messages", threadIds, [s.threadMessage], () =>
            tx
              .select()
              .from(s.threadMessage)
              .where(
                and(
                  eq(s.threadMessage.organizationId, organizationId),
                  anyOf(s.threadMessage.threadId, threadIds),
                ),
              )
              .orderBy(asc(s.threadMessage.createdAt), asc(s.threadMessage.id)),
          )
        : Promise.resolve([]),
      read("activity", workItemIds, [s.activity], () =>
        tx
          .select()
          .from(s.activity)
          .where(
            and(
              eq(s.activity.organizationId, organizationId),
              anyOf(s.activity.workItemId, workItemIds),
            ),
          )
          .orderBy(asc(s.activity.createdAt)),
      ),
      Promise.all(
        workItemIds.map((id) => aiRunEntities(tx, organizationId, id, reads)),
      ).then((perItem) => perItem.flat()),
      read("decisions", workItemIds, [s.decision], () =>
        tx
          .select()
          .from(s.decision)
          .where(
            and(
              eq(s.decision.organizationId, organizationId),
              anyOf(s.decision.workItemId, workItemIds),
            ),
          )
          .orderBy(asc(s.decision.createdAt)),
      ),
    ]);
  const reviews = ctx.reviews.filter((r) => inDetail.has(r.workItemId));
  const reviewIds = new Set(reviews.map((r) => r.id));
  for (const [type, rows] of [
    ["revision", revisions],
    ["specBranch", branchRows],
    ["specCommit", commitRows],
    [
      "pullRequest",
      itemPullRequests.map((pr) => ({
        ...pr,
        pendingReviewerIds: pr.status === "open" ? pendingReviewersOf(pr) : [],
      })),
    ],
    ["prReview", prReviews.filter((r) => activePrIds.has(r.pullRequestId))],
    ["review", reviews],
    ["thread", threads],
    ["approval", ctx.approvals.filter((a) => inDetail.has(a.workItemId))],
    [
      "suggestionReviewer",
      ctx.suggestionReviewers.filter((r) => inDetail.has(r.workItemId)),
    ],
    [
      "suggestionDecision",
      ctx.suggestionDecisions.filter((d) => inDetail.has(d.workItemId)),
    ],
    ["assignment", ctx.assignments.filter((a) => reviewIds.has(a.reviewId))],
    ["message", messages],
    ["activity", activity],
    ["decision", decisions],
  ] as const)
    entities.push(...rows.map((row) => entity(type, row)));
  entities.push(
    ...ctx.suggestions
      .filter((x) => inDetail.has(x.workItemId))
      .map((row) =>
        reads
          ? reads.entity(row, "suggestion", () => serializeSuggestion(row))
          : serializeSuggestion(row),
      ),
  );
  entities.push(
    ...detailItems.map((item) => readinessEntity(item, family, ctx)),
  );
  entities.push(
    ...(await doneEvaluationEntities(
      tx,
      organizationId,
      detailItems.map((item) => ({
        id: item.id,
        projectId: item.projectId,
        category: ctx.categories.get(item.statusId),
        committedRevisionId: item.committedRevisionId,
        currentRevisionId: ctx.revisions.get(item.id)?.[0]?.id ?? null,
        deliveryMode:
          projects.find((p) => p.id === item.projectId)?.deliveryMode ??
          "native",
      })),
      reads,
    )),
  );
  entities.push(...runs);
  entities.push(
    ...(await specificationDraftEntities(
      tx,
      organizationId,
      workItemIds,
      reads,
    )),
  );
  return { entities, readiness: readinessOf };
}

// External links as sync entities, optionally narrowed to items.
export async function externalLinks(
  tx: Tx,
  organizationId: string,
  filter: { projectId?: string; workItemIds?: string[] },
  // A command's reads, for its second snapshot to reuse (`scope-reads.ts`).
  reads?: ScopeReads,
): Promise<EntityOf<"externalLink">[]> {
  if (filter.workItemIds?.length === 0) return [];
  const read = scopeRead(reads, { organizationId });
  const rows = await read(
    "externalLinks",
    filter,
    [s.workItemExternalLink, s.workItem, s.specificationRevision],
    () =>
      tx
        .select({
          link: s.workItemExternalLink,
          projectId: s.workItem.projectId,
          revisionNumber: s.specificationRevision.number,
        })
        .from(s.workItemExternalLink)
        .innerJoin(
          s.workItem,
          and(
            eq(
              s.workItem.organizationId,
              s.workItemExternalLink.organizationId,
            ),
            eq(s.workItem.id, s.workItemExternalLink.workItemId),
          ),
        )
        .leftJoin(
          s.specificationRevision,
          and(
            eq(
              s.specificationRevision.organizationId,
              s.workItemExternalLink.organizationId,
            ),
            eq(
              s.specificationRevision.id,
              s.workItemExternalLink.publishedRevisionId,
            ),
          ),
        )
        .where(
          and(
            eq(s.workItemExternalLink.organizationId, organizationId),
            filter.projectId
              ? eq(s.workItem.projectId, filter.projectId)
              : undefined,
            filter.workItemIds
              ? anyOf(s.workItemExternalLink.workItemId, filter.workItemIds)
              : undefined,
          ),
        )
        .orderBy(asc(s.workItemExternalLink.createdAt)),
  );
  return rows.map(
    ({ link, projectId, revisionNumber }) =>
      entitySchema.parse({
        type: "externalLink",
        id: link.id,
        organizationId: link.organizationId,
        projectId,
        workItemId: link.workItemId,
        connectionId: link.connectionId,
        externalKey: link.externalKey,
        externalUrl: link.externalUrl,
        externalStatus: link.externalStatus,
        externalStatusCategory: link.externalStatusCategory,
        externalAssignee: link.externalAssignee,
        status: link.status,
        publishedRevisionId: link.publishedRevisionId,
        publishedRevisionNumber: revisionNumber ?? null,
        lastError: link.lastError,
        syncedAt: link.syncedAt?.toISOString() ?? null,
      }) as EntityOf<"externalLink">,
  );
}

const preReadyStates: readonly RefinementState[] = chosenRefinementStates;
// The review entity carries its status as text; the column is the enum.
type ReviewStatus = StateOf<typeof reviewMachine>;

// After new readiness checks are published, items that follow them move with
// their evidence: those that now pass become ready, those that no longer pass
// leave ready. A child's readiness feeds its parent's, so this repeats until
// nothing moves. Returns the item-scope changes to emit.
export async function followReadinessChecks(
  tx: Tx,
  organizationId: string,
  projectId: string,
  userId: string,
  before: Map<string, EntityOf<"readiness">>,
  // What changed the evidence, and which items it may move (all by default).
  cause: {
    reason: string;
    itemIds?: Set<string>;
  } = { reason: "readiness_checks_published" },
) {
  // Items that may move change their own readiness and their parents' (a
  // parent counts its children's states); those are judged, with the
  // children their readiness is computed from. Otherwise the whole project.
  const judged = cause.itemIds
    ? await withParents(tx, organizationId, projectId, [...cause.itemIds])
    : undefined;
  const rows = await tx
    .select()
    .from(s.workItem)
    .where(
      and(
        eq(s.workItem.organizationId, organizationId),
        eq(s.workItem.projectId, projectId),
        judged
          ? or(
              anyOf(s.workItem.id, [...judged]),
              anyOf(s.workItem.parentId, [...judged]),
            )
          : undefined,
      ),
    );
  const ctx = await loadItemContext(
    tx,
    organizationId,
    judged ? rows.filter((row) => judged.has(row.id)) : rows,
  );
  const moved = new Map<
    string,
    { from: RefinementState; to: RefinementState }
  >();
  for (let pass = 0; pass < 8; pass++) {
    let changed = false;
    for (const row of rows) {
      const state = row.refinementState;
      if (row.archivedAt || !state || !isSpecBacked(row, ctx)) continue;
      if (cause.itemIds && !cause.itemIds.has(row.id)) continue;
      const checks = readiness(row, rows, ctx);
      const ready = checks.length > 0 && checks.every((check) => check.passed);
      const next: RefinementState | undefined =
        ready && preReadyStates.includes(state)
          ? "ready"
          : !ready && state === "ready"
            ? "in_review"
            : undefined;
      if (!next) continue;
      moved.set(row.id, { from: moved.get(row.id)?.from ?? state, to: next });
      // Rows are shared with the context, so parents see the new state.
      row.refinementState = next;
      changed = true;
    }
    if (!changed) break;
  }
  const now = new Date();
  const revision = ctx.latestReadiness.get(projectId)?.number ?? 0;
  const activities: (typeof s.activity.$inferInsert)[] = [];
  for (const [workItemId, { from, to }] of moved) {
    if (from === to) continue;
    await tx
      .update(s.workItem)
      .set({
        refinementState: to,
        ...(to === "ready" ? { mainProtected: true } : {}),
      })
      .where(
        and(
          eq(s.workItem.organizationId, organizationId),
          eq(s.workItem.id, workItemId),
        ),
      );
    activities.push({
      id: crypto.randomUUID(),
      organizationId,
      projectId,
      workItemId,
      actorId: userId,
      action: "refinement_changed",
      detail: {
        from,
        to,
        automatic: true,
        reason: cause.reason,
        readinessRevision: revision,
      },
      createdAt: now,
    });
  }
  const inserted = activities.length
    ? await tx.insert(s.activity).values(activities).returning()
    : [];
  const changes: { workItemId: string; entity: Entity }[] = [];
  for (const row of rows) {
    if (judged && !judged.has(row.id)) continue;
    const entity = readinessEntity(row, rows, ctx);
    if (JSON.stringify(entity) !== JSON.stringify(before.get(row.id)))
      changes.push({ workItemId: row.id, entity });
  }
  for (const row of inserted)
    changes.push({
      workItemId: row.workItemId,
      entity: serialize("activity", row),
    });
  return changes;
}

// Items of a project and their parents.
async function withParents(
  tx: Tx,
  organizationId: string,
  projectId: string,
  ids: string[],
) {
  const rows = await tx
    .select({ id: s.workItem.id, parentId: s.workItem.parentId })
    .from(s.workItem)
    .where(
      and(
        eq(s.workItem.organizationId, organizationId),
        eq(s.workItem.projectId, projectId),
        anyOf(s.workItem.id, ids),
      ),
    );
  return new Set(
    rows.flatMap((row) => (row.parentId ? [row.id, row.parentId] : [row.id])),
  );
}

export type Actor = {
  userId: string;
  // `runner`: a runner agent's session started by the factory dispatcher
  // (docs/internals/claims.md).
  surface?: "web" | "mcp" | "agent" | "runner";
  client?: string | null;
  // The named agent executing for the person: the access token for MCP
  // (`agentId` is its id), Litto for the embedded agent. Agents are
  // delegations, not principals: authority and authorship stay the person's.
  agentId?: string | null;
  agentName?: string | null;
  // The agent session the change belongs to, when the agent runs one.
  agentSessionId?: string | null;
  // Set when Lictory acts by itself for the person (the dispatcher, the
  // Definition of Done, an expired lease), so history says it was automatic.
  automation?: string | null;
  // A Factory agent's scope narrows the person's authority
  // (factory/authority.ts).
  agentScope?: AgentScope | null;
};

// Activity detail that identifies delegated execution, so history shows which
// of a person's agents produced a change. Empty for the person's own actions.
export function delegation(actor: Actor): Record<string, string | null> {
  const automatic: Record<string, string> = actor.automation
    ? { automation: actor.automation }
    : {};
  if (!actor.surface || actor.surface === "web") return automatic;
  return {
    ...automatic,
    performedVia: actor.surface,
    agentId: actor.agentId ?? null,
    agentName: actor.agentName?.slice(0, 80) ?? null,
    agentClient: actor.client?.slice(0, 200) ?? null,
    ...(actor.agentSessionId ? { agentSessionId: actor.agentSessionId } : {}),
    // Factory agents are named by their handle as well ("Forge via Ada").
    ...(actor.agentScope ? { agentHandle: actor.agentScope.handle } : {}),
  };
}
export type MutationResult = {
  protocol: typeof PROTOCOL;
  mutationId: string;
  // The mutation id had already been applied; nothing was written.
  replayed: boolean;
  summary?: Record<string, unknown>;
};
// What a mutation did, reported to the host while its transaction is still
// open. Hosts act on it (analytics) only after the transaction commits.
export type MutationOutcome = {
  userId: string;
  mutation: Mutation;
  replayed: boolean;
  before: Entity[];
  after: Entity[];
  directory?: Directory;
};
export type MutationEffects = { applied?(outcome: MutationOutcome): void };

// A check run inside the transaction of every applied mutation, after its
// projections are written. The test suites install one that compares the
// stored projections with a full rebuild (LICTORY_AUDIT_PROJECTIONS, see
// scripts/test-setup.ts), so every command any test runs is verified, not
// only the workflows that end with an explicit comparison.
let mutationAudit:
  ((tx: Tx, organizationId: string) => Promise<void>) | undefined;
export function auditMutations(check: typeof mutationAudit) {
  mutationAudit = check;
}

// The domain mutation boundary. Runs inside the caller's transaction (its own
// in `executeMutation`, Zero's in the mutate endpoint): takes the organization
// lock first, checks membership and the idempotency receipt, applies the
// command and writes the read projections, so domain rows, projections and
// receipt commit or roll back together.
export async function applyMutation(
  tx: Tx,
  actor: Actor,
  mutation: Mutation,
  effects: MutationEffects = {},
): Promise<MutationResult> {
  const { userId } = actor;
  const { organizationId, command: c } = mutation;
  let replayed = false;
  // The directory as read at the start, when the command changed none of its
  // inputs: it is then compared with the stored row without being read again.
  let unchangedDirectory: KnownDirectory | undefined;
  let snapshots: {
    before: Entity[];
    after: Entity[];
    directory?: Directory;
  } = { before: [], after: [] };
  const agentScope = actor.agentScope;
  const result = await (async (): Promise<MutationResult> => {
    assertAgentOrganization(agentScope, organizationId);
    await lock(tx, organizationId);
    const fingerprint = createHash("sha256")
      .update(JSON.stringify(c))
      .digest("hex");
    const [membership, receipts, roster] = await Promise.all([
      authorize(tx, userId, organizationId),
      tx
        .select()
        .from(s.syncMutation)
        .where(
          and(
            eq(s.syncMutation.organizationId, organizationId),
            eq(s.syncMutation.id, mutation.id),
          ),
        ),
      // `authorize`, issued with it, holds the member to the two-factor
      // requirement and the deletion lock.
      directory(tx, userId, organizationId, { accessChecked: true }),
    ]);
    const previous = receipts[0];
    if (previous) {
      replayed = true;
      if (previous.userId !== userId || previous.fingerprint !== fingerprint)
        throw new DomainError(
          "conflict",
          "Mutation ID was already used for a different command.",
        );
      return {
        protocol: PROTOCOL,
        mutationId: mutation.id,
        replayed: true,
        summary: previous.summary ?? undefined,
      };
    }
    const admin = isAdmin(membership);
    // Organization-wide commands are outside a project-limited agent's scope.
    if (
      isTypeCommand(c) ||
      isSpaceCommand(c) ||
      isKnowledgeCommand(c) ||
      c.type === "setAiPolicy"
    )
      assertAgentProject(agentScope, null);
    if (isTypeCommand(c)) {
      await applyTypeCommand(tx, { organizationId, userId, admin, roster }, c);
      return receipt(tx, organizationId, mutation.id, userId, fingerprint);
    }
    if (isSpaceCommand(c)) {
      // Spaces write their own projections (`space_entity`) and effective
      // access; no `sync_entity` row and no directory input changes.
      const summary = await applySpaceCommand(
        tx,
        { organizationId, userId, roster, delegation: delegation(actor) },
        c,
      );
      // A new page that is also a context page (iteration notes): linked in
      // the same transaction, so a refused link creates no page.
      if (c.type === "createPage" && c.contextLink)
        await applyKnowledgeCommand(
          tx,
          {
            organizationId,
            userId,
            admin: isAdmin(membership),
            roster,
            delegation: delegation(actor),
          },
          { type: "linkContextPage", ...c.contextLink, pageId: c.pageId },
        );
      unchangedDirectory = knownDirectory(roster, organizationId);
      return receipt(
        tx,
        organizationId,
        mutation.id,
        userId,
        fingerprint,
        summary,
      );
    }
    if (isKnowledgeCommand(c)) {
      // Knowledge links (pages attached to items, context pages) are
      // projected with their page (`space_entity`): no `sync_entity` row
      // and no directory input changes.
      const summary = await applyKnowledgeCommand(
        tx,
        {
          organizationId,
          userId,
          admin: isAdmin(membership),
          roster,
          delegation: delegation(actor),
        },
        c,
      );
      unchangedDirectory = knownDirectory(roster, organizationId);
      return receipt(
        tx,
        organizationId,
        mutation.id,
        userId,
        fingerprint,
        summary,
      );
    }
    if (isChannelCommand(c)) {
      // Channel structure and membership write channel rows, which are
      // themselves synchronized (authorized by channel access): no
      // `sync_entity` row and no directory input changes.
      const summary = await applyChannelCommand(
        tx,
        { organizationId, userId, admin },
        c,
      );
      unchangedDirectory = knownDirectory(roster, organizationId);
      return receipt(
        tx,
        organizationId,
        mutation.id,
        userId,
        fingerprint,
        summary,
      );
    }
    if (c.type === "setAiPolicy") {
      require(admin, "An organization administrator must decide whether Lictory Intelligence may be used.");
      await setAiPolicy(tx, organizationId, userId, c.enabled);
      return receipt(tx, organizationId, mutation.id, userId, fingerprint);
    }
    if (isProjectConfigurationCommand(c)) {
      // Configuration lives in the directory; commands that also move
      // items (status replacement, iteration carry-over, automatic
      // cycles) or change the project emit those entities.
      assertAgentProject(agentScope, c.projectId);
      const scope = { organizationId, projectId: c.projectId };
      requireValue(
        roster.projects.find((p) => p.id === c.projectId),
        "This project is unavailable.",
      );
      // Configuration (workflow categories, disciplines, readiness checks)
      // feeds every item's readiness, which lives in each item's scope: read
      // with the project's snapshot, and after the command from the reads
      // of what it did not change (`scope-reads.ts`).
      const reads = new ScopeReads();
      const beforeScope = await readScope(tx, scope, [], undefined, reads, {
        readiness: true,
      });
      await reads.begin(tx);
      const before = beforeScope.entities;
      const readinessBefore = beforeScope.readiness;
      const readAfter = async () => {
        await reads.compare(tx);
        return readScope(tx, scope, [], undefined, reads, { readiness: true });
      };
      await applyProjectCommand(
        tx,
        {
          organizationId,
          userId,
          admin,
          capabilities: capabilitiesOf(roster.disciplines, userId, c.projectId),
          roster,
        },
        c,
      );
      // Project and team members edit the spaces homed there.
      if (spaceAccessCommands.has(c.type))
        await refreshSpaceAccess(tx, organizationId, {
          projectId: c.projectId,
          ...("userId" in c ? { userIds: [c.userId] } : {}),
        });
      // Disciplines decide who edits specification drafts: the collaboration
      // service rechecks the live draft connections of the people whose
      // capabilities may have changed (after commit).
      if (
        c.type === "setProjectMember" ||
        c.type === "setDisciplineMember" ||
        (c.type === "updateDiscipline" &&
          (c.capabilities !== undefined || c.archived !== undefined))
      )
        await signalSpaceAccess(
          tx,
          organizationId,
          "userId" in c
            ? [c.userId]
            : (roster.disciplines.find((d) => d.id === c.disciplineId)
                ?.userIds ?? []),
        );
      // Readiness and activity live in each item's own scope. Published
      // checks move the items that follow them before the second snapshot.
      const followed =
        c.type === "publishReadinessChecks"
          ? await followReadinessChecks(
              tx,
              organizationId,
              c.projectId,
              userId,
              readinessBefore,
            )
          : undefined;
      const afterScope = await readAfter();
      const after = afterScope.entities;
      const itemChanges =
        followed ??
        [...afterScope.readiness]
          .filter(
            ([id, entity]) =>
              JSON.stringify(entity) !==
              JSON.stringify(readinessBefore.get(id)),
          )
          .map(([workItemId, entity]) => ({ workItemId, entity }));
      snapshots = { before, after, directory: roster };
      await writeProjections(tx, organizationId, before, after);
      await writeEntities(
        tx,
        organizationId,
        itemChanges.map(({ workItemId, entity }) => ({
          entity,
          scope: { projectId: c.projectId, workItemId },
        })),
      );
      // Workflow changes can move items into or out of progress, which is
      // where the Definition of Done is evaluated (docs/internals/claims.md).
      await syncDoneProjections(
        tx,
        organizationId,
        after
          .filter((e) => e.type === "workItem" && e.projectId === c.projectId)
          .map((e) => e.id),
      );
      return receipt(tx, organizationId, mutation.id, userId, fingerprint);
    }
    let projectId: string;
    let projectRow: typeof s.project.$inferSelect | undefined;
    let workItemId: string | undefined;
    let item: ItemRow | undefined;
    if ("projectId" in c) projectId = c.projectId;
    else {
      workItemId = c.workItemId;
      item = requireValue(
        (
          await tx
            .select()
            .from(s.workItem)
            .where(
              and(
                eq(s.workItem.organizationId, organizationId),
                eq(s.workItem.id, workItemId),
              ),
            )
        )[0],
      );
      if (item.archivedAt && c.type !== "archiveWorkItem")
        throw new DomainError(
          "conflict",
          "Restore this item before changing it.",
        );
      projectId = item.projectId;
      const itemType = roster.types.find((t) => t.id === item!.typeId);
      if (
        (specCommands.has(c.type) ||
          branchCommands.has(c.type) ||
          aiCommands.has(c.type)) &&
        !itemType?.hasSpecification
      )
        throw new DomainError(
          "validation",
          `${itemType?.name ?? "This type"} items have no specification to review. Change the type to one with a specification first.`,
        );
    }
    assertAgentProject(
      agentScope,
      c.type === "createProject" ? null : projectId,
    );
    if (c.type !== "createProject")
      projectRow = requireValue(
        (
          await tx
            .select()
            .from(s.project)
            .where(
              and(
                eq(s.project.organizationId, organizationId),
                eq(s.project.id, projectId),
                isNull(s.project.archivedAt),
              ),
            )
        )[0],
      );
    if (c.type === "createWorkItem") workItemId = c.workItemId;
    // Work item capabilities come from the disciplines held in this
    // project; organization administration grants none of them.
    const capabilities =
      c.type === "createProject"
        ? noCapabilities
        : capabilitiesOf(roster.disciplines, userId, projectId);
    const projectManager =
      c.type !== "createProject" &&
      canManageProject(roster, userId, admin, projectId);
    const project = () =>
      requireValue(
        roster.projects.find((p) => p.id === projectId),
        "This project is unavailable.",
      );
    const projectStatuses = () =>
      roster.statuses.filter((x) => x.projectId === projectId);
    const scope = { organizationId, projectId, workItemId };
    // Commands change one item and what is computed from it, and are
    // compared over that part of the project only (`ScopeSelection`); a
    // merge that accepts a breakdown widens it to the children it creates,
    // moves and archives. A new project is compared whole.
    const selection: ScopeSelection | undefined =
      c.type === "createProject"
        ? undefined
        : {
            // The item, its parent and the parent it is given: a parent's
            // summary and readiness count its children.
            itemIds: [
              ...new Set(
                [
                  workItemId,
                  item?.parentId,
                  "parentId" in c ? c.parentId : undefined,
                ].filter((id): id is string => typeof id === "string"),
              ),
            ],
            labels:
              c.type === "createLabel" ||
              c.type === "updateLabel" ||
              (c.type === "updateWorkItem" && c.labelIds !== undefined),
            milestones:
              c.type === "createMilestone" ||
              c.type === "updateMilestone" ||
              (c.type === "updateWorkItem" && Boolean(c.milestoneId)),
            relations:
              c.type === "addRelation" || c.type === "removeRelation"
                ? { ids: [c.relationId] }
                : undefined,
            claims: true,
            project: projectRow!,
            configuration: directoryItemConfiguration(roster),
          };
    // The snapshot after the command reuses the reads of tables it did not
    // write (`scope-reads.ts`).
    const reads = new ScopeReads();
    const beforeScope =
      c.type === "createProject"
        ? { entities: [], readiness: new Map<string, EntityOf<"readiness">>() }
        : await readScope(
            tx,
            scope,
            c.type === "createWorkItem" || !workItemId ? [] : [workItemId],
            selection,
            reads,
          );
    await reads.begin(tx);
    const before = beforeScope.entities;
    // Items a command turns out to change beyond its selection (the
    // descendants an archive takes along, renumbered siblings). Called before
    // they change: their state joins `before`, and they are read afterwards.
    const widen = async (ids: string[]) => {
      if (!selection) return;
      const added = ids.filter((id) => !selection.itemIds.includes(id));
      if (!added.length) return;
      const more = await readScope(tx, { organizationId, projectId }, [], {
        ...selection,
        itemIds: added,
        labels: false,
        milestones: false,
        relations: undefined,
        claims: false,
      });
      before.push(...more.entities.filter((e) => e.type !== "project"));
      for (const [id, entity] of more.readiness)
        beforeScope.readiness.set(id, entity);
      selection.itemIds.push(...added);
    };
    // The item-scope entities of items the command changes besides its own
    // (accepted children), over a selection that holds them.
    const detailOf = async (ids: string[]) =>
      selection
        ? (
            await readScope(tx, { organizationId, projectId }, ids, {
              ...selection,
              itemIds: ids,
              labels: false,
              milestones: false,
              relations: undefined,
              claims: false,
            })
          ).entities
        : snapshotItems(tx, { organizationId, projectId }, ids);
    // An item's summary: from the snapshot, or read now when the snapshot
    // leaves it out (an ancestor above the parent, which the command cannot
    // change).
    const summaryOf = async (id: string) => {
      const isItem = (e: Entity): e is EntityOf<"workItem"> =>
        e.type === "workItem" && e.id === id && e.projectId === projectId;
      const known = before.find(isItem);
      if (known || !selection) return known;
      const read = await readScope(tx, { organizationId, projectId }, [], {
        ...selection,
        itemIds: [id],
        labels: false,
        milestones: false,
        relations: undefined,
        claims: false,
      });
      return read.entities.find(isItem);
    };
    const latest = before
      .filter((e) => e.type === "revision")
      .sort((a, b) => b.number - a.number)[0];
    if (
      "baseRevisionId" in c &&
      !(c.type === "createThread" && c.pullRequestId) &&
      c.baseRevisionId !== latest?.id
    )
      throw new DomainError(
        "conflict",
        "The specification changed. Compare your draft with the latest revision before resubmitting.",
        latest?.id,
      );
    const now = new Date();
    const context = {
      organizationId,
      workItemId: workItemId!,
      revisionId: latest?.id ?? "",
    };
    const activities: {
      action: string;
      detail?: Record<string, unknown>;
    }[] = [];
    const delegated = delegation(actor);
    const log = (action: string, detail?: Record<string, unknown>) =>
      activities.push({
        action,
        detail: Object.keys(delegated).length
          ? { ...detail, ...delegated }
          : detail,
      });
    // Lictory Intelligence runs owned by other items (an Epic review
    // covering this Story) whose projection this command changed.
    const touchedRuns = new Set<string>();
    const revision = async (
      title: string,
      content: string,
      summary: string | undefined,
      previous = latest,
      mergeParents?: string[],
      proposedChildren?: ProposedChild[],
    ) => {
      if (
        previous?.title === title &&
        previous.content === content &&
        !mergeParents
      )
        return previous.id;
      const revisionId = crypto.randomUUID();
      const number = (previous?.number ?? 0) + 1;
      await tx.insert(s.specificationRevision).values({
        id: revisionId,
        organizationId,
        workItemId: workItemId!,
        number,
        title,
        content,
        changeSummary: summary?.trim() ? summary.trim() : null,
        authorId: userId,
      });
      // The references it writes (items, pages, decisions) are indexed with
      // it (docs/internals/knowledge-links.md).
      await indexSpecificationRevisions(tx, organizationId, [
        { id: revisionId, workItemId: workItemId!, content },
      ]);
      await recordMain(
        tx,
        {
          id: revisionId,
          organizationId,
          workItemId: workItemId!,
          number,
          title,
          content,
          changeSummary: summary,
          authorId: userId,
        },
        mergeParents,
        proposedChildren,
      );
      await tx
        .update(s.workItem)
        .set({ title })
        .where(
          and(
            eq(s.workItem.organizationId, organizationId),
            eq(s.workItem.id, workItemId!),
          ),
        );
      for (const run of await invalidateItemReviews(
        tx,
        organizationId,
        workItemId!,
        `${projectRow?.key ?? "Item"}-${item?.number ?? ""} changed to revision ${number}`,
      ))
        if (run.workItemId !== workItemId) touchedRuns.add(run.id);
      if (previous) {
        // A merge that changes only the breakdown keeps the reviewed text.
        // Decisions on that text stay valid; the breakdown itself was
        // approved by the pull request's required reviewers.
        const textUnchanged =
          previous.title === title && previous.content === content;
        // What the new revision did to the approvals in force, for the
        // item's history: outdated by a text change, or carried over.
        const granted = before.filter(
          (e): e is EntityOf<"approval"> =>
            e.type === "approval" &&
            e.workItemId === workItemId &&
            e.status === "granted",
        );
        const approvalEffect = !granted.length
          ? {}
          : textUnchanged
            ? { carriedApprovals: granted.length }
            : {
                outdatedApprovals: granted.map((a) => ({
                  reviewerId: a.reviewerId,
                  responsibility:
                    before.find(
                      (e): e is EntityOf<"review"> =>
                        e.type === "review" && e.id === a.reviewId,
                    )?.responsibility ?? null,
                  revision: (() => {
                    const approved = before.find(
                      (e) => e.type === "revision" && e.id === a.revisionId,
                    );
                    return approved?.type === "revision"
                      ? approved.number
                      : previous.number;
                  })(),
                })),
              };
        await tx
          .update(s.approval)
          .set({
            status: "stale",
            endedAt: now,
            endedById: userId,
            endReason: textUnchanged
              ? carriedApprovalReason(number)
              : `Specification revised (revision ${number})`,
          })
          .where(
            and(
              eq(s.approval.organizationId, organizationId),
              eq(s.approval.workItemId, workItemId!),
              eq(s.approval.status, "granted"),
            ),
          );
        // Responsibilities persist across revisions: every active review on
        // the previous revision is re-requested on the new one with the same
        // assignments. Old review rows stay as history of what was decided.
        const carried = before.filter(
          (e): e is EntityOf<"review"> =>
            e.type === "review" &&
            e.revisionId === previous.id &&
            e.status !== "cancelled",
        );
        for (const old of carried) {
          const reviewId = crypto.randomUUID();
          // Approvals belong to revisions, so carried ones are new rows on
          // the new revision, granted by the same people for the same text.
          const approvers = textUnchanged
            ? [
                ...new Set(
                  before
                    .filter(
                      (e): e is EntityOf<"approval"> =>
                        e.type === "approval" &&
                        e.reviewId === old.id &&
                        e.status === "granted" &&
                        roster.members.some((m) => m.id === e.reviewerId),
                    )
                    .map((a) => a.reviewerId),
                ),
              ]
            : [];
          const status =
            old.status === "completed"
              ? approvers.length
                ? "completed"
                : "requested"
              : textUnchanged && old.status === "changes_requested"
                ? "changes_requested"
                : "requested";
          await tx.insert(s.review).values({
            id: reviewId,
            organizationId,
            workItemId: workItemId!,
            revisionId,
            responsibility: old.responsibility,
            required: old.required,
            requestedById: userId,
            status,
            completedAt: status === "completed" ? now : null,
          });
          if (approvers.length)
            await tx.insert(s.approval).values(
              approvers.map((reviewerId) => ({
                organizationId,
                workItemId: workItemId!,
                revisionId,
                reviewId,
                reviewerId,
              })),
            );
          const targets = before.filter(
            (e): e is EntityOf<"assignment"> =>
              e.type === "assignment" &&
              e.reviewId === old.id &&
              !e.withdrawnAt,
          );
          if (targets.length)
            await tx.insert(s.reviewAssignment).values(
              targets.map((t) => ({
                organizationId,
                reviewId,
                assignedById: userId,
                userId: t.userId,
                disciplineId: t.disciplineId,
              })),
            );
        }
        log("revised", {
          number,
          summary: summary?.trim() ? summary.trim() : null,
          ...approvalEffect,
        });
      }
      return revisionId;
    };
    const typeOf = (typeId: string) =>
      requireValue(
        roster.types.find((t) => t.id === typeId),
        "The work item type is unavailable.",
      );
    // Hierarchy follows type levels: a parent sits strictly above its
    // children (Epic > Story > Task/Bug > Subtask; a Task or Bug may also
    // sit directly under an Epic).
    const validateParent = async (parentId: string | null, typeId: string) => {
      if (!parentId) return;
      const child = typeOf(typeId);
      const parent = requireValue(
        (
          await tx
            .select()
            .from(s.workItem)
            .where(
              and(
                eq(s.workItem.organizationId, organizationId),
                eq(s.workItem.projectId, projectId),
                eq(s.workItem.id, parentId),
                isNull(s.workItem.archivedAt),
              ),
            )
        )[0],
        "The parent item is unavailable in this project.",
      );
      if (parent.id === workItemId)
        throw new DomainError(
          "validation",
          "An item cannot be its own parent.",
        );
      const parentType = typeOf(parent.typeId);
      if (parentType.level <= child.level)
        throw new DomainError(
          "validation",
          `${article(child.name)} ${child.name} cannot be placed under ${article(parentType.name).toLowerCase()} ${parentType.name}.`,
        );
      return parent;
    };
    const teamOf = (teamId: string) =>
      requireValue(
        roster.teams.find(
          (t) => t.id === teamId && !t.archivedAt && t.projectId === projectId,
        ),
        "The team is unavailable in this project.",
      );
    const iterationEvent = async (
      iterationId: string | null,
      kind: (typeof s.iterationEvent.$inferInsert)["kind"],
      points: number | null,
      at = now,
    ) => {
      if (!iterationId) return;
      // Completed iterations are history: later edits never change them.
      const known = roster.iterations.find((i) => i.id === iterationId);
      if (!known || known.state === "completed") return;
      await tx.insert(s.iterationEvent).values({
        organizationId,
        iterationId,
        workItemId: workItemId!,
        kind,
        points: points ?? 0,
        actorId: userId,
        createdAt: at,
      });
    };
    const openIteration = (iterationId: string) => {
      const found = requireValue(
        roster.iterations.find(
          (i) => i.id === iterationId && i.projectId === projectId,
        ),
        "The iteration is unavailable in this project.",
      );
      requireStep(iterationMachine, found.state, "plan", "validation");
      return found;
    };
    // Starting or completing a specification without an agreed revision
    // records that agreement implicitly. People may do that in one step;
    // agents ask for the explicit, confirmable acceptDeliveryScope decision.
    const agentCannotCommit = (typeId: string) => {
      if (
        typeOf(typeId).hasSpecification &&
        actor.surface &&
        actor.surface !== "web"
      )
        throw new DomainError(
          "validation",
          "Starting or completing this specification would accept its delivery scope. Ask the person to accept the current revision with acceptDeliveryScope first.",
        );
    };
    const deliveryScopeChecks = async (
      typeId: string,
      state: RefinementState | null,
      parentId = item?.parentId ?? null,
    ) => {
      const spec = typeOf(typeId).hasSpecification;
      if (spec && state === "ready") return [];
      let ancestor: EntityOf<"workItem"> | undefined;
      if (!spec) {
        // Plain implementation work inherits the nearest specification's
        // readiness; independent tasks retain their lightweight fast path.
        const seen = new Set<string>();
        while (parentId && !seen.has(parentId)) {
          seen.add(parentId);
          const parent = await summaryOf(parentId);
          if (!parent) break;
          if (typeOf(parent.typeId).hasSpecification) {
            ancestor = parent;
            break;
          }
          parentId = parent.parentId;
        }
        // An accepted scope keeps covering its implementation work while a
        // later amendment of the parent is refined. Missing evidence on the
        // agreed revision itself still applies.
        if (
          !ancestor ||
          ancestor.refinementState === "ready" ||
          (ancestor.committedRevisionId &&
            ancestor.committedRevisionId !== ancestor.revisionId)
        )
          return [];
      }
      const evidence = before.find(
        (e) => e.type === "readiness" && e.id === workItemId,
      );
      const failing = ancestor
        ? [
            `Parent specification ${projectRow!.key}-${ancestor.number} is not ready (${ancestor.readinessPassed}/${ancestor.readinessTotal} checks pass)`,
          ]
        : evidence?.type === "readiness"
          ? evidence.checks
              .filter((check) => !check.passed)
              .map((check) => check.label)
          : ["The specification has not passed its readiness checks"];
      if (failing.length === 0)
        failing.push("The specification has no applicable readiness evidence");
      if (projectRow!.readinessPolicy === "block")
        throw new DomainError(
          "validation",
          `${projectRow!.key}-${item?.number ?? "new"} is not ready to commit to delivery: ${failing.join("; ")}.`,
        );
      return failing;
    };
    const setRefinement = async (
      state: RefinementState,
      from: RefinementState | null,
      automatic = false,
    ) => {
      if (state === from || from === null) return;
      await tx
        .update(s.workItem)
        .set({
          refinementState: state,
          ...(state === "ready" ? { mainProtected: true } : {}),
        })
        .where(
          and(
            eq(s.workItem.organizationId, organizationId),
            eq(s.workItem.id, workItemId!),
          ),
        );
      log("refinement_changed", { from, to: state, automatic });
    };
    if (branchCommands.has(c.type)) {
      const breakdownScope = () => ({
        organizationId,
        projectId,
        projectKey: projectRow!.key,
        parentId: workItemId!,
        roster,
      });
      await applyBranchCommand(tx, c, {
        organizationId,
        projectId,
        workItemId: workItemId!,
        userId,
        capabilities,
        roster,
        latest: latest!,
        revision: (title, content, summary, parents, proposedChildren) =>
          revision(title, content, summary, latest, parents, proposedChildren),
        materializeChildren: async (children, sourceRevisionId) => {
          if (!children.length) return;
          requireCapability(capabilities, "editSpecifications");
          const status =
            projectStatuses().find(
              (status) => !status.archivedAt && status.category === "backlog",
            ) ??
            projectStatuses().find(
              (status) => !status.archivedAt && status.category === "unstarted",
            ) ??
            projectStatuses().find((status) => !status.archivedAt);
          if (!status)
            throw new DomainError(
              "validation",
              "The project needs an active workflow status before a breakdown can be accepted.",
            );
          const [tail] = await tx
            .select({
              number: sql<number>`coalesce(max(${s.workItem.number}), 0)`,
              rank: sql<string | null>`max(${s.workItem.rank})`,
              position: sql<number>`coalesce(max(${s.workItem.position}), 0)`,
            })
            .from(s.workItem)
            .where(
              and(
                eq(s.workItem.organizationId, organizationId),
                eq(s.workItem.projectId, projectId),
              ),
            );
          // Validate every child before writing any of them, then write the
          // breakdown in one statement per table and project it from a single
          // snapshot: the organization lock is held for one read, not one per
          // child.
          const childTypes = children.map((child) => {
            const childType = typeOf(child.typeId);
            if (
              childType.archivedAt ||
              childType.level >= typeOf(item!.typeId).level ||
              !roster.projectTypes.some(
                (entry) =>
                  entry.projectId === projectId &&
                  entry.typeId === child.typeId,
              )
            )
              throw new DomainError(
                "validation",
                `“${child.title}” needs an enabled child type below the parent.`,
              );
            return childType;
          });
          // The new children join the compared part of the project.
          await widen(children.map((child) => child.workItemId));
          let rank = tail!.rank;
          const numbered = children.map((child, index) => {
            rank = rankBetween(rank, null);
            return {
              child,
              childType: childTypes[index]!,
              number: Number(tail!.number) + index + 1,
              rank,
              position: Number(tail!.position) + (index + 1) * 1024,
            };
          });
          await tx.insert(s.workItem).values(
            numbered.map(({ child, childType, number, rank, position }) => ({
              id: child.workItemId,
              organizationId,
              projectId,
              typeId: child.typeId,
              parentId: workItemId!,
              teamId: item!.teamId,
              number,
              title: child.title,
              statusId: status.id,
              refinementState: childType.hasSpecification
                ? ("draft" as const)
                : null,
              rank,
              position,
              sourceRevisionId,
              createdById: userId,
            })),
          );
          const childRevisions = await tx
            .insert(s.specificationRevision)
            .values(
              children.map((child) => ({
                organizationId,
                workItemId: child.workItemId,
                number: 1,
                title: child.title,
                content: child.description,
                changeSummary: "Accepted delivery breakdown",
                authorId: userId,
              })),
            )
            .returning({
              id: s.specificationRevision.id,
              workItemId: s.specificationRevision.workItemId,
              content: s.specificationRevision.content,
            });
          await indexSpecificationRevisions(tx, organizationId, childRevisions);
          await tx.insert(s.activity).values(
            numbered.map(({ child, childType, number }) => ({
              id: crypto.randomUUID(),
              organizationId,
              projectId,
              workItemId: child.workItemId,
              actorId: userId,
              action: "created",
              detail: {
                type: childType.name,
                number,
                sourceRevisionId,
                parentId: workItemId!,
                pullRequestId:
                  c.type === "mergePullRequest" ? c.pullRequestId : undefined,
                ...delegation(actor),
              },
              createdAt: now,
            })),
          );
          const childIds = new Set(children.map((child) => child.workItemId));
          const entities = await detailOf([...childIds]);
          await writeEntities(
            tx,
            organizationId,
            entities.flatMap((entity) => {
              const childId =
                entity.type === "workItem"
                  ? entity.id
                  : "workItemId" in entity
                    ? entity.workItemId
                    : undefined;
              return childId && childIds.has(childId)
                ? [{ entity, scope: { projectId, workItemId: childId } }]
                : [];
            }),
          );
          log("delivery_breakdown_accepted", {
            count: children.length,
            childIds: children.map((child) => child.workItemId),
            sourceRevisionId,
          });
        },
        inspectChildChange: async (change, newChildren) => {
          await inspectChildChange(tx, breakdownScope(), change, newChildren);
        },
        applyChildChanges: async (
          changes,
          newChildren,
          sourceRevisionId,
          pullRequestId,
        ) => {
          if (!changes.length) return;
          requireCapability(capabilities, "editSpecifications");
          if (
            changes.some(
              (change) => change.parentId !== undefined || change.archive,
            )
          )
            requireCapability(capabilities, "changeProperties");
          // Each changed child and the parent it moves under join the
          // compared part of the project before they change. A child with
          // active children cannot be archived, so nothing below one moves.
          await widen([
            ...changes.map((change) => change.workItemId),
            ...changes.flatMap((change) =>
              change.parentId ? [change.parentId] : [],
            ),
          ]);
          const touched = new Set<string>();
          for (const change of changes)
            for (const id of await applyChildChange(
              tx,
              { ...breakdownScope(), userId, now },
              change,
              newChildren,
              {
                sourceRevisionId,
                pullRequestId,
                ...(actor.surface && actor.surface !== "web"
                  ? {
                      performedVia: actor.surface,
                      agentClient: actor.client?.slice(0, 200) ?? null,
                    }
                  : {}),
              },
            ))
              touched.add(id);
          // Each touched item's own scope (revisions, activity, readiness);
          // work item rows are project-wide and follow the command's diff.
          // A child whose revision changed: its live drafts follow.
          for (const id of touched)
            await followSpecificationDrafts(tx, organizationId, id, {
              close: false,
            });
          if (touched.size)
            await writeEntities(
              tx,
              organizationId,
              (await detailOf([...touched])).flatMap((entity) =>
                entity.type !== "workItem" &&
                "workItemId" in entity &&
                typeof entity.workItemId === "string" &&
                touched.has(entity.workItemId)
                  ? [
                      {
                        entity,
                        scope: { projectId, workItemId: entity.workItemId },
                      },
                    ]
                  : [],
              ),
            );
          log("delivery_breakdown_changes_accepted", {
            count: changes.length,
            childIds: changes.map((change) => change.workItemId),
            sourceRevisionId,
          });
        },
        log,
        actionCheck: (pullRequestId, sourceHeadId) =>
          roster.ai.enabled &&
          roster.ai.available &&
          project().aiActionPolicy === "required"
            ? actionCheckProblem(
                tx,
                organizationId,
                pullRequestId,
                sourceHeadId,
              )
            : Promise.resolve(undefined),
      });
    }
    if (aiCommands.has(c.type))
      await applyAiCommand(tx, c, {
        organizationId,
        projectId,
        workItemId: workItemId!,
        userId,
        capabilities,
        roster,
        latest: latest!,
        itemKey: `${projectRow!.key}-${item!.number}`,
        log,
        touched: touchedRuns,
      });
    switch (c.type) {
      case "createProject": {
        require(admin, "An organization administrator must create projects.");
        // Keys become URL segments beside fixed workspace routes.
        if (reservedKeys.has(c.key))
          throw new DomainError(
            "validation",
            `${c.key} is reserved by Lictory. Choose another key.`,
          );
        const taken = (
          await tx
            .select({ id: s.project.id })
            .from(s.project)
            .where(
              and(
                eq(s.project.organizationId, organizationId),
                eq(s.project.key, c.key),
              ),
            )
        )[0];
        if (taken)
          throw new DomainError(
            "validation",
            `The key ${c.key} is already used by another project.`,
          );
        if (c.setup) {
          const previousSetup = await tx
            .select({ id: s.organizationOnboarding.organizationId })
            .from(s.organizationOnboarding)
            .where(eq(s.organizationOnboarding.organizationId, organizationId))
            .limit(1);
          require(!roster.projects.length &&
            !previousSetup.length, "Initial setup has already been completed. Use settings to change configuration.", "conflict");
          if (c.setup.aiEnabled !== undefined)
            await setAiPolicy(tx, organizationId, userId, c.setup.aiEnabled);
        }
        await tx.insert(s.project).values({
          id: projectId,
          organizationId,
          name: c.name,
          slug: c.key.toLowerCase(),
          key: c.key,
          description: c.description?.trim() ? c.description.trim() : null,
          createdById: userId,
          ...(c.setup
            ? {
                deliveryMode: c.setup.deliveryMode,
                readinessPolicy: c.setup.readinessPolicy,
                estimateScale: c.setup.estimateScale,
                iterationMode: c.setup.iterationMode,
                iterationWeeks: c.setup.iterationWeeks,
                iterationStartDay: c.setup.iterationStartDay,
              }
            : {}),
        });
        await seedProject(tx, organizationId, projectId, userId);
        if (c.setup) {
          await tx.insert(s.organizationOnboarding).values({
            organizationId,
            projectId,
            decidedById: userId,
            decisions: c.setup,
          });
          if (c.setup.iterationMode === "automatic")
            await advanceProjectSchedule(
              tx,
              organizationId,
              projectId,
              now,
              userId,
            );
        }
        break;
      }
      case "createWorkItem": {
        const type = typeOf(c.typeId);
        // Spec-backed work starts a specification; plain work only
        // needs the right to shape the project's delivery.
        if (type.hasSpecification || !capabilities.changeProperties)
          requireCapability(capabilities, "editSpecifications");
        if (type.archivedAt)
          throw new DomainError(
            "validation",
            `${type.name} is archived. Restore it or choose another type.`,
          );
        if (
          !roster.projectTypes.some(
            (x) => x.projectId === projectId && x.typeId === type.id,
          )
        )
          throw new DomainError(
            "validation",
            `${projectRow!.name} does not use ${type.name} items. Enable the type in project settings.`,
          );
        const teamId = c.teamId ? teamOf(c.teamId).id : null;
        const parent = await validateParent(c.parentId, c.typeId);
        const statuses = projectStatuses().filter((x) => !x.archivedAt);
        const status = c.statusId
          ? requireValue(
              statuses.find((x) => x.id === c.statusId),
              "The status is unavailable in this project.",
            )
          : (statuses.find((x) => x.category === "backlog") ??
            statuses.find((x) => x.category === "unstarted") ??
            statuses[0]);
        if (!status)
          throw new DomainError(
            "validation",
            `${projectRow!.name} has no workflow statuses.`,
          );
        if (
          projectRow!.deliveryMode === "external" &&
          ((c.statusId && status.category !== "backlog") || c.assigneeId)
        )
          throw new DomainError(
            "validation",
            `${projectRow!.name} delivers externally; status and assignee are managed in the delivery tool.`,
          );
        if (c.iterationId) {
          if (projectRow!.deliveryMode === "external")
            throw new DomainError(
              "validation",
              `${projectRow!.name} hands delivery to an external tool; plan iterations there.`,
            );
          openIteration(c.iterationId);
        }
        if (c.assigneeId)
          requireValue(
            roster.members.find((m) => m.id === c.assigneeId),
            "Assignee is outside this organization.",
          );
        const [{ next }] = (await tx
          .select({
            next: sql<number>`coalesce(max(${s.workItem.number}), 0) + 1`,
          })
          .from(s.workItem)
          .where(
            and(
              eq(s.workItem.organizationId, organizationId),
              eq(s.workItem.projectId, projectId),
            ),
          )) as [{ next: number }];
        const [{ last }] = (await tx
          .select({ last: sql<string | null>`max(${s.workItem.rank})` })
          .from(s.workItem)
          .where(
            and(
              eq(s.workItem.organizationId, organizationId),
              eq(s.workItem.projectId, projectId),
            ),
          )) as [{ last: string | null }];
        // Decomposition keeps traceability: a child of a specification
        // records which parent revision it was derived from.
        const parentRevision =
          parent && typeOf(parent.typeId).hasSpecification
            ? (
                await tx
                  .select({ id: s.specificationRevision.id })
                  .from(s.specificationRevision)
                  .where(
                    and(
                      eq(
                        s.specificationRevision.organizationId,
                        organizationId,
                      ),
                      eq(s.specificationRevision.workItemId, parent.id),
                    ),
                  )
                  .orderBy(desc(s.specificationRevision.number))
                  .limit(1)
              )[0]?.id
            : undefined;
        await tx.insert(s.workItem).values({
          id: workItemId!,
          organizationId,
          projectId,
          teamId,
          typeId: type.id,
          parentId: c.parentId,
          number: Number(next),
          title: c.title,
          statusId: status.id,
          refinementState: type.hasSpecification ? "draft" : null,
          iterationId: c.iterationId ?? null,
          assigneeId: c.assigneeId ?? null,
          rank: rankBetween(last, null),
          sourceRevisionId: parentRevision ?? null,
          createdById: userId,
        });
        const firstRevisionId = await revision(
          c.title,
          c.description ?? "",
          "Created",
          undefined,
        );
        // Provenance of work created from committed page content: checked
        // against the actor's access to the page's space, kept immutably and
        // projected with the page (never on the organization-wide item).
        if (c.source)
          await recordWorkItemSource(
            tx,
            { organizationId, userId },
            workItemId!,
            c.source,
          );
        if (
          projectRow!.deliveryMode === "native" &&
          ["started", "done"].includes(status.category)
        ) {
          agentCannotCommit(type.id);
          const failingChecks = await deliveryScopeChecks(
            type.id,
            type.hasSpecification ? "draft" : null,
            c.parentId,
          );
          await tx
            .update(s.workItem)
            .set({
              committedRevisionId: firstRevisionId,
              ...(status.category === "done"
                ? { deliveredRevisionId: firstRevisionId }
                : {}),
            })
            .where(
              and(
                eq(s.workItem.organizationId, organizationId),
                eq(s.workItem.id, workItemId!),
              ),
            );
          log("delivery_scope_committed", {
            revision: 1,
            revisionId: firstRevisionId,
            failingChecks,
            automatic: true,
          });
          if (status.category === "done")
            log("delivery_scope_completed", {
              revision: 1,
              revisionId: firstRevisionId,
            });
        }
        await iterationEvent(c.iterationId ?? null, "added", null);
        log("created", {
          type: type.name,
          number: Number(next),
          ...(parentRevision ? { sourceRevisionId: parentRevision } : {}),
        });
        break;
      }
      case "updateWorkItem": {
        requireCapability(capabilities, "changeProperties");
        if (
          projectRow!.deliveryMode === "external" &&
          ((c.statusId !== undefined && c.statusId !== item!.statusId) ||
            (c.assigneeId !== undefined && c.assigneeId !== item!.assigneeId))
        )
          throw new DomainError(
            "validation",
            `${projectRow!.name} delivers externally; status and assignee are managed in the delivery tool.`,
          );
        const patch: Partial<ItemRow> = {};
        const failingChecks = () => {
          const checks = before.find(
            (e) => e.type === "readiness" && e.id === workItemId,
          );
          return checks?.type === "readiness"
            ? checks.checks.filter((k) => !k.passed)
            : [];
        };
        let statusId = item!.statusId;
        let iterationId = item!.iterationId;
        let typeId = item!.typeId;
        if (c.typeId !== undefined && c.typeId !== item!.typeId) {
          const to = typeOf(c.typeId);
          const from = typeOf(item!.typeId);
          if (to.archivedAt)
            throw new DomainError("validation", `${to.name} is archived.`);
          if (
            !roster.projectTypes.some(
              (x) => x.projectId === projectId && x.typeId === to.id,
            )
          )
            throw new DomainError(
              "validation",
              `${projectRow!.name} does not use ${to.name} items.`,
            );
          await validateParent(item!.parentId, to.id);
          const children = await tx
            .select({ typeId: s.workItem.typeId })
            .from(s.workItem)
            .where(
              and(
                eq(s.workItem.organizationId, organizationId),
                eq(s.workItem.projectId, projectId),
                eq(s.workItem.parentId, workItemId!),
                isNull(s.workItem.archivedAt),
              ),
            );
          if (children.some((ch) => typeOf(ch.typeId).level >= to.level))
            throw new DomainError(
              "validation",
              `This item has children that cannot sit under a ${to.name}.`,
            );
          typeId = to.id;
          patch.typeId = to.id;
          // Revisions are never deleted; they reappear if the type
          // regains a specification.
          if (to.hasSpecification && !from.hasSpecification)
            patch.refinementState = "draft";
          if (!to.hasSpecification) patch.refinementState = null;
          log("type_changed", { from: from.name, to: to.name });
        }
        // Team is an optional grouping inside the project: changing it
        // keeps the key, status and iteration.
        if (c.teamId !== undefined && c.teamId !== item!.teamId) {
          const to = c.teamId ? teamOf(c.teamId) : null;
          patch.teamId = to?.id ?? null;
          log("team_changed", {
            from: item!.teamId,
            to: to?.id ?? null,
            fromName:
              roster.teams.find((t) => t.id === item!.teamId)?.name ?? null,
            toName: to?.name ?? null,
          });
        }
        const statuses = projectStatuses();
        if (c.statusId !== undefined && c.statusId !== statusId) {
          const to = requireValue(
            statuses.find((x) => x.id === c.statusId && !x.archivedAt),
            "The status is unavailable in this project.",
          );
          const from = statuses.find((x) => x.id === statusId);
          // Readiness gates starting spec-backed work, per project
          // policy. `warn` lets the move through but records the override.
          let override: string[] | undefined;
          if (
            to.category === "started" &&
            from?.category !== "started" &&
            !typeOf(typeId).hasSpecification
          ) {
            const inherited = await deliveryScopeChecks(
              typeId,
              item!.refinementState,
              c.parentId === undefined ? item!.parentId : c.parentId,
            );
            if (inherited.length && projectRow!.readinessPolicy === "warn")
              override = inherited;
          }
          if (
            to.category === "started" &&
            from?.category !== "started" &&
            typeOf(typeId).hasSpecification &&
            item!.refinementState !== "ready" &&
            // Accepting the scope applied the policy to the agreed revision;
            // a later amendment does not stop that agreement from starting.
            !(
              projectRow!.deliveryMode === "native" &&
              item!.committedRevisionId &&
              item!.committedRevisionId !== latest?.id
            ) &&
            projectRow!.readinessPolicy !== "off"
          ) {
            const failing = failingChecks().map((k) => k.label);
            if (projectRow!.readinessPolicy === "block")
              throw new DomainError(
                "validation",
                `${projectRow!.key}-${item!.number} is not ready to start${failing.length ? `: outstanding checks: ${failing.join("; ")}` : ""}.`,
              );
            override = failing;
          }
          const wasClosed = closedCategories.includes(
            from?.category ?? "backlog",
          );
          const nowClosed = closedCategories.includes(to.category);
          if (wasClosed !== nowClosed)
            await iterationEvent(
              iterationId,
              nowClosed ? "completed" : "reopened",
              item!.estimate,
            );
          if (
            projectRow!.deliveryMode === "native" &&
            ["started", "done"].includes(to.category) &&
            latest
          ) {
            const committed = item!.committedRevisionId ?? latest.id;
            const committedRevision = before.find(
              (e) => e.type === "revision" && e.id === committed,
            );
            const revisionNumber =
              committedRevision?.type === "revision"
                ? committedRevision.number
                : latest.number;
            if (!item!.committedRevisionId) {
              agentCannotCommit(typeId);
              const failingChecks = await deliveryScopeChecks(
                typeId,
                item!.refinementState,
                c.parentId === undefined ? item!.parentId : c.parentId,
              );
              patch.committedRevisionId = committed;
              log("delivery_scope_committed", {
                revision: revisionNumber,
                revisionId: committed,
                failingChecks,
                automatic: true,
              });
            }
            if (to.category === "done" && from?.category !== "done") {
              // Claimed work reaches Done through its Definition of Done,
              // never because an agent reports it finished.
              if (actor.surface && actor.surface !== "web" && !actor.automation)
                await refuseClaimedCompletion(
                  tx,
                  organizationId,
                  workItemId!,
                  `${projectRow!.key}-${item!.number}`,
                );
              patch.deliveredRevisionId = committed;
              log("delivery_scope_completed", {
                revision: revisionNumber,
                revisionId: committed,
                currentRevision: latest.number,
              });
            }
          }
          patch.statusId = to.id;
          statusId = to.id;
          log("status_changed", {
            from: from?.name ?? null,
            to: to.name,
            category: to.category,
            ...(override ? { startedBeforeReady: override } : {}),
          });
        }
        if (
          c.refinementState !== undefined &&
          c.refinementState !== item!.refinementState
        ) {
          if (item!.refinementState === null)
            throw new DomainError(
              "validation",
              "This item has no specification to refine.",
            );
          patch.refinementState = c.refinementState;
          log("refinement_changed", {
            from: item!.refinementState,
            to: c.refinementState,
            automatic: false,
          });
        }
        let movedIteration = false;
        if (c.iterationId !== undefined && c.iterationId !== iterationId) {
          if (c.iterationId) {
            if (projectRow!.deliveryMode === "external")
              throw new DomainError(
                "validation",
                `${projectRow!.name} hands delivery to an external tool; plan iterations there.`,
              );
            openIteration(c.iterationId);
          }
          await iterationEvent(iterationId, "removed", item!.estimate);
          // Planned and sized in one change: the iteration receives the
          // item at its new estimate (no separate estimate change follows).
          const estimate =
            c.estimate !== undefined ? c.estimate : item!.estimate;
          await iterationEvent(c.iterationId, "added", estimate);
          // Already-finished work counts as completed scope, not remaining.
          const category = statuses.find((x) => x.id === statusId)?.category;
          if (category && closedCategories.includes(category))
            await iterationEvent(c.iterationId, "completed", estimate);
          movedIteration = true;
          patch.iterationId = c.iterationId;
          log("iteration_changed", {
            from: iterationId,
            to: c.iterationId,
          });
          iterationId = c.iterationId;
        }
        if (c.estimate !== undefined && c.estimate !== item!.estimate) {
          if (projectRow!.estimateScale === "none")
            throw new DomainError(
              "validation",
              `${projectRow!.name} does not estimate work in Lictory.`,
            );
          rejectEstimate(projectRow!.estimateScale, c.estimate);
          if (iterationId && !movedIteration)
            await iterationEvent(
              iterationId,
              "estimate_changed",
              (c.estimate ?? 0) - (item!.estimate ?? 0),
            );
          patch.estimate = c.estimate;
          log("estimate_changed", { from: item!.estimate, to: c.estimate });
        }
        if (c.priority !== undefined && c.priority !== item!.priority) {
          patch.priority = c.priority;
          log("priority_changed", { from: item!.priority, to: c.priority });
        }
        if (c.assigneeId !== undefined && c.assigneeId !== item!.assigneeId) {
          if (c.assigneeId) {
            requireValue(
              roster.members.find((m) => m.id === c.assigneeId),
              "Assignee is outside this organization.",
            );
          }
          patch.assigneeId = c.assigneeId;
          log("assignee_changed", {
            from: item!.assigneeId,
            to: c.assigneeId,
          });
        }
        if (c.parentId !== undefined && c.parentId !== item!.parentId) {
          await validateParent(c.parentId, typeId);
          patch.parentId = c.parentId;
          log("parent_changed", { from: item!.parentId, to: c.parentId });
        }
        if (
          c.milestoneId !== undefined &&
          c.milestoneId !== item!.milestoneId
        ) {
          if (c.milestoneId)
            requireValue(
              before.find(
                (e) =>
                  e.type === "milestone" &&
                  e.id === c.milestoneId &&
                  e.projectId === projectId &&
                  !e.archivedAt,
              ),
              "The milestone is unavailable in this project.",
            );
          patch.milestoneId = c.milestoneId;
          log("milestone_changed", {
            from: item!.milestoneId,
            to: c.milestoneId,
          });
        }
        if (c.labelIds !== undefined) {
          const wanted = [...new Set(c.labelIds)];
          for (const labelId of wanted)
            requireValue(
              before.find(
                (e) =>
                  e.type === "label" &&
                  e.id === labelId &&
                  e.projectId === projectId &&
                  !e.archivedAt,
              ),
              "A label is unavailable in this project.",
            );
          const current = before.find(
            (e) => e.type === "workItem" && e.id === workItemId,
          );
          const existing = current?.type === "workItem" ? current.labelIds : [];
          const added = wanted.filter((l) => !existing.includes(l));
          const removed = existing.filter((l) => !wanted.includes(l));
          if (removed.length)
            await tx
              .delete(s.workItemLabel)
              .where(
                and(
                  eq(s.workItemLabel.workItemId, workItemId!),
                  inArray(s.workItemLabel.labelId, removed),
                ),
              );
          if (added.length)
            await tx.insert(s.workItemLabel).values(
              added.map((labelId) => ({
                organizationId,
                workItemId: workItemId!,
                labelId,
              })),
            );
          if (added.length || removed.length)
            log("labels_changed", { added, removed });
        }
        if (Object.keys(patch).length)
          await tx
            .update(s.workItem)
            .set(patch)
            .where(
              and(
                eq(s.workItem.organizationId, organizationId),
                eq(s.workItem.id, workItemId!),
              ),
            );
        break;
      }
      case "acceptDeliveryScope": {
        requireCapability(capabilities, "changeProperties");
        if (projectRow!.deliveryMode !== "native")
          throw new DomainError(
            "validation",
            "External delivery scope is accepted by publishing to the project's delivery tool.",
          );
        const category = projectStatuses().find(
          (s) => s.id === item!.statusId,
        )?.category;
        if (category === "done" || category === "canceled")
          throw new DomainError(
            "conflict",
            "Reopen this item before accepting a new delivery scope.",
          );
        if (item!.committedRevisionId === latest!.id) break;
        const failingChecks = await deliveryScopeChecks(
          item!.typeId,
          item!.refinementState,
        );
        const unstarted =
          category === "backlog"
            ? projectStatuses().find(
                (s) => !s.archivedAt && s.category === "unstarted",
              )
            : undefined;
        await tx
          .update(s.workItem)
          .set({
            committedRevisionId: latest!.id,
            ...(unstarted ? { statusId: unstarted.id } : {}),
          })
          .where(
            and(
              eq(s.workItem.organizationId, organizationId),
              eq(s.workItem.id, workItemId!),
            ),
          );
        log("delivery_scope_committed", {
          revision: latest!.number,
          revisionId: latest!.id,
          previousRevisionId: item!.committedRevisionId,
          failingChecks,
          automatic: false,
        });
        // Accepted scope is what Build and Autopilot dispatch: wake the
        // dispatcher on commit rather than leave the item waiting for its
        // next minute (docs/internals/claims.md#the-dispatcher).
        await signalWork(tx, "factory");
        if (unstarted)
          log("status_changed", {
            from: projectStatuses().find((s) => s.id === item!.statusId)?.name,
            to: unstarted.name,
            category: unstarted.category,
          });
        break;
      }
      case "reorderWorkItem": {
        requireCapability(capabilities, "changeProperties");
        // Siblings share the parent; positions are sparse so a move only
        // rewrites one row unless neighbours collide, then all siblings.
        const siblings = await tx
          .select({
            id: s.workItem.id,
            position: s.workItem.position,
            number: s.workItem.number,
          })
          .from(s.workItem)
          .where(
            and(
              eq(s.workItem.organizationId, organizationId),
              eq(s.workItem.projectId, projectId),
              item!.parentId
                ? eq(s.workItem.parentId, item!.parentId)
                : isNull(s.workItem.parentId),
              isNull(s.workItem.archivedAt),
              ne(s.workItem.id, workItemId!),
            ),
          )
          .orderBy(asc(s.workItem.position), asc(s.workItem.number));
        const index = c.beforeId
          ? siblings.findIndex((x) => x.id === c.beforeId)
          : siblings.length;
        if (c.beforeId && index === -1)
          throw new DomainError(
            "validation",
            "The target item is not a sibling.",
          );
        const prev = siblings[index - 1]?.position ?? 0;
        const next = siblings[index]?.position;
        let position: number;
        if (next === undefined) position = prev + 1000;
        else if (next - prev > 1) position = Math.floor((prev + next) / 2);
        else {
          const reordered = [
            ...siblings.slice(0, index),
            item!,
            ...siblings.slice(index),
          ];
          await widen(siblings.map((sibling) => sibling.id));
          for (const [i, sibling] of reordered.entries())
            await tx
              .update(s.workItem)
              .set({ position: (i + 1) * 1000 })
              .where(
                and(
                  eq(s.workItem.organizationId, organizationId),
                  eq(s.workItem.id, sibling.id),
                ),
              );
          position = (index + 1) * 1000;
        }
        await tx
          .update(s.workItem)
          .set({ position })
          .where(
            and(
              eq(s.workItem.organizationId, organizationId),
              eq(s.workItem.id, workItemId!),
            ),
          );
        break;
      }
      case "rankWorkItem": {
        requireCapability(capabilities, "changeProperties");
        if (c.afterId === workItemId || c.beforeId === workItemId)
          throw new DomainError(
            "validation",
            "An item cannot be its own rank neighbour.",
          );
        const others = and(
          eq(s.workItem.organizationId, organizationId),
          eq(s.workItem.projectId, projectId),
          ne(s.workItem.id, workItemId!),
        );
        const neighbourIds = [c.afterId, c.beforeId].filter(
          (id): id is string => id !== null,
        );
        const neighbours = neighbourIds.length
          ? await tx
              .select({ id: s.workItem.id, rank: s.workItem.rank })
              .from(s.workItem)
              .where(and(others, anyOf(s.workItem.id, neighbourIds)))
          : [];
        const neighbour = (id: string | null) =>
          id === null
            ? null
            : requireValue(
                neighbours.find((row) => row.id === id),
                "The neighbouring item is unavailable.",
              ).rank;
        let low = neighbour(c.afterId);
        const high = neighbour(c.beforeId);
        if (low !== null && high !== null && low >= high)
          throw new DomainError(
            "validation",
            "Place the item between neighbours that are already in order.",
          );
        // Ranks order as plain bytes, here as in every list.
        if (low === null && high === null)
          low =
            (
              await tx
                .select({
                  last: sql<string | null>`max(${s.workItem.rank} collate "C")`,
                })
                .from(s.workItem)
                .where(others)
            )[0]?.last ?? null;
        // Filtered boards and stale neighbours can leave other items inside
        // this interval. Never reuse an occupied rank, even on a later call:
        // the first free one of the ranks that follow each other towards
        // `high`. They do not depend on which are taken, so they are checked
        // several at a time.
        let rank = rankBetween(low, high);
        for (let size = 8; ; size *= 2) {
          const candidates = [rank];
          while (candidates.length < size)
            candidates.push(rankBetween(candidates.at(-1)!, high));
          const taken = new Set(
            (
              await tx
                .select({ rank: s.workItem.rank })
                .from(s.workItem)
                .where(and(others, anyOf(s.workItem.rank, candidates)))
            ).map((row) => row.rank),
          );
          const free = candidates.find((candidate) => !taken.has(candidate));
          if (free !== undefined) {
            rank = free;
            break;
          }
          rank = rankBetween(candidates.at(-1)!, high);
        }
        await tx
          .update(s.workItem)
          .set({ rank })
          .where(
            and(
              eq(s.workItem.organizationId, organizationId),
              eq(s.workItem.id, workItemId!),
            ),
          );
        break;
      }
      case "addRelation": {
        requireCapability(capabilities, "changeProperties");
        if (c.toId === workItemId)
          throw new DomainError(
            "validation",
            "An item cannot relate to itself.",
          );
        // Relations may cross projects and teams, never organizations.
        const target = requireValue(
          (
            await tx
              .select({ id: s.workItem.id })
              .from(s.workItem)
              .where(
                and(
                  eq(s.workItem.organizationId, organizationId),
                  eq(s.workItem.id, c.toId),
                ),
              )
          )[0],
          "The related item is unavailable.",
        );
        const existing = await tx
          .select({ id: s.workItemRelation.id })
          .from(s.workItemRelation)
          .where(
            and(
              eq(s.workItemRelation.organizationId, organizationId),
              eq(s.workItemRelation.kind, c.kind),
              or(
                and(
                  eq(s.workItemRelation.fromId, workItemId!),
                  eq(s.workItemRelation.toId, target.id),
                ),
                c.kind === "blocks"
                  ? undefined
                  : and(
                      eq(s.workItemRelation.fromId, target.id),
                      eq(s.workItemRelation.toId, workItemId!),
                    ),
              ),
            ),
          );
        if (existing[0])
          throw new DomainError(
            "conflict",
            `This relation already exists (${existing[0].id}).`,
          );
        if (c.kind === "blocks") {
          const reverse = await tx
            .select({ id: s.workItemRelation.id })
            .from(s.workItemRelation)
            .where(
              and(
                eq(s.workItemRelation.organizationId, organizationId),
                eq(s.workItemRelation.kind, "blocks"),
                eq(s.workItemRelation.fromId, target.id),
                eq(s.workItemRelation.toId, workItemId!),
              ),
            );
          if (reverse.length)
            throw new DomainError(
              "validation",
              "These items already block each other the other way round.",
            );
        }
        await tx.insert(s.workItemRelation).values({
          id: c.relationId,
          organizationId,
          fromId: workItemId!,
          toId: target.id,
          kind: c.kind,
          createdById: userId,
        });
        log("relation_added", { kind: c.kind, toId: target.id });
        break;
      }
      case "removeRelation": {
        requireCapability(capabilities, "changeProperties");
        const relation = requireValue(
          (
            await tx
              .select()
              .from(s.workItemRelation)
              .where(
                and(
                  eq(s.workItemRelation.organizationId, organizationId),
                  eq(s.workItemRelation.id, c.relationId),
                  or(
                    eq(s.workItemRelation.fromId, workItemId!),
                    eq(s.workItemRelation.toId, workItemId!),
                  ),
                ),
              )
          )[0],
          "The relation is unavailable.",
        );
        await tx
          .delete(s.workItemRelation)
          .where(
            and(
              eq(s.workItemRelation.organizationId, organizationId),
              eq(s.workItemRelation.id, relation.id),
            ),
          );
        log("relation_removed", {
          kind: relation.kind,
          fromId: relation.fromId,
          toId: relation.toId,
        });
        break;
      }
      case "createLabel":
      case "updateLabel": {
        if (!projectManager)
          requireCapability(capabilities, "changeProperties");
        await auditConfiguration(tx, organizationId, userId, c);
        if (c.type === "createLabel") {
          const taken = before.some(
            (e) =>
              e.type === "label" &&
              e.projectId === projectId &&
              e.name.toLowerCase() === c.name.toLowerCase() &&
              !e.archivedAt,
          );
          if (taken)
            throw new DomainError(
              "validation",
              `A label named “${c.name}” already exists.`,
            );
          await tx.insert(s.label).values({
            id: c.labelId,
            organizationId,
            projectId,
            name: c.name,
            color: c.color,
          });
        } else {
          requireValue(
            before.find(
              (e) =>
                e.type === "label" &&
                e.id === c.labelId &&
                e.projectId === projectId,
            ),
          );
          await tx
            .update(s.label)
            .set({
              ...(c.name !== undefined ? { name: c.name } : {}),
              ...(c.color !== undefined ? { color: c.color } : {}),
              ...(c.archived !== undefined
                ? { archivedAt: c.archived ? now : null }
                : {}),
            })
            .where(
              and(
                eq(s.label.organizationId, organizationId),
                eq(s.label.id, c.labelId),
              ),
            );
        }
        break;
      }
      case "createMilestone":
      case "updateMilestone": {
        if (!projectManager)
          requireCapability(capabilities, "changeProperties");
        await auditConfiguration(tx, organizationId, userId, c);
        if (c.type === "createMilestone") {
          const taken = before.some(
            (e) =>
              e.type === "milestone" &&
              e.projectId === projectId &&
              e.name.toLowerCase() === c.name.toLowerCase() &&
              !e.archivedAt,
          );
          if (taken)
            throw new DomainError(
              "validation",
              `A milestone named “${c.name}” already exists.`,
            );
          await tx.insert(s.milestone).values({
            id: c.milestoneId,
            organizationId,
            projectId,
            name: c.name,
            targetDate: c.targetDate ? new Date(c.targetDate) : null,
          });
        } else {
          requireValue(
            before.find(
              (e) =>
                e.type === "milestone" &&
                e.id === c.milestoneId &&
                e.projectId === projectId,
            ),
          );
          await tx
            .update(s.milestone)
            .set({
              ...(c.name !== undefined ? { name: c.name } : {}),
              ...(c.targetDate !== undefined
                ? {
                    targetDate: c.targetDate ? new Date(c.targetDate) : null,
                  }
                : {}),
              ...(c.status !== undefined ? { status: c.status } : {}),
              ...(c.archived !== undefined
                ? { archivedAt: c.archived ? now : null }
                : {}),
            })
            .where(
              and(
                eq(s.milestone.organizationId, organizationId),
                eq(s.milestone.id, c.milestoneId),
              ),
            );
        }
        break;
      }
      case "recordDecision":
      case "setDecisionArchived": {
        await applyDecisionCommand(tx, c, {
          organizationId,
          projectId,
          userId,
          capabilities,
          log,
        });
        break;
      }
      case "archiveWorkItem": {
        requireCapability(capabilities, "changeProperties");
        const ids = [workItemId!];
        // Archiving a parent takes its active descendants with it. Restoring
        // the parent leaves them archived so a child is never revived unseen.
        if (c.archived) {
          const descendants = await tx.execute<{
            id: string;
            archived: boolean;
          }>(sql`
            with recursive descendant as (
              select id, archived_at from work_item
              where organization_id = ${organizationId}
                and project_id = ${projectId}
                and parent_id = ${workItemId!}
              union
              select child.id, child.archived_at
              from work_item child
              join descendant on child.parent_id = descendant.id
              where child.organization_id = ${organizationId}
                and child.project_id = ${projectId}
            )
            select id, archived_at is not null as archived from descendant`);
          ids.push(
            ...descendants.filter((row) => !row.archived).map((row) => row.id),
          );
          // Archived descendants too: they stop counting the children that
          // are archived now.
          await widen(descendants.map((row) => row.id));
        }
        await tx
          .update(s.workItem)
          .set({ archivedAt: c.archived ? now : null })
          .where(
            and(
              eq(s.workItem.organizationId, organizationId),
              anyOf(s.workItem.id, ids),
            ),
          );
        log(
          c.archived ? "archived" : "restored",
          ids.length > 1 ? { children: ids.length - 1 } : undefined,
        );
        break;
      }
      case "updateSpecification":
        requireCapability(capabilities, "editSpecifications");
        if (item!.mainProtected)
          throw new DomainError(
            "conflict",
            "This specification is ready. Use a branch and pull request to change main.",
          );
        await revision(c.title, c.content, c.summary);
        break;
      // Live drafts (docs/internals/specification-drafts.md). Opening a line's
      // draft needs the right to write that line: main as for
      // updateSpecification, a branch as its author or a collaborator.
      case "openSpecificationDraft": {
        if (c.branchId) {
          const [branch] = await tx
            .select()
            .from(s.specificationBranch)
            .where(
              and(
                eq(s.specificationBranch.organizationId, organizationId),
                eq(s.specificationBranch.workItemId, workItemId!),
                eq(s.specificationBranch.id, c.branchId),
                isNull(s.specificationBranch.deletedAt),
              ),
            );
          if (!branch || branch.name === "main")
            throw new DomainError(
              "not_found",
              "This proposed change or its review is unavailable.",
            );
          require(branch.authorId === userId ||
            branch.collaboratorIds.includes(
              userId,
            ), "Only invited collaborators can edit this branch.");
        } else {
          requireCapability(capabilities, "editSpecifications");
          if (item!.mainProtected)
            throw new DomainError(
              "conflict",
              "This specification is ready. Use a branch and pull request to change main.",
            );
        }
        await openSpecificationDraft(
          tx,
          {
            organizationId,
            workItemId: workItemId!,
            branchId: c.branchId ?? null,
          },
          { discardChanges: c.discardChanges },
        );
        break;
      }
      // "Save revision": seals main's draft at the stored cut into the next
      // revision, exactly like updateSpecification (approvals marked
      // outdated, reviews re-requested). Branch drafts are sealed in
      // applyBranchCommand.
      case "commitSpecificationDraft": {
        const draft = await requireOpenDraft(
          tx,
          organizationId,
          workItemId!,
          c.draftId,
          c.epoch,
        );
        if (draft.branchId) break;
        requireCapability(capabilities, "editSpecifications");
        if (item!.mainProtected)
          throw new DomainError(
            "conflict",
            "This specification is ready. Use a branch and pull request to change main.",
          );
        const cut = await sealedSpecificationDraft(
          tx,
          draft,
          c.expectedSequence,
        );
        const title = cut.title || latest!.title;
        if (title === latest!.title && cut.markdown === latest!.content) {
          if (c.expectedSequence === draft.committedSequence)
            throw new DomainError(
              "validation",
              `Nothing to save: the draft equals revision ${latest!.number}.`,
            );
          // Edits that cancel out: the cut is saved without a revision.
          await markSealed(tx, draft, {
            committedSequence: c.expectedSequence,
            revisionId: latest!.id,
          });
          break;
        }
        const revisionId = await revision(title, cut.markdown, c.message);
        await markSealed(tx, draft, {
          committedSequence: c.expectedSequence,
          revisionId,
        });
        // Who wrote the sealed edits, beside who saved them.
        const revised = activities.findLast((a) => a.action === "revised");
        if (revised)
          revised.detail = {
            ...revised.detail,
            liveDraft: true,
            contributorIds: cut.authorIds,
          };
        break;
      }
      case "createThread": {
        if (!typeOf(item!.typeId).hasSpecification && c.blocking)
          throw new DomainError(
            "validation",
            "Plain work item comments cannot block readiness.",
          );
        let suggestionId: string | null = null;
        if (c.suggestionId) {
          const target = requireValue(
            before.find(
              (e) => e.type === "suggestion" && e.id === c.suggestionId,
            ),
            "This suggestion is unavailable.",
          );
          if (target.type !== "suggestion")
            throw new DomainError(
              "conflict",
              suggestionMachine.steps.discuss.refused as string,
            );
          requireStep(suggestionMachine, target.status, "discuss");
          suggestionId = target.id;
        }
        if (c.pullRequestId) {
          const pr = before.find(
            (e) => e.type === "pullRequest" && e.id === c.pullRequestId,
          );
          if (pr?.type !== "pullRequest")
            throw new DomainError(
              "forbidden",
              specificationPullRequest.steps.discuss.refused as string,
            );
          requireStep(
            specificationPullRequest,
            pr.status,
            "discuss",
            "forbidden",
          );
          require(!c.suggestionId, "Choose one discussion context.");
          require(Boolean(c.commitId) &&
            before.some(
              (e) => e.type === "specCommit" && e.id === c.commitId,
            ), "Choose the commit this discussion concerns.", "validation");
        }
        if (c.section.trim()) {
          let content = latest?.type === "revision" ? latest.content : "";
          if (c.suggestionId) {
            const suggestion = before.find(
              (e) => e.type === "suggestion" && e.id === c.suggestionId,
            );
            if (suggestion?.type === "suggestion")
              content = suggestion.replacement;
          } else if (c.commitId) {
            const commit = before.find(
              (e) => e.type === "specCommit" && e.id === c.commitId,
            );
            if (commit?.type === "specCommit") content = commit.content;
          }
          if (sectionContent(content, c.section) === undefined)
            throw new DomainError(
              "validation",
              `The section “${c.section}” is not in this text.`,
            );
        }
        await tx.insert(s.thread).values({
          id: c.threadId,
          ...context,
          suggestionId,
          pullRequestId: c.pullRequestId ?? null,
          commitId: c.commitId ?? null,
          authorId: userId,
          blocking: c.blocking,
          anchor: {
            version: 1,
            kind: "document",
            section: c.section,
            ...(c.quote ? { quote: c.quote } : {}),
            ...(c.quote && c.occurrence ? { occurrence: c.occurrence } : {}),
          },
        });
        await tx.insert(s.threadMessage).values({
          id: c.messageId,
          organizationId,
          threadId: c.threadId,
          authorId: userId,
          body: c.body,
        });
        log("thread_opened", {
          threadId: c.threadId,
          blocking: c.blocking,
          ...(suggestionId ? { suggestionId } : {}),
          ...(c.pullRequestId
            ? { pullRequestId: c.pullRequestId, commitId: c.commitId }
            : {}),
        });
        break;
      }
      case "replyToThread":
      case "setThreadState": {
        const thread = requireValue(
          before.find((e) => e.type === "thread" && e.id === c.threadId),
        );
        if (thread.type !== "thread") break;
        if (c.type === "replyToThread")
          await tx.insert(s.threadMessage).values({
            id: c.messageId,
            organizationId,
            threadId: c.threadId,
            authorId: userId,
            body: c.body,
          });
        else {
          if (
            !typeOf(item!.typeId).hasSpecification &&
            c.blocking &&
            !thread.blocking
          )
            throw new DomainError(
              "validation",
              "Plain work item comments cannot block readiness.",
            );
          await tx
            .update(s.thread)
            .set({
              status: c.resolved ? "resolved" : "open",
              blocking: c.blocking,
              resolvedById: c.resolved ? userId : null,
              resolvedAt: c.resolved ? now : null,
            })
            .where(
              and(
                eq(s.thread.organizationId, organizationId),
                eq(s.thread.id, c.threadId),
              ),
            );
          const wasResolved = thread.status === "resolved";
          if (wasResolved !== c.resolved)
            log(c.resolved ? "thread_resolved" : "thread_reopened", {
              threadId: c.threadId,
            });
          // An agent's question (docs/internals/claims.md): resolving it
          // resumes the claim that asked.
          if (c.resolved && !wasResolved)
            await claimQuestionResolved(tx, {
              organizationId,
              threadId: c.threadId,
              userId,
              now,
            });
          if (thread.blocking !== c.blocking)
            log("thread_blocking_changed", {
              threadId: c.threadId,
              blocking: c.blocking,
            });
        }
        break;
      }
      case "createSuggestion":
        if (c.replacement === latest?.content)
          throw new DomainError(
            "validation",
            "This suggestion makes no content change.",
          );
        await tx.insert(s.suggestion).values({
          id: c.suggestionId,
          ...context,
          authorId: userId,
          replacement: c.replacement,
          title: c.title,
          rationale: c.rationale,
          status: c.open ? "open" : "draft",
          openedAt: c.open ? now : null,
        });
        log("suggestion_created", {
          suggestionId: c.suggestionId,
          draft: !c.open,
        });
        break;
      case "updateSuggestion":
      case "setSuggestionState":
      case "setSuggestionReviewer":
      case "decideSuggestion":
      case "mergeSuggestion": {
        const suggestion = requireValue(
          before.find(
            (e) => e.type === "suggestion" && e.id === c.suggestionId,
          ),
          "This suggestion is unavailable.",
        );
        if (suggestion.type !== "suggestion") break;
        const isAuthor = suggestion.authorId === userId;
        const reviewers = before.filter(
          (e): e is EntityOf<"suggestionReviewer"> =>
            e.type === "suggestionReviewer" &&
            e.suggestionId === suggestion.id &&
            !e.withdrawnAt,
        );
        const decisions = before.filter(
          (e): e is EntityOf<"suggestionDecision"> =>
            e.type === "suggestionDecision" &&
            e.suggestionId === suggestion.id &&
            !e.supersededAt,
        );
        const isReviewer = reviewers.some((r) => r.userId === userId);
        const patch = (values: Partial<SuggestionRow>) =>
          tx
            .update(s.suggestion)
            .set(values)
            .where(
              and(
                eq(s.suggestion.organizationId, organizationId),
                eq(s.suggestion.id, suggestion.id),
              ),
            );
        // Ends the reviewers' current decisions; a new version or a new
        // decision by the same reviewer replaces rather than rewrites.
        const supersede = async (reason: string, reviewerId?: string) => {
          await tx
            .update(s.suggestionDecision)
            .set({ supersededAt: now, supersededReason: reason })
            .where(
              and(
                eq(s.suggestionDecision.organizationId, organizationId),
                eq(s.suggestionDecision.suggestionId, suggestion.id),
                isNull(s.suggestionDecision.supersededAt),
                reviewerId
                  ? eq(s.suggestionDecision.reviewerId, reviewerId)
                  : undefined,
              ),
            );
        };
        switch (c.type) {
          case "updateSuggestion": {
            require(isAuthor, "Only the author can update a suggestion.");
            requireStep(suggestionMachine, suggestion.status, "update");
            if (c.replacement === latest?.content)
              throw new DomainError(
                "validation",
                "This suggestion makes no content change.",
              );
            const rebased = suggestion.revisionId !== latest!.id;
            const changed = c.replacement !== suggestion.replacement;
            const detailsChanged =
              c.title !== suggestion.title ||
              c.rationale !== suggestion.rationale;
            const version = changed
              ? suggestion.version + 1
              : suggestion.version;
            await patch({
              replacement: c.replacement,
              title: c.title,
              rationale: c.rationale,
              revisionId: latest!.id,
              version,
            });
            if (changed && decisions.length)
              await supersede(`Suggestion updated (version ${version})`);
            if (changed || rebased || detailsChanged)
              log("suggestion_updated", {
                suggestionId: suggestion.id,
                version,
                rebased,
                revision: latest!.number,
              });
            break;
          }
          case "setSuggestionState": {
            if (c.status === suggestion.status) break;
            requireStep(
              suggestionMachine,
              suggestion.status,
              c.status === "closed"
                ? "close"
                : c.status === "open"
                  ? "openForReview"
                  : "returnToDraft",
            );
            if (c.status === "closed")
              require(isAuthor ||
                capabilities.editSpecifications, "Only the author or someone who can edit specifications can close a suggestion.");
            else
              require(isAuthor, "Only the author can open or draft a suggestion.");
            await patch({
              status: c.status,
              ...(c.status === "open" && !suggestion.openedAt
                ? { openedAt: now }
                : {}),
              resolvedAt: c.status === "closed" ? now : null,
              resolvedById: c.status === "closed" ? userId : null,
            });
            log(
              c.status === "closed"
                ? "suggestion_closed"
                : suggestion.status === "closed"
                  ? "suggestion_reopened"
                  : c.status === "open"
                    ? "suggestion_opened"
                    : "suggestion_drafted",
              {
                suggestionId: suggestion.id,
                authorId: suggestion.authorId,
              },
            );
            break;
          }
          case "setSuggestionReviewer": {
            // The author chooses who accepts it. A suggestion nobody is
            // asked to accept would otherwise wait on its author: someone
            // who can accept it may take it themselves.
            require(isAuthor ||
              (c.assigned &&
                c.userId === userId &&
                reviewers.length ===
                  0), "Only the author can choose reviewers for a suggestion. Someone who can accept it may take one nobody is asked to accept yet.");
            requireStep(suggestionMachine, suggestion.status, "setReviewer");
            requireValue(
              roster.members.find((m) => m.id === c.userId),
              "That person is not a member of this organization.",
            );
            const existing = reviewers.find((r) => r.userId === c.userId);
            if (c.assigned) {
              require(canReviewSuggestions(
                roster.disciplines,
                c.userId,
                projectId,
              ), "Suggestion reviewers need a discipline in this project that can both edit specifications and be asked to review.", "validation");
              require(!isAuthor ||
                c.userId !== userId ||
                roster.members.length ===
                  1, "You cannot review your own suggestion.", "validation");
              if (existing) break;
              await tx.insert(s.suggestionReviewer).values({
                organizationId,
                workItemId: workItemId!,
                suggestionId: suggestion.id,
                userId: c.userId,
                assignedById: userId,
              });
              log("suggestion_reviewer_assigned", {
                suggestionId: suggestion.id,
                userId: c.userId,
              });
            } else {
              if (!existing) break;
              await tx
                .update(s.suggestionReviewer)
                .set({ withdrawnAt: now })
                .where(
                  and(
                    eq(s.suggestionReviewer.organizationId, organizationId),
                    eq(s.suggestionReviewer.id, existing.id),
                  ),
                );
              log("suggestion_reviewer_unassigned", {
                suggestionId: suggestion.id,
                userId: c.userId,
              });
            }
            break;
          }
          case "decideSuggestion": {
            require(isReviewer, "Only an assigned reviewer can decide this suggestion.");
            require(!isAuthor ||
              roster.members.length ===
                1, "You cannot review your own suggestion.");
            requireStep(suggestionMachine, suggestion.status, "review");
            if (c.version !== suggestion.version)
              throw new DomainError(
                "conflict",
                `The suggestion changed (version ${suggestion.version}). Review the latest version.`,
              );
            const mine = decisions.find((d) => d.reviewerId === userId);
            if (c.decision === "revoke") {
              if (!mine) break;
              await supersede("Reviewer revoked their decision", userId);
              log("suggestion_decision_revoked", {
                suggestionId: suggestion.id,
                version: suggestion.version,
              });
              break;
            }
            const decision =
              c.decision === "approve" ? "approved" : "changes_requested";
            if (mine?.decision === decision && mine.version === c.version)
              break;
            if (mine) await supersede("Reviewer decision changed", userId);
            await tx.insert(s.suggestionDecision).values({
              organizationId,
              workItemId: workItemId!,
              suggestionId: suggestion.id,
              reviewerId: userId,
              version: c.version,
              decision,
            });
            log(
              decision === "approved"
                ? "suggestion_approved"
                : "suggestion_changes_requested",
              {
                suggestionId: suggestion.id,
                version: c.version,
                authorId: suggestion.authorId,
              },
            );
            break;
          }
          case "mergeSuggestion": {
            require(isReviewer, "Only an assigned reviewer can merge this suggestion.");
            require(!isAuthor ||
              roster.members.length ===
                1, "You cannot merge your own suggestion.");
            // Merging writes the mainline: the reviewer must still hold
            // the editing capability they were chosen for.
            requireCapability(capabilities, "editSpecifications");
            requireStep(suggestionMachine, suggestion.status, "merge");
            // A suggestion writes main like an edit does: once readiness
            // protected main, changes go through a branch's pull request.
            if (item!.mainProtected)
              throw new DomainError(
                "conflict",
                "This specification is ready. Use a branch and pull request to change main.",
              );
            if (suggestion.revisionId !== latest?.id)
              throw new DomainError(
                "conflict",
                `The specification moved to revision ${latest?.number}. The author must update the suggestion before it can be merged.`,
                latest?.id,
              );
            const approved = decisions.filter(
              (d) =>
                d.decision === "approved" &&
                d.version === suggestion.version &&
                reviewers.some((r) => r.userId === d.reviewerId) &&
                (d.reviewerId !== suggestion.authorId ||
                  roster.members.length === 1),
            );
            require(approved.length >
              0, `Version ${suggestion.version} needs at least one reviewer approval before merging.`, "validation");
            const blocking = before.filter(
              (e) =>
                e.type === "thread" &&
                e.suggestionId === suggestion.id &&
                e.status === "open" &&
                e.blocking,
            );
            require(blocking.length ===
              0, `${blocking.length} blocking ${blocking.length === 1 ? "discussion" : "discussions"} on this suggestion must be resolved before merging.`, "validation");
            if (suggestion.replacement === latest.content)
              throw new DomainError(
                "validation",
                "This suggestion makes no content change.",
              );
            const mergedRevisionId = await revision(
              latest.title,
              suggestion.replacement,
              suggestion.title ?? suggestion.rationale ?? "Merged suggestion",
            );
            await patch({
              status: "merged",
              resolvedAt: now,
              resolvedById: userId,
              acceptedRevisionId: mergedRevisionId,
            });
            log("suggestion_merged", {
              suggestionId: suggestion.id,
              authorId: suggestion.authorId,
              version: suggestion.version,
              approvedBy: approved.map((d) => d.reviewerId).sort(),
            });
            break;
          }
        }
        break;
      }
      case "requestReview": {
        requireCapability(capabilities, "requestReviews");
        const discipline = requireValue(
          roster.disciplines.find(
            (d) =>
              d.id === c.disciplineId &&
              d.projectId === projectId &&
              !d.archivedAt,
          ),
          "The reviewing discipline is unavailable in this project.",
        );
        require(discipline.capabilities
          .review, `${discipline.name} cannot be asked to review. A project administrator can change the discipline's capabilities.`, "validation");
        if (c.userId)
          require(discipline.userIds.includes(
            c.userId,
          ), `The chosen reviewer is not a member of ${discipline.name}.`, "validation");
        await tx.insert(s.review).values({
          id: c.reviewId,
          ...context,
          responsibility: discipline.name,
          required: c.required,
          requestedById: userId,
        });
        await tx.insert(s.reviewAssignment).values({
          organizationId,
          reviewId: c.reviewId,
          assignedById: userId,
          userId: c.userId,
          disciplineId: c.userId ? null : c.disciplineId,
        });
        log("review_requested", {
          reviewId: c.reviewId,
          responsibility: discipline.name,
          targetType: c.userId ? "user" : "discipline",
          targetId: c.userId ?? c.disciplineId,
          required: c.required,
        });
        if (
          item!.refinementState === "draft" ||
          item!.refinementState === "refinement"
        )
          await setRefinement("in_review", item!.refinementState, true);
        break;
      }
      case "cancelReview": {
        requireCapability(capabilities, "requestReviews");
        const review = requireValue(
          before.find((e) => e.type === "review" && e.id === c.reviewId),
        );
        if (review.type !== "review")
          throw new DomainError(
            "conflict",
            reviewMachine.steps.cancel.refused as string,
          );
        requireStep(reviewMachine, review.status as ReviewStatus, "cancel");
        await tx
          .update(s.review)
          .set({ status: "cancelled" })
          .where(
            and(
              eq(s.review.organizationId, organizationId),
              eq(s.review.id, c.reviewId),
            ),
          );
        log("review_cancelled", {
          reviewId: c.reviewId,
          responsibility: review.responsibility,
        });
        break;
      }
      case "decideReview": {
        const review = requireValue(
          before.find((e) => e.type === "review" && e.id === c.reviewId),
        );
        if (review.type !== "review" || review.revisionId !== latest?.id)
          throw new DomainError(
            "conflict",
            "Request a review of the current revision.",
            latest?.id,
          );
        const decision =
          c.decision === "approve"
            ? "approve"
            : c.decision === "revoke"
              ? "revoke"
              : "requestChanges";
        requireStep(reviewMachine, review.status as ReviewStatus, decision);
        const canReviewSpecification = before.some(
          (e) =>
            e.type === "assignment" &&
            e.reviewId === c.reviewId &&
            !e.withdrawnAt &&
            (e.userId === userId ||
              roster.disciplines.some(
                (d) =>
                  d.id === e.disciplineId &&
                  !d.archivedAt &&
                  d.userIds.includes(userId),
              )),
        );
        if (!canReviewSpecification)
          throw new DomainError(
            "forbidden",
            "Only an assigned reviewer can decide this review.",
          );
        await tx
          .update(s.approval)
          .set({
            status: "revoked",
            endedAt: now,
            endedById: userId,
            endReason: "Reviewer decision changed",
          })
          .where(
            and(
              eq(s.approval.organizationId, organizationId),
              eq(s.approval.reviewId, c.reviewId),
              eq(s.approval.reviewerId, userId),
              eq(s.approval.status, "granted"),
            ),
          );
        if (c.decision === "approve")
          await tx.insert(s.approval).values({
            ...context,
            reviewId: c.reviewId,
            reviewerId: userId,
          });
        await tx
          .update(s.review)
          .set({
            status: reviewMachine.targets(decision)[0]!,
            completedAt: c.decision === "approve" ? now : null,
          })
          .where(
            and(
              eq(s.review.organizationId, organizationId),
              eq(s.review.id, c.reviewId),
            ),
          );
        log(
          c.decision === "approve"
            ? "approved"
            : c.decision === "revoke"
              ? "approval_revoked"
              : "changes_requested",
          {
            reviewId: c.reviewId,
            responsibility: review.responsibility,
            revision: latest.number,
          },
        );
        break;
      }
      case "signOffReadinessCheck": {
        const evaluated = before.find(
          (e): e is EntityOf<"readiness"> =>
            e.type === "readiness" && e.workItemId === workItemId,
        );
        const check = evaluated?.checks.find((k) => k.key === c.checkId);
        if (!check?.signOff)
          throw new DomainError(
            "validation",
            "This item has no such sign-off. Its readiness checks may have changed; reload it and try again.",
          );
        const eligible = check.signOff.disciplineIds;
        require(roster.disciplines.some(
          (d) =>
            d.projectId === projectId &&
            !d.archivedAt &&
            d.userIds.includes(userId) &&
            (eligible.length === 0 || eligible.includes(d.id)),
        ), eligible.length
          ? `Only members of ${eligible
              .map(
                (id) =>
                  roster.disciplines.find((d) => d.id === id)?.name ??
                  "a former discipline",
              )
              .join(" or ")} can sign off “${check.label}”.`
          : `Only people holding a discipline in this project can sign off “${check.label}”.`);
        const [existing] = await tx
          .select()
          .from(s.readinessSignOff)
          .where(
            and(
              eq(s.readinessSignOff.organizationId, organizationId),
              eq(s.readinessSignOff.workItemId, workItemId!),
              eq(s.readinessSignOff.revisionId, latest!.id),
              eq(s.readinessSignOff.checkId, c.checkId),
              isNull(s.readinessSignOff.withdrawnAt),
            ),
          );
        // On a Lictory Intelligence check this is a person overriding the
        // automated result for this revision, recorded as their decision.
        const detail = {
          checkId: c.checkId,
          label: check.label,
          revision: latest!.number,
          ...(check.intelligence ? { override: true } : {}),
        };
        if (c.signedOff) {
          if (existing)
            throw new DomainError(
              "conflict",
              `“${check.label}” is already signed off for revision ${latest!.number}.`,
            );
          await tx.insert(s.readinessSignOff).values({
            organizationId,
            workItemId: workItemId!,
            revisionId: latest!.id,
            checkId: c.checkId,
            userId,
          });
          log("readiness_signed_off", detail);
        } else {
          if (!existing)
            throw new DomainError(
              "conflict",
              `“${check.label}” has no sign-off to withdraw for revision ${latest!.number}.`,
            );
          await tx
            .update(s.readinessSignOff)
            .set({ withdrawnAt: now, withdrawnById: userId })
            .where(
              and(
                eq(s.readinessSignOff.organizationId, organizationId),
                eq(s.readinessSignOff.id, existing.id),
              ),
            );
          log("readiness_sign_off_withdrawn", {
            ...detail,
            signedOffBy: existing.userId,
          });
        }
        break;
      }
    }
    // A claim follows its item: closing, archiving or moving it back out
    // of progress ends the claim (docs/internals/claims.md).
    if (workItemId && c.type !== "createWorkItem")
      for (const entry of await followItemClaim(tx, {
        organizationId,
        workItemId,
        userId,
        now,
        automation: actor.automation ?? null,
      }))
        log(entry.action, entry.detail);
    if (item && (branchCommands.has(c.type) || aiCommands.has(c.type)))
      await scheduleActionRuns(tx, {
        organizationId,
        workItemId: item.id,
        userId,
        before,
        policy: project().aiActionPolicy,
        ai: roster.ai,
      });
    if (workItemId && c.type !== "createWorkItem")
      await tx
        .update(s.workItem)
        .set({ updatedAt: now })
        .where(
          and(
            eq(s.workItem.organizationId, organizationId),
            eq(s.workItem.id, workItemId),
          ),
        );
    let afterScope = beforeScope;
    const readAfter = async () => {
      await reads.compare(tx);
      afterScope = await readScope(
        tx,
        scope,
        workItemId ? [workItemId] : [],
        selection,
        reads,
      );
      return afterScope.entities;
    };
    let after = await readAfter();
    // Notify once when a previously approved PR result becomes stale.
    const oldBranches = before.filter(
        (e): e is EntityOf<"specBranch"> => e.type === "specBranch",
      ),
      newBranches = after.filter(
        (e): e is EntityOf<"specBranch"> => e.type === "specBranch",
      );
    const oldCommits = before.filter(
        (e): e is EntityOf<"specCommit"> => e.type === "specCommit",
      ),
      newCommits = after.filter(
        (e): e is EntityOf<"specCommit"> => e.type === "specCommit",
      );
    for (const pr of after.filter(
      (e): e is EntityOf<"pullRequest"> =>
        e.type === "pullRequest" && e.status !== "merged",
    )) {
      const oldHash = pullRequestResultHash(pr, oldBranches, oldCommits),
        newHash = pullRequestResultHash(pr, newBranches, newCommits);
      if (oldHash && oldHash !== newHash) {
        const reviewerIds = before
          .filter(
            (e): e is EntityOf<"prReview"> =>
              e.type === "prReview" &&
              e.pullRequestId === pr.id &&
              e.decision === "approved" &&
              e.resultHash === oldHash,
          )
          .flatMap((r) => (r.reviewerId ? [r.reviewerId] : []));
        if (reviewerIds.length)
          log("pull_request_approval_invalidated", {
            pullRequestId: pr.id,
            title: pr.title,
            reviewerIds,
          });
      }
    }
    // Lictory Actions: tell the people driving a pull request when the last
    // merge requirement is met. Only a notification; merging stays theirs.
    const openPullRequests =
      after.some((e) => e.type === "pullRequest" && e.status !== "merged") &&
      project().mergeReadyNotice;
    for (const pr of !openPullRequests
      ? []
      : becameMergeable(before, after, {
          disciplines: roster.disciplines.filter(
            (d) => d.projectId === projectId,
          ),
          memberIds: roster.members.map((m) => m.id),
          actionRequired:
            roster.ai.enabled &&
            roster.ai.available &&
            project().aiActionPolicy === "required",
          hash: resultHash,
        }))
      log("pull_request_ready_to_merge", {
        pullRequestId: pr.id,
        title: pr.title,
        automatic: true,
      });
    // Readiness drives `ready` automatically in both directions while the
    // item is still owned by refinement. Later statuses are never touched.
    let readinessState = after.find((e) => e.type === "readiness");
    const itemState = after.find(
      (e) => e.type === "workItem" && e.id === workItemId,
    );
    // An item keeps the readiness checks it met only while it stays
    // ready or done; otherwise it follows the project's latest checks.
    if (
      readinessState?.type === "readiness" &&
      readinessState.pinned &&
      itemState?.type === "workItem" &&
      !itemState.archivedAt
    ) {
      const category = projectStatuses().find(
        (x) => x.id === itemState.statusId,
      )?.category;
      const passing =
        readinessState.checks.length > 0 &&
        readinessState.checks.every((check) => check.passed);
      if (!passing && !(category && closedCategories.includes(category))) {
        await tx
          .update(s.workItem)
          .set({ readinessRevisionId: null })
          .where(
            and(
              eq(s.workItem.organizationId, organizationId),
              eq(s.workItem.id, workItemId!),
            ),
          );
        after = await readAfter();
        const followed = after.find((e) => e.type === "readiness");
        log("readiness_checks_followed", {
          from: readinessState.policyRevisionNumber,
          to:
            followed?.type === "readiness"
              ? followed.policyRevisionNumber
              : null,
        });
        readinessState = followed;
      }
    }
    if (
      readinessState?.type === "readiness" &&
      itemState?.type === "workItem" &&
      !itemState.archivedAt
    ) {
      const state = itemState.refinementState;
      const ready =
        readinessState.checks.length > 0 &&
        readinessState.checks.every((check) => check.passed);
      const next: RefinementState | undefined =
        state && ready && preReadyStates.includes(state)
          ? "ready"
          : !ready && state === "ready"
            ? "in_review"
            : undefined;
      if (
        next &&
        c.type === "updateWorkItem" &&
        c.refinementState !== undefined &&
        c.refinementState !== next
      ) {
        // The evidence decides the state: an item whose checks pass is
        // ready, and nobody moves a ready item by hand.
        if (next === "ready") requireStep(refinementMachine, "ready", "move");
        throw new DomainError(
          "conflict",
          "This item does not meet its readiness checks, so it cannot stay ready.",
        );
      }
      if (next) {
        await setRefinement(next, state, true);
        after = await readAfter();
      }
    }
    // Live drafts follow their line's head: a head moved from outside the
    // draft starts a new epoch, protection or deletion closes it
    // (docs/internals/specification-drafts.md).
    if (
      workItemId &&
      c.type !== "createWorkItem" &&
      (await followSpecificationDrafts(tx, organizationId, workItemId))
    )
      after = await readAfter();
    // A removed collaborator's open branch draft closes (after commit).
    if (c.type === "setBranchCollaborator" && !c.assigned)
      await signalSpaceAccess(tx, organizationId, [c.userId]);
    if (workItemId && activities.length) {
      // Activity is the only thing this insert changes in the item scope,
      // so append it instead of projecting the scope again.
      const inserted = await tx
        .insert(s.activity)
        .values(
          activities.map((a, index) => ({
            id: crypto.randomUUID(),
            organizationId,
            projectId,
            workItemId: workItemId,
            actorId: userId,
            action: a.action,
            detail: a.detail ?? null,
            createdAt: new Date(now.getTime() + index),
          })),
        )
        .returning();
      after = [...after, ...inserted.map((row) => serialize("activity", row))];
    }
    // Replies log no activity but still notify participants and mentions.
    if (
      workItemId &&
      projectRow &&
      (activities.length || c.type === "replyToThread")
    )
      await notifyItemActivity(tx, {
        organizationId,
        projectId,
        projectKey: projectRow.key,
        workItemId,
        actorId: userId,
        command: c,
        activities,
        after,
        roster,
      });
    // A child's change can alter its Epic's readiness (stories_ready), which
    // lives in the Epic's own scope. Emit that projection explicitly.
    const parentIds = new Set(
      [
        item?.parentId,
        c.type === "createWorkItem" ? c.parentId : undefined,
        c.type === "updateWorkItem" ? c.parentId : undefined,
      ].filter((v): v is string => typeof v === "string"),
    );
    const parentReadiness: { workItemId: string; entity: Entity }[] = [];
    if (selection) {
      // The readiness of every other selected item: a parent's always (as
      // the whole-project path does), another's when the command changed it.
      for (const id of selection.itemIds) {
        const entity = afterScope.readiness.get(id);
        if (
          entity &&
          id !== workItemId &&
          (parentIds.has(id) ||
            JSON.stringify(entity) !==
              JSON.stringify(beforeScope.readiness.get(id)))
        )
          parentReadiness.push({ workItemId: id, entity });
      }
    } else if (parentIds.size) {
      const rows = await tx
        .select()
        .from(s.workItem)
        .where(
          and(
            eq(s.workItem.organizationId, organizationId),
            eq(s.workItem.projectId, projectId),
          ),
        );
      const ctx = await loadItemContext(tx, organizationId, rows);
      for (const parentId of parentIds) {
        const parent = rows.find((r) => r.id === parentId);
        if (parent)
          parentReadiness.push({
            workItemId: parentId,
            entity: readinessEntity(parent, rows, ctx),
          });
      }
    }
    // Rows of other items' scopes: parent readiness and Lictory Intelligence
    // runs owned by other items that this command changed.
    await writeEntities(tx, organizationId, [
      ...parentReadiness.map(({ workItemId: parentId, entity }) => ({
        entity,
        scope: { projectId, workItemId: parentId },
      })),
      ...(await runsById(tx, organizationId, [...touchedRuns])).map((run) => ({
        entity: aiRunEntity(run),
        scope: { projectId, workItemId: run.workItemId },
      })),
    ]);
    snapshots = { before, after, directory: roster };
    await writeProjections(tx, organizationId, before, after, {
      projectId,
      workItemId,
    });
    // None of these commands writes a directory input.
    if (selection) unchangedDirectory = knownDirectory(roster, organizationId);
    return receipt(
      tx,
      organizationId,
      mutation.id,
      userId,
      fingerprint,
      await commandSummary(tx, organizationId, c),
    );
  })();
  // Directory inputs (projects, members, disciplines, workflow, iterations,
  // types, AI policy, readiness revisions) change with many commands; the
  // projection is rewritten only when it differs. The organization lock is
  // already held.
  if (!replayed)
    await writeDirectoryProjection(tx, organizationId, unchangedDirectory);
  if (!replayed) await mutationAudit?.(tx, organizationId);
  effects.applied?.({ userId, mutation, replayed, ...snapshots });
  return result;
}

// The order a snapshot emits entities in: by type, then as each type is read.
const snapshotTypeOrder = new Map(
  (
    [
      "project",
      "label",
      "milestone",
      "workItem",
      "relation",
      "externalLink",
      "claim",
      "autonomyPolicy",
      "definitionOfDone",
      "revision",
      "specBranch",
      "specCommit",
      "pullRequest",
      "prReview",
      "review",
      "thread",
      "approval",
      "suggestionReviewer",
      "suggestionDecision",
      "assignment",
      "message",
      "activity",
      "decision",
      "suggestion",
      "readiness",
      "doneEvaluation",
      "aiRun",
      "specDraft",
    ] satisfies Entity["type"][]
  ).map((type, index) => [type, index]),
);
function snapshotOrder(a: Entity, b: Entity) {
  const byType =
    (snapshotTypeOrder.get(a.type) ?? snapshotTypeOrder.size) -
    (snapshotTypeOrder.get(b.type) ?? snapshotTypeOrder.size);
  if (byType) return byType;
  // Revision history is read newest first, Lictory Intelligence runs too.
  if (a.type === "revision" && b.type === "revision")
    return b.number - a.number;
  const at = (e: Entity) =>
    "createdAt" in e && typeof e.createdAt === "string" ? e.createdAt : "";
  const byTime =
    a.type === "aiRun"
      ? at(b).localeCompare(at(a))
      : at(a).localeCompare(at(b));
  return byTime || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

// A scope's entities as the projections hold them: exactly what a snapshot
// of the scope computes from the domain tables (every writer keeps them
// equal to a rebuild, docs/internals/synchronization.md), read from one
// indexed table instead of recomputed. A project's rows have no work item;
// an item's history is stored under the item.
async function projectedScope(tx: Tx, scope: Scope): Promise<Entity[]> {
  const rows = await tx
    .select({ data: s.syncEntity.data })
    .from(s.syncEntity)
    .where(
      and(
        eq(s.syncEntity.organizationId, scope.organizationId),
        or(
          and(
            isNull(s.syncEntity.workItemId),
            scope.projectId
              ? eq(s.syncEntity.projectId, scope.projectId)
              : undefined,
            ne(s.syncEntity.type, "directory"),
            ne(s.syncEntity.type, "organizationProfile"),
          ),
          scope.workItemId
            ? eq(s.syncEntity.workItemId, scope.workItemId)
            : undefined,
        ),
      ),
    );
  return rows.map((row) => row.data as unknown as Entity).sort(snapshotOrder);
}

// The summaries of some items of a project, with the project, computed as a
// snapshot of the whole project computes them (from each item's own rows and
// its children's), for a reader that judges a few items rather than the
// project (claiming one item).
export async function itemSummaries(
  tx: Tx,
  organizationId: string,
  projectId: string,
  roster: DirectoryProjection,
  itemIds: string[],
): Promise<Entity[]> {
  const project = requireValue(
    (
      await tx
        .select()
        .from(s.project)
        .where(
          and(
            eq(s.project.organizationId, organizationId),
            eq(s.project.id, projectId),
          ),
        )
    )[0],
    "This project is unavailable.",
  );
  return (
    await readScope(tx, { organizationId, projectId }, [], {
      itemIds,
      labels: false,
      milestones: false,
      relations: undefined,
      claims: false,
      project,
      configuration: directoryItemConfiguration(roster),
    })
  ).entities;
}

// Writes what differs between a scope's stored projections and a snapshot
// of it now, for a writer that did not read the scope before it changed it.
// Stored rows come back from jsonb with their keys reordered, so they are
// compared canonically.
async function reconcileProjections(tx: Tx, scope: Scope) {
  const [stored, after] = await Promise.all([
    projectedScope(tx, scope),
    snapshot(tx, scope),
  ]);
  const current = new Map(after.map((e) => [entityKey(e), e]));
  const before = stored.map((e) => {
    const now = current.get(entityKey(e));
    return now && canonicalJson(now) === canonicalJson(e) ? now : e;
  });
  await writeProjections(tx, scope.organizationId, before, after);
}

// An item's scope read before a writer outside the command boundary changes
// it, and read again afterwards reusing every read of a table the writer did
// not write (`scope-reads.ts`). Like an item command, it is compared over the
// item and its parent (`ScopeSelection`): a writer that changes only the
// item's own rows moves only their entities; the readiness it computes
// (`readiness`) is theirs.
export async function scopeChanges(
  tx: Tx,
  scope: Scope & { projectId: string; workItemId: string },
) {
  const { organizationId, projectId, workItemId } = scope;
  const reads = new ScopeReads();
  const [project, item, configuration] = await Promise.all([
    tx
      .select()
      .from(s.project)
      .where(
        and(
          eq(s.project.organizationId, organizationId),
          eq(s.project.id, projectId),
        ),
      )
      .then((rows) => requireValue(rows[0], "This project is unavailable.")),
    tx
      .select({ parentId: s.workItem.parentId })
      .from(s.workItem)
      .where(
        and(
          eq(s.workItem.organizationId, organizationId),
          eq(s.workItem.id, workItemId),
        ),
      )
      .then((rows) => requireValue(rows[0])),
    itemConfiguration(tx, organizationId),
  ]);
  const selection: ScopeSelection = {
    itemIds: item.parentId ? [workItemId, item.parentId] : [workItemId],
    labels: false,
    milestones: false,
    relations: undefined,
    claims: true,
    project,
    configuration,
  };
  const read = () => readScope(tx, scope, [workItemId], selection, reads);
  const before = await read();
  await reads.begin(tx);
  return {
    before: before.entities,
    readiness: before.readiness,
    after: async () => {
      await reads.compare(tx);
      return (await read()).entities;
    },
  };
}

// A scope's current entities and the reader's directory, in one read-only
// snapshot. Agents (MCP, embedded) read through this. The entities are the
// synchronized projections, as browsers read them; membership, access and
// the directory are checked and read from the domain tables.
export async function readWorkspace(
  db: Database,
  userId: string,
  scope: Scope,
) {
  return db.transaction(
    async (tx) => {
      const [, roster, scopedItem] = await Promise.all([
        authorize(tx, userId, scope.organizationId),
        directory(tx, userId, scope.organizationId),
        scope.workItemId
          ? tx
              .select({ id: s.workItem.id })
              .from(s.workItem)
              .where(
                and(
                  eq(s.workItem.organizationId, scope.organizationId),
                  scope.projectId
                    ? eq(s.workItem.projectId, scope.projectId)
                    : undefined,
                  eq(s.workItem.id, scope.workItemId),
                ),
              )
          : Promise.resolve([]),
      ]);
      if (scope.projectId !== undefined)
        requireValue(roster.projects.find((p) => p.id === scope.projectId));
      if (scope.workItemId) requireValue(scopedItem[0]);
      return { entities: await projectedScope(tx, scope), directory: roster };
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}

// One mutation in its own transaction, then host effects after commit. Used by
// capabilities (web, MCP, embedded agent) and tests.
export async function executeMutation(
  db: Database,
  actor: Actor,
  mutation: Mutation,
  options: { onCommitted?: (outcome: MutationOutcome) => void } = {},
) {
  let outcome: MutationOutcome | undefined;
  const result = await db.transaction((tx) =>
    applyMutation(tx, actor, mutation, {
      applied: (o) => {
        outcome = o;
      },
    }),
  );
  if (outcome && !outcome.replayed)
    try {
      options.onCommitted?.(outcome);
    } catch {
      // Observability cannot turn a committed mutation into an apparent failure.
    }
  return result;
}

// Project configuration commands that change who edits the project's and
// its teams' spaces (docs/internals/spaces.md#access). Archiving a project
// or team changes nothing: its spaces keep their access, and memberships of
// an archived project cannot change until it is restored.
const spaceAccessCommands = new Set<string>([
  "setProjectMember",
  "setDisciplineMember",
  "setTeamMembership",
]);
// Organization-level page segments (`/{org}/{segment}`) a project key would
// otherwise share with its address.
const reservedKeys = new Set([
  "INBOX",
  "SETTINGS",
  "ACCOUNT",
  "ITEMS",
  "TEAMS",
  "PROJECTS",
  "INTELLIGENCE",
  "NOTIFICATIONS",
  "SEARCH",
  "SPACES",
  // Lictory Channels lives at /{org}/channels.
  "CHANNELS",
  "FACTORY",
  "CODE",
]);
// Commands that operate on a specification and its review. Types without a
// specification still keep a revisioned description, but are not reviewed.
const specCommands = new Set<string>([
  "createSuggestion",
  "updateSuggestion",
  "setSuggestionState",
  "setSuggestionReviewer",
  "decideSuggestion",
  "mergeSuggestion",
  "requestReview",
  "cancelReview",
  "decideReview",
  "signOffReadinessCheck",
  "openSpecificationDraft",
  "commitSpecificationDraft",
]);

// Scheduled job (the worker): starts and completes automatic cycles.
// Idempotent; each organization commits separately under its lock and writes
// its projections like a command, without a mutation receipt.
export async function advanceSchedules(db: Database, now = new Date()) {
  const projects = await automaticProjects(db);
  const byOrganization = new Map<string, string[]>();
  for (const p of projects)
    byOrganization.set(p.organizationId, [
      ...(byOrganization.get(p.organizationId) ?? []),
      p.projectId,
    ]);
  let changedOrganizations = 0;
  // One organization's failure never holds up the others; it is retried on
  // the next run and reported in the result.
  const failedOrganizations: string[] = [];
  for (const [organizationId, projectIds] of byOrganization)
    try {
      await db.transaction(async (tx) => {
        await lock(tx, organizationId);
        let changed = false;
        for (const projectId of projectIds)
          changed =
            (await advanceProjectSchedule(
              tx,
              organizationId,
              projectId,
              now,
            )) || changed;
        if (!changed) return;
        changedOrganizations++;
        // Nearly every run changes nothing, so nothing is read before:
        // what the projections hold stands in for the state before.
        await reconcileProjections(tx, { organizationId });
        // Iterations live in the directory.
        await refreshDirectoryProjection(tx, organizationId);
      });
    } catch (error) {
      failedOrganizations.push(organizationId);
      console.error(
        JSON.stringify({
          event: "schedules.organization_failed",
          organizationId,
          error: error instanceof Error ? error.name : "Error",
        }),
      );
    }
  return {
    projects: projects.length,
    changedOrganizations,
    failedOrganizations: failedOrganizations.length,
  };
}

// Every published revision of a project's readiness checks, newest first,
// ending with Lictory's defaults when nothing was recorded yet.
export async function readinessHistory(
  db: Database,
  userId: string,
  organizationId: string,
  projectId: string,
) {
  return db.transaction(async (tx) => {
    await authorize(tx, userId, organizationId);
    requireValue(
      (
        await tx
          .select({ id: s.project.id })
          .from(s.project)
          .where(
            and(
              eq(s.project.organizationId, organizationId),
              eq(s.project.id, projectId),
            ),
          )
      )[0],
      "This project is unavailable.",
    );
    const rows = await tx
      .select()
      .from(s.readinessRevision)
      .where(
        and(
          eq(s.readinessRevision.organizationId, organizationId),
          eq(s.readinessRevision.projectId, projectId),
        ),
      )
      .orderBy(desc(s.readinessRevision.number));
    return {
      revisions: rows.length
        ? rows.map((row) => readinessRevisionSummary(projectId, row))
        : [readinessRevisionSummary(projectId, undefined)],
    };
  });
}

// What publishing `input` would do to the project's items, without writing.
// Items that are ready or done keep their version; the others are evaluated
// under the draft and compared with the checks they follow today.
export async function readinessPreview(
  db: Database,
  userId: string,
  organizationId: string,
  projectId: string,
  input: ReadinessRules,
): Promise<ReadinessImpact> {
  return db.transaction(
    async (tx) => {
      const roster = await directory(tx, userId, organizationId);
      const project = requireValue(
        roster.projects.find((p) => p.id === projectId),
        "This project is unavailable.",
      );
      const draft = normalizeReadinessRules(roster, projectId, input);
      const rows = await tx
        .select()
        .from(s.workItem)
        .where(
          and(
            eq(s.workItem.organizationId, organizationId),
            eq(s.workItem.projectId, projectId),
          ),
        );
      const ctx = await loadItemContext(tx, organizationId, rows);
      const current = ctx.latestReadiness.get(projectId)?.rules ?? {};
      const impact: ReadinessImpact = {
        kept: 0,
        becomeReady: [],
        needMoreWork: [],
        reasons: [],
        unaffected: 0,
      };
      const reasons = new Map<string, number>();
      for (const row of rows) {
        if (row.archivedAt || !row.refinementState || !isSpecBacked(row, ctx))
          continue;
        const category = ctx.categories.get(row.statusId);
        if (
          row.refinementState === "ready" ||
          row.readinessRevisionId ||
          (category && closedCategories.includes(category))
        ) {
          impact.kept++;
          continue;
        }
        const today = checksFor(current, row.typeId);
        const next = checksFor(draft, row.typeId);
        const changed = new Set(
          next
            .filter(
              (c) =>
                !today.some(
                  (old) => old.id === c.id && sameReadinessChecks([old], [c]),
                ),
            )
            .map((c) => c.id),
        );
        const failingToday = new Set(
          readiness(row, rows, ctx, today)
            .filter((c) => !c.passed)
            .map((c) => c.key),
        );
        const after = readiness(row, rows, ctx, next);
        const summary = {
          id: row.id,
          key: `${project.key}-${row.number}`,
          title: row.title,
        };
        if (after.length > 0 && after.every((c) => c.passed)) {
          impact.becomeReady.push(summary);
          continue;
        }
        const newlyFailing = after.filter(
          (c) => !c.passed && (changed.has(c.key) || !failingToday.has(c.key)),
        );
        if (!newlyFailing.length) {
          impact.unaffected++;
          continue;
        }
        impact.needMoreWork.push(summary);
        for (const c of newlyFailing)
          reasons.set(c.label, (reasons.get(c.label) ?? 0) + 1);
      }
      impact.reasons = [...reasons]
        .map(([label, count]) => ({ label, count }))
        .sort((a, b) => b.count - a.count);
      return impact;
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}

export async function iterationReport(
  db: Database,
  userId: string,
  organizationId: string,
  iterationId: string,
) {
  return db.transaction(async (tx) => {
    await authorize(tx, userId, organizationId);
    const it = requireValue(
      (
        await tx
          .select()
          .from(s.iteration)
          .where(
            and(
              eq(s.iteration.organizationId, organizationId),
              eq(s.iteration.id, iterationId),
            ),
          )
      )[0],
      "The iteration is unavailable.",
    );
    const { series, totals } = await iterationReportRows(
      tx,
      organizationId,
      it,
    );
    const history = await tx
      .select()
      .from(s.iteration)
      .where(
        and(
          eq(s.iteration.organizationId, organizationId),
          eq(s.iteration.projectId, it.projectId),
          eq(s.iteration.state, "completed"),
        ),
      )
      .orderBy(desc(s.iteration.number))
      .limit(8);
    const tallyOf = (v: unknown) =>
      (v as { points?: number } | undefined)?.points ?? 0;
    return {
      iterationId,
      series,
      // A completed iteration reports what was frozen at completion.
      totals: (it.summary
        ? {
            atStart: it.summary.atStart,
            final: it.summary.final,
            completed: it.summary.completed,
            addedAfterStart: it.summary.addedAfterStart,
            removedAfterStart: it.summary.removedAfterStart,
          }
        : totals) as IterationReport["totals"],
      summary: (it.summary ?? null) as IterationReport["summary"],
      velocity: history.reverse().map((h) => ({
        iterationId: h.id,
        number: h.number,
        name: h.name,
        committed: tallyOf(h.summary?.atStart),
        completed: tallyOf(h.summary?.completed),
      })),
    } satisfies IterationReport;
  });
}

// The idempotency receipt commits together with the domain writes.
async function receipt(
  tx: Tx,
  organizationId: string,
  mutationId: string,
  userId: string,
  fingerprint: string,
  summary?: Record<string, unknown>,
): Promise<MutationResult> {
  await tx.insert(s.syncMutation).values({
    organizationId,
    id: mutationId,
    userId,
    fingerprint,
    summary,
  });
  return { protocol: PROTOCOL, mutationId, replayed: false, summary };
}
