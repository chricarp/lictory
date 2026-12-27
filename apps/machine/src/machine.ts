import { arch, cpus, freemem, hostname, platform, totalmem } from "node:os";
import {
  NODE_PROTOCOL,
  type MachineReport,
} from "@lictory/machine-protocol/protocol";
import type { CodingTool as Harness } from "@lictory/machine-protocol/profiles";
import type { Config } from "@lictory/machine/config";
import { programs } from "@lictory/machine/engine/harness";
import { preload } from "@lictory/machine/engine/upstream";
import { release } from "@lictory/machine/release";
import type { RunResult } from "@lictory/machine/proc";
import type { SandboxHost } from "@lictory/machine/sandbox/sandbox";

/** What jobs can use here: looked up where they will run, so Lictory never sends one that cannot start. */
export async function inspect(
  host: SandboxHost,
  [node, ...engine]: [string, ...string[]],
): Promise<Pick<MachineReport, "engineVersion" | "harnesses">> {
  const versionIn = ({ stdout, stderr }: RunResult) =>
    (
      /\d+\.\d+(?:[\w.+-]*\w)?/.exec(`${stdout}\n${stderr}`)?.[0] ?? "unknown"
    ).slice(0, 80);
  // As in a job, so an image that does not fit this version ends the start, and an update goes back.
  const changes = `data:text/javascript;base64,${Buffer.from(preload()).toString("base64")}`;
  const started = await host.probe([
    node,
    `--import=${changes}`,
    ...engine,
    "--version",
  ]);
  if (started.code !== 0)
    throw new Error(
      `The engine does not start. ${/^Error: (.*)$/m.exec(started.stderr)?.[1] ?? started.stderr.trim().slice(-300)}`,
    );
  const engineVersion = versionIn(started);
  const harnesses: MachineReport["harnesses"] = [];
  // Lictory's image has none. One of the operator's own may.
  const { stdout } = await host.probe([
    "sh",
    "-c",
    'for p in "$@"; do ! command -v "$p" >/dev/null || echo "$p"; done',
    "sh",
    ...Object.values(programs),
  ]);
  const there = new Set(stdout.split("\n"));
  // One after another: each may start a container.
  for (const [id, program] of Object.entries(programs) as [Harness, string][]) {
    if (!there.has(program)) continue;
    const found = await host.probe([program, "--version"]).catch(() => null);
    if (found?.code === 0) harnesses.push({ id, version: versionIn(found) });
  }

  return { engineVersion, harnesses };
}

export function report(
  config: Config,
  found: Pick<MachineReport, "engineVersion" | "harnesses">,
  freeDiskMb: number,
): MachineReport {
  const mb = (bytes: number) => Math.floor(bytes / 2 ** 20);
  return {
    protocol: NODE_PROTOCOL,
    version: release.version,
    hostname: hostname().slice(0, 200),
    os: platform(),
    arch: arch(),
    cpus: Math.max(1, cpus().length),
    memoryMb: mb(totalmem()),
    freeMemoryMb: mb(freemem()),
    freeDiskMb,
    slots: config.LICTORY_MACHINE_SLOTS,
    isolation: config.LICTORY_MACHINE_ISOLATION,
    hostsLimited:
      config.LICTORY_MACHINE_ISOLATION === "container" &&
      config.LICTORY_MACHINE_EGRESS === "allowlist",
    ...found,
  };
}
