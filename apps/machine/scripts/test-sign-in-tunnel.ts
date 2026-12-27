// The workspace integration test runs the machine in its own Node process.
import { readFileSync } from "node:fs";
import { readConfig } from "@lictory/machine/config";
import { processHost } from "@lictory/machine/sandbox/process";
import { SignIns } from "@lictory/machine/sign-ins";
import { startTunnels } from "@lictory/machine/tunnel";

const [url, dir, nodeId] = process.argv.slice(2);
if (!url || !dir || !nodeId) throw new Error("Missing test machine arguments");
const signIns = new SignIns({
  dir: dir + "/sign-ins",
  config: readConfig({ LICTORY_URL: url, LICTORY_MACHINE_DIR: dir }),
  host: processHost({ dir: dir + "/attempts", nodeId, engine: "none" }),
  agent: () => null,
});
const stop = startTunnels([url], readFileSync(0, "utf8"), {
  attempt: () => null,
  signIns,
});
process.on("SIGTERM", () => {
  stop();
  process.exit(signIns.report[0]?.state === "signed_in" ? 0 : 1);
});
