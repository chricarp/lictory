import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { ignoredByESLint, repository, sources } from "./sources.test-helper";

// A double cast through `unknown` turns the type checker off for one value,
// and an agent that meets one in a neighboring file copies it. This ratchet
// lets their number only fall (docs/operations/agent-first-sdlc.md). It needs
// no database, so `bun run check:rest` runs it too.
//
// A new double cast fails here. Give the value its real type instead: narrow
// it with a check, parse it with a schema, or, in a test, build the fixture
// with a typed builder. After removing double casts, lower the counts below.

const self = "packages/core/src/release/casts.test.ts";

// Test code is test and spec files, their helpers (`*.test-helper.ts`), the
// browser suites and their helpers under `tests/`, and the fake services the
// browser suites start (`scripts/e2e-fakes/`). Everything else is production
// code, scripts included. Files ESLint ignores (vendored code) are not
// counted.
const testCode = [
  /\.(test|spec|test-helper)\.[cm]?[jt]sx?$/,
  /^tests\//,
  /^scripts\/e2e-fakes\//,
];
const allowed = { production: 36, test: 125 };

type Kind = keyof typeof allowed;
type Cast = { file: string; line: number; kind: Kind };

function casts() {
  const found: Cast[] = [];
  for (const file of sources(self)) {
    let text: string;
    try {
      text = readFileSync(join(repository, file), "utf8");
    } catch {
      continue; // listed by git but deleted in the working tree
    }
    const kind: Kind = testCode.some((pattern) => pattern.test(file))
      ? "test"
      : "production";
    // Spread over lines too; a match in a comment or string counts, which
    // can only make the check stricter.
    for (const cast of text.matchAll(/\bas\s+unknown\s+as\b/g)) {
      const line = text.slice(0, cast.index).split("\n").length;
      found.push({ file, line, kind });
    }
  }
  const ignored = ignoredByESLint([...new Set(found.map((c) => c.file))]);
  return found.filter((cast) => !ignored.has(cast.file));
}

void test("double casts through unknown only ever decrease", () => {
  const found = casts();
  const problems: string[] = [];
  for (const kind of Object.keys(allowed) as Kind[]) {
    const where = found.filter((cast) => cast.kind === kind);
    const limit = allowed[kind];
    if (where.length > limit)
      problems.push(
        `${kind} code: ${where.length} double casts through unknown, ${limit} allowed. Give the value its real type instead (a check, a schema, a typed builder in tests). They are at:\n    ${where.map((cast) => `${cast.file}:${cast.line}`).join("\n    ")}`,
      );
    else if (where.length < limit)
      problems.push(
        `${kind} code: ${where.length} double casts through unknown, ${limit} allowed. Lower allowed.${kind} in ${self} to ${where.length} so they cannot come back.`,
      );
  }
  assert.deepEqual(problems, [], `\n${problems.join("\n")}\n`);
});
