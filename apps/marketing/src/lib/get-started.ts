// Where the website sends visitors. Lictory is self-hosted: there is no hosted
// workspace to sign up for. Getting started means trying it on your own
// computer with one command; installing it on the team's server comes second,
// then the source code. Client components use it: import only pure data.
import { shift } from "@lictory/ui/shift";

/** The documentation, docs.lictory.com. */
export const docsUrl = "https://docs.lictory.com";

/** The documentation's laptop trial, the primary call to action. */
export const tryUrl = `${docsUrl}/self-hosting/try`;

/** The server installation guide, the step after a trial. */
export const installUrl = `${docsUrl}/self-hosting/install`;

/** The source repository. */
export const repositoryUrl = "https://github.com/chricarp/lictory";

export const getStartedLabel = "Get started";
export const installLabel = "Install on a server";
export const repositoryLabel = "GitHub";

/** The desktop app and lictory-runner of the newest stable release. */
export const downloadPath = "/download";
export const downloadLabel = "Download";

/** The documentation of the desktop app and of runners. */
export const desktopDocsUrl = `${docsUrl}/basics/desktop`;
export const runnerDocsUrl = `${docsUrl}/factory/machines`;

/** Lictory Shift, the standalone software factory: its page and its docs. */
export const shiftPath = shift.path;
export const shiftLabel = "Shift";
export const shiftDocsUrl = `${docsUrl}${shift.path}`;
export const shiftDownloadPath = `${shift.path}/download`;
