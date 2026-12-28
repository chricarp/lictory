// A merge that changes only the breakdown leaves the specification text as it
// was. Review decisions on that text carry to the new revision as new rows;
// the previous approval ends with this reason so history shows where it went
// and nobody is told their approval was invalidated.
// A carried approval is in turn superseded when the merged pull request's
// approval for the same responsibility is recorded on that revision.
//
// Kept apart from the decomposition schemas: browser analytics reads it, and
// importing it must not bring zod into the websites' consent script.
import { sourceText, msg, tr } from "@lictory/core/i18n/text";

const carriedPrefix = "Carried to revision ";
export const carriedApprovalReason = (revision: number) =>
  tr("Carried to revision {revision}: specification text unchanged", {
    revision,
  });
// Stored and compared in English; trServer translates it where it is shown.
export const supersededApprovalReason = sourceText(
  msg("Superseded by the merged pull request's approval"),
);
export const isCarriedApproval = (endReason: string | null | undefined) =>
  !!endReason &&
  (endReason.startsWith(carriedPrefix) ||
    endReason === supersededApprovalReason);
