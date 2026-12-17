import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import * as s from "@lictory/core/db/schema";
import { deliveryIndex } from "@lictory/core/lib/work-items";
import { lifecycleStage } from "@lictory/core/lib/lifecycle";
import {
  computeInsights,
  insightTopics,
} from "@lictory/core/intelligence/insights";
import {
  directory,
  readWorkspace,
  iterationReport,
} from "@lictory/core/domain/service";
import {
  applicationRoleOf,
  capabilitiesOf,
  refinementStates,
  type Entity,
  type EntityOf,
} from "@lictory/core/contracts/protocol";
import {
  CapabilityError,
  defineCapability,
  everywhere,
  id,
  organizationId,
  type CapabilityContext,
} from "@lictory/core/capabilities/core";

// The workspace reads as they were before they were served from the stored
// projections (2026-12-16): each rebuilt the directory and read the whole
// project. Kept as the reference `workspace-reads.test.ts` holds the
// projection reads equal to, answer for answer.

const getWorkspace = defineCapability({
  name: "getWorkspace",
  title: "Get workspace configuration",
  description:
    "The organization's projects (with their delivery settings, workflow statuses, enabled types, members, disciplines, teams and iterations), work item types and the AI model Lictory Intelligence uses, plus your application role and your capabilities in each project. Pass `projectId` to limit projects, statuses, teams, iterations and disciplines to that project. Organization roles are admin or member. Use it to resolve ids for other tools.",
  kind: "query",
  surfaces: everywhere,
  input: z.object({
    organizationId,
    projectId: id
      .optional()
      .describe(
        "When set, the workspace is limited to this project. A missing project is not found.",
      ),
  }),
  async run(ctx, { organizationId, projectId }) {
    const roster = await directory(
      ctx.db,
      ctx.principal.userId,
      organizationId,
    );
    if (projectId && !roster.projects.some((p) => p.id === projectId))
      throw new CapabilityError("not_found", "This project is unavailable.");
    const scoped = projectId
      ? {
          ...roster,
          projects: roster.projects.filter((p) => p.id === projectId),
          projectMembers: roster.projectMembers.filter(
            (m) => m.projectId === projectId,
          ),
          disciplines: roster.disciplines.filter(
            (d) => d.projectId === projectId,
          ),
          teams: roster.teams.filter((t) => t.projectId === projectId),
          projectTypes: roster.projectTypes.filter(
            (t) => t.projectId === projectId,
          ),
          statuses: roster.statuses.filter((s) => s.projectId === projectId),
          iterations: roster.iterations.filter(
            (i) => i.projectId === projectId,
          ),
          readiness: roster.readiness.filter((r) => r.projectId === projectId),
        }
      : roster;
    const me = scoped.members.find((m) => m.id === ctx.principal.userId);
    return {
      ...scoped,
      organizations: roster.organizations
        .filter((o) => o.id === organizationId)
        .map((o) => ({ ...o, role: applicationRoleOf(o.role) })),
      me: {
        userId: ctx.principal.userId,
        applicationRole: me?.role ?? "member",
        projects: scoped.projects.map((p) => ({
          projectId: p.id,
          role:
            scoped.projectMembers.find(
              (m) => m.projectId === p.id && m.userId === ctx.principal.userId,
            )?.role ?? null,
          capabilities: capabilitiesOf(
            scoped.disciplines,
            ctx.principal.userId,
            p.id,
          ),
        })),
      },
    };
  },
});

type WorkItem = EntityOf<"workItem">;
async function bootstrap(
  ctx: CapabilityContext,
  scope: { organizationId: string; projectId?: string; workItemId?: string },
) {
  return readWorkspace(ctx.db, ctx.principal.userId, scope);
}
function keyOf(item: WorkItem, projects: { id: string; key: string }[]) {
  const project = projects.find((p) => p.id === item.projectId);
  return project ? `${project.key}-${item.number}` : String(item.number);
}

