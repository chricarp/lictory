import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

// Lint and type-check suppressions spread: an agent that meets one in a
// neighboring file reads it as the way past the rule and copies it. This
// ratchet lets their number only fall (docs/operations/agent-first-sdlc.md).
// It needs no database, so `bun run check:rest` runs it too.
//
// A new directive fails here. Fix the code instead, or, when the rule is
// wrong for a whole kind of file, change its configuration in
// eslint.config.mjs. After removing directives, lower the counts below.

const repository = fileURLToPath(new URL("../../../../", import.meta.url));
const self = "packages/core/src/release/suppressions.test.ts";
const everyRule = "(every rule)";

// ESLint directives per rule, in files ESLint lints. `eslint-disable` without
// rule names counts as "(every rule)". @ts-ignore, @ts-expect-error and
// @ts-nocheck count everywhere under their own names and have no allowance.
const allowed: Record<string, number> = {
  "@next/next/no-img-element": 1,
  "@typescript-eslint/only-throw-error": 6,
  "jsx-a11y/anchor-has-content": 1,
  "jsx-a11y/click-events-have-key-events": 1,
  "jsx-a11y/mouse-events-have-key-events": 1,
  "jsx-a11y/no-noninteractive-element-interactions": 4,
  "jsx-a11y/no-noninteractive-tabindex": 4,
  "jsx-a11y/no-static-element-interactions": 5,
  "react-hooks/exhaustive-deps": 18,
  "react-hooks/set-state-in-effect": 7,
};
// ESLint directives without a `-- reason`.
const allowedWithoutReason = 25;

type Directive = {
  file: string;
  line: number;
  rules: string[];
  reason: boolean;
};

function sources() {
  const listed = execFileSync(
    "git",
    ["ls-files", "-z", "--cached", "--others", "--exclude-standard"],
    { cwd: repository, encoding: "utf8" },
  );
  return listed
    .split("\0")
    .filter((file) => /\.[cm]?[jt]sx?$/.test(file) && file !== self);
}

// The files ESLint never lints (its global ignores), asked of ESLint itself
// from the repository root, where it is installed.
function ignoredByESLint(files: string[]) {
  if (!files.length) return new Set<string>();
  const script = `
    const { ESLint } = await import("eslint");
    const eslint = new ESLint();
    const files = JSON.parse(process.argv[1]);
    const ignored = [];
    for (const file of files) if (await eslint.isPathIgnored(file)) ignored.push(file);
    console.log(JSON.stringify(ignored));`;
  const output = execFileSync("bun", ["-e", script, JSON.stringify(files)], {
    cwd: repository,
    encoding: "utf8",
  });
  return new Set(JSON.parse(output) as string[]);
}

// Every comment start, without consuming text, so a `/*` inside a string
// (a glob) cannot hide a real comment after it. The body drops leading
// slashes, stars and spaces: `///`, `/**` and block comments whose directive
// starts on a later line all count. A directive quoted inside a string counts
// too, which can only make the check stricter.
function comments(text: string) {
  const found: { index: number; body: string }[] = [];
  let covered = 0;
  for (const start of text.matchAll(/\/[/*]/g)) {
    if (start.index < covered) continue;
    const block = start[0] === "/*";
    const close = block
      ? text.indexOf("*/", start.index + 2)
      : text.indexOf("\n", start.index);
    const end = close === -1 ? text.length : close;
    const body = text.slice(start.index + 2, end).replace(/^[/*\s]+/, "");
    if (/^(eslint-disable|@ts-(ignore|expect-error|nocheck)\b)/.test(body)) {
      found.push({ index: start.index, body });
      covered = end;
    }
  }
  return found;
}

function directives() {
  const eslint: Directive[] = [];
  const typescript: Directive[] = [];
  for (const file of sources()) {
    let text: string;
    try {
      text = readFileSync(join(repository, file), "utf8");
    } catch {
      continue; // listed by git but deleted in the working tree
    }
    for (const { index, body } of comments(text)) {
      const line = text.slice(0, index).split("\n").length;
      const ts = /^@(ts-ignore|ts-expect-error|ts-nocheck)/.exec(body);
      if (ts) {
        typescript.push({ file, line, rules: [`@${ts[1]}`], reason: true });
        continue;
      }
      const rest = /^eslint-disable(?:-next-line|-line)?(?=\s|$)([\s\S]*)/.exec(
        body,
      );
      if (!rest) continue; // eslint-disabled-something, not a directive
      const [names = "", reason = ""] = rest[1]!.split(/\s--\s?/);
      const rules = names
        .split(",")
        .map((name) => name.trim())
        .filter(Boolean);
      eslint.push({
        file,
        line,
        rules: rules.length ? rules : [everyRule],
        reason: reason.trim() !== "",
      });
    }
  }
  const ignored = ignoredByESLint([...new Set(eslint.map((d) => d.file))]);
  return [...eslint.filter((d) => !ignored.has(d.file)), ...typescript];
}

void test("lint and type-check suppressions only ever decrease", () => {
  const found = directives();
  const counts: Record<string, number> = {};
  for (const directive of found)
    for (const rule of directive.rules) counts[rule] = (counts[rule] ?? 0) + 1;

  const problems: string[] = [];
  for (const rule of new Set([
    ...Object.keys(counts),
    ...Object.keys(allowed),
  ])) {
    const count = counts[rule] ?? 0;
    const limit = allowed[rule] ?? 0;
    if (count > limit) {
      const where = found
        .filter((directive) => directive.rules.includes(rule))
        .map((directive) => `${directive.file}:${directive.line}`);
      problems.push(
        `${rule}: ${count} directives, ${limit} allowed. Fix the code instead of suppressing the rule. They are at:\n    ${where.join("\n    ")}`,
      );
    } else if (count < limit) {
      problems.push(
        count === 0
          ? `${rule}: no directives left. Remove its entry from \`allowed\` in ${self} so it cannot come back.`
          : `${rule}: ${count} directives, ${limit} allowed. Lower its count in ${self} to ${count} so it cannot come back.`,
      );
    }
  }
  const withoutReason = found.filter((directive) => !directive.reason);
  if (withoutReason.length > allowedWithoutReason)
    problems.push(
      `${withoutReason.length} directives lack a "-- reason", ${allowedWithoutReason} allowed. Say why the rule is wrong here after " -- ". Without one:\n    ${withoutReason.map((directive) => `${directive.file}:${directive.line}`).join("\n    ")}`,
    );
  else if (withoutReason.length < allowedWithoutReason)
    problems.push(
      `${withoutReason.length} directives lack a "-- reason", ${allowedWithoutReason} allowed. Lower allowedWithoutReason in ${self} to ${withoutReason.length}.`,
    );

  assert.deepEqual(problems, [], `\n${problems.join("\n")}\n`);
});
