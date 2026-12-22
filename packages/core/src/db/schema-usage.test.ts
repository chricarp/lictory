import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { test } from "node:test";
import { getTableName, is } from "drizzle-orm";
import { PgTable } from "drizzle-orm/pg-core";
import * as schema from "@lictory/core/db/schema";

// A table that only schema, export and organization deletion mention is dead
// weight: readiness_check shipped that way until #444 dropped it. Every table
// must be read or written by production code, or named here with its owner.

const repository = new URL("../../../../", import.meta.url).pathname;

const ownedElsewhere: Record<string, string> = {
  rateLimit:
    'Better Auth writes rate_limit when auth-schema-options sets rateLimit.storage to "database".',
};

const skipFiles = new Set([
  "packages/core/src/db/schema.ts",
  "packages/core/src/export/archive.ts",
  "packages/core/src/domain/organization-deletion.ts",
]);

async function walk(dir: string, files: string[] = []) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (
      entry.name === "node_modules" ||
      entry.name === ".git" ||
      entry.name === ".next" ||
      entry.name === "dist" ||
      entry.name === "out"
    )
      continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) await walk(path, files);
    else if (/\.(ts|tsx)$/.test(entry.name)) files.push(path);
  }
  return files;
}

void test("every schema table is used by production code or owned by a named library", async () => {
  const tables = Object.entries(schema).flatMap(([exportName, value]) =>
    is(value, PgTable) ? [{ exportName, sqlName: getTableName(value) }] : [],
  );
  assert.ok(tables.length > 0);

  const sources: { path: string; text: string }[] = [];
  for (const root of ["apps", "packages", "scripts", "tests", "deploy"]) {
    for (const file of await walk(join(repository, root))) {
      const path = relative(repository, file);
      if (path.endsWith("-schema.ts")) continue;
      if (/\.test(-helper)?\.tsx?$/.test(path)) continue;
      if (skipFiles.has(path)) continue;
      sources.push({ path, text: await readFile(file, "utf8") });
    }
  }

  const unused = tables.filter(({ exportName, sqlName }) => {
    if (ownedElsewhere[exportName]) return false;
    const exportRef = new RegExp(
      `\\b(?:s|schema|authSchema)\\.${exportName}\\b`,
    );
    const sqlRef = new RegExp(`\\b${sqlName}\\b`);
    return !sources.some(
      ({ text }) => exportRef.test(text) || sqlRef.test(text),
    );
  });

  assert.deepEqual(
    unused.map((table) => `${table.exportName} (${table.sqlName})`),
    [],
    "These tables are unused outside schema, export and organization deletion. Drop them, or record the library that writes them in ownedElsewhere.",
  );

  for (const [exportName, reason] of Object.entries(ownedElsewhere)) {
    assert.ok(
      tables.some((table) => table.exportName === exportName),
      `${exportName} is listed as owned elsewhere but is not a schema table.`,
    );
    assert.ok(reason.length > 0);
  }
});
