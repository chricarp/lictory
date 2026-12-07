import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { test } from "node:test";

const cli = join(import.meta.dirname, "admin-cli.ts");

function runAdmin(args: string[], input?: string) {
  return spawnSync("bun", [cli, ...args], {
    env: {
      ...process.env,
      // Validation fails before any query reaches PostgreSQL.
      DATABASE_URL: "postgresql://unused:unused@127.0.0.1:1/unused",
    },
    input,
    encoding: "utf8",
  });
}

void test("admin --help omits internal aliases and groups ai-* plumbing", () => {
  const help = runAdmin(["--help"]);
  assert.equal(help.status, 0, help.stderr);
  assert.doesNotMatch(help.stdout, /list-admins|grant-admin|revoke-admin/);
  assert.match(help.stdout, /ai-\*[\s\S]*lictory help ai/);
});

void test("admin rejects disallowed flags and unexpected positionals with exit 64", () => {
  const badFlag = runAdmin(["status", "--admin"]);
  assert.equal(badFlag.status, 64);
  assert.match(badFlag.stderr, /--admin is not valid for status/);

  const extraArg = runAdmin(["status", "unexpected"]);
  assert.equal(extraArg.status, 64);
  assert.match(extraArg.stderr, /status takes no arguments/);

  const listExtra = runAdmin(["list", "unexpected"]);
  assert.equal(listExtra.status, 64);
  assert.match(listExtra.stderr, /list takes no arguments/);

  const dupEmail = runAdmin([
    "create-user",
    "ada@example.test",
    "--email",
    "ada@example.test",
    "--name",
    "Ada",
  ]);
  assert.equal(dupEmail.status, 64);
  assert.match(dupEmail.stderr, /not both/);
});

void test("admin setup reports --admin-name and --admin-email when missing", () => {
  const missingName = runAdmin(["setup", "--organization", "Acme"]);
  assert.equal(missingName.status, 64);
  assert.match(missingName.stderr, /--admin-name/);

  const missingEmail = runAdmin([
    "setup",
    "--organization",
    "Acme",
    "--admin-name",
    "Ada",
  ]);
  assert.equal(missingEmail.status, 64);
  assert.match(missingEmail.stderr, /--admin-email/);
});

void test("admin formats invalid AI settings JSON cleanly with exit 64", () => {
  const invalid = runAdmin(
    ["ai-test"],
    JSON.stringify({ text: { provider: 123 }, transcription: null }),
  );
  assert.equal(invalid.status, 64, invalid.stderr);
  assert.match(invalid.stderr, /text\.provider:/);
  assert.doesNotMatch(invalid.stderr, /"code":/);
});
