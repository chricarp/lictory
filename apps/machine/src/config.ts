import { cpus, homedir, hostname, totalmem } from "node:os";
import { join, resolve } from "node:path";
import { hostRule } from "@lictory/machine-protocol/network";
import { isolations } from "@lictory/machine-protocol/protocol";
import { z } from "zod";
import { egressModes } from "@lictory/machine/egress";
import { release } from "@lictory/machine/release";

const list = z
  .string()
  .default("")
  .transform((v) =>
    v
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
  );
const positive = z.coerce.number().positive();

/** A gigabyte stays for the machine itself. An agent and its builds want about four, and two cores. */
const usable = (memoryMb: number) => memoryMb - 1024;
export const jobsOn = (memoryMb: number, cores: number) =>
  Math.max(1, Math.min(16, cores >> 1, Math.floor(usable(memoryMb) / 4096)));
/** All jobs together never get more than the machine has. */
export const memoryOf = (memoryMb: number, jobs: number) =>
  Math.floor(Math.min(8192, usable(memoryMb) / jobs));

const defaultFolder = join(homedir(), ".lictory-machine");
/** Where this machine keeps what it knows, before all its settings are read. */
export const settingsFolder = () =>
  resolve(process.env.LICTORY_MACHINE_DIR ?? defaultFolder);

export const configSchema = z.object({
  LICTORY_URL: z.url().describe("Address of Lictory."),
  LICTORY_MACHINE_TUNNELS: list
    .pipe(z.array(z.url({ protocol: /^https?$/ })))
    .describe(
      "Direct URLs of all API replicas, separated by commas. Defaults to LICTORY_URL.",
    ),
  LICTORY_MACHINE_TOKEN: z
    .string()
    .optional()
    .describe(
      "One-time enrollment token. Needed once; the machine keeps its own credential after.",
    ),
  LICTORY_MACHINE_TOKEN_FILE: z
    .string()
    .optional()
    .describe(
      "File with the token instead. The machine removes it once it has joined.",
    ),
  LICTORY_MACHINE_NAME: z
    .string()
    .trim()
    .min(1)
    .max(80)
    .default(hostname().slice(0, 80)),
  LICTORY_MACHINE_DIR: z
    .string()
    .default(defaultFolder)
    .transform((v) => resolve(v))
    .describe(
      "Where the machine keeps its credential, repository mirrors and workspaces.",
    ),
  LICTORY_MACHINE_SLOTS: z.coerce
    .number()
    .int()
    .min(1)
    .max(128)
    .default(jobsOn(totalmem() / 2 ** 20, cpus().length))
    .describe(
      "Sessions that run at the same time. Default: as many as have 4 GB of memory and two cores each, 16 at most.",
    ),
  LICTORY_MACHINE_ISOLATION: z
    .enum(isolations)
    .default("container")
    .describe(
      "`container`. `process` is for developing Lictory: it holds no agent back, and has no services or images of a project.",
    ),
  LICTORY_MACHINE_PREFIX: z
    .string()
    .regex(/^[a-z][a-z0-9-]{0,39}$/)
    .default("lictory-machine")
    .describe(
      "Begins the names of the containers, volumes and images made here.",
    ),
  LICTORY_MACHINE_RUNTIME: z.enum(["docker", "podman"]).default("docker"),
  LICTORY_MACHINE_OCI_RUNTIME: z
    .string()
    .regex(/^[\w.-]+$/)
    .optional()
    .describe(
      "What starts session containers instead of runc, such as `runsc`. Docker must know it.",
    ),
  LICTORY_MACHINE_IMAGE: z
    .string()
    .default(release.image)
    .describe(
      "The engine's image. Default: the one this version was made with.",
    ),
  LICTORY_MACHINE_EGRESS: z
    .enum(egressModes)
    .default("public")
    .describe(
      "What sessions in containers reach. `public`: the internet, no private network. `allowlist`: only LICTORY_MACHINE_EGRESS_ALLOW. `open`: everything this machine reaches, unfiltered.",
    ),
  LICTORY_MACHINE_EGRESS_ALLOW: list
    .transform((rules) => rules.map((rule) => rule.toLowerCase()))
    .pipe(z.array(hostRule))
    .describe(
      "Hosts, separated by commas: example.com, *.example.com, example.com:8443, or `registries` for the common package registries. A host on a private network must be here by its whole name. Lictory is always reachable. Default with `allowlist`: `registries`.",
    ),
  LICTORY_MACHINE_MEMORY_MB: positive
    .optional()
    .describe(
      "Memory limit of one session's container. Default: its share of the machine, 8 GB at most.",
    ),
  LICTORY_MACHINE_CPUS: positive
    .default(4)
    // Docker starts no container that may use more cores than there are.
    .transform((cores) => Math.min(cores, cpus().length))
    .describe(
      "CPU limit of one session's container. The machine's cores at most.",
    ),
  LICTORY_MACHINE_PIDS: positive
    .default(4096)
    .describe("Process limit of one session's container."),
  LICTORY_MACHINE_ENGINE: z
    .string()
    .default("")
    .describe(
      "The engine's server, for `process` isolation. The container image brings its own.",
    ),
  LICTORY_MACHINE_PASS_ENV: list.describe(
    "Variables every engine gets from this machine, such as a cloud identity. Agents can read them.",
  ),
  LICTORY_MACHINE_NPMRC: z
    .string()
    .optional()
    .describe(
      "File with npm settings for installing coding agents here, such as another registry and its credential. Wins over the organization's registry. Sessions do not see it.",
    ),
  LICTORY_MACHINE_MIN_DISK_MB: positive
    .default(5000)
    .describe("Takes no work below this much free disk."),
  LICTORY_MACHINE_CHECKPOINT_SECONDS: positive.default(180),
  LICTORY_MACHINE_UPDATES: z
    .enum(["true", "false"])
    .default("true")
    .transform((v) => v === "true")
    .describe(
      "Takes Lictory's version of the machine when it changes. Needs the installed service.",
    ),
  LICTORY_MACHINE_UPDATE_WAIT_MINUTES: z.coerce
    .number()
    .nonnegative()
    .default(30)
    .describe(
      "How long an update waits for running sessions. Then it saves them and gives them back.",
    ),
  LICTORY_MACHINE_INSTALL: z
    .string()
    .optional()
    .describe(
      "Set by the installed service: the folder with the machine's versions.",
    ),
  LICTORY_MACHINE_SETUP_MINUTES: positive
    .default(30)
    .describe("Time limit of a project's setup command."),
});
export type Config = z.infer<typeof configSchema> & {
  LICTORY_MACHINE_MEMORY_MB: number;
};

export function readConfig(env: NodeJS.ProcessEnv = process.env): Config {
  // An empty variable means unset.
  const parsed = configSchema.safeParse(
    Object.fromEntries(Object.entries(env).filter(([, v]) => v !== "")),
  );
  if (parsed.success)
    return {
      ...parsed.data,
      LICTORY_MACHINE_MEMORY_MB:
        parsed.data.LICTORY_MACHINE_MEMORY_MB ??
        memoryOf(totalmem() / 2 ** 20, parsed.data.LICTORY_MACHINE_SLOTS),
    };
  throw new Error(
    `Configuration is not valid:\n${parsed.error.issues.map((i) => `  ${i.path.join(".")}: ${i.message}`).join("\n")}`,
  );
}
