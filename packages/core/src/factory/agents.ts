import { requirePart } from "@lictory/core/domain/parts";
import { lockAgentConnection } from "@lictory/core/gateway/connections";
import { fitProblem, type ConnectionRow } from "@lictory/core/gateway/choice";
import { wakeWaiting } from "@lictory/core/gateway/budgets";
import { toolOf } from "@lictory/core/factory/machines/base";
import { codingToolOptions } from "@lictory/machine-protocol/profiles";
import { createHash, randomBytes } from "node:crypto";
import { and, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import * as s from "@lictory/core/db/schema";
import type { Way } from "@lictory/machine-protocol/events";
import { followCodeEvidence } from "@lictory/core/code/follow";
import { writeAgentCode } from "@lictory/core/code/projections";
import { recordAuditEvent } from "@lictory/core/domain/audit";
import { DomainError } from "@lictory/core/domain/errors";
import {
  authorize,
  isAdmin,
  type Database,
  type Tx,
} from "@lictory/core/domain/service";
import {
  agentEntity,
  SESSION_LIMITS,
  type SteeringVersion,
} from "@lictory/core/factory/entities";
import { resolveCrew } from "@lictory/core/factory/machines/crew";
import {
  agentReadable,
  projectReadable,
  readableProjectIds,
  rowReadable,
} from "@lictory/core/domain/project-access";
import { harnessIds, type HarnessId } from "@lictory/core/factory/protocol";
import { inService } from "@lictory/core/factory/retired";
import {
  factoryWrite,
  homeScope,
  present,
  projectAgent,
  requireKnownCrew,
} from "@lictory/core/factory/store";
import { handleProblem, normalizeHandle } from "@lictory/core/lib/handles";
import { ensureHostedRunnerIn } from "@lictory/core/factory/runners";
import { tr } from "@lictory/core/i18n/text";

// Agents: named, non-human members of an organization with an accountable
// owner and a scope (docs/internals/factory.md#agents). Creating, changing
// and archiving agents are people's operations in the browser; agents read
// them like any other member.

type AgentRow = typeof s.agent.$inferSelect;

export const MAX_STEERING = 8000;

export type AgentInput = {
  mayStartTasks?: boolean;
  way?: Way;
  crew?: string[];
  name: string;
  handle: string;
  description?: string;
  role?: string;
  // The home: both null for the organization; a team implies its project
  // (given or not). Replaced together when either is given.
  homeProjectId?: string | null;
  homeTeamId?: string | null;
  avatar?: string | null;
  // `runner`: a harness on a machine; `hosted`: in Lictory itself (its
  // worker, with Lictory's capabilities as tools); `external`: an MCP client.
  kind: "runner" | "hosted" | "external";
  harness?: HarnessId | null;
  model?: string | null;
  modelConnectionId?: string | null;
  toolOptions?: AgentRow["toolOptions"];
  runtimeMode?: AgentRow["runtimeMode"];
  maxWorkMinutes?: number;
  // The first steering (version 1). Later changes go through
  // setAgentSteering, which versions them.
  instructions?: string;
  access: "read" | "write";
  projectIds?: string[] | null;
  shared?: boolean;
  defaultRunnerId?: string | null;
};

function requireAgent<T>(row: T | undefined): T {
  if (!row)
    throw new DomainError("not_found", tr("This agent does not exist."));
  return row;
}

function engineOf(
  kind: string,
  input: Partial<AgentInput>,
  current?: AgentRow,
) {
  const model = input.model === undefined ? current?.model : input.model;
  const none = {
    harness: null,
    model: kind === "runner" ? present(model) : null,
    defaultRunnerId: null,
    modelConnectionId: null,
    toolOptions: {},
    runtimeMode: "full-access" as const,
  };
  if (kind !== "runner") return none;
  return {
    ...none,
    modelConnectionId:
      input.modelConnectionId === undefined
        ? (current?.modelConnectionId ?? null)
        : input.modelConnectionId,
    toolOptions:
      input.toolOptions ??
      (input.harness && input.harness !== current?.harness
        ? {}
        : (current?.toolOptions ?? {})),
    runtimeMode: input.runtimeMode ?? current?.runtimeMode ?? "full-access",
    harness: (input.harness === undefined
      ? (current?.harness ?? null)
      : input.harness) as HarnessId | null,
    defaultRunnerId:
      input.defaultRunnerId === undefined
        ? (current?.defaultRunnerId ?? null)
        : input.defaultRunnerId,
  };
}

function checkProfile(
  engine: ReturnType<typeof engineOf>,
  connection: ConnectionRow | null,
  name: string,
) {
  if (connection) {
    const problem = fitProblem({ ...engine, name }, connection);
    if (problem) throw new DomainError("validation", problem);
  }
  const tool = toolOf(engine.harness);
  const allowed = tool && codingToolOptions[tool];
  for (const [key, value] of Object.entries(engine.toolOptions)) {
    const option = allowed?.find((o) => o.id === key);
    if (
      !option ||
      (option.values
        ? typeof value !== "string" || !option.values.includes(value)
        : typeof value !== "boolean")
    )
      throw new DomainError(
        "validation",
        tr("Choose an option supported by this coding tool."),
      );
  }
}

// The agent as this person knows it: without the members-only projects they
// are not in.
export async function agentKnownTo(
  db: Database | Tx,
  userId: string,
  rows: AgentRow[],
) {
  const [first] = rows;
  if (!first) return [];
  const readable = await readableProjectIds(db, userId, first.organizationId);
  return rows.map((row) => {
    const entity = agentEntity(row);
    const homeless = row.homeProjectId && !readable.has(row.homeProjectId);
    return {
      ...entity,
      projectIds: entity.projectIds?.filter((id) => readable.has(id)) ?? null,
      ...(homeless && { homeProjectId: null, homeTeamId: null }),
    };
  });
}

const known = async (tx: Tx, userId: string, row: AgentRow) =>
  (await agentKnownTo(tx, userId, [row]))[0]!;

// A new scope as its owner gave it, with the projects of the present one
// they are not in, which they were not shown.
async function keptScope(
  tx: Tx,
  userId: string,
  current: AgentRow,
  given: string[] | null | undefined,
) {
  if (given === undefined) return current.projectIds;
  if (!given?.length) return null;
  const readable = await readableProjectIds(tx, userId, current.organizationId);
  return [
    ...new Set([
      ...given,
      ...(current.projectIds?.filter((id) => !readable.has(id)) ?? []),
    ]),
  ];
}

async function validate(
  tx: Tx,
  userId: string,
  organizationId: string,
  input: Partial<AgentInput> & { kind?: AgentInput["kind"] },
  current?: AgentRow,
) {
  const kind = input.kind ?? (current?.kind as AgentInput["kind"]);
  const { harness } = engineOf(kind, input, current);
  if (kind === "hosted") await requirePart(tx, organizationId, "work");
  if (kind === "hosted" && input.defaultRunnerId)
    throw new DomainError(
      "validation",
      tr(
        "An agent that works in Lictory runs on no machine. Choose “On a machine” to pick one.",
      ),
    );
  if (kind === "runner" && !harness)
    throw new DomainError(
      "validation",
      tr("Choose the harness that runs this agent on a machine."),
    );
  if (harness && !(harnessIds as readonly string[]).includes(harness))
    throw new DomainError("validation", tr("Unknown harness."));
  if (input.handle !== undefined) {
    const handle = normalizeHandle(input.handle);
    const problem = handleProblem(handle);
    if (problem) throw new DomainError("validation", problem);
    const [taken] = await tx
      .select({
        id: s.agent.id,
        // Nested, so that its columns keep their table's name.
        readable: sql<boolean>`${agentReadable(userId)}`,
      })
      .from(s.agent)
      .where(
        and(
          eq(s.agent.organizationId, organizationId),
          eq(s.agent.handle, handle),
        ),
      );
    if (taken && taken.id !== current?.id)
      throw new DomainError(
        "validation",
        taken.readable
          ? tr("Another agent is already @{handle}. Choose another handle.", {
              handle,
            })
          : tr("The handle @{handle} can't be used. Choose another handle.", {
              handle,
            }),
      );
    // Mentions must not be ambiguous with a member of the organization.
    const [person] = await tx
      .select({ id: s.user.id })
      .from(s.member)
      .innerJoin(s.user, eq(s.user.id, s.member.userId))
      .where(
        and(
          eq(s.member.organizationId, organizationId),
          eq(s.user.handle, handle),
        ),
      );
    if (person)
      throw new DomainError(
        "validation",
        tr(
          "A member of this organization is @{handle}. Choose another handle.",
          { handle },
        ),
      );
  }
  if (input.projectIds?.length) {
    const found = await tx
      .select({ id: s.project.id })
      .from(s.project)
      .where(
        and(
          eq(s.project.organizationId, organizationId),
          inArray(s.project.id, input.projectIds),
          projectReadable(userId, organizationId, s.project.id),
        ),
      );
    if (found.length !== new Set(input.projectIds).size)
      throw new DomainError(
        "validation",
        tr("One of the chosen projects is unavailable."),
      );
  }
  if (input.role !== undefined && input.role.trim().length > 60)
    throw new DomainError(
      "validation",
      tr("Keep the role under 60 characters."),
    );
  if (input.defaultRunnerId) {
    const [found] = await tx
      .select({ id: s.runner.id })
      .from(s.runner)
      .where(
        and(
          eq(s.runner.organizationId, organizationId),
          eq(s.runner.id, input.defaultRunnerId),
          eq(s.runner.hosted, false),
          isNull(s.runner.revokedAt),
          inService,
        ),
      );
    if (!found)
      throw new DomainError("validation", tr("That machine is unavailable."));
  }
  return resolveHome(tx, userId, organizationId, input, current);
}

// The agent's home after a change: given (either field), or its current
// one. A team implies its project; a project or team home must lie inside
// the scope the agent will have, which a scope change is checked against
// too. The organization is every agent's home by default.
async function resolveHome(
  tx: Tx,
  userId: string,
  organizationId: string,
  input: Partial<AgentInput>,
  current?: AgentRow,
) {
  const given =
    input.homeProjectId !== undefined || input.homeTeamId !== undefined;
  let projectId = given
    ? (input.homeProjectId ?? null)
    : (current?.homeProjectId ?? null);
  const teamId = given
    ? (input.homeTeamId ?? null)
    : (current?.homeTeamId ?? null);
  if (given && teamId) {
    const [team] = await tx
      .select({ projectId: s.team.projectId, archivedAt: s.team.archivedAt })
      .from(s.team)
      .where(
        and(
          eq(s.team.organizationId, organizationId),
          eq(s.team.id, teamId),
          projectReadable(userId, organizationId, s.team.projectId),
        ),
      );
    if (!team || team.archivedAt)
      throw new DomainError("validation", tr("That team is unavailable."));
    if (projectId && projectId !== team.projectId)
      throw new DomainError(
        "validation",
        tr(
          "That team belongs to another project. Choose the team alone; its project comes with it.",
        ),
      );
    projectId = team.projectId;
  }
  let projectName: string | null = null;
  if (projectId) {
    const [project] = await tx
      .select({ name: s.project.name, archivedAt: s.project.archivedAt })
      .from(s.project)
      .where(
        and(
          eq(s.project.organizationId, organizationId),
          eq(s.project.id, projectId),
          given
            ? projectReadable(userId, organizationId, s.project.id)
            : undefined,
        ),
      );
    if (!project || (given && project.archivedAt))
      throw new DomainError("validation", tr("That project is unavailable."));
    projectName = project.name;
  }
  const scope = current
    ? await keptScope(tx, userId, current, input.projectIds)
    : input.projectIds?.length
      ? input.projectIds
      : null;
  if (scope && projectId && !scope.includes(projectId))
    throw new DomainError(
      "validation",
      tr(
        "{project} is outside the agent's projects. Its home must lie inside its scope: add the project to its scope or choose another home.",
        { project: projectName ?? tr("That project") },
      ),
    );
  return { homeProjectId: projectId, homeTeamId: teamId };
}

const agentTarget = (row: AgentRow) => ({
  type: "agent",
  id: row.id,
  label: `@${row.handle}`,
});

export type AgentOrigin = { roleTemplate: string; version: number };

export async function createAgent(
  db: Database,
  userId: string,
  organizationId: string,
  input: AgentInput,
  agentId: string = crypto.randomUUID(),
) {
  return factoryWrite(db, organizationId, async (tx) => {
    await authorize(tx, userId, organizationId);
    return (await insertAgent(tx, userId, organizationId, input, agentId))
      .agent;
  });
}

// Creates the agent, its first steering version and its projection inside
// the caller's transaction (which holds the shared organization lock and
// checked membership). A retried creation with the same id returns the
// agent it created, flagged, so callers do not repeat what came with it.
export async function insertAgent(
  tx: Tx,
  userId: string,
  organizationId: string,
  input: AgentInput,
  agentId: string,
  origin?: AgentOrigin,
) {
  const [existing] = await tx
    .select()
    .from(s.agent)
    .where(
      and(eq(s.agent.organizationId, organizationId), eq(s.agent.id, agentId)),
    );
  if (existing) {
    if (existing.ownerId !== userId)
      throw new DomainError("conflict", tr("This agent id is already used."));
    return { agent: await known(tx, userId, existing), created: false };
  }
  const home = await validate(tx, userId, organizationId, input);
  const engine = engineOf(input.kind, input);
  checkProfile(
    engine,
    await lockAgentConnection(
      tx,
      organizationId,
      userId,
      input.modelConnectionId,
    ),
    input.name,
  );
  const crew = await resolveCrew(
    tx,
    {
      ...engine,
      kind: input.kind,
      organizationId,
      id: agentId,
      ownerId: userId,
      runtimeMode: input.runtimeMode ?? "full-access",
    },
    userId,
    input,
  );
  const steering = input.instructions?.trim() ?? "";
  if (steering.length > MAX_STEERING)
    throw new DomainError(
      "validation",
      tr("Keep the steering under {limit} characters.", {
        limit: MAX_STEERING.toLocaleString("en"),
      }),
    );
  const [row] = await tx
    .insert(s.agent)
    .values({
      id: agentId,
      organizationId,
      handle: normalizeHandle(input.handle),
      name: input.name.trim(),
      description: input.description?.trim() ?? "",
      role: input.role?.trim() ?? "",
      ...home,
      avatar: input.avatar ?? null,
      // The person creating an agent is accountable for it.
      ownerId: userId,
      createdById: userId,
      kind: input.kind,
      mayStartTasks: input.mayStartTasks,
      ...crew,
      ...engine,
      ...(input.kind === "runner" &&
        input.maxWorkMinutes !== undefined && {
          maxWorkMinutes: input.maxWorkMinutes,
        }),
      instructions: steering,
      steeringVersion: steering ? 1 : 0,
      access: input.access,
      projectIds: await homeScope(
        tx,
        organizationId,
        home.homeProjectId,
        input.projectIds?.length ? input.projectIds : null,
      ),
      shared: input.shared ?? false,
    })
    .returning();
  if (steering)
    await tx.insert(s.agentSteeringVersion).values({
      organizationId,
      agentId,
      version: 1,
      text: steering,
      authorId: userId,
    });
  if (input.crew?.length) await requireKnownCrew(tx, row!);
  await projectAgent(tx, row!);
  // Lictory's own runner appears with the first agent that works there.
  if (row!.kind === "hosted") await ensureHostedRunnerIn(tx, organizationId);
  await recordAuditEvent(tx, {
    organizationId,
    actor: { id: userId },
    action: "agent.created",
    target: agentTarget(row!),
    detail: {
      kind: row!.kind,
      harness: row!.harness,
      modelConnectionId: row!.modelConnectionId,
      runtimeMode: row!.runtimeMode,
      access: row!.access,
      projectIds: row!.projectIds,
      homeProjectId: row!.homeProjectId,
      homeTeamId: row!.homeTeamId,
      // Where the form started; the agent holds a copy, never a link.
      ...(origin ? { roleTemplate: origin } : {}),
    },
  });
  return { agent: await known(tx, userId, row!), created: true };
}

async function lockAgent(
  tx: Tx,
  userId: string,
  organizationId: string,
  agentId: string,
) {
  const [row] = await tx
    .select()
    .from(s.agent)
    .where(
      and(
        eq(s.agent.organizationId, organizationId),
        eq(s.agent.id, agentId),
        agentReadable(userId),
      ),
    )
    .for("update");
  return requireAgent(row);
}

// The owner changes an agent. Its scope can be narrowed or widened only
// within the owner's own authority, which every call checks anyway.
export async function updateAgent(
  db: Database,
  userId: string,
  organizationId: string,
  agentId: string,
  changes: Partial<Omit<AgentInput, "kind" | "instructions">> & {
    // Where it works: an agent moves between a runner and Lictory.
    kind?: "runner" | "hosted";
    // Limits of its runner sessions (docs/internals/factory.md#limits).
    maxConcurrentSessions?: number;
  },
) {
  return factoryWrite(db, organizationId, async (tx) => {
    await authorize(tx, userId, organizationId);
    const connection = await lockAgentConnection(
      tx,
      organizationId,
      userId,
      changes.modelConnectionId,
    );
    const current = await lockAgent(tx, userId, organizationId, agentId);
    const kind = changes.kind ?? current.kind;
    const engine = engineOf(kind, changes, current);
    const moved = kind !== current.kind;
    if (current.ownerId !== userId)
      throw new DomainError(
        "forbidden",
        tr("Only the agent's owner can change it."),
      );
    if (current.archivedAt)
      throw new DomainError(
        "conflict",
        tr("Restore this agent before changing it."),
      );
    checkProfile(engine, connection, current.name);
    if (moved) {
      if (current.kind !== "runner" && current.kind !== "hosted")
        throw new DomainError(
          "validation",
          tr(
            "{agent} is an external agent; only agents that run sessions move between a machine and Lictory.",
            { agent: current.name },
          ),
        );
      // Its queued and working sessions were started for where it works now.
      const [active] = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(s.agentSession)
        .where(
          and(
            eq(s.agentSession.organizationId, organizationId),
            eq(s.agentSession.agentId, current.id),
            inArray(s.agentSession.status, [
              "queued",
              "assigned",
              "running",
              "waiting",
            ]),
          ),
        );
      if (active?.count)
        throw new DomainError(
          "conflict",
          tr(
            "{agent} has sessions in progress. Let them finish or cancel them before changing where it works.",
            { agent: current.name },
          ),
          undefined,
          "invalid_state",
        );
    }
    const home = await validate(
      tx,
      userId,
      organizationId,
      { ...changes, kind: kind as AgentInput["kind"] },
      current,
    );
    const crew =
      changes.way !== undefined || changes.crew !== undefined || moved
        ? await resolveCrew(tx, { ...current, ...engine, kind }, userId, {
            way:
              changes.way ??
              (moved
                ? "solo"
                : current.way === "solo" && changes.crew?.length
                  ? "crew"
                  : current.way),
            crew: changes.crew ?? (moved ? [] : current.crew),
          })
        : undefined;
    const limit = (
      value: number | undefined,
      min: number,
      max: number,
      problem: string,
    ) => {
      if (
        value !== undefined &&
        !(Number.isInteger(value) && value >= min && value <= max)
      )
        throw new DomainError("validation", problem);
    };
    limit(
      changes.maxWorkMinutes,
      SESSION_LIMITS.workMinutes.min,
      SESSION_LIMITS.workMinutes.max,
      tr(
        "Set the work limit between {min} and {max} minutes.",
        SESSION_LIMITS.workMinutes,
      ),
    );
    limit(
      changes.maxConcurrentSessions,
      SESSION_LIMITS.concurrent.min,
      SESSION_LIMITS.concurrent.max,
      tr(
        "Set the sessions at once between {min} and {max}.",
        SESSION_LIMITS.concurrent,
      ),
    );
    const [row] = await tx
      .update(s.agent)
      .set({
        ...home,
        ...crew,
        mayStartTasks: changes.mayStartTasks,
        ...(changes.role !== undefined && { role: changes.role.trim() }),
        kind,
        ...engine,
        ...(changes.name !== undefined && { name: changes.name.trim() }),
        ...(changes.handle !== undefined && {
          handle: normalizeHandle(changes.handle),
        }),
        ...(changes.description !== undefined && {
          description: changes.description.trim(),
        }),
        ...(changes.avatar !== undefined && { avatar: changes.avatar }),
        ...(changes.access !== undefined && { access: changes.access }),
        projectIds: await homeScope(
          tx,
          organizationId,
          home.homeProjectId,
          await keptScope(tx, userId, current, changes.projectIds),
        ),
        ...(changes.shared !== undefined && { shared: changes.shared }),
        // Only runner sessions have these limits.
        ...(changes.maxWorkMinutes !== undefined &&
          kind === "runner" && {
            maxWorkMinutes: changes.maxWorkMinutes,
          }),
        ...(changes.maxConcurrentSessions !== undefined &&
          kind === "runner" && {
            maxConcurrentSessions: changes.maxConcurrentSessions,
          }),
        updatedAt: new Date(),
      })
      .where(eq(s.agent.id, agentId))
      .returning();
    if (changes.crew?.length) await requireKnownCrew(tx, row!);
    await projectAgent(tx, row!);
    if (row!.kind === "hosted") await ensureHostedRunnerIn(tx, organizationId);
    const modelChanged =
      row!.modelConnectionId !== current.modelConnectionId ||
      row!.model !== current.model ||
      row!.harness !== current.harness;
    if (modelChanged) await wakeWaiting(tx, organizationId);
    const scopeChanged =
      row!.access !== current.access ||
      JSON.stringify(row!.projectIds) !== JSON.stringify(current.projectIds) ||
      row!.shared !== current.shared;
    const homeChanged =
      row!.homeProjectId !== current.homeProjectId ||
      row!.homeTeamId !== current.homeTeamId;
    if (scopeChanged || homeChanged) {
      const pullRequestIds = await writeAgentCode(tx, organizationId, agentId);
      await followCodeEvidence(tx, organizationId, {
        pullRequestIds: new Set(pullRequestIds),
        workItemIds: new Set(await awaitingReviewer(tx, row!)),
      });
    }
    const limitsChanged =
      row!.maxWorkMinutes !== current.maxWorkMinutes ||
      row!.maxConcurrentSessions !== current.maxConcurrentSessions;
    await recordAuditEvent(tx, {
      organizationId,
      actor: { id: userId },
      action: scopeChanged ? "agent.scope_changed" : "agent.updated",
      target: agentTarget(row!),
      detail: {
        ...(modelChanged && {
          modelConnectionId: row!.modelConnectionId,
          model: row!.model,
          harness: row!.harness,
        }),
        ...(row!.runtimeMode !== current.runtimeMode && {
          runtimeMode: row!.runtimeMode,
        }),
        ...(changes.mayStartTasks !== undefined && {
          mayStartTasks: row!.mayStartTasks,
        }),
        ...(crew && { way: crew.way, crew: crew.crew }),
        ...(kind !== current.kind
          ? { kind: { from: current.kind, to: row!.kind } }
          : {}),
        ...(scopeChanged
          ? {
              access: { from: current.access, to: row!.access },
              projectIds: { from: current.projectIds, to: row!.projectIds },
              shared: { from: current.shared, to: row!.shared },
            }
          : {}),
        ...(homeChanged
          ? {
              home: {
                from: {
                  projectId: current.homeProjectId,
                  teamId: current.homeTeamId,
                },
                to: { projectId: row!.homeProjectId, teamId: row!.homeTeamId },
              },
            }
          : {}),
        ...(limitsChanged
          ? {
              limits: {
                from: {
                  maxWorkMinutes: current.maxWorkMinutes,
                  maxConcurrentSessions: current.maxConcurrentSessions,
                },
                to: {
                  maxWorkMinutes: row!.maxWorkMinutes,
                  maxConcurrentSessions: row!.maxConcurrentSessions,
                },
              },
            }
          : {}),
      },
    });
    return known(tx, userId, row!);
  });
}

// Items whose Definition of Done names this agent as their reviewer.
async function awaitingReviewer(tx: Tx, agent: typeof s.agent.$inferSelect) {
  const rows = await tx
    .select({ id: s.syncEntity.workItemId })
    .from(s.syncEntity)
    .innerJoin(
      s.autonomyPolicy,
      and(
        eq(s.autonomyPolicy.organizationId, s.syncEntity.organizationId),
        eq(s.autonomyPolicy.projectId, s.syncEntity.projectId),
      ),
    )
    .where(
      and(
        eq(s.syncEntity.organizationId, agent.organizationId),
        eq(s.syncEntity.type, "doneEvaluation"),
        eq(s.autonomyPolicy.reviewerAgentId, agent.id),
      ),
    );
  return rows.flatMap((r) => r.id ?? []);
}

// ---------------------------------------------------------------- steering

function steeringVersionEntity(
  row: typeof s.agentSteeringVersion.$inferSelect,
): SteeringVersion {
  return {
    version: row.version,
    text: row.text,
    authorId: row.authorId,
    restoredFrom: row.restoredFrom,
    createdAt: row.createdAt.toISOString(),
  };
}

// The owner changes the agent's steering: a new immutable version, or a
// restore of an earlier one (its text as a new version). Agents never change
// steering, their own or another's. Unchanged text adds nothing.
export async function setAgentSteering(
  db: Database,
  userId: string,
  organizationId: string,
  input: { agentId: string; text?: string; restoreVersion?: number },
) {
  return factoryWrite(db, organizationId, async (tx) => {
    await authorize(tx, userId, organizationId);
    const current = await lockAgent(tx, userId, organizationId, input.agentId);
    if (current.ownerId !== userId)
      throw new DomainError(
        "forbidden",
        tr("Only the agent's owner changes its steering."),
      );
    if (current.archivedAt)
      throw new DomainError(
        "conflict",
        tr("Restore this agent before changing it."),
      );
    let text: string;
    let restoredFrom: number | null = null;
    if (input.restoreVersion !== undefined) {
      const [earlier] = await tx
        .select()
        .from(s.agentSteeringVersion)
        .where(
          and(
            eq(s.agentSteeringVersion.organizationId, organizationId),
            eq(s.agentSteeringVersion.agentId, current.id),
            eq(s.agentSteeringVersion.version, input.restoreVersion),
          ),
        );
      if (!earlier)
        throw new DomainError(
          "not_found",
          tr("This version of the steering does not exist."),
        );
      text = earlier.text;
      restoredFrom = earlier.version;
    } else text = input.text?.trim() ?? "";
    if (text.length > MAX_STEERING)
      throw new DomainError(
        "validation",
        tr("Keep the steering under {limit} characters.", {
          limit: MAX_STEERING.toLocaleString("en"),
        }),
      );
    if (text === current.instructions) return known(tx, userId, current);
    const version = current.steeringVersion + 1;
    await tx.insert(s.agentSteeringVersion).values({
      organizationId,
      agentId: current.id,
      version,
      text,
      authorId: userId,
      restoredFrom,
    });
    const [row] = await tx
      .update(s.agent)
      .set({
        instructions: text,
        steeringVersion: version,
        updatedAt: new Date(),
      })
      .where(eq(s.agent.id, current.id))
      .returning();
    await projectAgent(tx, row!);
    await recordAuditEvent(tx, {
      organizationId,
      actor: { id: userId },
      action: "agent.steering_changed",
      target: agentTarget(row!),
      detail: { version, ...(restoredFrom ? { restoredFrom } : {}) },
    });
    return known(tx, userId, row!);
  });
}

// Every version of an agent's steering, newest first. Members read an
// agent's steering (it is on the agent's page), so they read its history.
export async function listAgentSteering(
  db: Database,
  userId: string,
  organizationId: string,
  agentId: string,
) {
  await authorize(db, userId, organizationId);
  const [agent] = await db
    .select({ id: s.agent.id })
    .from(s.agent)
    .where(
      and(
        eq(s.agent.organizationId, organizationId),
        eq(s.agent.id, agentId),
        agentReadable(userId),
      ),
    );
  requireAgent(agent);
  const rows = await db
    .select()
    .from(s.agentSteeringVersion)
    .where(
      and(
        eq(s.agentSteeringVersion.organizationId, organizationId),
        eq(s.agentSteeringVersion.agentId, agentId),
      ),
    )
    .orderBy(desc(s.agentSteeringVersion.version));
  return rows.map(steeringVersionEntity);
}

// The steering text a session received (its recorded version).
export async function steeringText(
  tx: Database | Tx,
  agent: Pick<AgentRow, "id" | "organizationId" | "instructions">,
  version: number | null,
) {
  if (version === null) return agent.instructions;
  if (version === 0) return "";
  const [row] = await tx
    .select({ text: s.agentSteeringVersion.text })
    .from(s.agentSteeringVersion)
    .where(
      and(
        eq(s.agentSteeringVersion.organizationId, agent.organizationId),
        eq(s.agentSteeringVersion.agentId, agent.id),
        eq(s.agentSteeringVersion.version, version),
      ),
    );
  return row?.text ?? agent.instructions;
}

// Archiving stops every token of the agent and keeps its history. The
// owner or an organization administrator archives; restoring is the
// owner's (or an administrator's) too.
export async function setAgentArchived(
  db: Database,
  userId: string,
  organizationId: string,
  agentId: string,
  archived: boolean,
) {
  return factoryWrite(db, organizationId, async (tx) => {
    const membership = await authorize(tx, userId, organizationId);
    const current = await lockAgent(tx, userId, organizationId, agentId);
    if (current.ownerId !== userId && !isAdmin(membership))
      throw new DomainError(
        "forbidden",
        tr(
          "Only the agent's owner or an organization administrator can archive or restore it.",
        ),
      );
    if (Boolean(current.archivedAt) === archived)
      return known(tx, userId, current);
    const [row] = await tx
      .update(s.agent)
      .set({ archivedAt: archived ? new Date() : null, updatedAt: new Date() })
      .where(eq(s.agent.id, agentId))
      .returning();
    await projectAgent(tx, row!);
    await recordAuditEvent(tx, {
      organizationId,
      actor: { id: userId },
      action: archived ? "agent.archived" : "agent.restored",
      target: agentTarget(row!),
    });
    return known(tx, userId, row!);
  });
}

export async function listAgents(
  db: Database,
  userId: string,
  organizationId: string,
  options: { includeArchived?: boolean } = {},
) {
  await authorize(db, userId, organizationId);
  const rows = await db
    .select()
    .from(s.agent)
    .where(
      and(
        eq(s.agent.organizationId, organizationId),
        agentReadable(userId),
        options.includeArchived ? undefined : isNull(s.agent.archivedAt),
      ),
    )
    .orderBy(s.agent.name);
  return agentKnownTo(db, userId, rows);
}

// Resolves `@handle` to an agent of the organization (mentions in
// channels). Archived agents resolve too, flagged, so old messages still
// name them; callers decide whether an archived agent can be addressed.
export async function resolveAgentHandle(
  db: Database | Tx,
  organizationId: string,
  handle: string,
) {
  const normalized = normalizeHandle(handle);
  if (handleProblem(normalized)) return null;
  const [row] = await db
    .select()
    .from(s.agent)
    .where(
      and(
        eq(s.agent.organizationId, organizationId),
        eq(s.agent.handle, normalized),
      ),
    );
  if (!row) return null;
  return {
    id: row.id,
    handle: row.handle,
    name: row.name,
    ownerId: row.ownerId,
    kind: row.kind,
    archived: row.archivedAt !== null,
  };
}

// ------------------------------------------------------------ agent tokens

const TOKEN_PREFIX = "lct_";
const MAX_AGENT_TOKENS = 10;
const tokenHash = (secret: string) =>
  createHash("sha256").update(secret).digest("hex");

function tokenSummary(row: typeof s.accessToken.$inferSelect) {
  return {
    id: row.id,
    access: row.scope as "read" | "write",
    prefix: row.prefix,
    createdAt: row.createdAt.toISOString(),
    expiresAt: row.expiresAt?.toISOString() ?? null,
    lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
    revokedAt: row.revokedAt?.toISOString() ?? null,
  };
}
export type AgentTokenSummary = ReturnType<typeof tokenSummary>;

async function ownedAgent(
  tx: Tx | Database,
  userId: string,
  organizationId: string,
  agentId: string,
  refusal = tr("Only the agent's owner manages its access tokens."),
) {
  const [row] = await tx
    .select()
    .from(s.agent)
    .where(
      and(
        eq(s.agent.organizationId, organizationId),
        eq(s.agent.id, agentId),
        agentReadable(userId),
      ),
    );
  const agent = requireAgent(row);
  if (agent.ownerId !== userId) throw new DomainError("forbidden", refusal);
  return agent;
}

// A token an external MCP client uses to act as this agent. The secret is
// returned once; only its hash is stored.
export async function createAgentToken(
  db: Database,
  userId: string,
  organizationId: string,
  input: { agentId: string; expiresInDays: number | null },
) {
  return factoryWrite(db, organizationId, async (tx) => {
    await authorize(tx, userId, organizationId);
    const agent = await ownedAgent(tx, userId, organizationId, input.agentId);
    if (agent.archivedAt)
      throw new DomainError("conflict", tr("Restore this agent first."));
    if (agent.kind === "intelligence")
      throw new DomainError(
        "validation",
        tr("Lictory Intelligence needs no access token."),
      );
    const [count] = await tx
      .select({ active: sql<number>`count(*)::int` })
      .from(s.accessToken)
      .where(
        and(
          eq(s.accessToken.agentId, agent.id),
          isNull(s.accessToken.agentSessionId),
          isNull(s.accessToken.revokedAt),
          sql`(${s.accessToken.expiresAt} is null or ${s.accessToken.expiresAt} > now())`,
        ),
      );
    if ((count?.active ?? 0) >= MAX_AGENT_TOKENS)
      throw new DomainError(
        "validation",
        tr(
          "An agent can have at most {limit} active tokens. Revoke one first.",
          { limit: MAX_AGENT_TOKENS },
        ),
      );
    const secret = TOKEN_PREFIX + randomBytes(32).toString("base64url");
    const [row] = await tx
      .insert(s.accessToken)
      .values({
        userId,
        name: agent.name,
        scope: agent.access,
        prefix: secret.slice(0, TOKEN_PREFIX.length + 6),
        tokenHash: tokenHash(secret),
        agentId: agent.id,
        expiresAt: input.expiresInDays
          ? new Date(Date.now() + input.expiresInDays * 86_400_000)
          : null,
      })
      .returning();
    await recordAuditEvent(tx, {
      organizationId,
      actor: { id: userId },
      action: "access_token.created",
      target: { type: "access_token", id: row!.id, label: `@${agent.handle}` },
      detail: {
        agentId: agent.id,
        access: row!.scope,
        prefix: row!.prefix,
        expiresAt: row!.expiresAt?.toISOString() ?? null,
      },
    });
    return { token: tokenSummary(row!), secret };
  });
}

export async function listAgentTokens(
  db: Database,
  userId: string,
  organizationId: string,
  agentId: string,
) {
  await authorize(db, userId, organizationId);
  await ownedAgent(db, userId, organizationId, agentId);
  const rows = await db
    .select()
    .from(s.accessToken)
    .where(
      and(
        eq(s.accessToken.agentId, agentId),
        // Session tokens come and go with sessions.
        isNull(s.accessToken.agentSessionId),
      ),
    )
    .orderBy(desc(s.accessToken.createdAt));
  return rows.map(tokenSummary);
}

// What an agent did, as Lictory recorded it: every capability call made with
// one of its tokens (its own or its sessions'), newest first, with the
// outcome, the subject it named and, when refused, the refusal it got.
// Inputs are never stored. Only its owner reads it here;
// organization administrators see every agent's calls in the audit log.
export async function listAgentActivity(
  db: Database,
  userId: string,
  organizationId: string,
  input: { agentId: string; limit?: number },
) {
  await authorize(db, userId, organizationId);
  const agent = await ownedAgent(
    db,
    userId,
    organizationId,
    input.agentId,
    tr(
      "Only the agent's owner sees its activity here; organization administrators see every agent's calls in the audit log.",
    ),
  );
  const rows = await db
    .select({
      id: s.capabilityInvocation.id,
      at: s.capabilityInvocation.createdAt,
      capability: s.capabilityInvocation.capability,
      outcome: s.capabilityInvocation.outcome,
      durationMs: s.capabilityInvocation.durationMs,
      tokenName: s.accessToken.name,
      sessionId: s.accessToken.agentSessionId,
      detail: s.capabilityInvocation.detail,
    })
    .from(s.capabilityInvocation)
    .innerJoin(
      s.accessToken,
      eq(s.accessToken.id, s.capabilityInvocation.tokenId),
    )
    .where(
      and(
        eq(s.accessToken.agentId, agent.id),
        // The agent's tokens belong to this organization; calls that name
        // none (listOrganizations) are recorded without one.
        or(
          eq(s.capabilityInvocation.organizationId, organizationId),
          isNull(s.capabilityInvocation.organizationId),
        ),
        rowReadable(userId, organizationId, s.capabilityInvocation.projectId),
      ),
    )
    .orderBy(desc(s.capabilityInvocation.createdAt))
    .limit(Math.min(Math.max(input.limit ?? 30, 1), 100));
  return rows.map((row) => ({ ...row, at: row.at.toISOString() }));
}

export async function revokeAgentToken(
  db: Database,
  userId: string,
  organizationId: string,
  input: { agentId: string; tokenId: string },
) {
  return factoryWrite(db, organizationId, async (tx) => {
    await authorize(tx, userId, organizationId);
    const agent = await ownedAgent(tx, userId, organizationId, input.agentId);
    const [revoked] = await tx
      .update(s.accessToken)
      .set({ revokedAt: new Date() })
      .where(
        and(
          eq(s.accessToken.id, input.tokenId),
          eq(s.accessToken.agentId, agent.id),
          isNull(s.accessToken.revokedAt),
        ),
      )
      .returning();
    if (revoked)
      await recordAuditEvent(tx, {
        organizationId,
        actor: { id: userId },
        action: "access_token.revoked",
        target: {
          type: "access_token",
          id: revoked.id,
          label: `@${agent.handle}`,
        },
        detail: { agentId: agent.id, prefix: revoked.prefix },
      });
    const [row] = await tx
      .select()
      .from(s.accessToken)
      .where(
        and(
          eq(s.accessToken.id, input.tokenId),
          eq(s.accessToken.agentId, agent.id),
        ),
      );
    if (!row)
      throw new DomainError("not_found", tr("This token does not exist."));
    return tokenSummary(row);
  });
}
