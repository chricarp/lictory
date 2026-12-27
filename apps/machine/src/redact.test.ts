import assert from "node:assert/strict";
import { test } from "node:test";
import { lacks } from "@lictory/machine/test/check.test-helper";
import { redactor } from "@lictory/machine/redact";

const secret = 'sk-live/"0123456789"+abc';

void test("a secret is hidden in every form it is likely to appear in", () => {
  const { text, deep } = redactor(
    secret,
    "-----BEGIN KEY-----\nMIIabcdefghijklmnop\nqrstuvwxyz0123456789\n-----END KEY-----",
  );
  const base64 = Buffer.from(secret).toString("base64");
  for (const form of [
    secret,
    base64,
    encodeURIComponent(secret),
    JSON.stringify({ a: secret }),
    "MIIabcdefghijklmnop",
  ]) {
    const clean = text(`before ${form} after`);
    assert.match(clean, /^before .*after$/);
    for (const part of ["0123456789", base64, "MIIabc"]) lacks(clean, part);
  }
  lacks(
    JSON.stringify(deep({ [secret]: [{ output: `x${secret}` }] })),
    "0123456789",
  );
});

void test("text that grows never shows the start of a secret", () => {
  const { partial, text } = redactor("super-secret-token");
  const whole = "The token is super-secret-token, keep it.";
  for (let n = 1; n <= whole.length; n++)
    assert.doesNotMatch(partial(whole.slice(0, n)), /sup/);
  assert.match(text(whole), /^The token is .+, keep it\.$/);
});

void test("short values blank nothing", () => {
  assert.equal(
    redactor("true", "", null).text("true or false"),
    "true or false",
  );
});

void test("a secret is forgotten once nobody has it any more", () => {
  const { add, text } = redactor("stays-for-good");
  const [one, two] = [
    add("shared-secret"),
    add("shared-secret", "of-the-second"),
  ];
  one();
  assert.equal(text("shared-secret of-the-second"), "[redacted] [redacted]");
  two();
  assert.equal(
    text("shared-secret stays-for-good"),
    "shared-secret [redacted]",
  );
});
