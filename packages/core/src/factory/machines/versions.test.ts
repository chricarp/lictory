import { factoryWrite } from "@lictory/core/factory/store";
import {
  offerUpdate,
  machineRelease,
} from "@lictory/core/factory/machines/releases";
import { createHash } from "node:crypto";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join as pathJoin } from "node:path";
import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { eq, sql } from "drizzle-orm";
import * as s from "@lictory/core/db/schema";
import { claim } from "@lictory/core/factory/machines/claim";
import {
  addMachine,
  addWorld,
  beat,
  installCodeHost,
  removeCodeHost,
  run,
  sessionOf,
  start,
  type World,
} from "@lictory/core/factory/machines/machines.test-helper";
import { listing, type Ask } from "@lictory/core/factory/machines/registry";
import {
  changeCodingAgent,
  checkVersions,
  listCodingAgents,
  lookForVersions,
  versionsOf,
  wanted,
} from "@lictory/core/factory/machines/versions";
import { openDatabase } from "@lictory/core/gateway/gateway.test-helper";
import type { AgentCopy } from "@lictory/machine-protocol/agent-versions";

// Which version of a coding agent machines run: a new one goes to one
// machine first, and a bad one stops there.

const database = await openDatabase(process.env.SCHEMA_TEST_DATABASE_URL);
const { db } = database;
let world: World;
let versions: Record<string, { days: number; deprecated?: string }>;
let tags: Record<string, string>;
let away: boolean;
before(installCodeHost);
beforeEach(async () => {
  world = await addWorld(db);
  versions = {};
  tags = {};
  away = false;
});
after(async () => {
  removeCodeHost();
  await database.close();
});

const integrity = (version: string) =>
  `sha512-${Buffer.from(version.padEnd(64, ".")).toString("base64")}`;
const manifest = (version: string) => ({
  dist: { integrity: integrity(version) },
  ...(versions[version]?.deprecated && {
    deprecated: versions[version].deprecated,
  }),
});
// The npm registry, without the network.
const ask: Ask = async (path) => {
  if (away) {
    const { DomainError } = await import("@lictory/core/domain/errors");
    throw new DomainError(
      "unavailable",
      "registry.npmjs.org does not answer.",
      undefined,
      "registry",
    );
  }
  const [, version] = path.split("/");
  if (version) return manifest(version);
  return {
    "dist-tags": tags,
    time: Object.fromEntries(
      Object.entries(versions).map(([v, { days }]) => [
        v,
        new Date(Date.now() - days * 24 * 3_600_000).toISOString(),
      ]),
    ),
    versions: Object.fromEntries(
      Object.keys(versions).map((v) => [v, manifest(v)]),
    ),
  };
};
const release = async (version: string, days = 7) => {
  versions[version] = { days };
  tags.latest = version;
  await checkVersions(db, world.organizationId, "claude", undefined, ask);
};
const change = (
  input: Parameters<typeof changeCodingAgent>[4],
  userId = world.owner,
) =>
  changeCodingAgent(db, { userId }, world.organizationId, "claude", input, ask);
const claude = async () =>
  (await listCodingAgents(db, world.owner, world.organizationId)).find(
    (a) => a.id === "claude",
  )!;

// A machine that installs what it is told at once, unless a test says that a
// version is broken.
async function join(name: string) {
  const machine = await addMachine(db, world.organizationId, world.owner, {
    name,
    report: { harnesses: [], agents: [] },
  });
  let agents: AgentCopy[] = [];
  const says: Record<string, Partial<AgentCopy>> = {};
  const self = {
    machine,
    says,
    async beat() {
      const answer = await beat(db, machine, [], { harnesses: [], agents });
      const mine = answer.agents!.versions.filter((v) => v.id === "claude");
      agents = mine.map(({ id, version }) => ({
        id,
        version,
        state: "ready" as const,
        ...says[version],
      }));
      return mine.map((v) => v.version);
    },
    async uses() {
      for (let i = 0; i < 4; i++) await self.beat();
      const [row] = await db
        .select({ agents: s.runner.agents })
        .from(s.runner)
        .where(eq(s.runner.id, machine.id));
      return row!.agents.claude?.use ?? null;
    },
    async work(outcome: "completed" | "neverBegan" = "completed") {
      const a = await run(db, machine);
      await (outcome === "completed"
        ? a.end("completed")
        : a.end("failed", { neverBegan: true, error: "It said nothing." }));
      return a.given;
    },
  };
  await self.uses();
  return self;
}

