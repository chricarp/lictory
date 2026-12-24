// The commands the add-runner dialog shows: the installer of the latest
// release (apps/runner/install.sh and install.ps1, published as
// lictory-runner-install.sh and .ps1) installs the runner of this server's
// own release, checks it against the release's SHA256SUMS, registers it and
// keeps it running. See docs/operations/releases.md#runner-and-desktop-app.

export const RUNNER_RELEASES =
  "https://github.com/chricarp/lictory/releases/latest/download";

export type RunnerSystem = "linux" | "macos" | "windows";

// Versions that have a GitHub release: stable and nightly.
const releaseVersion = /^\d+\.\d+\.\d+(-nightly\.\d{8}\.\d+)?$/;

/**
 * The install command for one system. `version` is the server's; without a
 * release version (an unknown build) the installer takes the latest stable
 * release.
 */
export function runnerInstallCommand(
  system: RunnerSystem,
  server: string,
  token: string,
  version: string | undefined,
): string {
  const pinned = version && releaseVersion.test(version) ? version : undefined;
  if (system === "windows")
    return [
      `& ([scriptblock]::Create((irm ${RUNNER_RELEASES}/lictory-runner-install.ps1))) \``,
      `  ${pinned ? `-Version ${pinned} ` : ""}-Url ${server} -Token ${token} -Service`,
    ].join("\n");
  // Downloaded, then run: `curl … | sh` reports success when the download
  // fails, because sh runs the empty script it receives.
  return [
    `curl -fsSLO ${RUNNER_RELEASES}/lictory-runner-install.sh &&`,
    `  sh lictory-runner-install.sh ${pinned ? `--version ${pinned} ` : ""}--url ${server} --token ${token} --service`,
  ].join("\n");
}

// Shift's address as typed, reduced to its origin; null when it is not one.
export function shiftAddress(value: string) {
  const text = value.trim();
  const url = /^https?:\/\//i.test(text) ? text : `https://${text}`;
  if (!URL.canParse(url)) return null;
  const { origin, hostname } = new URL(url);
  return hostname.includes(".") || hostname === "localhost" ? origin : null;
}

// Opens Shift's Lictory settings filled in. The token stays in the fragment,
// which browsers send to no server and no log holds.
export function shiftConnectLink(shift: string, server: string, token: string) {
  const fragment = new URLSearchParams({ url: server, token });
  return `${shift}/settings/lictory#${fragment.toString()}`;
}

// "in 60 minutes (at 14:32)": when a one-time token stops working.
export function expiresIn(iso: string, now = Date.now()) {
  const minutes = Math.max(0, Math.round((Date.parse(iso) - now) / 60_000));
  const at = new Date(iso).toLocaleTimeString(undefined, {
    hour: "2-digit",
    minute: "2-digit",
  });
  if (minutes < 1) return `in less than a minute (at ${at})`;
  return `in ${minutes} minute${minutes === 1 ? "" : "s"} (at ${at})`;
}
