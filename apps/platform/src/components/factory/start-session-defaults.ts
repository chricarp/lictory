import type { Claimability } from "@lictory/core/claims/claimability";
import type { CodeRepositoryEntity } from "@lictory/core/code/entities";
import type { AgentEntity } from "@lictory/core/factory/entities";
import type { Directory } from "@lictory/core/contracts/protocol";
import {
  isMembersOnly,
  mayNameAgent,
  peopleIn,
} from "@lictory/platform/components/workspace/readers";
import { splitFiles } from "@lictory/machine-protocol/files";
import { tr, trServer } from "@lictory/core/i18n/text";

// The agents this person may start: runner and hosted agents they own or
// that are shared, not archived (the server's `assertCanStart` decides). For
// work of a project, those every reader of it knows, whose owner is one.
export function startableAgents(
  agents: Iterable<AgentEntity>,
  userId: string,
  place?: {
    directory: Pick<Directory, "projects" | "projectMembers" | "members">;
    projectId: string | null | undefined;
  },
): AgentEntity[] {
  const closed =
    place && isMembersOnly(place.directory, place.projectId)
      ? new Set(peopleIn(place.directory, place.projectId).map((m) => m.id))
      : null;
  return [...agents].filter(
    (a) =>
      (a.kind === "runner" || a.kind === "hosted") &&
      !a.archivedAt &&
      (a.ownerId === userId || a.shared) &&
      (!place || mayNameAgent(place.directory, place.projectId, a)) &&
      (!closed || closed.has(a.ownerId)),
  );
}

// The repositories offered: those serving the item's project when there is
// one (its default first), else every linked one; archived ones never.
// `fallback` is where the session works unless the person picks another:
// the project's default (or its only repository), the server's own choice
// for an item. `only` is the one repository linked at all, chosen up front
// for a session with no item.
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

// The menu's entries that are not a linked repository.
export const DEFAULT = "default";
export const OTHER = "other";

// Where the session will work, from what the person picked and typed: the
// menu entry in effect, the address to send (empty: the server's own
// choice) and whether nothing will be cloned. With no linked repository at
// all there is no menu, only the address field.
export function chosenRepository(
  choices: ReturnType<typeof repositoryChoices>,
  linked: boolean,
  picked: string | null,
  address: string,
) {
  const wanted = linked ? (picked ?? choices.only?.id ?? DEFAULT) : OTHER;
  const repository = choices.repositories.find((r) => r.id === wanted);
  // A repository that does not serve the item's project falls back.
  const choice = wanted === OTHER || repository ? wanted : DEFAULT;
  const url = choice === OTHER ? address.trim() : (repository?.webUrl ?? "");
  return {
    choice,
    url,
    none: !url && (choice === OTHER || !choices.fallback),
  };
}

// What a person wrote for an earlier session, to start from again: an item
// given without a word has only the line that names it.
export function wordsOf(prompt: string, itemKey: string | undefined) {
  const { text } = splitFiles(prompt);
  const named =
    !!itemKey &&
    !text.includes("\n") &&
    text.startsWith(`Work on ${itemKey}: `);
  return named ? "" : text;
}

// Outside native delivery (or archived) agents claim nothing, and when an
// item is claimable nothing holds them back: only say when it is already
// claimed or would be held back.
export function claimabilityNotice(verdict: Claimability): string | null {
  if (verdict.stage === "outside" || verdict.claimable) return null;
  if (verdict.stage === "claimed") return tr("Already claimed by an agent.");
  const reason = verdict.reasons[0]?.message;
  return reason
    ? tr("Agents would not take it on their own: {reason}", {
        reason: trServer(reason),
      })
    : tr("Agents would not take it on their own: it is not ready.");
}
