import { shift } from "@lictory/ui/shift";

/** Pages of Shift's repository the documentation links to. */
export const shiftLinks = {
  source: shift.repositoryUrl,
  advisories: `${shift.repositoryUrl}/security/advisories/new`,
} as const;

export type ShiftLinkName = keyof typeof shiftLinks;
