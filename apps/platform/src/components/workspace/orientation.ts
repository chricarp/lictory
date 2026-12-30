import {
  capabilitiesOf,
  type Directory,
} from "@lictory/core/contracts/protocol";
import { tr, listText } from "@lictory/core/i18n/text";

// What a person does in a project, said from the disciplines they hold
// there: the same capabilities the server checks, in words. A newly invited
// teammate reads it where an empty list would otherwise say nothing.
export function placeInProject(
  directory: Parameters<typeof capabilitiesOf>[0] &
    Pick<Directory, "disciplines">,
  userId: string,
  projectId: string,
) {
  const active = directory.disciplines.filter(
    (d) => d.projectId === projectId && !d.archivedAt,
  );
  const mine = active
    .filter((d) => d.userIds.includes(userId))
    .map((d) => d.name);
  const can = capabilitiesOf(directory, userId, projectId);
  const writers = active
    .filter((d) => d.capabilities.editSpecifications)
    .map((d) => d.name);
  const does = [
    can.editSpecifications && tr("write proposals and specifications"),
    can.review && tr("review specifications"),
    can.requestReviews && tr("request reviews"),
    can.changeProperties && tr("plan and move work"),
  ].filter((part): part is string => Boolean(part));
  return {
    disciplines: mine,
    canPropose: can.editSpecifications,
    // "As Engineering you review specifications and plan and move work."
    sentence: mine.length
      ? tr("As {disciplines} you {activities}.", {
          disciplines: listText(mine),
          activities: does.length
            ? listText(does)
            : tr("read and discuss the work"),
        })
      : "",
    // Why there is no "New proposal" for this person, and who writes them.
    whyNoProposal: can.editSpecifications
      ? ""
      : writers.length
        ? tr("{writers} writes proposals.", {
            writers: listText(writers, "disjunction"),
          })
        : tr(
            "No discipline here edits specifications yet. A project administrator sets that in Settings → Disciplines.",
          ),
  };
}
