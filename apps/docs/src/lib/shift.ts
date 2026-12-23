import { shift } from "@lictory/ui/shift";

// Commands of the Shift section that name its repository or images. The
// addresses come from packages/ui/src/shift.ts, so a rename is one edit.

const release = `${shift.repositoryUrl}/releases/latest/download`;

export const shiftCommands = {
  try: { lang: "sh", code: `curl -fsSL ${release}/try.sh | sh` },
  "try-remove": {
    lang: "sh",
    code: `curl -fsSL ${release}/try.sh | sh -s -- --remove`,
  },
  install: {
    lang: "sh",
    code: `curl -fsSL ${release}/lictory-shift.tar.gz | sudo tar xz -C /opt
cd /opt/lictory-shift
sudo sh setup.sh https://shift.example.com --proxy`,
  },
} as const;

/** Shown with every command above. With the first release, remove both lines and their readers. */
export const shiftNoRelease = "No release yet";
export const shiftNoReleaseNote =
  "This page is about a running hub. There is no release to install one from.";

export type ShiftCommandName = keyof typeof shiftCommands;

/** Pages of the repository the documentation links to. */
export const shiftLinks = {
  source: shift.repositoryUrl,
  advisories: `${shift.repositoryUrl}/security/advisories/new`,
} as const;

export type ShiftLinkName = keyof typeof shiftLinks;
