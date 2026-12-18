// `import()` of a CommonJS package in Node gives its named exports as well as
// `default` (module.exports): Node finds the names with cjs-module-lexer.
// esbuild's chunk for such a package exports only `default`, so code like
// `const { Agent } = await import("undici")` gets undefined in the bundle.
// This plugin puts a small ESM module in front of every dynamically imported
// CommonJS file. The module requires the file and exports what Node would:
// `default` and each name the lexer finds, following re-exports.
import { readFileSync } from "node:fs";
import { createRequire, isBuiltin } from "node:module";
import { dirname, extname } from "node:path";
import { initSync, parse } from "cjs-module-lexer";

const namespace = "commonjs-exports";

initSync();

/** Nearest package.json "type" decides what a .js file is, as in Node. */
function packageType(file) {
  let directory = dirname(file);
  for (;;) {
    try {
      return JSON.parse(readFileSync(`${directory}/package.json`, "utf8")).type;
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    const parent = dirname(directory);
    if (parent === directory) return undefined;
    directory = parent;
  }
}

function isCommonJs(file) {
  const extension = extname(file);
  if (extension === ".cjs") return true;
  return extension === ".js" && packageType(file) !== "module";
}

/**
 * The names Node gives `import()` of a CommonJS file, or undefined when the
 * file is not CommonJS (ESM syntax in a .js file the lexer rejects).
 * @param {string} file absolute path
 * @returns {string[] | undefined}
 */
export function commonJsExportNames(file, seen = new Set()) {
  if (seen.has(file)) return [];
  seen.add(file);
  let lexed;
  try {
    lexed = parse(readFileSync(file, "utf8"), file);
  } catch {
    return undefined;
  }
  const names = new Set(lexed.exports);
  const require = createRequire(file);
  for (const specifier of lexed.reexports) {
    if (isBuiltin(specifier)) continue;
    let target;
    try {
      target = require.resolve(specifier);
    } catch {
      continue;
    }
    if (!isCommonJs(target)) continue;
    for (const name of commonJsExportNames(target, seen) ?? []) names.add(name);
  }
  names.delete("default");
  return [...names];
}

/** @type {import("esbuild").Plugin} */
export const commonJsExports = {
  name: namespace,
  setup(build) {
    build.onResolve({ filter: /.*/ }, async (args) => {
      if (args.kind !== "dynamic-import" || args.pluginData === namespace)
        return undefined;
      const resolved = await build.resolve(args.path, {
        kind: args.kind,
        importer: args.importer,
        resolveDir: args.resolveDir,
        pluginData: namespace,
      });
      if (resolved.errors.length || resolved.external) return undefined;
      if (resolved.namespace !== "file" || !isCommonJs(resolved.path))
        return undefined;
      const names = commonJsExportNames(resolved.path);
      if (!names) return undefined;
      return { path: resolved.path, namespace, pluginData: names };
    });
    build.onLoad({ filter: /.*/, namespace }, (args) => {
      const lines = [`const commonJs = require(${JSON.stringify(args.path)});`];
      lines.push("export default commonJs;");
      args.pluginData.forEach((name, index) => {
        lines.push(
          `const name${index} = commonJs[${JSON.stringify(name)}];`,
          `export { name${index} as ${JSON.stringify(name)} };`,
        );
      });
      return {
        contents: lines.join("\n"),
        loader: "js",
        resolveDir: dirname(args.path),
      };
    });
  },
};
