import assert from "node:assert/strict";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import postgres from "postgres";

// deploy/compose.production.yaml starts zero-cache with a script that runs
// Zero's supporting workers in one process and forks only the sync workers
// and the slot keeper. The script reaches into the installed @rocicorp/zero,
// so these tests run it as production does: an upgrade that moves the
// internals it relies on fails here, not on a server.

const repository = new URL("../../../../", import.meta.url).pathname;
const adminUrl =
  process.env.SCHEMA_TEST_DATABASE_URL ??
  "postgresql://lictory:lictory@localhost:5432/postgres";
const databaseName = `lictory_zero_entry_${crypto.randomUUID().replaceAll("-", "")}`;
const admin = postgres(adminUrl, { max: 1, onnotice: () => undefined });
const databaseUrl = new URL(adminUrl);
databaseUrl.pathname = `/${databaseName}`;
let created = false;
let directory = "";

before(async () => {
  directory = await mkdtemp(join(tmpdir(), "zero-cache-entry-"));
  await admin`CREATE DATABASE ${admin(databaseName)}`;
  created = true;
  const client = postgres(databaseUrl.toString(), {
    max: 1,
    onnotice: () => undefined,
  });
  await client`CREATE TABLE item (id text PRIMARY KEY, title text)`;
  await client`INSERT INTO item VALUES ('a', 'synthetic')`;
  await client`CREATE PUBLICATION zero_entry_test FOR TABLE item`;
  await client.end();
});

after(async () => {
  if (created) {
    await admin`
      SELECT pg_terminate_backend(active_pid) FROM pg_replication_slots
      WHERE database = ${databaseName} AND active_pid IS NOT NULL`;
    await admin`
      SELECT pg_drop_replication_slot(slot_name) FROM pg_replication_slots
      WHERE database = ${databaseName}`;
    await admin`DROP DATABASE IF EXISTS ${admin(databaseName)} WITH (FORCE)`;
  }
  await admin.end();
  if (directory) await rm(directory, { recursive: true, force: true });
});

async function entryScript() {
  const compose = await readFile(
    join(repository, "deploy/compose.production.yaml"),
    "utf8",
  );
  const match =
    /^( *)cat > \/tmp\/zero-cache\.mjs <<'EOF'\n([\s\S]*?)\n\1EOF$/m.exec(
      compose,
    );
  assert.ok(match, "compose.production.yaml writes /tmp/zero-cache.mjs");
  const indent = match[1]!;
  const file = join(directory, "zero-cache.mjs");
  await writeFile(
    file,
    match[2]!
      .split("\n")
      .map((line) =>
        line.startsWith(indent) ? line.slice(indent.length) : line,
      )
      .join("\n"),
  );
  return { compose, file };
}

type Run = {
  child: ChildProcess;
  output: () => string;
  logs: () => { pid: number; worker?: string; message?: string }[];
  closed: Promise<[number | null, NodeJS.Signals | null]>;
};

async function freePort() {
  const server = createServer();
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const { port } = server.address() as { port: number };
  await new Promise((done) => server.close(done));
  return port;
}

