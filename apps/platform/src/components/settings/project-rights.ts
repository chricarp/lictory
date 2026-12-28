import type { Directory } from "@lictory/core/contracts/protocol";

type Roster = Pick<Directory, "projects" | "projectMembers">;

const isMembersOnly = (directory: Roster, projectId: string) =>
  directory.projects.find((p) => p.id === projectId)?.visibility === "members";

/**
 * The person who has to name another administrator before leaving or stepping
 * down: a members-only project always keeps one.
 */
export function lastAdministrator(
  directory: Roster,
  projectId: string,
): string | null {
  if (!isMembersOnly(directory, projectId)) return null;
  const admins = directory.projectMembers.filter(
    (m) => m.projectId === projectId && m.role === "admin",
  );
  return admins.length === 1 ? admins[0]!.userId : null;
}

/**
 * Who the members list shows: the project's members, then the organization's
 * administrators where they manage it without being members.
 */
export function listedPeople(
  directory: Roster & Pick<Directory, "members">,
  projectId: string,
): Directory["members"] {
  const members = new Set(
    directory.projectMembers
      .filter((m) => m.projectId === projectId)
      .map((m) => m.userId),
  );
  const closed = isMembersOnly(directory, projectId);
  return directory.members
    .filter((m) => members.has(m.id) || (!closed && m.role === "admin"))
    .sort(
      (a, b) =>
        Number(members.has(b.id)) - Number(members.has(a.id)) ||
        a.name.localeCompare(b.name),
    );
}
