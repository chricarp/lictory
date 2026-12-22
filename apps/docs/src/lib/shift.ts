import { shift } from "@lictory/ui/shift";

// Commands of the Shift section that name its repository or images. The
// addresses come from packages/ui/src/shift.ts, so a rename is one edit.

const directory = shift.repositoryUrl.split("/").at(-1)!;
const setup = `sh ${directory}/shift/deploy/setup.sh`;
const clone = `git clone --depth 1 ${shift.repositoryUrl}`;
const url = "https://shift.example.com";

export const shiftCommands = {
  try: { lang: "sh", code: `${clone}\n${setup} http://localhost:4800` },
  install: { lang: "sh", code: `${clone}\n${setup} ${url} --proxy` },
  "install-own-proxy": { lang: "sh", code: `${clone}\n${setup} ${url}` },
  "setup-again": { lang: "sh", code: `${setup} ${url} --proxy` },
  update: {
    lang: "sh",
    code: `cd ${directory} && git pull
docker compose --project-directory shift/deploy pull
sh shift/deploy/setup.sh ${url} --proxy`,
  },
  "engine-image": {
    lang: "docker",
    code: `FROM ${shift.engineImage}:latest
USER root
RUN apt-get update && apt-get install -y openjdk-21-jdk-headless
USER shift`,
  },
  cli: {
    lang: "sh",
    code: `${clone}
cd ${directory}/shift && pnpm install
alias lictory-shift="node $PWD/cli/src/main.ts"
lictory-shift login ${url}`,
  },
} as const;

export type ShiftCommandName = keyof typeof shiftCommands;

/** Pages of the repository the documentation links to. */
export const shiftLinks = {
  source: shift.repositoryUrl,
  advisories: `${shift.repositoryUrl}/security/advisories/new`,
} as const;

export type ShiftLinkName = keyof typeof shiftLinks;
