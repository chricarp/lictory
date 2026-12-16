// Bundles one server process (API, worker, collaboration) for Node 24: its
// sources, the workspace packages and the npm packages it imports, as ESM
// files in <outdir>. A process then loads only the code it runs: tree shaking
// drops what nothing imports, and every `import()` becomes a chunk that is
// read and evaluated on first use (an AI provider's SDK, email rendering),
// never at startup. Only packages with native binaries stay external
// (native-packages.mjs); the image installs them for its platform. The build
// fails if anything else would be left for node_modules.
//
// Source maps keep production stack traces mapped (`node
// --enable-source-maps`); they hold positions and names, not the sources.
// The bundled packages' license comments go to <file>.LEGAL.txt beside each
// file, which the image ships and no process loads. Regular expressions are
// escaped to Latin-1 so that V8 holds each file's source at one byte a
// character (latin1-sources.mjs). `import()` of a CommonJS package keeps
// Node's named exports (commonjs-exports.mjs).
import { rmSync } from "node:fs";
import { isBuiltin } from "node:module";
import { join, resolve } from "node:path";
import { build } from "esbuild";
import { commonJsExports } from "./commonjs-exports.mjs";
import { keepLatin1 } from "./latin1-sources.mjs";
import { nativePackages } from "./native-packages.mjs";
import {
  packageName,
  serviceBundleOptional,
} from "./optional-dependencies.mjs";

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
  const { metafile } = await build({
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
    metafile: true,
    plugins: [commonJsExports],
    logLevel: "info",
  });
  // What stays external must be a builtin, a native package or an optional
  // import that sits in try/catch.
  const allowed = new Set([...nativePackages, ...serviceBundleOptional]);
  const unexpected = new Set();
  for (const output of Object.values(metafile.outputs))
    for (const { path, external } of output.imports)
      if (external && !isBuiltin(path) && !allowed.has(packageName(path)))
        unexpected.add(path);
  if (unexpected.size)
    throw new Error(
      `The bundle in ${directory} leaves ${[...unexpected].join(", ")} to node_modules, which the image does not ship. Let esbuild bundle it, or list a package with a native binary in deploy/docker/src/native-packages.mjs.`,
    );
  for (const output of Object.keys(metafile.outputs))
    if (output.endsWith(".js")) keepLatin1(resolve(appDirectory, output));
}
