import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";

// Coupled packages must share one version. #469 bumped eslint-config-next
// with the development group and left Next.js itself behind; Tiptap and
// Hocuspocus speak one protocol across workspaces.

const repository = new URL("../../../../", import.meta.url).pathname;

type Manifest = {
  path: string;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
};

async function manifests(): Promise<Manifest[]> {
  const found: Manifest[] = [
    {
      path: "package.json",
      ...(JSON.parse(
        await readFile(join(repository, "package.json"), "utf8"),
      ) as Omit<Manifest, "path">),
    },
  ];
  for (const workspace of ["apps", "packages"]) {
    for (const name of await readdir(join(repository, workspace))) {
      const path = `${workspace}/${name}/package.json`;
      found.push({
        path,
        ...(JSON.parse(await readFile(join(repository, path), "utf8")) as Omit<
          Manifest,
          "path"
        >),
      });
    }
  }
  return found;
}

function pins(files: Manifest[], match: (name: string) => boolean) {
  const found: { path: string; name: string; version: string }[] = [];
  for (const file of files) {
    for (const block of [file.dependencies, file.devDependencies]) {
      if (!block) continue;
      for (const [name, version] of Object.entries(block)) {
        if (match(name)) found.push({ path: file.path, name, version });
      }
    }
  }
  return found;
}

function assertSameVersion(
  found: { path: string; name: string; version: string }[],
  label: string,
) {
  assert.ok(found.length > 0, `No ${label} pins found.`);
  const versions = [...new Set(found.map((entry) => entry.version))];
  assert.deepEqual(
    versions,
    [versions[0]],
    `${label} must share one version:\n${found
      .map((entry) => `  ${entry.path}: ${entry.name}@${entry.version}`)
      .join("\n")}`,
  );
}

void test("Next.js and its ESLint packages share one version", async () => {
  const found = pins(
    await manifests(),
    (name) =>
      name === "next" ||
      name === "eslint-config-next" ||
      name === "@next/eslint-plugin-next",
  );
  assertSameVersion(found, "Next.js");
});

void test("Tiptap packages share one version", async () => {
  const found = pins(
    await manifests(),
    (name) => name.startsWith("@tiptap/") && name !== "@tiptap/y-tiptap",
  );
  assertSameVersion(found, "Tiptap");
});

void test("Hocuspocus packages share one version", async () => {
  const found = pins(await manifests(), (name) =>
    name.startsWith("@hocuspocus/"),
  );
  assertSameVersion(found, "Hocuspocus");
});
