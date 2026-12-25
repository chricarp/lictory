import { shiftTry } from "@lictory/marketing/components/shift/content";
import { shiftDocsUrl } from "@lictory/marketing/lib/get-started";
import { absoluteUrl } from "@lictory/marketing/lib/site";
import { shift, shiftForkNotice, shiftStatus } from "@lictory/ui/shift";
import {
  shiftCommands,
  shiftFiles,
  shiftReleaseUrl,
} from "@lictory/ui/shift-release";

// The copy of /shift/download, also published as Markdown. The facts are those
// of shift/docs/install.md in Shift's repository.

export const shiftTrial = {
  after:
    "It prints a link to a console on this computer. The first start downloads about 1.5 GB. Nobody has tried it on a Mac yet.",
  caution:
    "Only for trying: the container that runs the agents controls this computer’s Docker, which on Linux is as good as root. The agents never see Docker.",
} as const;

export const shiftServer = {
  title: "Install on a server",
  lead: "Shift is a hub and one or more machines, where the agents work. One server can be both to begin with. In production keep them apart: a machine runs code nobody has reviewed yet.",
  needs: [
    {
      title: "Hub",
      body: "Linux with systemd, Docker Compose, curl and gh 2.102 or newer. 1 GB of memory, 5 GB of disk.",
    },
    {
      title: "Machine",
      body: "Linux with systemd, Docker, git and curl. 4 GB of memory, 20 GB of disk. The console shows the command that adds it.",
    },
  ],
  before:
    "Point a name at the server, open ports 80 and 443, and put the name into the last line:",
  after:
    "gh is GitHub’s command line. It confirms that Shift’s release workflow built the file; if it does not, nothing is installed. It needs no account for that. A version before 2.102 can accept a file it should refuse, and Ubuntu 24.04 has an older one.",
} as const;

export const shiftInstallGuideUrl = `${shiftDocsUrl}/install#on-a-server`;
export const shiftGhUrl = "https://cli.github.com";
export const shiftCosignUrl = `${shift.repositoryUrl}/blob/main/shift/docs/security.md#what-a-release-is-made-of`;

export const shiftCheck = {
  title: "Check a file",
  checksums:
    "For lictory-shift.tar.gz and try.sh, with SHA256SUMS in the same folder. On a Mac write shasum -a 256 instead of sha256sum:",
  attestation:
    "With gh 2.102 or newer and attestation.json in the same folder. It covers every other file; change the name to check one:",
} as const;

const code = (command: string) => `\`\`\`sh\n${command}\n\`\`\``;

export const shiftDownloadMarkdown =
  () => `${shiftStatus.summary} [What has and has not been tried](${absoluteUrl(`${shift.path}.md`)}).

## ${shiftTry.title}

${shiftTry.lead}

${code(shiftCommands.try)}

${shiftTrial.after} ${shiftTrial.caution}

To remove it:

${code(shiftCommands["try-remove"])}

## ${shiftServer.title}

${shiftServer.lead}

${shiftServer.needs.map(({ title, body }) => `- **${title}.** ${body}`).join("\n")}

${shiftServer.before}

${code(shiftCommands.install)}

${shiftServer.after} Newer: ${shiftGhUrl}. The next steps: [installation guide](${shiftInstallGuideUrl}).

## Files

${[...shiftFiles.installation, ...shiftFiles.proof]
  .map(
    ({ file, href, label, detail }) =>
      `- [${file}](${href}): ${label}. ${detail}`,
  )
  .join("\n")}

These are links to the newest stable release: ${shiftReleaseUrl}

## ${shiftCheck.title}

${shiftCheck.checksums}

${code(shiftCommands.checksums)}

${shiftCheck.attestation}

${code(shiftCommands.verify)}

[With cosign instead](${shiftCosignUrl}).

${shiftForkNotice}`;
