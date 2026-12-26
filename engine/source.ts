import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import upstream from "./upstream.json";

const patch = join(import.meta.dirname, "dependencies.patch");

/**
 * T3 Code at the commit of upstream.json, with our dependency fixes, installed and built.
 * It stays outside this repository, or its packages would find ours, and is built once for
 * each commit and patch.
 */
export function source(): string {
  const id = createHash("sha256")
    .update(upstream.commit)
    .update(readFileSync(patch))
    .digest("hex")
    .slice(0, 12);
  const cache = process.env.XDG_CACHE_HOME ?? join(homedir(), ".cache");
  const root = join(cache, "lictory/engine", `${upstream.tag}-${id}`);
  const done = join(root, ".lictory-built");
  if (existsSync(done)) return root;
  rmSync(root, { recursive: true, force: true });
  mkdirSync(root, { recursive: true });
  // Nothing of the caller's environment gets into the build: settings of T3 Code's hosted
  // services would.
  const env = { PATH: process.env.PATH, HOME: process.env.HOME, CI: "1" };
  const run = (command: string, ...args: string[]) =>
    execFileSync(command, args, { cwd: root, env, stdio: "inherit" });
  run("git", "init", "--quiet");
  run(
    "git",
    "fetch",
    "--quiet",
    "--depth=1",
    upstream.repository,
    upstream.commit,
  );
  run("git", "checkout", "--quiet", "--detach", upstream.commit);
  run("git", "apply", patch);
  run(
    "pnpm",
    "install",
    "--frozen-lockfile",
    ...[
      "t3...",
      "@t3tools/web...",
      "@t3tools/monorepo",
      "@t3tools/scripts...",
    ].flatMap((name) => ["--filter", name]),
  );
  run(join(root, "node_modules/.bin/vp"), "run", "--filter", "t3", "build");
  writeFileSync(done, "");
  return root;
}
