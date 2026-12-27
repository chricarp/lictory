import {
  existsSync,
  mkdirSync,
  readdirSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { assignedEnvironment } from "@lictory/machine-protocol/environment";
import assert from "node:assert/strict";
import { mock, test } from "node:test";
import {
  eventually,
  fakeTime,
  finishing,
  matches,
  onTestFinished,
  stubEnv,
  until,
} from "@lictory/machine/test/check.test-helper";
import { Attempt } from "@lictory/machine/attempt";
import { readConfig } from "@lictory/machine/config";
import { State } from "@lictory/machine/state";
import { Supervisor } from "@lictory/machine/supervisor";
import {
  docker,
  engine as fakeEngine,
  folder,
  git,
  repository,
} from "@lictory/machine/test/host.test-helper";

finishing();

type Call = { path: string; body: Record<string, unknown> };
async function node(
  over: Record<string, string>,
  heartbeat: () => [number, object],
  work: () => object | null = () => null,
) {
  const calls: Call[] = [];
  const answers: Record<string, () => object> = {
    claim: () => ({ assignment: work() }),
    events: () => ({
      acked: (calls.at(-1)!.body.events as { seq: number }[]).at(-1)!.seq,
    }),
    secrets: () => ({ secrets: [] }),
  };
  const answer = async (req: IncomingMessage, res: ServerResponse) => {
    // The live workspace's connection is not what these tests are about.
    if (req.method !== "POST") return void res.writeHead(404).end();
    let text = "";
    for await (const chunk of req) text += String(chunk);
    const path = req.url!.split("/").at(-1)!;
    calls.push({ path, body: JSON.parse(text) as Call["body"] });
    const [status, said] =
      path === "enroll"
        ? [
            200,
            {
              nodeId: "node1",
              credential: "node-credential",
              organization: "Acme",
              pool: "Default",
            },
          ]
        : path === "heartbeat"
          ? heartbeat()
          : [200, answers[path]?.() ?? null];
    if (path === "claim") await sleep(100);
    res.writeHead(status).end(JSON.stringify(said));
  };
  const server = createServer((req, res) => void answer(req, res));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  onTestFinished(() => void server.close());
  const dir = folder();
  const engine = fakeEngine(dir);
  const config = readConfig({
    LICTORY_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    LICTORY_MACHINE_DIR: join(dir, "node"),
    LICTORY_MACHINE_TOKEN: "one-time-token",
    LICTORY_MACHINE_ISOLATION: "process",
    LICTORY_MACHINE_ENGINE: engine,
    ...over,
  });
  return { calls, supervisor: await Supervisor.open(config), config, engine };
}
const fine = (): [number, object] => [
  200,
  { acceptsWork: true, attempts: [], leaseSeconds: 6 },
];
const count = (calls: Call[], path: string) =>
  calls.filter((c) => c.path === path).length;

void test(
  "a machine short of disk takes no work and says why",
  { timeout: 40_000 },
  async () => {
    const { supervisor, calls } = await node(
      { LICTORY_MACHINE_MIN_DISK_MB: String(2 ** 40) },
      fine,
    );
    const over = supervisor.run();
    await sleep(2500);
    supervisor.drain();
    await over;
    assert.equal(count(calls, "claim"), 0);
    matches(calls.findLast((c) => c.path === "heartbeat")!.body.lastError, {
      message: /disk/,
    });
  },
);

void test(
  "a machine whose Docker is away says so, not that its disk is full, and is soon back",
  { timeout: 40_000 },
  async () => {
    const { path, away } = docker();
    stubEnv("PATH", `${path}:${process.env.PATH}`);
    const measure = mock.method(State.prototype, "measure");
    onTestFinished(() => measure.mock.restore());
    const { supervisor, calls } = await node(
      { LICTORY_MACHINE_ISOLATION: "container" },
      () => [
        200,
        // In touch every 10 seconds, so that being back soon is not by chance.
        { acceptsWork: true, attempts: [], leaseSeconds: 60 },
      ],
    );
    const over = supervisor.run();
    await until(() => count(calls, "claim"));
    const beat = () => calls.findLast((c) => c.path === "heartbeat")!.body;
    assert.partialDeepStrictEqual(beat(), { refusing: false, lastError: null });
    writeFileSync(away, "");
    // It looks again every half minute. This is that time over.
    await (measure.mock.calls.map((c) => c.this)[0] as State).measure(
      measure.mock.calls[0]!.arguments[0],
    );
    await eventually(
      () =>
        matches(beat(), {
          refusing: true,
          lastError: { message: /Docker daemon/ },
        }),
      15_000,
    );
    const before = count(calls, "claim");
    await sleep(1500);
    assert.equal(count(calls, "claim"), before);
    rmSync(away);
    await until(() => count(calls, "claim") > before, 10_000);
    await eventually(() => matches(beat(), { refusing: false }));
    await eventually(() => matches(beat(), { lastError: null }), 15_000);
    supervisor.drain();
    await over;
  },
);

void test(
  "a full disk loses what nobody came for, also while no job ends here",
  { timeout: 40_000 },
  async () => {
    const over = { LICTORY_MACHINE_MIN_DISK_MB: String(2 ** 40) };
    const { supervisor, config } = await node(over, fine);
    const kept = join(config.LICTORY_MACHINE_DIR, "kept");
    mkdirSync(kept);
    const leave = () => {
      for (const [name, days] of [
        ["old.a.tar.gz", 15],
        ["cut.a.tar.gz.part", 1],
        ["new.a.tar.gz", 13],
      ] as const) {
        writeFileSync(join(kept, name), "");
        const at = new Date(Date.now() - days * 86_400_000);
        utimesSync(join(kept, name), at, at);
      }
    };
    leave();
    const ended = supervisor.run();
    await eventually(
      () => assert.deepEqual(readdirSync(kept), ["new.a.tar.gz"]),
      3000,
    );
    supervisor.drain();
    await ended;
    // And before a machine starts, which itself needs a little.
    leave();
    const state = new State(config.LICTORY_MACHINE_DIR);
    await state.open();
    await state.close();
    assert.deepEqual(readdirSync(kept), ["new.a.tar.gz"]);
  },
);

void test(
  "a paused node keeps in touch and takes nothing",
  { timeout: 40_000 },
  async () => {
    let paused = false;
    const { supervisor, calls } = await node({}, () => [
      200,
      { acceptsWork: !paused, attempts: [], leaseSeconds: 6 },
    ]);
    const over = supervisor.run();
    await sleep(800);
    const before = count(calls, "claim");
    assert.ok(before > 0);
    paused = true;
    await sleep(1500);
    const settled = count(calls, "claim");
    await sleep(1500);
    assert.equal(count(calls, "claim"), settled);
    supervisor.drain();
    await over;
  },
);

void test(
  "a machine that was removed stops, and joins again with a fresh token",
  { timeout: 40_000 },
  async () => {
    let removed = true;
    const { supervisor, config, calls } = await node({}, () =>
      removed
        ? [401, { error: { kind: "unauthorized", message: "Unknown node." } }]
        : fine(),
    );
    await assert.rejects(supervisor.run(), /token/);
    // Started again as it is, it says the same.
    const same = await Supervisor.open({
      ...config,
      LICTORY_MACHINE_TOKEN: undefined,
    });
    await assert.rejects(same.run(), /token/);
    assert.equal(count(calls, "enroll"), 1);

    // It was away when somebody removed it. Its sign-ins ended with it.
    const signIns = join(config.LICTORY_MACHINE_DIR, "sign-ins");
    mkdirSync(signIns, { recursive: true });
    writeFileSync(join(signIns, "con1.json"), "{}");
    const again = await Supervisor.open({
      ...config,
      LICTORY_MACHINE_TOKEN: "a-fresh-token",
    });
    assert.equal(existsSync(signIns), false);
    assert.partialDeepStrictEqual(calls.at(-1), {
      path: "enroll",
      body: { token: "a-fresh-token" },
    });
    removed = false;
    const over = again.run();
    await until(() => count(calls, "claim"));
    again.drain();
    await over;
  },
);
void test(
  "a machine follows its lictory to another address and stays the same machine",
  { timeout: 40_000 },
  async () => {
    const { supervisor, config, calls } = await node({}, fine);
    supervisor.drain();
    await supervisor.run();
    const moved = {
      ...config,
      LICTORY_URL: config.LICTORY_URL.replace("127.0.0.1", "localhost"),
      LICTORY_MACHINE_TOKEN: undefined,
    };
    // The first start there, and every later one.
    for (let starts = 0; starts < 2; starts++) {
      const there = await Supervisor.open(moved);
      there.drain();
      await there.run();
    }
    assert.equal(count(calls, "enroll"), 1);
    // One that is another's, or nobody's, does not take it in.
    await assert.rejects(
      Supervisor.open({
        ...moved,
        LICTORY_URL: "http://127.0.0.1:1",
        LICTORY_MACHINE_TOKEN: "token",
      }),
      /did not answer/,
    );
  },
);

const assignment = (n: number, cloneUrl: string) => ({
  attemptId: `att${n}`,
  leaseToken: `lease-token-${n}`,
  generation: 1,
  job: {
    id: "job",
    name: "PAY-1",
    title: "Pay",
    prompt: "Do it.",
    interactive: false,
    url: "",
  },
  repository: {
    cloneUrl,
    baseBranch: "main",
    branch: "lictory/pay-1",
    resumeRef: null,
    setupCommand: null,
  },
  profile: {
    harness: "copilot",
    model: null,
    options: {},
    runtimeMode: "full-access",
    gateway: null,
    environment: {},
  },
  inputCursor: 0,
  deadline: new Date(Date.now() + 60_000).toISOString(),
  maxSeconds: 60,
});

void test(
  "drain fences a stuck attempt even while its lease is valid",
  { timeout: 40_000 },
  async () => {
    const { url } = repository();
    const task = assignment(1, url);
    const { supervisor, config } = await node(
      { LICTORY_MACHINE_SLOTS: "1" },
      fine,
      () => ({
        ...task,
        repository: { ...task.repository, setupCommand: "sleep 120" },
      }),
    );
    const over = supervisor.run();
    await until(() => supervisor.attempt("att1"), 5000);
    const { lease } = supervisor.attempt("att1")!;
    lease.renew(performance.now(), 180_000);
    const release = mock.method(Attempt.prototype, "release");
    release.mock.mockImplementationOnce(() => undefined);
    const time = fakeTime("setTimeout");
    try {
      supervisor.drain();
      time.tick(25_000);
      assert.equal(lease.held, true);
      time.tick(70_000);
      assert.equal(lease.signal.aborted, true);
    } finally {
      time.restore();
      release.mock.restore();
      lease.lose();
      await over;
    }
    assert.equal(
      existsSync(join(config.LICTORY_MACHINE_DIR, "leases", "att1.json")),
      true,
    );
  },
);

void test(
  "work a killed node left on its disk is saved, or put aside when the job is another's now",
  { timeout: 40_000 },
  async () => {
    const repo = repository();
    const base = git(repo.bare, "rev-parse", "main");
    const held = [
      { attemptId: "mine", held: true },
      { attemptId: "gone", held: false },
      // Its secret has another value now, and nobody knows the one its work may have.
      { attemptId: "blind", held: true },
    ];
    const { supervisor, config, calls } = await node({}, () => [
      200,
      { acceptsWork: true, leaseSeconds: 60, attempts: held },
    ]);
    const { LICTORY_MACHINE_DIR: dir } = config;
    for (const { attemptId } of held) {
      const root = join(dir, "attempts", attemptId);
      mkdirSync(join(root, "home"), { recursive: true });
      git(dir, "clone", "--quiet", repo.bare, join(root, "workspace"));
      git(join(root, "workspace"), "config", "user.name", "Agent");
      git(
        join(root, "workspace"),
        "config",
        "user.email",
        "agent@example.test",
      );
      writeFileSync(join(root, "workspace/late.txt"), attemptId);
      const { leaseToken, ...rest } = assignment(1, repo.url);
      const work = {
        ...rest,
        profile: { ...rest.profile, helpers: [] },
        attemptId,
        environment: assignedEnvironment.parse({}),
        secretIds: attemptId === "blind" ? ["sec_old"] : [],
      };
      const start = {
        branch: null,
        base,
        start: base,
        earlier: null,
        undo: false,
      };
      const begun = { assignment: work, start, heard: 0, about: null };
      const note = JSON.stringify({ attemptId, leaseToken, begun });
      writeFileSync(join(dir, "leases", `${attemptId}.json`), note);
    }
    const over = supervisor.run();
    await until(() => !readdirSync(join(dir, "leases")).length, 15_000);
    supervisor.drain();
    await over;
    const refs = git(
      repo.bare,
      "for-each-ref",
      "--format=%(refname)",
      "refs/lictory",
    );
    assert.equal(refs.split("\n").length, 1);
    assert.equal(git(repo.bare, "show", `${refs}:late.txt`), "mine");
    assert.equal(count(calls, "release"), 2);
    assert.deepEqual(readdirSync(join(dir, "kept")).toSorted(), [
      "job.blind.tar.gz",
      "job.gone.tar.gz",
    ]);
    assert.deepEqual(readdirSync(join(dir, "attempts")), []);
  },
);

void test(
  "a machine that lost its engine does not take one job after another and lose them all",
  { timeout: 40_000 },
  async () => {
    const { url } = repository();
    let given = 0;
    let broken = true;
    const { supervisor, calls, engine } = await node(
      { LICTORY_MACHINE_SLOTS: "1" },
      fine,
      () => (broken ? assignment(++given, url) : null),
    );
    rmSync(engine);
    const over = supervisor.run();
    await sleep(4000);
    assert.equal(given, 1);
    assert.equal(count(calls, "release"), 1);
    // Whole again, it asks for work after its wait.
    broken = false;
    const before = count(calls, "claim");
    writeFileSync(engine, 'console.log("t3 v1.0.0")');
    await until(() => count(calls, "claim") > before, 8000);
    supervisor.drain();
    await over;
  },
);

void test(
  "a machine whose engine is gone when it starts says so, and works once it is back",
  { timeout: 40_000 },
  async () => {
    const { supervisor, calls, config, engine } = await node({}, fine);
    const first = supervisor.run();
    await until(() => count(calls, "claim"));
    supervisor.drain();
    await first;
    rmSync(engine);
    calls.length = 0;
    const opening = Supervisor.open({
      ...config,
      LICTORY_MACHINE_TOKEN: undefined,
    });
    await eventually(() =>
      matches(calls[0]?.body, {
        refusing: true,
        machine: { engineVersion: "1.0.0" },
        lastError: { message: /cannot run here/ },
      }),
    );
    writeFileSync(engine, 'console.log("t3 v1.0.0")');
    const again = await opening;
    const over = again.run();
    await until(() => count(calls, "claim"));
    again.drain();
    await over;
  },
);

void test(
  "a repository nobody can read does not hold up the work of others",
  { timeout: 40_000 },
  async () => {
    let given = 0;
    const { supervisor, calls } = await node(
      { LICTORY_MACHINE_SLOTS: "1" },
      fine,
      () => (given < 4 ? assignment(++given, "file:///nowhere") : null),
    );
    const over = supervisor.run();
    await until(() => count(calls, "release") === 4, 10_000);
    supervisor.drain();
    await over;
  },
);

void test(
  "a job outlives a Lictory that is away longer than a lease, and is given back only when it is over",
  { timeout: 40_000 },
  async () => {
    const { url } = repository();
    let given = 0;
    let away = false;
    const held = {
      acceptsWork: true,
      leaseSeconds: 2,
      attempts: [{ attemptId: "att1", held: true }],
    };
    const { supervisor, calls } = await node(
      { LICTORY_MACHINE_SLOTS: "1" },
      () => (away ? [503, {}] : [200, held]),
      () => {
        if (given++) return null;
        const job = assignment(1, url);
        return {
          ...job,
          repository: { ...job.repository, setupCommand: "sleep 6" },
        };
      },
    );
    const over = supervisor.run();
    await until(() => supervisor.attempt("att1"), 5000);
    const { lease } = supervisor.attempt("att1")!;
    away = true;
    await until(() => !lease.held, 5000);
    await sleep(1500);
    assert.equal(lease.signal.aborted, false);
    assert.equal(count(calls, "release"), 0);
    away = false;
    await lease.back();
    assert.notEqual(supervisor.attempt("att1"), null);
    await until(() => count(calls, "release") === 1, 15_000);
    supervisor.drain();
    await over;
  },
);