void test("automatic takes what the vendor calls stable, or else its newest once that is two days old", () => {
  const now = Date.now();
  const at = (days: number) => new Date(now - days * 86_400_000).toISOString();
  const found = listing({
    "dist-tags": { latest: "1.2.0" },
    time: {
      "1.0.0": at(9),
      "1.1.0": at(5),
      "1.2.0": at(1),
      "1.3.0-beta.1": at(0),
    },
    versions: Object.fromEntries(
      ["1.0.0", "1.1.0", "1.2.0", "1.3.0-beta.1"].map((v) => [
        v,
        { dist: { integrity: integrity(v) } },
      ]),
    ),
  });
  const row = {
    mode: "automatic" as const,
    version: null,
    taken: null,
    stopped: {},
    releases: found.releases,
  };
  assert.equal(found.newest, "1.2.0");
  assert.equal(wanted({ ...row, stable: null }, now), "1.1.0");
  assert.equal(wanted({ ...row, stable: "1.0.0" }, now), "1.0.0");
  assert.equal(wanted({ ...row, stable: null, taken: "1.2.0" }, now), "1.2.0");
});

void test("one machine goes first, and the others follow once a session ended well there", async () => {
  await release("1.0.0");
  const [a, b] = [await join("a"), await join("b")];
  assert.equal(await b.uses(), "1.0.0");
  await start(db, world);
  const [first] = (await a.work()).agents;
  assert.deepEqual([first?.id, first?.version], ["claude", "1.0.0"]);
  await a.beat();

  await release("1.1.0");
  assert.equal(await a.uses(), "1.1.0");
  assert.equal(await b.uses(), "1.0.0");
  await start(db, world);
  assert.deepEqual((await a.work()).agents, [
    { id: "claude", version: "1.1.0", unproven: true },
  ]);
  await a.beat();
  assert.equal(await b.uses(), "1.1.0");
  // One earlier version stays.
  assert.deepEqual((await b.beat()).toSorted(), ["1.0.0", "1.1.0"]);
});

void test("without any session the others follow after an hour", async () => {
  await release("1.0.0");
  const [a, b] = [await join("a"), await join("b")];
  const anHourLater = () =>
    db.execute(
      sql`update runner set agents = jsonb_set(agents, '{claude,since}', to_jsonb((now() - interval '2 hours')::text)) where organization_id = ${world.organizationId} and agents ? 'claude'`,
    );
  await anHourLater();
  await release("1.1.0");
  await a.uses();
  assert.equal(await b.uses(), "1.0.0");
  await anHourLater();
  assert.equal(await b.uses(), "1.1.0");
});

void test("a version that does not install stops at the first machine, and the next one is tried again", async () => {
  await release("1.0.0");
  const [a, b] = [await join("a"), await join("b")];
  a.says["1.1.0"] = { state: "failed", error: "It does not start." };
  await release("1.1.0");
  assert.equal(await a.uses(), "1.0.0");
  assert.equal(await b.uses(), "1.0.0");
  assert.deepEqual(await b.beat(), ["1.0.0"]);
  const { stopped } = await claude();
  assert.equal(stopped?.version, "1.1.0");
  assert.equal(stopped.machine, "a");
  await release("1.2.0");
  assert.equal(await a.uses(), "1.2.0");
  assert.equal((await claude()).stopped, null);
});

void test("a machine that cannot download does not hold up the others, and blames no version", async () => {
  await release("1.0.0");
  const [a, b] = [await join("a"), await join("b")];
  a.says["1.1.0"] = { state: "failed", error: "No route.", unreached: true };
  await release("1.1.0");
  assert.equal(await a.uses(), "1.0.0");
  assert.equal(await b.uses(), "1.1.0");
  assert.equal((await claude()).stopped, null);
});

void test("an agent that never begins with a new version goes on with the one before, at no cost to the session", async () => {
  await release("1.0.0");
  const [a, b] = [await join("a"), await join("b")];
  await start(db, world);
  await a.work();
  await a.beat();
  await release("1.1.0");
  await a.uses();
  const { id } = await start(db, world);
  await a.work("neverBegan");
  const waiting = await sessionOf(db, id);
  assert.equal(waiting.status, "queued");
  assert.equal(waiting.recoveries, 0);
  assert.equal(waiting.notBefore, null);
  // Before any heartbeat: the next claim knows it already.
  const again = await claim(db, a.machine);
  assert.equal(again?.job.id, id);
  assert.equal(again.agents[0]?.version, "1.0.0");
  assert.equal(await a.uses(), "1.0.0");
  assert.equal(await b.uses(), "1.0.0");
});

void test("a session that begins with no version stops none", async () => {
  await release("1.0.0");
  const a = await join("a");
  await start(db, world);
  await a.work();
  await a.beat();
  await release("1.1.0");
  await a.uses();
  const { id } = await start(db, world);
  await a.work("neverBegan");
  assert.ok((await claude()).stopped);
  await a.work("neverBegan");
  assert.equal((await sessionOf(db, id)).status, "failed");
  assert.equal((await claude()).stopped, null);
});

