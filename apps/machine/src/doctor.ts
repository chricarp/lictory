import { LictoryClient, isLictoryError } from "@lictory/machine/client";
import type { Config } from "@lictory/machine/config";
import { reason } from "@lictory/machine/log";
import { say } from "@lictory/machine/output";
import { plainEnvironment } from "@lictory/machine/environment";
import { run } from "@lictory/machine/proc";
import { containerHost } from "@lictory/machine/sandbox/container";
import { processHost } from "@lictory/machine/sandbox/process";
import { State } from "@lictory/machine/state";

/** Checks what sessions need here, one line each. False when something does not work. */
export async function doctor(config: Config): Promise<boolean> {
  const state = new State(config.LICTORY_MACHINE_DIR);
  let fine = true;
  const check = async (what: string, look: () => Promise<string>) => {
    try {
      say(`ok    ${what}: ${await look()}`);
    } catch (error) {
      fine = false;
      say(`fails ${what}: ${reason(error)}`);
    }
  };
  const identity = await state.identity();
  await check("Lictory", async () => {
    if (!identity) throw new Error("This machine is not connected.");
    await new LictoryClient(identity.url, identity.credential)
      .plans()
      .catch((error) => {
        throw isLictoryError(error, "unauthorized")
          ? new Error(
              `${identity.url} no longer knows this machine. Add it again.`,
            )
          : error;
      });
    return `${identity.url} knows this machine`;
  });
  await check("Git", async () => {
    const found = await run(["git", "--version"], {
      env: plainEnvironment(),
      timeoutMs: 20_000,
    });
    if (found.code !== 0) throw new Error("Install git.");
    return found.stdout.trim();
  });
  const nodeId = identity?.nodeId ?? "new";
  const host =
    config.LICTORY_MACHINE_ISOLATION === "container"
      ? containerHost({ config, nodeId })
      : processHost({
          dir: state.attempts,
          nodeId,
          engine: config.LICTORY_MACHINE_ENGINE,
        });
  await check("Sessions", async () => {
    await host.check();
    return host.isolation === "container"
      ? "a session's container starts here"
      : "they run as this user, without a container";
  });
  await check("Disk", async () => {
    const free = await state.freeDiskMb(host);
    if (free < config.LICTORY_MACHINE_MIN_DISK_MB)
      throw new Error(
        `${free} MB are free. It takes no work below ${config.LICTORY_MACHINE_MIN_DISK_MB} MB.`,
      );
    return `${free} MB free`;
  });
  return fine;
}
