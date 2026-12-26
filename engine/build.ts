// Builds the image that sessions run in: `bun run engine [tag] [docker build arguments]`.
// `bun run engine --lock` writes pnpm-lock.yaml again after a dependency changed.
// See docs/operations/engine.md.
import { spawnSync } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bundledPackages, writeContents } from "./contents";
import { source } from "./source";

const here = import.meta.dirname;
const root = source();
const server = join(root, "apps/server");

/** What the bundle loads from disk. Speech and dictation have no use in a job and stay out. */
const externals = [
  "@cursor/sdk",
  "@ff-labs/fff-node",
  "ffi-rs",
  "koffi",
  "node-pty",
  "playwright-core",
  "undici",
  "zod",
];

type Workspace = {
  overrides: Record<string, string>;
  catalog: Record<string, string>;
  patchedDependencies: Record<string, string>;
  minimumReleaseAgeExclude?: string[];
};
const { parse } = createRequire(join(server, "package.json"))("yaml") as {
  parse: (text: string) => Workspace;
};
const workspace = parse(
  readFileSync(join(root, "pnpm-workspace.yaml"), "utf8"),
);
const { version, dependencies } = JSON.parse(
  readFileSync(join(server, "package.json"), "utf8"),
) as {
  version: string;
  dependencies: Record<string, string>;
};
const wanted = Object.fromEntries(
  externals.map((name) => {
    // The patches fit exactly the versions the overrides name.
    const asked =
      dependencies[name] && (workspace.overrides[name] ?? dependencies[name]);
    const found = asked?.startsWith("catalog:")
      ? workspace.catalog[name]
      : asked;
    if (!found)
      throw new Error(
        `The engine no longer depends on ${name}. Update engine/build.ts.`,
      );
    return [name, found];
  }),
);
const patches = Object.fromEntries(
  Object.entries(workspace.patchedDependencies).filter(
    ([spec]) => wanted[spec.replace(/@[^@]+$/, "")],
  ),
);

const bundled = [server, join(root, "apps/web")].flatMap((app) =>
  bundledPackages(join(app, "dist")),
);
const branded = spawnSync("node", [join(here, "brand/build.mjs"), root], {
  stdio: "inherit",
});
if (branded.status !== 0)
  throw new Error("Could not build the workspace client.");
const context = mkdtempSync(join(tmpdir(), "lictory-engine-"));
try {
  const app = join(context, "apps/server");
  mkdirSync(app, { recursive: true });
  cpSync(join(here, "brand/dist"), join(app, "dist"), {
    recursive: true,
    filter: (path) => !path.endsWith("/node_modules"),
  });
  writeFileSync(
    join(app, "package.json"),
    JSON.stringify({ name: "t3", version, type: "module" }),
  );
  writeContents(join(app, "bundled"), bundled);
  cpSync(join(root, "LICENSE"), join(context, "LICENSE"));
  for (const path of Object.values(patches))
    cpSync(join(root, decodeURIComponent(path)), join(context, path), {
      force: true,
    });
  writeFileSync(
    join(context, "package.json"),
    JSON.stringify({
      name: "engine",
      private: true,
      type: "module",
      dependencies: wanted,
    }),
  );
  // JSON is YAML.
  writeFileSync(
    join(context, "pnpm-workspace.yaml"),
    JSON.stringify({
      nodeLinker: "hoisted",
      allowBuilds: { koffi: false, "node-pty": true },
      patchedDependencies: patches,
      minimumReleaseAgeExclude: workspace.minimumReleaseAgeExclude ?? [],
    }),
  );
  const lock = "pnpm-lock.yaml";
  const run = (command: string, ...args: string[]) =>
    (process.exitCode =
      spawnSync(command, args, { cwd: context, stdio: "inherit" }).status ?? 1);
  const [tag = "lictory-engine:dev", ...rest] = process.argv.slice(2);
  if (tag === "--lock") {
    if (run("pnpm", "install", "--lockfile-only") === 0)
      cpSync(join(context, lock), join(here, lock));
  } else {
    cpSync(join(here, lock), join(context, lock));
    cpSync(join(here, "Dockerfile"), join(context, "Dockerfile"));
    run("docker", "buildx", "build", "--tag", tag, ...rest, ".");
  }
} finally {
  rmSync(context, { recursive: true, force: true });
}
