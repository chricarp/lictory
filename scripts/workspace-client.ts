// Takes the page of live workspaces out of the engine image, for development
// and tests; the Docker image does the same in a stage of its own.
// Usage: bun run workspace:client [engine image] [folder]
// Without an image it takes the one that machines run.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, renameSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ENGINE_IMAGE } from "@lictory/machine/release";

const [
  image = ENGINE_IMAGE,
  folder = fileURLToPath(
    new URL("../apps/api/workspace-client", import.meta.url),
  ),
] = process.argv.slice(2);
const out = resolve(folder);
const docker = (...args: string[]) =>
  execFileSync("docker", args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
  }).trim();

const next = `${out}.next`;
rmSync(next, { recursive: true, force: true });
mkdirSync(dirname(out), { recursive: true });
const container = docker("create", image);
try {
  docker("cp", `${container}:/opt/engine/apps/server/dist/client`, next);
} finally {
  docker("rm", container);
}
if (!existsSync(join(next, "workspace.json"))) {
  rmSync(next, { recursive: true });
  console.error(`${image} has no page for Lictory. Name an engine that does.`);
  process.exit(1);
}
rmSync(out, { recursive: true, force: true });
renameSync(next, out);
console.log(`${out} from ${image}`);
