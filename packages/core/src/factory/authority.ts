import { DomainError } from "@lictory/core/domain/errors";
import { tr } from "@lictory/core/i18n/text";

// What a Factory agent may do (docs/internals/factory.md#authority).
//
// An agent is a delegation, not a principal of its own: every call it makes
// runs as its owner (the access token's user), so membership, application
// roles and discipline capabilities are the owner's, checked by the domain
// services as for the owner's own calls. The agent's scope then narrows
// that authority:
//
// - it acts only in its own organization;
// - a `read` agent only reaches queries;
// - with a project allowlist, it reaches only those projects. Anything that
//   cannot be shown to stay inside them (organization-wide searches, types,
//   spaces) is refused rather than filtered.
//
// So the effective authority is owner ∩ scope and never more than either.
//
// Sharing an agent lends that authority to colleagues. An agent its owner
// keeps private does not: once a colleague of the project steers its session,
// it reaches only that project for the rest of it.

export type AgentScope = {
  id: string;
  organizationId: string;
  name: string;
  handle: string;
  access: "read" | "write";
  // Null: every project of the organization.
  projectIds: readonly string[] | null;
  // Set for a session-scoped token issued to one agent session.
  sessionId: string | null;
  // That session's project. Everyone who reads the project reads the session,
  // so it reads no other members-only project (domain/project-access.ts).
  sessionProjectId?: string | null;
};

export function projectScope(
  agent: { ownerId: string; shared: boolean; projectIds: string[] | null },
  session: { projectId: string | null; steeredBy: string[] | null } | null,
): string[] | null {
  if (
    agent.shared ||
    !session ||
    (session.steeredBy ?? []).every((id) => id === agent.ownerId)
  )
    return agent.projectIds;
  const { projectId } = session;
  return projectId && (agent.projectIds?.includes(projectId) ?? true)
    ? [projectId]
    : [];
}

const outside = (agent: AgentScope) =>
  new DomainError(
    "forbidden",
    `${agent.name} acts only in its own organization.`,
    undefined,
    "agent_scope",
  );

export function assertAgentOrganization(
  agent: AgentScope | null | undefined,
  organizationId: string | null,
) {
  if (!agent) return;
  if (organizationId !== agent.organizationId) throw outside(agent);
}

// The agent's project allowlist admits this project (null: the operation is
// organization-wide).
export function assertAgentProject(
  agent: AgentScope | null | undefined,
  projectId: string | null | undefined,
) {
  if (!agent?.projectIds) return;
  if (projectId && agent.projectIds.includes(projectId)) return;
  throw new DomainError(
    "forbidden",
    projectId
      ? tr(
          "{agent} is limited to other projects. Its owner can widen its scope in Agents.",
          { agent: agent.name },
        )
      : `${agent.name} is limited to some projects and cannot use organization-wide operations. Name a project or work item in its scope.`,
    undefined,
    "agent_scope",
  );
}

// Agents never decide on behalf of a person in the Factory itself: answering
// an approval request, managing agents, runners and credentials.
export function assertPerson(
  agent: AgentScope | null | undefined,
  what: string,
) {
  if (!agent) return;
  throw new DomainError(
    "forbidden",
    `${agent.name} is an agent; ${what} is a person's decision.`,
    undefined,
    "agent_scope",
  );
}
