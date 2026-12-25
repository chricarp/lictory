// Lictory Shift, the standalone software factory in its own repository: its
// name, its public addresses and what has not been tried yet. The website and
// the documentation read them from here, so a rename is one edit. It sits in
// packages/ui because a change there redeploys both sites. Its release files
// and commands are in shift-release.ts.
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
  summary: `${shift.name} is new.`,
  tested:
    "Tried so far, with agents that follow a script: jobs whose machine was killed, and on a real GitLab server (Community Edition 19.7) the whole way from a job to its merge, also for people's merge requests and a broken main branch.",
  untried: [
    "Jobs with real model providers",
    "A Claude, ChatGPT or Copilot plan: finishing a sign-in, a job on it, its login renewing itself, signing out at the vendor",
    "GitHub, gitlab.com and GitLab's paid features",
    "Entra ID, Okta, Slack and Teams",
    "A managed PostgreSQL",
    "A real Tailscale network",
    "macOS, Podman, gVisor and Kata",
    "A security test by somebody else",
  ],
} as const;
