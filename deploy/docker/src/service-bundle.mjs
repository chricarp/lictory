// Bundles one server process (API, worker, collaboration) for Node 24: its
// sources, the workspace packages and the npm packages it imports, as ESM
// files in <outdir>. A process then loads only the code it runs: tree shaking
// drops what nothing imports, and every `import()` becomes a chunk that is
// read and evaluated on first use (an AI provider's SDK, email rendering),
// never at startup. Only packages with native binaries stay external; the
// image traces them from node_modules (deploy/docker/trace-runtime.mjs).
//
// Source maps keep production stack traces mapped (`node
// --enable-source-maps`); they hold positions and names, not the sources.
// The bundled packages' license comments go to <file>.LEGAL.txt beside each
// file, which the image ships and no process loads.
import { rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { build } from "esbuild";

/** Packages that load a platform-specific native binary at runtime. */
export const nativePackages = ["sharp", "@firecrawl/anydoc"];

// Bundled CommonJS packages call require() and read __dirname; ESM output
// has neither, so every file defines them for its own location.
const commonJsShim = `import { createRequire as __lictoryRequire } from "node:module";
import { dirname as __lictoryDirname } from "node:path";
import { fileURLToPath as __lictoryPath } from "node:url";
const require = __lictoryRequire(import.meta.url);
const __filename = __lictoryPath(import.meta.url);
const __dirname = __lictoryDirname(__filename);`;

/**
 * @param {string} appDirectory the service's directory (apps/<name>)
 * @param {Record<string, string>} entryPoints output name → source file
 * @param {string} outdir
 */
export async function bundleService(appDirectory, entryPoints, outdir) {
  const directory = resolve(appDirectory, outdir);
  // Chunk names carry content hashes: remove the previous build's files.
  rmSync(join(directory, "chunks"), { recursive: true, force: true });
  for (const name of Object.keys(entryPoints))
    for (const suffix of [".js", ".js.map", ".js.LEGAL.txt"])
      rmSync(join(directory, name + suffix), { force: true });
  await build({
    absWorkingDir: appDirectory,
    entryPoints,
    outdir: directory,
    bundle: true,
    splitting: true,
    chunkNames: "chunks/[name]-[hash]",
    platform: "node",
    target: "node24",
    format: "esm",
    external: nativePackages,
    banner: { js: commonJsShim },
    tsconfig: "tsconfig.json",
    jsx: "automatic",
    minifyWhitespace: true,
    minifySyntax: true,
    sourcemap: true,
    sourcesContent: false,
    legalComments: "external",
    logLevel: "info",
  });
}
