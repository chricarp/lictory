// Lictory Shift, the standalone software factory in its own repository: its
// name, its public addresses and what has not been tried yet. The website and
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
    "Tried so far, on arm64 Linux: jobs whose machine was killed, with agents that follow a script. And on a real GitLab server: a broken main branch taken through repair, review and approval, with a test making the agent's commits.",
  untried: [
    "Jobs with real model providers",
    "A merge on a real GitHub or GitLab server",
    "Entra ID and Okta tenants, Slack and Teams",
    "x86-64, macOS and Podman machines",
    "A security review by somebody else",
  ],
} as const;
