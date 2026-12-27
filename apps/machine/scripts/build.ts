// Packs what machines install: `bun scripts/build.ts [folder] [engine image]`.
//
// The folder (default `dist`) gets `machine.tar.gz` (one bundled program for Node 24 and newer, and
// its start script), `install.sh` and `release.json`, which names the version, the bundle's checksum
// and the engine image it was made with. Lictory's API hands these out. The same sources always give
// the same version.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { ENGINE_IMAGE } from "@lictory/machine/release";
import product from "../../../package.json";

const app = fileURLToPath(new URL("..", import.meta.url));
const [folder = join(app, "dist"), image = ENGINE_IMAGE] =
  process.argv.slice(2);
const out = resolve(folder);
if (image === ENGINE_IMAGE && !/@sha256:[a-f0-9]{64}$/.test(image))
  throw new Error("Pin the engine image by digest before building a release.");

const bundle = async (entry: string, define: Record<string, string> = {}) =>
  (
    await build({
      absWorkingDir: app,
      entryPoints: [entry],
      bundle: true,
      platform: "node",
      target: "node24",
      format: "esm",
      tsconfig: "tsconfig.json",
      // Only a checkout compiles anything when it runs.
      external: ["esbuild"],
      define,
      // `ws` is CommonJS and calls require().
      banner: {
        js: 'import { createRequire as requireFrom } from "node:module";\nconst require = requireFrom(import.meta.url);',
      },
      minifySyntax: true,
      minifyWhitespace: true,
      legalComments: "inline",
      write: false,
    })
  ).outputFiles[0]!.text;

const work = mkdtempSync(join(tmpdir(), "lictory-bundle-"));
try {
  const inside = await bundle("src/sandbox/inside.ts");
  writeFileSync(
    join(work, "machine.mjs"),
    await bundle("src/cli.ts", { LICTORY_LEASH: JSON.stringify(inside) }),
  );
  cpSync(join(app, "launch.sh"), join(work, "launch.sh"));
  chmodSync(join(work, "launch.sh"), 0o755);
  cpSync(join(app, "../../LICENSE"), join(work, "LICENSE"));

  const content = createHash("sha256").update(image);
  for (const name of readdirSync(work).sort())
    content.update(`\0${name}\0`).update(readFileSync(join(work, name)));
  const version = `${product.version}-${content.digest("hex").slice(0, 12)}`;
  writeFileSync(join(work, "release.json"), JSON.stringify({ version, image }));
  const packed = execFileSync(
    "tar",
    process.platform === "darwin"
      ? ["-cf", "-", ...readdirSync(work).sort()]
      : [
          "--sort=name",
          "--mtime=@0",
          "--owner=0",
          "--group=0",
          "--numeric-owner",
          "--mode=go-w,a+rX",
          "-cf",
          "-",
          ".",
        ],
    { cwd: work, maxBuffer: 2 ** 28 },
  );
  const archive = execFileSync("gzip", ["-n", "-9"], {
    input: packed,
    maxBuffer: 2 ** 28,
  });
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, "machine.tar.gz"), archive);
  for (const script of ["install.sh", "docker.sh"])
    cpSync(join(app, script), join(out, script));
  writeFileSync(
    join(out, "release.json"),
    JSON.stringify({
      version,
      image,
      sha256: createHash("sha256").update(archive).digest("hex"),
    }),
  );
  console.log(`${version}, ${(archive.length / 1e6).toFixed(1)} MB`);
} finally {
  rmSync(work, { recursive: true, force: true });
}
