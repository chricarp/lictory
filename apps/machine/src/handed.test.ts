import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MOST_AGENT_FILES } from "@lictory/machine-protocol/files";
import assert from "node:assert/strict";
import { test } from "node:test";
import { lacks, matches } from "@lictory/machine/test/check.test-helper";
import { plainEnvironment } from "@lictory/machine/environment";
import { Handed } from "@lictory/machine/handed";
import { run } from "@lictory/machine/proc";
import { pathsIn } from "@lictory/machine/sandbox/sandbox";

function agent() {
  const root = mkdtempSync(join(tmpdir(), "lictory-handed-"));
  const folder = join(root, "for-people");
  mkdirSync(folder);
  let ran = 0;
  const sandbox = {
    paths: { ...pathsIn(root), tmp: root },
    run: (argv: string[], options?: object) => (
      ran++,
      run(argv, { env: plainEnvironment(), ...options })
    ),
  };
  const kept: string[] = [];
  const said: string[] = [];
  const handed = new Handed({
    sandbox: async () => sandbox,
    secretsIn: async (content) =>
      content.includes("synthetic-key") ? ["API_KEY"] : [],
    keep: async (name, content) =>
      void kept.push(`${name} ${content.toString()}`),
    say: (message) => void said.push(message),
  });
  return { folder, kept, said, handed, ran: () => ran };
}

void test("each version of a file goes to people once, without links and secrets", async () => {
  const { folder, kept, said, handed } = agent();
  writeFileSync(join(folder, "a.txt"), "one");
  writeFileSync(join(folder, "key\nClosed.txt"), "synthetic-key");
  symlinkSync("/etc/hostname", join(folder, "link"));
  await handed.collect();
  await handed.collect();
  writeFileSync(join(folder, "a.txt"), "two");
  await handed.collect();
  assert.deepEqual(kept, ["a.txt one", "a.txt two"]);
  matches(said, [/API_KEY/]);
  lacks(said[0], "\n");
});

void test("a folder full of files costs no more than what a job keeps", async () => {
  const { folder, kept, said, handed, ran } = agent();
  for (let i = 0; i < MOST_AGENT_FILES + 200; i++)
    writeFileSync(join(folder, `${i}.txt`), `${i}`);
  await handed.collect();
  await handed.collect();
  assert.equal(kept.length, MOST_AGENT_FILES);
  assert.equal(said.length, 1);
  assert.ok(ran() <= MOST_AGENT_FILES + 2);
});
