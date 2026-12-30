import {
  msg,
  sourceText,
  tr,
  trc,
  type Message,
} from "@lictory/core/i18n/text";

// The summaries Lictory itself gives a revision. They are stored in English
// beside the ones people write, which stay as written.
const own: Message[] = [
  msg("Created", "revision"),
  msg("Accepted delivery breakdown", "revision"),
  msg("Accepted delivery breakdown change", "revision"),
  msg("Propose breakdown", "revision"),
  msg("Update the proposed breakdown", "revision"),
  msg("Merged suggestion", "revision"),
  msg("Main updated", "revision"),
];

export function revisionSummary(summary: string) {
  const found = own.find((text) => sourceText(text) === summary);
  if (found) return trc("revision", found);
  const revision = /^Revision (\d+)$/.exec(summary)?.[1];
  return revision ? tr("Revision {revision}", { revision }) : summary;
}
