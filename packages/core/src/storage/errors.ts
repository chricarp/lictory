import { msg, sourceText } from "@lictory/core/i18n/text";

export class StorageConfigurationError extends Error {}

// What people read where they would attach a file on a server without file
// storage (the default of a self-hosted install): why, who changes it and
// what works meanwhile. Shared by the editors, the attachment list and the
// API's refusal so every surface says the same. Product people read it,
// so it names who acts, not the operator's command (the self-hosting
// documentation has that).
export const ATTACHMENTS_UNAVAILABLE = sourceText(
  msg(
    "Link to files until your server administrator sets up storage for attachments.",
  ),
);
