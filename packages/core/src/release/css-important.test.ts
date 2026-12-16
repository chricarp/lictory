import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

// `!important` in the application's CSS wins every later fight with ui-sdk's
// cascade layer and its `--ui-*` tokens, and an agent copies it from the
// neighboring rule. Theme ui-sdk through its tokens and restyle parts with
// ordinary CSS instead. This ratchet lets the number of declarations only fall
// (docs/operations/agent-first-sdlc.md); `bun run check:rest` runs it.

const repository = fileURLToPath(new URL("../../../../", import.meta.url));
const self = "packages/core/src/release/css-important.test.ts";
const roots = ["apps/platform/", "packages/ui/"];

// Declarations per file, comments excluded.
const allowed: Record<string, number> = {
  // While a pane edge is dragged, every element keeps the resize cursor and
  // nothing selects text.
  "apps/platform/src/app.css": 2,
  // prefers-reduced-motion must beat every component's own motion.
  "packages/ui/src/styles.css": 5,
};

function stylesheets() {
  const listed = execFileSync(
    "git",
    ["ls-files", "-z", "--cached", "--others", "--exclude-standard", ...roots],
    { cwd: repository, encoding: "utf8" },
  );
  return listed.split("\0").filter((file) => file.endsWith(".css"));
}

function declarations() {
  const found: Record<string, number[]> = {};
  for (const file of stylesheets()) {
    let text: string;
    try {
      text = readFileSync(join(repository, file), "utf8");
    } catch {
      continue; // listed by git but deleted in the working tree
    }
    // Blank out comments, keeping line breaks so line numbers stay right.
    const code = text.replace(/\/\*[\s\S]*?(?:\*\/|$)/g, (comment) =>
      comment.replace(/[^\n]/g, " "),
    );
    for (const match of code.matchAll(/!\s*important\b/gi)) {
      const line = code.slice(0, match.index).split("\n").length;
      (found[file] ??= []).push(line);
    }
  }
  return found;
}

void test("CSS !important declarations only ever decrease", () => {
  const found = declarations();
  const problems: string[] = [];
  for (const file of new Set([
    ...Object.keys(found),
    ...Object.keys(allowed),
  ])) {
    const lines = found[file] ?? [];
    const limit = allowed[file] ?? 0;
    if (lines.length > limit)
      problems.push(
        `${file}: ${lines.length} !important, ${limit} allowed (lines ${lines.join(", ")}). Theme ui-sdk through its --ui-* tokens; unlayered CSS already beats its cascade layer.`,
      );
    else if (lines.length < limit)
      problems.push(
        lines.length === 0
          ? `${file}: no !important left. Remove its entry from \`allowed\` in ${self} so it cannot come back.`
          : `${file}: ${lines.length} !important, ${limit} allowed. Lower its count in ${self} to ${lines.length} so it cannot come back.`,
      );
  }
  assert.deepEqual(problems, [], `\n${problems.join("\n")}\n`);
});
