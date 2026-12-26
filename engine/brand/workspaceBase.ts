/** Where this workspace lives on Lictory's origin: its pages, its API and its socket. */
export const workspaceBase =
  /^\/_workspace\/[^/]+/.exec(window.location.pathname)?.[0] ?? "";
