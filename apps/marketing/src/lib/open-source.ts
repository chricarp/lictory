import { repositoryUrl } from "@lictory/marketing/lib/get-started";

/** Shared public copy for source links, metadata and the FAQ. */
export const openSource = {
  /** Above the landing page's headline. */
  eyebrow: "Open source (MIT) · Self-hosted",
  summary: "Lictory is open source.",
  detail: "MIT licensed, every feature included, on your own server.",
  repositoryUrl,
} as const;
