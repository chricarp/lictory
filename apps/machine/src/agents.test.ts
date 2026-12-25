import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { afterEach, beforeEach, mock, test } from "node:test";
import { eventually } from "@lictory/machine/test/check.test-helper";
import { Agents } from "@lictory/machine/agents";
import {
  Broken,
  nameOf,
  type AgentStore,
} from "@lictory/machine/sandbox/agent-volumes";

let folder: string;
beforeEach(() => (folder = mkdtempSync(join(tmpdir(), "lictory-agents-"))));
afterEach(() => rmSync(folder, { recursive: true, force: true }));

const versionOf = (version: string) => ({
  id: "claude" as const,
  version,
  integrity: "sha512-" + "A".repeat(86) + "==",
  publishedAt: new Date(0).toISOString(),
  parts: [],
});
const order = (...versions: string[]) => ({
  registry: "https://npm.example.test",
  versions: versions.map(versionOf),
});
async function open(there: string[] = [], changed = () => undefined) {
  const volumes = new Set(there);
  const inUse = new Set<string>();
  const fails = new Map<string, Error>();
  const installs: string[] = [];
  const store: AgentStore = {
    list: async () => [...volumes],
    async install(wanted) {
      const name = nameOf(wanted);
      installs.push(name);
      if (fails.has(name)) throw fails.get(name)!;
      volumes.add(name);
    },
    remove: async (name) => volumes.delete(name),
  };
  const agents = new Agents({
    store,
    file: join(folder, "agents.json"),
    inUse: () => inUse,
    changed,
  });
  await agents.open();
  return {
    agents,
    volumes,
    inUse,
    fails,
    installs,
    async told(...versions: string[]) {
      agents.order(order(...versions), true);
      await eventually(() =>
        assert.equal(
          agents.report.every((c) => c.state !== "installing"),
          true,
        ),
      );
      await new Promise((done) => setTimeout(done, 20));
      return Object.fromEntries(agents.report.map((c) => [c.version, c.state]));
    },
  };
}

void test("a machine holds what Lictory names and nothing else", async () => {
  const m = await open();
  assert.deepEqual(await m.told("1.1.0", "1.0.0"), {
    "1.1.0": "ready",
    "1.0.0": "ready",
  });
  assert.deepEqual(m.installs, ["claude@1.1.0", "claude@1.0.0"]);
  assert.deepEqual(await m.told("1.1.0"), { "1.1.0": "ready" });
  assert.deepEqual([...m.volumes], ["claude@1.1.0"]);
});

void test("a version that a job uses stays until the job is over", async () => {
  const m = await open();
  await m.told("1.0.0");
  m.inUse.add("claude@1.0.0");
  assert.deepEqual(await m.told("1.1.0"), {
    "1.1.0": "ready",
    "1.0.0": "ready",
  });
  m.inUse.clear();
  assert.deepEqual(await m.told("1.1.0"), { "1.1.0": "ready" });
});

void test("a broken version is said to be so once, and one that was not reached is tried again", async () => {
  const m = await open();
  m.fails.set("claude@1.0.0", new Broken("It does not start."));
  m.fails.set("claude@1.1.0", new Error("No route."));
  await m.told("1.0.0", "1.1.0");
  await m.told("1.0.0", "1.1.0");
  assert.deepEqual(m.installs, ["claude@1.0.0", "claude@1.1.0"]);
  assert.partialDeepStrictEqual(m.agents.report, [
    { version: "1.0.0", state: "failed", error: "It does not start." },
    { version: "1.1.0", state: "failed", error: "No route.", unreached: true },
  ]);
  assert.equal(m.agents.report[0]!.unreached, undefined);
  // Soon after the first time, then with longer breaks.
  const clock = mock.method(performance, "now");
  const at = performance.now();
  clock.mock.mockImplementation(() => at + 61_000);
  await m.told("1.0.0", "1.1.0");
  assert.equal(m.installs.length, 3);
  clock.mock.mockImplementation(() => at + 5 * 60_000);
  await m.told("1.0.0", "1.1.0");
  assert.equal(m.installs.length, 3);
  m.fails.clear();
  clock.mock.mockImplementation(() => at + 12 * 60_000);
  assert.deepEqual(await m.told("1.0.0", "1.1.0"), {
    "1.0.0": "failed",
    "1.1.0": "ready",
  });
  mock.restoreAll();
});

void test("what a killed node left half installed is not taken for whole", async () => {
  const first = await open();
  await first.told("1.0.0");
  const next = await open(["claude@1.0.0", "claude@1.1.0"]);
  assert.deepEqual(next.agents.report, [
    { id: "claude", version: "1.0.0", state: "ready" },
  ]);
  assert.deepEqual([...next.volumes], ["claude@1.0.0"]);
  assert.deepEqual(
    JSON.parse(readFileSync(join(folder, "agents.json"), "utf8")),
    ["claude@1.0.0"],
  );
});

void test("one that is installed again is not whole until it is done", async () => {
  await (await open()).told("1.0.0");
  // Somebody deleted it while the machine was away. It begins again, and is killed on the way.
  await open([]);
  const after = await open(["claude@1.0.0"]);
  assert.deepEqual(after.agents.report, []);
});

void test("one that somebody deleted is installed again", async () => {
  const m = await open();
  await m.told("1.0.0");
  m.volumes.clear();
  assert.deepEqual(await m.told("1.0.0"), { "1.0.0": "ready" });
  assert.equal(m.installs.length, 2);
});

void test("without room nothing is installed, and what nobody wants still goes", async () => {
  const m = await open();
  await m.told("1.0.0");
  m.agents.order(order("1.1.0"), false);
  await eventually(() => assert.deepEqual(m.agents.report, []));
  assert.deepEqual(m.installs, ["claude@1.0.0"]);
});

void test("a version that is taken back as it fails is tried when somebody asks for it again", async () => {
  const m = await open([], () => {
    if (m.agents.report.some((c) => c.state === "failed"))
      m.agents.order(order("1.0.0"), true);
  });
  m.fails.set("claude@1.1.0", new Broken("It does not start."));
  assert.deepEqual(await m.told("1.0.0", "1.1.0"), { "1.0.0": "ready" });
  m.fails.clear();
  assert.deepEqual(await m.told("1.0.0", "1.1.0"), {
    "1.0.0": "ready",
    "1.1.0": "ready",
  });
});
