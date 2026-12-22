import assert from "node:assert/strict";
import { test } from "node:test";
import { Linter } from "eslint";
import tseslint from "typescript-eslint";
import lictory from "../../../../scripts/eslint/no-nested-interactive.mjs";

const linter = new Linter({ configType: "flat" });

function lint(code: string) {
  return linter.verify(
    code,
    {
      files: ["**/*.tsx"],
      languageOptions: {
        parser: tseslint.parser,
        parserOptions: {
          ecmaFeatures: { jsx: true },
          ecmaVersion: "latest",
          sourceType: "module",
        },
      },
      plugins: { lictory },
      rules: { "lictory/no-nested-interactive": "error" },
    },
    "example.tsx",
  );
}

void test("a button inside a link is rejected and names the render fix", () => {
  const messages = lint(`
    export function Example() {
      return (
        <Link href="/forgot-password" className="contents">
          <Button size="lg">Send a new reset link</Button>
        </Link>
      );
    }
  `);
  assert.equal(messages.length, 1);
  assert.match(messages[0]!.message, /Button render=\{<Link href=/);
});

void test("a link rendered as the button host is allowed", () => {
  const messages = lint(`
    export function Example() {
      return (
        <Button size="lg" render={<Link href="/forgot-password" />}>
          Send a new reset link
        </Button>
      );
    }
  `);
  assert.deepEqual(messages, []);
});

void test("a link inside a button is rejected", () => {
  const messages = lint(`
    export function Example() {
      return (
        <button type="button">
          <a href="/">Home</a>
        </button>
      );
    }
  `);
  assert.equal(messages.length, 1);
  assert.match(messages[0]!.message, /nests two controls/);
});

void test("a button nested through a wrapper inside a link is rejected", () => {
  const messages = lint(`
    export function Example() {
      return (
        <a href="/">
          <span>
            <button type="button">Open</button>
          </span>
        </a>
      );
    }
  `);
  assert.equal(messages.length, 1);
});