void test("going back is instant everywhere, and holds until somebody takes the newer one", async () => {
  await release("1.0.0");
  const [a, b] = [await join("a"), await join("b")];
  await start(db, world);
  await a.work();
  await a.beat();
  await release("1.1.0");
  await a.uses();
  await start(db, world);
  await a.work();
  await a.beat();
  assert.equal(await b.uses(), "1.1.0");
  assert.equal((await claude()).back, "1.0.0");
  await change({ step: "back" });
  await start(db, world);
  assert.equal((await b.work()).agents[0]?.version, "1.0.0");
  await release("1.2.0");
  assert.equal(await a.uses(), "1.0.0");
  assert.equal((await claude()).mode, "held");
  await change({ step: "update" });
  // An explicit update visits machines by id, independent of join order.
  assert.deepEqual([await a.uses(), await b.uses()].sort(), ["1.0.0", "1.2.0"]);
});

void test("a fixed version stays, and one the registry does not have is refused", async () => {
  for (const v of ["1.0.0", "1.1.0", "1.2.0"]) await release(v);
  const a = await join("a");
  await assert.rejects(change({ step: "fix", version: "9.9.9" }), /has no/);
  await change({ step: "fix", version: "1.1.0" });
  assert.equal(await a.uses(), "1.1.0");
  await release("1.3.0");
  assert.equal(await a.uses(), "1.1.0");
});

void test("an agent that is off is gone from every machine", async () => {
  await release("1.0.0");
  const a = await join("a");
  await change({ step: "off" });
  await start(db, world);
  assert.equal(await claim(db, a.machine), null);
  assert.deepEqual(await a.beat(), []);
  // Nor does one that the image brings run.
  await beat(db, world.first);
  assert.equal(await claim(db, world.first), null);
  await change({ step: "automatic" });
  assert.equal(await a.uses(), "1.0.0");
  assert.ok(await claim(db, a.machine));
});

void test("only an administrator changes a version, and only of their own organization", async () => {
  await release("1.0.0");
  const mia = crypto.randomUUID();
  await db
    .insert(s.user)
    .values({ id: mia, name: "Mia", email: `${mia}@example.test` });
  await db.insert(s.member).values({
    id: crypto.randomUUID(),
    organizationId: world.organizationId,
    userId: mia,
    role: "member",
    createdAt: new Date(),
  });
  await assert.rejects(change({ step: "off" }, mia), /administrator/);
  const other = await addWorld(db);
  await assert.rejects(change({ step: "off" }, other.owner));
  await change({ step: "off" });
  const theirs = await versionsOf(db, other.organizationId);
  assert.ok(theirs.every((row) => row.mode === "automatic"));
});

void test("a registry that is away is said, and what machines have goes on", async () => {
  await release("1.0.0");
  const a = await join("a");
  away = true;
  await db
    .update(s.codingAgentVersion)
    .set({ nextCheckAt: sql`now()` })
    .where(eq(s.codingAgentVersion.organizationId, world.organizationId));
  assert.ok((await lookForVersions(db, ask)) > 0);
  const now = await claude();
  assert.match(now.problem!, /does not answer/);
  assert.equal(now.version, "1.0.0");
  assert.equal(await a.uses(), "1.0.0");
  await start(db, world);
  assert.ok(await claim(db, a.machine));
});

void test("one machine tries an update before the others and a failure stops rollout", async () => {
  const next = { version: "2.0.0", sha256: "a".repeat(64) };
  const { organizationId, first, second } = world;
  const offer = async (by: typeof first) =>
    factoryWrite(db, organizationId, async (tx) => {
      const [row] = await tx
        .update(s.runner)
        .set({ report: { ...by.report, updates: true } })
        .where(eq(s.runner.id, by.id))
        .returning();
      return offerUpdate(tx, { ...row!, report: row!.report! }, next);
    });
  const offers = await Promise.all([offer(first), offer(second)]);
  assert.deepEqual(offers.filter(Boolean), [next]);
  const trial = offers[0] ? first : second;
  const other = trial === first ? second : first;
  await beat(db, trial, [], { updates: true, updateFailed: next.version });
  assert.equal(await offer(other), undefined);
  await beat(db, trial, [], { updates: true, version: next.version });
  assert.deepEqual(await offer(other), next);
});

void test("only a build whose archive agrees with its manifest is offered", () => {
  const dir = mkdtempSync(pathJoin(tmpdir(), "lictory-release-"));
  try {
    assert.equal(machineRelease(dir), null);
    const bytes = Buffer.from("synthetic archive");
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    writeFileSync(pathJoin(dir, "machine.tar.gz"), bytes);
    writeFileSync(
      pathJoin(dir, "release.json"),
      JSON.stringify({ version: "2.0", image: "test", sha256 }),
    );
    assert.deepEqual(machineRelease(dir), { version: "2.0", sha256 });
    writeFileSync(pathJoin(dir, "machine.tar.gz"), "different");
    assert.throws(() => machineRelease(dir), /does not match/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
