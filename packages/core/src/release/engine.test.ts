import assert from "node:assert/strict";
import {
  globSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { bundledPackages, writeContents } from "../../../../engine/contents";

void test("the engine image names every package in a bundle, once in each version", (t) => {
  const root = mkdtempSync(join(tmpdir(), "engine-contents-"));
  t.after(() => rmSync(root, { recursive: true }));
  const put = (path: string, content: object) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), JSON.stringify(content));
  };
  const store = "node_modules/.pnpm";
  const a1 = { name: "a", version: "1.0.0" };
  const a2 = { name: "a", version: "2.0.0" };
  const c = { name: "@b/c", version: "3.0.0", license: "MIT" };
  put(`${store}/a@1.0.0/node_modules/a/package.json`, { ...a1, main: "x" });
  put(`${store}/a@2.0.0/node_modules/a/package.json`, a2);
  put(`${store}/@b+c@3.0.0_a@1.0.0/node_modules/@b/c/package.json`, c);
  put("dist/bin.mjs.map", {
    sources: [
      "../src/bin.ts",
      null,
      `../${store}/a@1.0.0/node_modules/a/index.js`,
      `../${store}/a@1.0.0/node_modules/a/lib/other.js`,
    ],
  });
  put("dist/assets/app.js.map", {
    sources: [
      `../../${store}/a@2.0.0/node_modules/a/index.js`,
      `../../${store}/@b+c@3.0.0_a@1.0.0/node_modules/@b/c/dist/index.js`,
    ],
  });
  const image = join(root, "image");
  writeContents(image, bundledPackages(join(root, "dist")));
  const said = globSync("**/package.json", { cwd: image })
    .map((file) => readFileSync(join(image, file), "utf8"))
    .sort();
  assert.deepEqual(
    said,
    [a1, a2, c].map((found) => JSON.stringify(found)).sort(),
  );
  put("silent/bin.mjs.map", { sources: ["../src/bin.ts"] });
  assert.throws(() => bundledPackages(join(root, "silent")));
});

void test("T3 Code's own sources stay as they are; only its dependencies change", () => {
  const patch = readFileSync(
    new URL("../../../../engine/dependencies.patch", import.meta.url),
    "utf8",
  );
  assert.deepEqual(
    [...patch.matchAll(/^diff --git a\/(\S+)/gm)].map((match) => match[1]),
    ["pnpm-lock.yaml", "pnpm-workspace.yaml"],
  );
});
