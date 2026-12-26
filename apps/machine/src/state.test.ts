import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  finishing,
  onTestFinished,
} from "@lictory/machine/test/check.test-helper";
import { State } from "@lictory/machine/state";
import { folder } from "@lictory/machine/test/host.test-helper";

finishing();

void test("admission uses the smaller of the machine and volume filesystems", async () => {
  const state = new State(folder());
  const host = {
    isolation: "container" as const,
    probe: async () => ({
      code: 0,
      stdout: "/dev/test 2048 1024 1024 50% /lictory",
      stderr: "",
    }),
  };
  assert.equal(await state.freeDiskMb(host), 1);
  assert.ok((await state.freeDiskMb()) > 1);
  // One that cannot be measured is not full.
  await state.measure({
    probe: () => Promise.reject(new Error("Docker is away.")),
  });
  assert.equal(state.unmeasured, "Docker is away.");
  assert.ok((await state.freeDiskMb(host)) > 1);
});

void test("one folder holds one node, and a killed node's lock holds nobody back", async () => {
  const dir = folder();
  const lock = join(dir, "machine.pid");
  const code = `const { State } = await import(${JSON.stringify(new URL("state.ts", import.meta.url).href)}); globalThis.held = new State(${JSON.stringify(dir)}); await held.open(); console.log("open"); setInterval(() => undefined, 1e3)`;
  const other = spawn(process.execPath, ["--input-type=module", "-e", code], {
    stdio: ["ignore", "pipe", "inherit"],
  });
  onTestFinished(() => void other.kill("SIGKILL"));
  await once(other.stdout, "data");
  await assert.rejects(new State(dir).open(), new RegExp(String(other.pid)));
  other.kill("SIGKILL");
  await once(other, "exit");
  const owner = new State(dir);
  await owner.open();
  await owner.close();
  // Its number may belong to another program by now.
  writeFileSync(lock, JSON.stringify({ pid: 1, start: "long ago" }));
  await owner.open();
  assert.equal(
    (JSON.parse(readFileSync(lock, "utf8")) as { pid: number }).pid,
    process.pid,
  );
  await owner.close();
});

void test("the machine's credential is readable by its user only, and leases survive a restart", async () => {
  const dir = folder();
  const state = new State(dir);
  await state.open();
  onTestFinished(() => state.close());
  await state.saveIdentity({ url: "http://hub", nodeId: "n", credential: "c" });
  assert.equal(statSync(join(dir, "machine.json")).mode & 0o777, 0o600);
  await state.saveLease({ attemptId: "a", leaseToken: "t" });
  await state.saveLease({ attemptId: "b", leaseToken: "t" });
  await state.dropLease("a");
  writeFileSync(join(dir, "leases", "torn.json"), '{"attem');
  assert.deepEqual(await new State(dir).leases(), [
    { attemptId: "b", leaseToken: "t" },
  ]);
});

void test("only one supervisor takes over after a crash during lock creation", async () => {
  const dir = folder();
  writeFileSync(join(dir, "machine.pid"), "");
  const contenders = [new State(dir), new State(dir)];
  const results = await Promise.allSettled(contenders.map((s) => s.open()));
  try {
    assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
    await assert.rejects(new State(dir).open());
  } finally {
    for (const [i, result] of results.entries())
      if (result.status === "fulfilled") await contenders[i]!.close();
  }
});
