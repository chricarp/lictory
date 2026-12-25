import { existsSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import assert from "node:assert/strict";
import { test } from "node:test";
import { readConfig } from "@lictory/machine/config";
import type { SandboxHost } from "@lictory/machine/sandbox/sandbox";
import { folder } from "@lictory/machine/test/host.test-helper";
import { Installation } from "@lictory/machine/update";
import { finishing } from "@lictory/machine/test/check.test-helper";

finishing();

void test("a version that works lets go of the ones before its predecessor, and of images only they used", async () => {
  const dir = folder();
  for (const [version, image] of [
    ["1", "engine:old"],
    ["2", "engine:shared"],
    ["3", "engine:previous"],
    ["4", "engine:shared"],
  ]) {
    mkdirSync(join(dir, "versions", version!), { recursive: true });
    writeFileSync(
      join(dir, "versions", version!, "release.json"),
      JSON.stringify({ version, image }),
    );
  }
  mkdirSync(join(dir, "versions/5.new"));
  symlinkSync("versions/4", join(dir, "current"));
  symlinkSync("versions/3", join(dir, "previous"));
  const gone: string[] = [];
  const host = {
    discard: async (image: string) => void gone.push(image),
  } as SandboxHost;
  await new Installation(dir, readConfig({ LICTORY_URL: "http://hub" })).works(
    host,
  );
  assert.deepEqual(gone, ["engine:old"]);
  assert.deepEqual(
    ["1", "2", "3", "4", "5.new"].map((v) =>
      existsSync(join(dir, "versions", v)),
    ),
    [false, false, true, true, false],
  );
});