async function startZeroCache(
  file: string,
  upstream: string,
  replica: string,
): Promise<Run> {
  const child = spawn("node", [file], {
    cwd: repository,
    env: {
      PATH: process.env.PATH,
      ZERO_UPSTREAM_DB: upstream,
      ZERO_CVR_DB: upstream,
      ZERO_CHANGE_DB: upstream,
      ZERO_APP_PUBLICATIONS: "zero_entry_test",
      ZERO_REPLICA_FILE: join(directory, replica),
      ZERO_PORT: String(await freePort()),
      ZERO_CHANGE_STREAMER_PORT: String(await freePort()),
      ZERO_NUM_SYNC_WORKERS: "1",
      ZERO_UPSTREAM_PG_RESUME_ORPHANED_SLOT_GRACE_PERIOD_MS: "0",
      ZERO_UPSTREAM_PG_HIGH_AVAILABILITY_REPLICATION: "false",
      // zero-cache outside development requires one; never used here.
      ZERO_ADMIN_PASSWORD: "synthetic-test-password",
      ZERO_LOG_FORMAT: "json",
      ZERO_ENABLE_TELEMETRY: "false",
      ZERO_ENABLE_STARTUP_MESSAGE: "0",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  child.stdout.on("data", (chunk: Buffer) => (output += chunk.toString()));
  child.stderr.on("data", (chunk: Buffer) => (output += chunk.toString()));
  const closed = new Promise<[number | null, NodeJS.Signals | null]>((done) =>
    child.on("close", (code, signal) => done([code, signal])),
  );
  return {
    child,
    closed,
    output: () => output,
    logs: () =>
      output
        .split("\n")
        .filter((line) => line.startsWith("{"))
        .map(
          (line) =>
            JSON.parse(line) as {
              pid: number;
              worker?: string;
              message?: string;
            },
        ),
  };
}

async function within<T>(ms: number, what: string, promise: Promise<T>) {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`${what} within ${ms} ms`)),
          ms,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

function childProcesses(pid: number) {
  const listed = spawnSync("ps", ["-o", "args=", "--ppid", String(pid)], {
    encoding: "utf8",
  });
  return listed.stdout.split("\n").filter(Boolean);
}

void test("the zero-cache image runs the @rocicorp/zero version installed here", async () => {
  const { compose } = await entryScript();
  const image = /image: \$\{ZERO_IMAGE:-rocicorp\/zero:([\w.-]+)@/.exec(
    compose,
  )?.[1];
  const installed = (
    JSON.parse(
      await readFile(
        join(repository, "node_modules/@rocicorp/zero/package.json"),
        "utf8",
      ),
    ) as { version: string }
  ).version;
  assert.equal(image, installed);
});

void test("the zero-cache entry forks only the sync worker and the slot keeper, and drains on SIGTERM", async () => {
  const { file } = await entryScript();
  const run = await startZeroCache(file, databaseUrl.toString(), "replica.db");
  try {
    await within(
      45_000,
      `zero-cache ready:\n${run.output()}`,
      (async () => {
        while (!run.output().includes("zero-cache ready")) {
          if (run.child.exitCode !== null)
            throw new Error(`zero-cache exited:\n${run.output()}`);
          await new Promise((resolve) => setTimeout(resolve, 200));
        }
      })(),
    );
    const pid = run.child.pid!;
    assert.doesNotMatch(run.output(), /shared-process start unavailable/);
    const children = childProcesses(pid);
    assert.equal(children.length, 1, children.join("\n"));
    assert.match(children[0]!, /syncer\.js/);
    const logs = run.logs();
    const pidsOf = (worker: string) =>
      new Set(logs.filter((l) => l.worker === worker).map((l) => l.pid));
    for (const worker of [
      "runner",
      "dispatcher",
      "change-streamer",
      "reaper",
      "serving-replicator",
    ])
      assert.deepEqual(pidsOf(worker), new Set([pid]), worker);
    assert.ok(pidsOf("syncer").size > 0 && !pidsOf("syncer").has(pid));
    // The initial sync held the new slot from a process of its own.
    const keeper = pidsOf("slot-keeper");
    assert.ok(keeper.size > 0 && !keeper.has(pid), run.output());

    run.child.kill("SIGTERM");
    const [code] = await within(30_000, "drain", run.closed);
    assert.equal(code, 0, run.output());
    assert.deepEqual(childProcesses(pid), []);
  } finally {
    run.child.kill("SIGKILL");
  }
});

void test("the zero-cache entry exits when a worker fails", async () => {
  const { file } = await entryScript();
  // Nothing listens on port 1: the change streamer fails to connect.
  const run = await startZeroCache(
    file,
    "postgresql://zero:zero@127.0.0.1:1/zero",
    "unreachable.db",
  );
  try {
    const [code, signal] = await within(45_000, "exit", run.closed);
    assert.equal(signal, null);
    assert.notEqual(code, 0, run.output());
    assert.doesNotMatch(run.output(), /shared-process start unavailable/);
    assert.ok(run.logs().some((l) => l.worker === "change-streamer"));
  } finally {
    run.child.kill("SIGKILL");
  }
});
