// Lictory Shift, the standalone software factory in its own repository: its
// name, its public addresses and what has not been proven yet. The website and
// the documentation read them from here, so a rename or a first release is one
// edit. It sits in packages/ui because a change there redeploys both sites.
// Pure data with no imports: client components may use it.

export const shift = {
  name: "Lictory Shift",
  repositoryUrl: "https://github.com/chricarp/lictory-shift",
  /** The hub's image; the engine agents run in has its own. */
  image: "ghcr.io/chricarp/lictory-shift",
  engineImage: "ghcr.io/chricarp/lictory-shift-engine",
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
  summary: `${shift.name} is new and has no release yet.`,
  tested:
    "Its tests run whole jobs on arm64 Linux with a stand-in model provider and code host, including machines that are killed or cut off mid-job.",
  unproven: [
    "Real model providers, from first prompt to pushed branch",
    "Merges on real GitHub and GitLab repositories",
    "Single sign-on with a real identity provider",
    "x86-64 machines, Podman and macOS",
    "Several hubs side by side",
    "The release workflows, and months of running",
  ],
} as const;
