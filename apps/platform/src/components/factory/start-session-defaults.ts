import type { Claimability } from "@lictory/core/claims/claimability";
import type { CodeRepositoryEntity } from "@lictory/core/code/entities";
import type { AgentEntity } from "@lictory/core/factory/entities";

// The agents this person may start: runner and hosted agents they own or
// that are shared, not archived (the server's `assertCanStart` decides).
export function startableAgents(
  agents: Iterable<AgentEntity>,
  userId: string,
): AgentEntity[] {
  return [...agents].filter(
    (a) =>
      (a.kind === "runner" || a.kind === "hosted") &&
      !a.archivedAt &&
      (a.ownerId === userId || a.shared),
  );
}

// The repositories offered: those serving the item's project when there is
// one (its default first), else every linked one; archived ones never.
// `fallback` is where the session works unless the person picks another:
// the project's default (or its only repository), the server's own choice
// for an item. `only` is the one repository linked at all, chosen up front
// for a session with no item, so the default is not a scratch workspace
// whose work is discarded; the person can still pick None.
export function repositoryChoices(
  repositories: readonly CodeRepositoryEntity[],
  projectId: string | null,
) {
  const live = repositories.filter((r) => !r.hostArchived);
  const serving = projectId
    ? live.filter((r) => r.projectIds.includes(projectId))
    : live;
  const fallback = projectId
    ? (serving.find((r) => r.defaultForProjectIds.includes(projectId)) ??
      serving[0] ??
      null)
    : null;
  const only = !projectId && serving.length === 1 ? serving[0]! : null;
  return { repositories: serving, fallback, only };
}

// Default task when starting a session for a work item, matching the
// dispatcher's phrasing (packages/core/src/factory/loop.ts).
export function defaultWorkItemPrompt(
  itemKey: string | undefined,
  title: string,
): string {
  const trimmed = title.trim();
  const body = itemKey
    ? trimmed
      ? `${itemKey}: ${trimmed}`
      : itemKey
    : trimmed;
  if (!body) return "";
  return `Work on ${body.endsWith(".") ? body : `${body}.`}`;
}

// Outside native delivery (or archived) agents claim nothing, and when an
// item is claimable nothing holds them back: only say when it is already
// claimed or would be held back.
export function claimabilityNotice(verdict: Claimability): string | null {
  if (verdict.stage === "outside" || verdict.claimable) return null;
  if (verdict.stage === "claimed") return "Already claimed by an agent.";
  return `Agents would not take it on their own: ${verdict.reasons[0]?.message ?? "it is not ready."}`;
}