const listWorkItems = defineCapability({
  name: "listWorkItems",
  title: "List work items",
  description:
    "List work item summaries with review, readiness, child counts and lifecycle stage. Filter by project, team, type, local status/assignee, refinement state, lifecycle stage or title/key. lifecycle=ready means ready for delivery (checks pass) and excludes accepted, active and completed work.",
  kind: "query",
  surfaces: everywhere,
  input: z.object({
    organizationId,
    projectId: id.optional(),
    teamId: id.optional(),
    typeId: id.optional(),
    statusId: id.optional(),
    assigneeId: id
      .nullable()
      .optional()
      .describe("A member id, or null for unassigned items."),
    parentId: id.optional().describe("Only direct children of this work item."),
    iterationId: id.optional(),
    refinementState: z
      .enum(refinementStates)
      .optional()
      .describe("Only items in this refinement state."),
    lifecycle: z
      .enum([
        "proposal",
        "refinement",
        "review",
        "ready",
        "committed",
        "underway",
        "completed",
        "canceled",
      ])
      .optional()
      .describe(
        "Only items at this lifecycle stage; ready means checks pass and delivery has not started.",
      ),
    query: z.string().max(120).optional(),
    includeArchived: z.boolean().default(false),
    offset: z.number().int().min(0).default(0),
    limit: z.number().int().min(1).max(200).default(50),
  }),
  async run(ctx, q) {
    const { entities, directory: roster } = await bootstrap(ctx, {
      organizationId: q.organizationId,
      projectId: q.projectId,
    });
    const text = q.query?.trim().toLowerCase();
    const delivery = deliveryIndex(roster);
    const stageOf = (item: WorkItem) => lifecycleStage(item, delivery);
    const items = entities
      .filter((e): e is WorkItem => e.type === "workItem")
      .filter(
        (i) =>
          (q.includeArchived || !i.archivedAt) &&
          (!q.teamId || i.teamId === q.teamId) &&
          (!q.typeId || i.typeId === q.typeId) &&
          (!q.statusId || i.statusId === q.statusId) &&
          (q.assigneeId === undefined || i.assigneeId === q.assigneeId) &&
          (!q.parentId || i.parentId === q.parentId) &&
          (!q.iterationId || i.iterationId === q.iterationId) &&
          (!q.refinementState || i.refinementState === q.refinementState) &&
          (!q.lifecycle || stageOf(i) === q.lifecycle) &&
          (!text ||
            i.title.toLowerCase().includes(text) ||
            keyOf(i, roster.projects).toLowerCase() === text),
      )
      .sort((a, b) => (a.rank < b.rank ? -1 : a.rank > b.rank ? 1 : 0));
    return {
      total: items.length,
      items: items.slice(q.offset, q.offset + q.limit).map((i) => ({
        key: keyOf(i, roster.projects),
        ...i,
        lifecycle: stageOf(i),
      })),
    };
  },
});

