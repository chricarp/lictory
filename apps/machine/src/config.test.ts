import { cpus } from "node:os";
import assert from "node:assert/strict";
import { test } from "node:test";
import { jobsOn, memoryOf, readConfig } from "@lictory/machine/config";

void test("jobs never get more memory together than the machine has", () => {
  for (const mb of [2000, 4000, 8000, 16_000, 64_000, 512_000])
    for (const cores of [1, 2, 4, 8, 64]) {
      const jobs = jobsOn(mb, cores);
      assert.ok(jobs * memoryOf(mb, jobs) < mb);
    }
});
void test("more jobs at once means less for each, unless a limit is set", () => {
  const read = (over: Record<string, string>) =>
    readConfig({ LICTORY_URL: "http://hub.test", ...over })
      .LICTORY_MACHINE_MEMORY_MB;
  assert.ok(
    read({ LICTORY_MACHINE_SLOTS: "8" }) < read({ LICTORY_MACHINE_SLOTS: "4" }),
  );
  assert.equal(
    read({ LICTORY_MACHINE_SLOTS: "8", LICTORY_MACHINE_MEMORY_MB: "3000" }),
    3000,
  );
});
void test("a job asks for no more cores than the machine has, which Docker refuses", () => {
  const read = (over: Record<string, string>) =>
    readConfig({ LICTORY_URL: "http://hub.test", ...over })
      .LICTORY_MACHINE_CPUS;
  assert.equal(read({ LICTORY_MACHINE_CPUS: "9999" }), cpus().length);
  assert.equal(read({ LICTORY_MACHINE_CPUS: "0.5" }), 0.5);
  assert.equal(read({}), Math.min(4, cpus().length));
});
