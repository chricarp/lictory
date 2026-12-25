import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { test } from "node:test";
import { folder } from "@lictory/machine/test/host.test-helper";
import { processHost } from "@lictory/machine/sandbox/process";
import { packSession, unpackSession } from "@lictory/machine/engine/session";
import { finishing } from "@lictory/machine/test/check.test-helper";

finishing();

void test("a replacement conversation belongs to the same job on its next attempt", async () => {
  const sandbox = await processHost({
    dir: folder(),
    nodeId: "test",
    engine: "none",
  }).open(randomUUID());
  try {
    const job = randomUUID(),
      thread = randomUUID();
    const about = { harness: "claude", job, thread };
    const archive = (await packSession(sandbox, about))!;
    assert.equal(
      await unpackSession(sandbox, { ...about, thread: job }, archive),
      thread,
    );
    assert.equal(
      await unpackSession(sandbox, { ...about, job: randomUUID() }, archive),
      null,
    );
    assert.equal(
      await unpackSession(sandbox, { ...about, harness: "other" }, archive),
      null,
    );
  } finally {
    await sandbox.destroy();
  }
});
