import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  contains,
  finishing,
  lacks,
  onTestFinished,
  until,
} from "@lictory/machine/test/check.test-helper";
import { folder } from "@lictory/machine/test/host.test-helper";
import { processHost } from "@lictory/machine/sandbox/process";

finishing();

const linux = { skip: process.platform !== "linux" };
const alive = (pid: number) => {
  try {
    // A killed process stays in the list until its parent looks.
    return !/^\d+ \(.*\) Z/.test(readFileSync(`/proc/${pid}/stat`, "utf8"));
  } catch {
    return false;
  }
};
const gone = async (pids: number[]) => {
  for (let i = 0; i < 100 && pids.some(alive); i++) await sleep(50);
  return !pids.some(alive);
};
/** An engine that starts one process in its group and one that leaves it. */
const engine = (dir: string) => {
  const file = join(dir, "engine.mjs");
  writeFileSync(
    file,
    `import { spawn } from "node:child_process"; import { writeFileSync } from "node:fs";
const a = spawn("sleep", ["300"]); const b = spawn("sleep", ["300"], { detached: true, stdio: "ignore" }); b.unref();
writeFileSync("pids", JSON.stringify([process.pid, a.pid, b.pid])); writeFileSync("env", JSON.stringify(process.env));`,
  );
  return file;
};
const read = async <T = unknown>(file: string): Promise<T> => {
  // It is written while we look.
  for (let i = 0; i < 200; i++) {
    try {
      return JSON.parse(readFileSync(file, "utf8")) as T;
    } catch {
      await sleep(25);
    }
  }
  throw new Error(`${file} never held JSON.`);
};

void test(
  "stopping ends all an engine started, and it saw nothing of the machine",
  linux,
  async () => {
    const dir = folder();
    process.env.LICTORY_MACHINE_TOKEN = "one-time-token";
    onTestFinished(() => void delete process.env.LICTORY_MACHINE_TOKEN);
    const sandbox = await processHost({
      dir: join(dir, "attempts"),
      nodeId: "n1",
      engine: engine(dir),
    }).open(`att-${process.pid}`);
    onTestFinished(() => sandbox.destroy());
    await sandbox.start(() => [], { GIVEN: "yes" });
    const pids = await read<number[]>(join(sandbox.paths.workspace, "pids"));
    const env = await read<Record<string, string>>(
      join(sandbox.paths.workspace, "env"),
    );
    assert.partialDeepStrictEqual(env, {
      GIVEN: "yes",
      HOME: sandbox.paths.home,
    });
    lacks(JSON.stringify(env), "one-time-token");
    await sandbox.stop();
    assert.equal(await gone(pids), true);
    // The work is still there to be taken out.
    contains((await sandbox.run(["ls"])).stdout, "pids");
    await sandbox.destroy();
    assert.equal(existsSync(sandbox.paths.root), false);
  },
);

for (const how of ["at work", "held still"])
  void test(
    `a killed supervisor leaves nothing running that was ${how}`,
    linux,
    async () => {
      const dir = folder();
      const code = `const { processHost } = await import(${JSON.stringify(new URL("process.ts", import.meta.url).href)});
const s = await processHost({ dir: ${JSON.stringify(join(dir, "attempts"))}, nodeId: "n2", engine: ${JSON.stringify(engine(dir))} }).open("att2");
await s.start(() => [], {}); setInterval(() => undefined, 1000);
${how === "at work" ? "" : `setTimeout(() => s.freeze(true).then(() => console.log("held")), 500);`}`;
      // A child running the sources needs the same TypeScript loader as Node.
      const flags = process.versions.bun ? [] : process.execArgv;
      const supervisor = spawn(process.execPath, [...flags, "-e", code], {
        stdio: ["ignore", "pipe", "inherit"],
      });
      const pids = await read<number[]>(
        join(dir, "attempts/att2/workspace/pids"),
      );
      if (how !== "at work") await once(supervisor.stdout, "data");
      assert.equal(pids.every(alive), true);
      supervisor.kill("SIGKILL");
      await once(supervisor, "exit");
      assert.equal(await gone(pids), true);
    },
  );

void test(
  "a machine ends its own leftovers and nobody else's",
  linux,
  async () => {
    const dir = folder();
    const start = (nodeId: string) => {
      const child = spawn("sleep", ["300"], {
        env: { PATH: process.env.PATH!, LICTORY_MACHINE_ID: nodeId },
      });
      onTestFinished(() => void child.kill("SIGKILL"));
      return child.pid!;
    };
    const [mine, theirs] = [start("n3"), start("n3-other")];
    await sleep(100);
    assert.equal(
      await processHost({
        dir: join(dir, "attempts"),
        nodeId: "n3",
        engine: "none",
      }).sweep(),
      1,
    );
    assert.equal(await gone([mine]), true);
    assert.equal(alive(theirs), true);
  },
);

void test(
  "a sandbox that is held still does nothing, and goes on where it was",
  linux,
  async () => {
    const dir = folder();
    const file = join(dir, "engine.mjs");
    writeFileSync(
      file,
      `import { writeFileSync } from "node:fs"; let n = 0; setInterval(() => writeFileSync("n", String(++n)), 20);`,
    );
    const sandbox = await processHost({
      dir: join(dir, "attempts"),
      nodeId: "n4",
      engine: file,
    }).open("att4");
    onTestFinished(() => sandbox.destroy());
    await sandbox.start(() => [], {});
    const count = join(sandbox.paths.workspace, "n");
    await read(count);
    await sandbox.freeze(true);
    await sleep(100);
    const held = readFileSync(count, "utf8");
    await sleep(300);
    assert.equal(readFileSync(count, "utf8"), held);
    await sandbox.freeze(false);
    await until(() => Number(readFileSync(count, "utf8")) > Number(held), 5000);
  },
);
