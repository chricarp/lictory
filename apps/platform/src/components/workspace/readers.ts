import type { Directory } from "@lictory/core/contracts/protocol";
import { projectPeople } from "@lictory/core/contracts/protocol";
import type { AgentEntity } from "@lictory/core/factory/entities";

// What a place (an item, a page, a channel) may be offered: only what every
// reader of the place reads (docs/internals/project-access.md). `place` is
// the project it belongs to, null for the organization's own.

type Roster = Pick<Directory, "projects" | "projectMembers">;
type ProjectId = string | null | undefined;

export function isMembersOnly(
  directory: Pick<Directory, "projects">,
  projectId: ProjectId,
) {
  return (
    !!projectId &&
    directory.projects.find((p) => p.id === projectId)?.visibility !==
      "organization"
  );
}

export function peopleIn(
  directory: Roster & Pick<Directory, "members">,
  place: ProjectId,
): Directory["members"] {
  return place ? projectPeople(directory, place) : directory.members;
}

/** Whether something of `projectId` may be named in `place`. */
export function mayName(
  directory: Pick<Directory, "projects">,
  place: ProjectId,
  projectId: ProjectId,
) {
  return projectId === place || !isMembersOnly(directory, projectId);
}

/** The one project an agent works in; an agent of several, or of all, is the
 * organization's own. */
export const placeOfAgent = (agent: Pick<AgentEntity, "projectIds">) =>
  agent.projectIds?.length === 1 ? agent.projectIds[0]! : null;

export function mayNameAgent(
  directory: Pick<Directory, "projects">,
  place: ProjectId,
  agent: Pick<AgentEntity, "projectIds">,
) {
  return (
    !agent.projectIds ||
    agent.projectIds.some((id) => mayName(directory, place, id))
  );
}
