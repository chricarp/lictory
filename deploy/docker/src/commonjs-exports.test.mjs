import { afterAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { commonJsExportNames, commonJsExports } from "./commonjs-exports.mjs";

const directory = mkdtempSync(join(tmpdir(), "commonjs-exports-"));
afterAll(() => rmSync(directory, { recursive: true, force: true }));

function write(path, text) {
  mkdirSync(join(directory, path, ".."), { recursive: true });
  writeFileSync(join(directory, path), text);
}

write(
  "node_modules/legacy/package.json",
  JSON.stringify({ name: "legacy", main: "index.js" }),
);
write(
  "node_modules/legacy/index.js",
  `class Agent { constructor(options) { this.options = options; } }
const version = "1";
module.exports = { Agent, version, ...require("./more.js") };`,
);
write("node_modules/legacy/more.js", `exports.extra = "more";`);
write(
  "node_modules/modern/package.json",
  JSON.stringify({ name: "modern", type: "module", exports: "./index.js" }),
);
write("node_modules/modern/index.js", `export const named = "esm";`);
write(
  "src/index.mjs",
  `const { Agent, version, extra, default: whole } = await import("legacy");
const { named } = await import("modern");
const agent = new Agent({ timeout: 1 });
console.log(JSON.stringify({
  agent: agent.options.timeout,
  version,
  extra,
  sameDefault: whole.Agent === Agent,
  named,
}));`,
);

const run = (file) => {
  const result = spawnSync("node", [file], { encoding: "utf8" });
  expect(result.stderr).toBe("");
  return JSON.parse(result.stdout);
};

describe("CommonJS named exports", () => {
  test("finds the names Node finds, following re-exports", () => {
    expect(
      commonJsExportNames(join(directory, "node_modules/legacy/index.js")),
    ).toEqual(["Agent", "version", "extra"]);
    expect(
      commonJsExportNames(join(directory, "node_modules/modern/index.js")),
    ).toBeUndefined();
  });

  test("finds undici's Agent, which the egress guards construct", () => {
    // Bun resolves "undici" to its own built-in copy: name the file.
    const undici = fileURLToPath(
      new URL("../../../node_modules/undici/index.js", import.meta.url),
    );
    expect(commonJsExportNames(undici)).toContain("Agent");
  });

  test("a bundled import() gives what Node gives", async () => {
    const expected = {
      agent: 1,
      version: "1",
      extra: "more",
      sameDefault: true,
      named: "esm",
    };
    expect(run(join(directory, "src/index.mjs"))).toEqual(expected);
    const outdir = join(directory, "dist");
    await build({
      absWorkingDir: directory,
      entryPoints: { index: "src/index.mjs" },
      outdir,
      bundle: true,
      splitting: true,
      platform: "node",
      target: "node24",
      format: "esm",
      banner: {
        js: `import { createRequire } from "node:module"; const require = createRequire(import.meta.url);`,
      },
      plugins: [commonJsExports],
      logLevel: "silent",
    });
    rmSync(join(directory, "node_modules"), { recursive: true });
    expect(run(join(outdir, "index.js"))).toEqual(expected);
  });
});