const getWorkItem = defineCapability({
  name: "getWorkItem",
  title: "Get work item",
  description:
    "A work item with its current specification (Markdown, once, under specification), readiness checks, reviews and approvals, discussions with messages, suggestions, branches, pull requests, relations, Lictory Intelligence runs and recent activity. The item names its type, status, assignee, team and iteration (`names`) beside their ids, so no getWorkspace lookup is needed to read it. Identify it by id or by key (e.g. PAY-142). Revision contents are included only with includeRevisionContent.",
  kind: "query",
  surfaces: everywhere,
  input: z
    .object({
      organizationId,
      workItemId: id.optional(),
      key: z
        .string()
        .regex(/^[A-Za-z][A-Za-z0-9]{1,9}-\d+$/)
        .optional()
        .describe(
          "The work item key, such as PAY-142; give workItemId or key.",
        ),
      includeRevisionContent: z
        .boolean()
        .default(false)
        .describe("true includes the content of earlier revisions."),
      activityLimit: z
        .number()
        .int()
        .min(0)
        .max(500)
        .default(50)
        .describe("How many recent activity entries to include."),
    })
    .refine((q) => Boolean(q.workItemId) !== Boolean(q.key), {
      message: "Give exactly one of workItemId or key.",
    }),
  async run(ctx, q) {
    // Membership first: lookups below are only meaningful inside it.
    const roster = await directory(
      ctx.db,
      ctx.principal.userId,
      q.organizationId,
    );
    let row: { id: string; projectId: string } | undefined;
    if (q.key) {
      const [projectKey, number] = q.key.toUpperCase().split("-");
      const [found] = await ctx.db
        .select({
          id: s.workItem.id,
          projectId: s.project.id,
        })
        .from(s.project)
        .leftJoin(
          s.workItem,
          and(
            eq(s.workItem.projectId, s.project.id),
            eq(s.workItem.organizationId, s.project.organizationId),
            eq(s.workItem.number, Number(number)),
          ),
        )
        .where(
          and(
            eq(s.project.organizationId, q.organizationId),
            sql`upper(${s.project.key}) = ${projectKey}`,
          ),
        );
      if (!found)
        throw new CapabilityError("not_found", `${q.key} does not exist.`);
      if (!found.id)
        throw new CapabilityError(
          "not_found",
          "This work item is unavailable.",
        );
      row = { id: found.id, projectId: found.projectId };
    } else {
      const [found] = await ctx.db
        .select({ id: s.workItem.id, projectId: s.workItem.projectId })
        .from(s.workItem)
        .where(
          and(
            eq(s.workItem.organizationId, q.organizationId),
            eq(s.workItem.id, q.workItemId!),
          ),
        );
      if (!found)
        throw new CapabilityError(
          "not_found",
          "This work item is unavailable.",
        );
      row = found;
    }
    const { entities } = await bootstrap(ctx, {
      organizationId: q.organizationId,
      projectId: row.projectId,
      workItemId: row.id,
    });
    const item = entities.find(
      (e): e is WorkItem => e.type === "workItem" && e.id === row.id,
    )!;
    const own = entities.filter(
      (e) =>
        e.type !== "project" &&
        e.type !== "workItem" &&
        e.type !== "label" &&
        e.type !== "milestone" &&
        e.type !== "relation",
    );
    const of = <T extends Entity["type"]>(type: T) =>
      (own as Entity[]).filter((e) => e.type === type) as EntityOf<T>[];
    const revisions = of("revision").sort((a, b) => b.number - a.number);
    const current = revisions.find((r) => r.id === item.revisionId);
    const messages = of("message");
    const person = (userId: string | null) =>
      userId
        ? (roster.members.find((m) => m.id === userId)?.name ??
          roster.formerMembers.find((m) => m.id === userId)?.name ??
          null)
        : null;
    const status = roster.statuses.find((st) => st.id === item.statusId);
    const iteration = item.iterationId
      ? roster.iterations.find((it) => it.id === item.iterationId)
      : undefined;
    return {
      item: {
        key: keyOf(item, roster.projects),
        ...item,
        // What the ids above name, so an agent reads the item without
        // looking each one up in getWorkspace.
        names: {
          type: roster.types.find((t) => t.id === item.typeId)?.name ?? null,
          status: status
            ? { name: status.name, category: status.category }
            : null,
          assignee: person(item.assigneeId),
          team: item.teamId
            ? (roster.teams.find((t) => t.id === item.teamId)?.name ?? null)
            : null,
          iteration: iteration
            ? (iteration.name ?? `Iteration ${iteration.number}`)
            : null,
          createdBy: person(item.createdById),
        },
      },
      specification: current
        ? {
            revisionId: current.id,
            number: current.number,
            title: current.title,
            content: current.content,
          }
        : null,
      // The current text is under specification; revisions list history
      // without repeating it unless includeRevisionContent asks for it.
      revisions: revisions.map((r) =>
        q.includeRevisionContent ? r : { ...r, content: undefined },
      ),
      readiness: of("readiness")[0]?.checks ?? [],
      reviews: of("review"),
      assignments: of("assignment"),
      approvals: of("approval"),
      decisions: of("decision"),
      threads: of("thread").map((t) => ({
        ...t,
        messages: messages.filter((m) => m.threadId === t.id),
      })),
      suggestions: of("suggestion"),
      suggestionReviewers: of("suggestionReviewer"),
      suggestionDecisions: of("suggestionDecision"),
      branches: of("specBranch"),
      commits: of("specCommit"),
      pullRequests: of("pullRequest"),
      pullRequestReviews: of("prReview"),
      aiRuns: of("aiRun").map(({ model: _model, ...run }) => run),
      relations: entities.filter(
        (e) =>
          e.type === "relation" && (e.fromId === item.id || e.toId === item.id),
      ),
      children: entities
        .filter(
          (e): e is WorkItem => e.type === "workItem" && e.parentId === item.id,
        )
        .map((c) => ({
          id: c.id,
          key: keyOf(c, roster.projects),
          title: c.title,
          statusId: c.statusId,
          status:
            roster.statuses.find((st) => st.id === c.statusId)?.name ?? null,
          refinementState: c.refinementState,
        })),
      activity: of("activity")
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
        .slice(q.activityLimit ? -q.activityLimit : Infinity)
        .reverse(),
    };
  },
});

