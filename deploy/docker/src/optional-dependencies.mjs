// Decides whether a package the runtime tracer cannot find may be left out of
// an image: only when the package that imports it declares it optional, or
// bundles code that does (bundledOptional below). Such
// imports sit in try/catch (ws loads bufferutil and utf-8-validate this way),
// so the code runs without them; any other missing package fails the build,
// and so does a missing file inside an optional package that is installed.
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

/** Optional dependencies of code a package bundles into its own files, which
 * its manifest does not declare. crossws bundles ws
 * (dist/_chunks/libs/ws.mjs), and @hocuspocus/server bundles crossws into
 * dist/hocuspocus-server.cjs; both copies keep ws's try/catch loads of its
 * optional peers bufferutil and utf-8-validate through createRequire, which
 * @vercel/nft 1.11.16 and later follow. */
export const bundledOptional = {
  "@hocuspocus/server": ["bufferutil", "utf-8-validate"],
  crossws: ["bufferutil", "utf-8-validate"],
  // The server bundles (service-bundle.mjs) carry ws, with the same optional
  // peers, and @ai-sdk/mistral, whose realtime client imports livekit-client
  // only when used.
  "@lictory/api": ["bufferutil", "utf-8-validate", "livekit-client"],
  "@lictory/worker": ["bufferutil", "utf-8-validate", "livekit-client"],
  "@lictory/collaboration": ["bufferutil", "utf-8-validate", "livekit-client"],
};

/** The package a bare specifier names, or undefined for relative, absolute
 * and builtin specifiers. */
export function packageName(specifier) {
  if (/^(\.|\/|[a-zA-Z]:[\\/]|node:)/.test(specifier)) return undefined;
  const parts = specifier.split("/");
  if (specifier.startsWith("@"))
    return parts.length > 1 && parts[1] ? `${parts[0]}/${parts[1]}` : undefined;
  return parts[0] || undefined;
}

/** Whether a package.json manifest declares `name` an optional dependency
 * (optionalDependencies, or a peer dependency marked optional). */
export function declaresOptional(manifest, name) {
  if (Object.hasOwn(manifest.optionalDependencies ?? {}, name)) return true;
  return (
    Object.hasOwn(manifest.peerDependencies ?? {}, name) &&
    manifest.peerDependenciesMeta?.[name]?.optional === true
  );
}

/** The manifest of the package that owns `file`: the nearest package.json
 * with a name (nested ones such as {"type": "module"} only set module rules). */
export function owningManifest(file, readJson = readJsonFile) {
  let dir = dirname(file);
  for (;;) {
    const manifest = readJson(join(dir, "package.json"));
    if (manifest && typeof manifest.name === "string") return manifest;
    const up = dirname(dir);
    if (up === dir) return undefined;
    dir = up;
  }
}

/** Whether package `name` is installed where Node would look for it from
 * `file` (a node_modules directory in `file`'s directory or above). */
export function isInstalled(name, file, exists = existsSync) {
  let dir = dirname(file);
  for (;;) {
    if (exists(join(dir, "node_modules", name, "package.json"))) return true;
    const up = dirname(dir);
    if (up === dir) return false;
    dir = up;
  }
}

/** The importing package's name when it declares the missing `specifier`
 * optional (or bundles code that does, see bundledOptional) and that package
 * is not installed at all, otherwise undefined. */
export function optionalMiss(
  specifier,
  parent,
  readJson = readJsonFile,
  exists = existsSync,
) {
  const name = packageName(specifier);
  if (!name || isInstalled(name, parent, exists)) return undefined;
  const manifest = owningManifest(parent, readJson);
  if (!manifest) return undefined;
  const bundled = Object.hasOwn(bundledOptional, manifest.name)
    ? bundledOptional[manifest.name]
    : [];
  return declaresOptional(manifest, name) || bundled.includes(name)
    ? manifest.name
    : undefined;
}

function readJsonFile(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    if (error?.code === "ENOENT" || error?.code === "ENOTDIR") return undefined;
    throw error;
  }
}
