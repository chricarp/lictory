// Where the website sends visitors. Lictory is self-hosted: there is no hosted
// workspace to sign up for. Getting started means trying it on your own
// computer with one command; installing it on the team's server comes second,
// then the source code. Client components use it: import only pure data.

/** The documentation, docs.lictory.com. */
export const docsUrl = "https://docs.lictory.com";

/** The documentation's laptop trial, the primary call to action. */
export const tryUrl = `${docsUrl}/self-hosting/try`;

/** The server installation guide, the step after a trial. */
export const installUrl = `${docsUrl}/self-hosting/install`;

/** The commands of the trial and of the server installation (their docs pages
    explain what each does first). */
const scripts =
  "https://raw.githubusercontent.com/chricarp/lictory/main/deploy";
export const tryCommand = `curl -fsSL ${scripts}/try.sh | sh`;
export const installCommand = `curl -fsSL ${scripts}/get.sh | sudo sh\nsudo lictory install`;

/** The source repository. */
export const repositoryUrl = "https://github.com/chricarp/lictory";

export const getStartedLabel = "Get started";
export const tryLabel = "Try it now";
export const installLabel = "Install on a server";
export const repositoryLabel = "GitHub";

/** The desktop app of the newest stable release. */
export const downloadPath = "/download";
export const downloadLabel = "Download";

/** The documentation of the desktop app, machines and crews. */
export const desktopDocsUrl = `${docsUrl}/basics/desktop`;
export const machineDocsUrl = `${docsUrl}/factory/machines`;
export const crewDocsUrl = `${docsUrl}/factory/crew`;