const getInsights = defineCapability({
  name: "getInsights",
  title: "Get insights",
  description:
    "Figures computed from the workspace, for questions about how work is going. topic `refinement`: specification refinement states, review progress, readiness checks and specifications that need attention. topic `delivery`: work by status, the active iteration's burndown and velocity, blocked or stalled work. topic `people`: workload per person and pending review requests. Narrow with projectId and teamId. The chat shows the result as cards; comment on it instead of repeating the numbers.",
  kind: "query",
  surfaces: everywhere,
  input: z.object({
    organizationId,
    topic: z
      .enum(insightTopics)
      .describe(
        "refinement (specification states, reviews, readiness), delivery (status, burndown, velocity, blocked work) or people (workload, pending reviews).",
      ),
    projectId: id.optional(),
    teamId: id.optional(),
  }),
  async run(ctx, q) {
    const roster = await directory(
      ctx.db,
      ctx.principal.userId,
      q.organizationId,
    );
    const team = q.teamId
      ? roster.teams.find((t) => t.id === q.teamId)
      : undefined;
    if (q.teamId && !team)
      throw new CapabilityError("not_found", "The team is unavailable.");
    const projectId = q.projectId ?? team?.projectId;
    if (team && team.projectId !== projectId)
      throw new CapabilityError(
        "validation",
        "The team belongs to another project.",
      );
    const { entities, directory: scoped } = await bootstrap(ctx, {
      organizationId: q.organizationId,
      projectId,
    });
    const active =
      projectId && q.topic !== "refinement"
        ? scoped.iterations.find(
            (i) => i.projectId === projectId && i.state === "active",
          )
        : undefined;
    return computeInsights({
      topic: q.topic,
      entities,
      directory: scoped,
      projectId,
      teamId: q.teamId,
      now: new Date(),
      iteration: active
        ? {
            iteration: active,
            report: await iterationReport(
              ctx.db,
              ctx.principal.userId,
              q.organizationId,
              active.id,
            ),
          }
        : null,
    });
  },
});

const listLabels = defineCapability({
  name: "listLabels",
  title: "List labels",
  description:
    "Labels defined on a project. Archived labels are omitted unless includeArchived is true.",
  kind: "query",
  surfaces: everywhere,
  input: z.object({
    organizationId,
    projectId: id,
    includeArchived: z.boolean().default(false),
  }),
  async run(ctx, q) {
    const { entities } = await bootstrap(ctx, {
      organizationId: q.organizationId,
      projectId: q.projectId,
    });
    return {
      labels: entities.filter(
        (e): e is EntityOf<"label"> =>
          e.type === "label" && (q.includeArchived || !e.archivedAt),
      ),
    };
  },
});

const listMilestones = defineCapability({
  name: "listMilestones",
  title: "List milestones",
  description:
    "Milestones defined on a project. Archived milestones are omitted unless includeArchived is true.",
  kind: "query",
  surfaces: everywhere,
  input: z.object({
    organizationId,
    projectId: id,
    includeArchived: z.boolean().default(false),
  }),
  async run(ctx, q) {
    const { entities } = await bootstrap(ctx, {
      organizationId: q.organizationId,
      projectId: q.projectId,
    });
    return {
      milestones: entities.filter(
        (e): e is EntityOf<"milestone"> =>
          e.type === "milestone" && (q.includeArchived || !e.archivedAt),
      ),
    };
  },
});

// What the server knows is wrong with the organization's background work
// (stuck or failing jobs; for instance administrators the
// replication slot too), for the "Needs an administrator" card.

export const previousWorkspaceReads = {
  getWorkspace,
  listWorkItems,
  getWorkItem,
  getInsights,
  listLabels,
  listMilestones,
};
