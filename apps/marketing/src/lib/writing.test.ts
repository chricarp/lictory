import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

// Published prose: the website, the documentation site, the repository
// documents. Copy is dry and direct, and Lictory Intelligence is part of
// every organization, so no page offers a product without it.

const repository = join(import.meta.dirname, "../../../..");

function files(dir: string, extensions: RegExp): string[] {
  return readdirSync(join(repository, dir), { withFileTypes: true }).flatMap(
    (entry) => {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) return files(path, extensions);
      return extensions.test(entry.name) && !entry.name.includes(".test.")
        ? [path]
        : [];
    },
  );
}

const prose = [
  "README.md",
  "CONTRIBUTING.md",
  ...files("docs", /\.md$/),
  ...files("apps/docs/content", /\.mdx?$/),
  ...files("apps/marketing/src", /\.(tsx?|mdx?)$/),
].map((file) => ({
  file: file.replaceAll("\\", "/"),
  text: readFileSync(join(repository, file), "utf8"),
}));

// Words are separated by `\s+` in the patterns, so a phrase wrapped across
// lines still matches.
function find(pattern: RegExp) {
  const global = new RegExp(pattern.source, `${pattern.flags}g`);
  return prose.flatMap(({ file, text }) =>
    [...text.matchAll(global)].map((match) => {
      const line = text.slice(0, match.index).split("\n").length;
      return `${file}:${line}: ${match[0].replace(/\s+/g, " ")}`;
    }),
  );
}

void test("no marketing filler", () => {
  assert.deepEqual(
    find(/\b(simply|seamless(ly)?|powerful|effortless(ly)?)\b/i),
    [],
    'Delete the filler word and state the concrete fact ("Editing the text makes earlier approvals stale").',
  );
});

void test("Lictory Intelligence is never described as optional", () => {
  assert.deepEqual(
    find(
      /works\s+without\s+AI|AI[-\s]+(is\s+)?disabled|disabl(e|ing)\s+(the\s+)?AI|AI\s+is\s+optional/i,
    ),
    [],
    "AI is always on: describe connecting a model provider as part of instance setup, never an organization without AI.",
  );
});

void test('"AI employees" appears only in the one-line tagline', () => {
  const allowed = new Set([
    "apps/marketing/src/lib/site.ts",
    "README.md",
    "apps/marketing/src/components/landing/metadata.ts",
    "apps/docs/content/docs/index.mdx",
  ]);
  assert.deepEqual(
    find(/AI\s+employees?/i).filter((hit) => !allowed.has(hit.split(":")[0]!)),
    [],
    'Say "agent". "AI employees" is reserved for `siteTagline` in apps/marketing/src/lib/site.ts.',
  );
});

void test("every durable document is indexed in docs/README.md", () => {
  const index = readFileSync(join(repository, "docs/README.md"), "utf8");
  assert.deepEqual(
    files("docs", /\.md$/)
      .map((file) => file.replaceAll("\\", "/").slice("docs/".length))
      .filter(
        (file) =>
          file !== "README.md" &&
          !index.includes(`(./${file})`) &&
          !index.includes(`(${file})`),
      ),
    [],
    "Link these documents from docs/README.md under their section.",
  );
});
