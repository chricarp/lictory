import { NODE } from "@lictory/machine/runtime";
import assert from "node:assert/strict";
import { test } from "node:test";
import { inspect } from "@lictory/machine/machine";
import { processHost } from "@lictory/machine/sandbox/process";
import { engine, folder } from "@lictory/machine/test/host.test-helper";
import { finishing } from "@lictory/machine/test/check.test-helper";

finishing();

void test("a machine does not start with an engine this version cannot change", async () => {
  const look = (file: string) =>
    inspect(processHost({ dir: folder(), nodeId: "n", engine: file }), [
      NODE,
      file,
    ]);
  assert.equal((await look(engine())).engineVersion, "1.0.0");
  await assert.rejects(look(engine(folder(), false)), /does not fit/);
});
