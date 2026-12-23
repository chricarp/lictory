// Lictory Shift, the standalone software factory in its own repository: its
// name, its public addresses and what has not been proven yet. The website and
// the documentation read them from here, so a rename or a first release is one
// edit. It sits in packages/ui because a change there redeploys both sites.
// Pure data with no imports: client components may use it.

export const shift = {
  name: "Lictory Shift",
  repositoryUrl: "https://github.com/chricarp/lictory-shift",
  /** The same path on lictory.com and docs.lictory.com. */
  path: "/shift",
  license: "MIT",
} as const;

/** Said wherever the product is introduced: the fork's trademark notice. */
export const shiftForkNotice = `${shift.name} includes an unofficial fork of T3 Code. It is not affiliated with, endorsed by or maintained by T3 Tools, Inc.`;

/**
 * What a reader must know before relying on it. Remove an entry only when it
 * has been tried for real; remove the constant's readers when none is left.
 */
export const shiftStatus = {
  summary: `${shift.name} is new. There is no release to download yet.`,
  tested:
    "Tried so far, on arm64 Linux: machines killed in the middle of a job, and a broken main branch taken through repair, review and approval on a real GitLab server. The agents followed a script.",
  unproven: [
    "Real model providers",
    "A merge on github.com",
    "Entra ID and Okta tenants, Slack and Teams",
    "x86-64, macOS and Podman machines",
    "A security review by somebody else",
  ],
} as const;
