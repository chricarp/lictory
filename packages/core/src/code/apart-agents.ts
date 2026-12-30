import { and, eq, inArray, or, sql } from "drizzle-orm";
import * as s from "@lictory/core/db/schema";
import type { CodeTouch } from "@lictory/core/code/projections";
import type { Database, Tx } from "@lictory/core/domain/service";
import { membersOnlyProjects } from "@lictory/core/domain/shared-scopes";
import { msg, sourceText } from "@lictory/core/i18n/text";

// Agents and sessions that exist only for the members of a project
// (docs/internals/project-access.md#shared-rows). What they did on code that
// others read too is told without saying who.

export const AN_AGENT = sourceText(msg("An agent"));

type By = { agentId?: string | null; agentSessionId?: string | null };

export async function projectsOfSessions(
  db: Database | Tx,
  organizationId: string,
  sessionIds: string[],
) {
  if (!sessionIds.length) return new Map<string, string | null>();
  const sessions = await db
    .select({ id: s.agentSession.id, projectId: s.agentSession.projectId })
    .from(s.agentSession)
    .where(
      and(
        eq(s.agentSession.organizationId, organizationId),
        inArray(s.agentSession.id, [...new Set(sessionIds)]),
      ),
    );
  return new Map(sessions.map((x) => [x.id, x.projectId]));
}

// Whether the one who acted is unknown to part of an audience: everyone in
// the organization (null), or the readers of members-only projects.
export async function apartAgents(
  db: Database | Tx,
  organizationId: string,
  acted: By[],
  membersOnly: ReadonlySet<string>,
) {
  const agentIds = [...new Set(acted.flatMap((x) => x.agentId ?? []))];
  const [sessions, agents] = membersOnly.size
    ? await Promise.all([
        projectsOfSessions(
          db,
          organizationId,
          acted.flatMap((x) => x.agentSessionId ?? []),
        ),
        agentIds.length
          ? db
              .select({
                id: s.agent.id,
                projectIds: s.agent.projectIds,
                homeProjectId: s.agent.homeProjectId,
              })
              .from(s.agent)
              .where(
                and(
                  eq(s.agent.organizationId, organizationId),
                  inArray(s.agent.id, agentIds),
                ),
              )
          : [],
      ])
    : [new Map<string, string | null>(), []];
  const projectsOf = new Map(
    agents.map((a) => [
      a.id,
      a.projectIds?.length
        ? [
            ...a.projectIds,
            ...(a.homeProjectId === null ? [] : [a.homeProjectId]),
          ]
        : [],
    ]),
  );
  return (by: By, audience: readonly string[] | null) => {
    const session = sessions.get(by.agentSessionId ?? "");
    // The session's project and the agent's: either may be unknown to them.
    return [session ? [session] : [], projectsOf.get(by.agentId ?? "") ?? []]
      .filter((projects) => projects.length)
      .some(
        (projects) =>
          projects.every((id) => membersOnly.has(id)) &&
          (audience === null || audience.some((id) => !projects.includes(id))),
      );
  };
}

// Whether the agent that acted may be named to whoever reads a project (null:
// everyone in the organization), in an entry of an item's history.
export async function agentNamedIn(
  tx: Tx,
  organizationId: string,
  by: By,
): Promise<(projectId: string | null) => boolean> {
  if (!by.agentId && !by.agentSessionId) return () => true;
  const membersOnly = await membersOnlyProjects(tx, organizationId);
  const isApart = await apartAgents(tx, organizationId, [by], membersOnly);
  return (projectId) =>
    !isApart(
      by,
      projectId !== null && membersOnly.has(projectId) ? [projectId] : null,
    );
}

// What these agents, and a project's sessions, did on code: told again when
// whom they exist for changes.
export async function touchedByAgents(
  tx: Tx,
  organizationId: string,
  agentIds: string[],
  projectId?: string,
): Promise<
  Required<Pick<CodeTouch, "pullRequestIds" | "writeIds" | "workItemIds">>
> {
  const by = (
    table:
      | typeof s.codePullRequest
      | typeof s.codeReview
      | typeof s.codeWrite
      | typeof s.codeWorkLink,
  ) =>
    or(
      agentIds.length ? inArray(table.agentId, agentIds) : undefined,
      projectId === undefined ? undefined : ofProject(table.agentSessionId),
    ) ?? sql`false`;
  const ofProject = (
    session:
      | typeof s.codePullRequest.agentSessionId
      | typeof s.codeReview.agentSessionId
      | typeof s.codeWrite.agentSessionId
      | typeof s.codeWorkLink.agentSessionId,
  ) => sql`${session} in (
    select ${s.agentSession.id} from ${s.agentSession}
    where ${s.agentSession.organizationId} = ${organizationId}
      and ${s.agentSession.projectId} = ${projectId}
  )`;
  const [opened, reviewed, writes, links] = await Promise.all([
    tx
      .select({ id: s.codePullRequest.id })
      .from(s.codePullRequest)
      .where(
        and(
          eq(s.codePullRequest.organizationId, organizationId),
          by(s.codePullRequest),
        ),
      ),
    tx
      .selectDistinct({ id: s.codeReview.pullRequestId })
      .from(s.codeReview)
      .where(
        and(eq(s.codeReview.organizationId, organizationId), by(s.codeReview)),
      ),
    tx
      .select({ id: s.codeWrite.id, pullRequestId: s.codeWrite.pullRequestId })
      .from(s.codeWrite)
      .where(
        and(eq(s.codeWrite.organizationId, organizationId), by(s.codeWrite)),
      ),
    tx
      .selectDistinct({ id: s.codeWorkLink.workItemId })
      .from(s.codeWorkLink)
      .where(
        and(
          eq(s.codeWorkLink.organizationId, organizationId),
          by(s.codeWorkLink),
        ),
      ),
  ]);
  return {
    pullRequestIds: [
      ...new Set([
        ...opened.map((p) => p.id),
        ...reviewed.map((p) => p.id),
        ...writes.flatMap((w) => w.pullRequestId ?? []),
      ]),
    ],
    writeIds: writes.map((w) => w.id),
    workItemIds: links.map((l) => l.id),
  };
}
