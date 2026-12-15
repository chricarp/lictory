import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

// Lint and type-check suppressions spread: an agent that meets one in a
// neighboring file reads it as the way past the rule and copies it. This
// ratchet lets their number only fall (docs/operations/agent-first-sdlc.md).
//
// A new directive fails here. Fix the code instead, or, when the rule is
// wrong for a whole kind of file, change its configuration in
// eslint.config.mjs. After removing directives, lower the counts below.

const repository = new URL("../../../../", import.meta.url).pathname;
const self = "packages/core/src/release/suppressions.test.ts";
const everyRule = "(every rule)";

// Directives per rule. `eslint-disable` without rule names counts as
// "(every rule)"; @ts-ignore, @ts-expect-error and @ts-nocheck count under
// their own names and have no allowance.
const allowed: Record<string, number> = {
  "@next/next/no-img-element": 1,
  "@typescript-eslint/only-throw-error": 6,
  "jsx-a11y/anchor-has-content": 1,
  "jsx-a11y/click-events-have-key-events": 1,
  "jsx-a11y/mouse-events-have-key-events": 1,
  "jsx-a11y/no-noninteractive-element-interactions": 4,
  "jsx-a11y/no-noninteractive-tabindex": 4,
  "jsx-a11y/no-static-element-interactions": 5,
  "react-hooks/exhaustive-deps": 24,
  "react-hooks/set-state-in-effect": 7,
};
// Directives without a `-- reason`.
const allowedWithoutReason = 31;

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

function directives() {
  const found: Directive[] = [];
  for (const file of sources()) {
    let text: string;
    try {
      text = readFileSync(join(repository, file), "utf8");
    } catch {
      continue; // listed by git but deleted in the working tree
    }
    text.split("\n").forEach((content, index) => {
      const line = index + 1;
      const eslint =
        /(?:\/\/|\/\*)\s*eslint-disable(?:-next-line|-line)?(?=[\s*]|$)(.*?)(?:\*\/|$)/.exec(
          content,
        );
      if (eslint) {
        const [names = "", reason = ""] = eslint[1]!.split(/\s--\s?/);
        const rules = names
          .split(",")
          .map((name) => name.trim())
          .filter(Boolean);
        found.push({
          file,
          line,
          rules: rules.length ? rules : [everyRule],
          reason: reason.trim() !== "",
        });
      }
      const typescript =
        /(?:\/\/|\/\*)\s*@(ts-ignore|ts-expect-error|ts-nocheck)\b/.exec(
          content,
        );
      if (typescript)
        found.push({ file, line, rules: [`@${typescript[1]}`], reason: true });
    });
  }
  return found;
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
        `${rule}: ${count} directives, ${limit} allowed. Lower its count in ${self} to ${count} so it cannot come back.`,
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
