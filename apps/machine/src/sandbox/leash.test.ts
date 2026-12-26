import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readConfig } from "@lictory/machine/config";
import { folder } from "@lictory/machine/test/host.test-helper";
import { JobError } from "@lictory/machine/workspace";
import { containerHost } from "@lictory/machine/sandbox/container";
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  fakeTime,
  finishing,
  onTestFinished,
  stubEnv,
  until,
} from "@lictory/machine/test/check.test-helper";
import { Leash } from "@lictory/machine/sandbox/leash";

finishing();

void test("a sandbox that never says it is ready is given up", async () => {
  const time = fakeTime("setTimeout");
  const leash = new Leash(["sleep", "60"], { PATH: process.env.PATH! });
  onTestFinished(() => leash.drop());
  let over = false;
  leash.ready.catch(() => (over = true));
  await time.pass(60_000);
  assert.equal(over, false);
  await time.pass(180_000);
  await assert.rejects(leash.ready, /not ready/);
});

void test("a silent runtime with a project image is a machine failure too", async () => {
  const dir = folder();
  const ran = join(dir, "started");
  writeFileSync(
    join(dir, "docker"),
    `#!/bin/sh
case "$1 $2" in
  "run --interactive") touch "${ran}"; exec sleep 60 ;;
  "image inspect") echo sha256:abc ;;
  "ps --all") touch "${ran}.cleared" ;;
esac
`,
    { mode: 0o755 },
  );
  stubEnv("PATH", dir + ":" + process.env.PATH);
  const host = containerHost({
    nodeId: "test",
    config: readConfig({
      LICTORY_URL: "http://127.0.0.1:1",
      LICTORY_MACHINE_RUNTIME: "docker",
    }),
  });
  const time = fakeTime("setTimeout");
  const opening = host.open("test", null, {
    image: { name: "ours", optional: false },
    services: [],
    say: () => undefined,
  });
  await until(() => existsSync(ran), 5000);
  await time.pass(180_000);
  await assert.rejects(opening, (e) => !(e instanceof JobError));
  assert.equal(existsSync(ran + ".cleared"), true);
});
