import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { eq } from "drizzle-orm";
import * as s from "@lictory/core/db/schema";
import { events, sent } from "@lictory/core/gateway/provider.test-helper";
import { SECRET } from "@lictory/core/gateway/gateway.test-helper";
import { NODE_API } from "@lictory/machine-protocol/protocol";
import {
  contains,
  isolated,
  until,
} from "@lictory/machine/test/check.test-helper";
import { FAKE_GITHUB_TOKEN } from "../../scripts/e2e-fakes/code-hosts";
import { build, clear, image, openWorld } from "./world";

// A task from its start to its pull request, and everything that goes wrong on
// the way: Lictory's own processes and the program a machine installs, in
// Node, with one Postgres, real containers and real engines. The agent, the
// code host and the model provider are stand-ins.
//
// LICTORY_E2E_IMAGE=<engine image> node --import tsx --test tests/machine/drills.test.ts

const GATE = "/lictory/tmp/gate";
// Two parts, each signed by the attempt that wrote it, with a gate between.
const parts = [
  { write: "part-1.txt", text: "{attempt}\n", once: true },
  { commit: "Part 1" },
  { write: "draft.txt", text: "{attempt}\n", once: true },
  { hold: GATE },
  { write: "part-2.txt", text: "{attempt}\n" },
  { say: "Done." },
];

const suite = { skip: !image, concurrency: 3 };
void describe("a session on a machine", suite, () => {
  before(build, { timeout: 180_000 });
  after(clear, { timeout: 60_000 });
  const drill = (what: string, run: () => Promise<void>) =>
    void test(what, { timeout: 180_000 }, () => isolated(run));

  drill(
    "goes from a task to a pull request, and its agent sees no credential but its own",
    async () => {
      const world = await openWorld();
      const machine = await world.machine("first");
      await machine.doctor();
      const code = `remember-${crypto.randomUUID()}`;
      const id = await world.task([
        { remember: code },
        {
          run: "id -u; grep -E '^(CapEff|NoNewPrivs|Seccomp):' /proc/self/status",
        },
        { run: "touch /opt/x /etc/x /root/x; ls /var/run/docker.sock" },
        { run: "curl -s http://169.254.169.254/latest/meta-data/; true" },
        { use: "lictory", tool: "listOrganizations" },
        { model: true },
        { write: "inside.txt", text: "made in a container\n" },
        { commit: "From a container" },
        { write: "left.txt", text: "left\n" },
        { hold: GATE },
      ]);
      await world.saved(id, "left.txt");
      const [lease] = machine.leases();
      assert.equal(
        await world.inside(
          id,
          "test ! -e /var/run/docker.sock && test ! -e /machine/machine.json && ! grep -q ' /machine ' /proc/mounts && ls /sys/class/net",
        ),
        "lo",
      );
      assert.match(
        await world.inside(
          id,
          "curl -sS -o /dev/null -w '%{http_code}' http://10.0.0.1/",
        ),
        /^403$/,
      );
      const seen = await world.inside(
        id,
        "cat /proc/[0-9]*/environ /proc/[0-9]*/cmdline 2>/dev/null | tr '\\0' '\\n'; grep -rasI '' /lictory /tmp /home 2>/dev/null; git -C /lictory/workspace config --list --show-origin; env",
      );
      // The agent's own environment was among it.
      assert.ok(seen.includes("ANTHROPIC_AUTH_TOKEN=lictorymodel_"));
      for (const [what, secret] of Object.entries({
        "the provider's key": SECRET,
        "the code host's credential": FAKE_GITHUB_TOKEN,
        "the machine's credential": machine.credential(),
        "the lease": lease!.leaseToken,
      }))
        assert.ok(!seen.includes(secret), `The sandbox has ${what}.`);
      const own = /ANTHROPIC_AUTH_TOKEN=(\S+)/.exec(seen)![1]!;
      await world.pass(id, GATE);
      await world.completed(id);

      const { branch, headSha } = await world.session(id);
      assert.equal(await world.file(id, "inside.txt"), "made in a container");
      assert.equal(await world.file(id, "left.txt"), "left");
      contains(
        world.git("log", "--format=%B", `main..${branch}`),
        "Lictory-Session: ",
      );
      await until(async () => (await world.pulls()).length, 30_000);
      const [pull, ...others] = await world.pulls();
      assert.deepEqual([pull!.head, pull!.sha], [branch, headSha]);
      assert.deepEqual(others, []);
      await until(async () => (await world.session(id)).pullRequestId, 30_000);

      const talk = await world.said(id);
      contains(talk, "10001");
      assert.match(talk, /CapEff:\s+0{16}/);
      assert.match(talk, /NoNewPrivs:\s+1/);
      assert.match(talk, /Seccomp:\s+2/);
      assert.ok(
        talk.match(/Read-only file system|Permission denied/g)!.length >= 3,
      );
      contains(talk, "No such file");
      // Lictory's own tool, with the session's token.
      assert.match(talk, /listOrganizations: .*Acme/);
      // The provider's answer, through the gateway, which put the key in.
      contains(talk, "Hello");
      const [call] = world.provider.seen;
      assert.equal(world.provider.seen.length, 1);
      assert.ok(JSON.stringify(call!.headers).includes(SECRET));
      assert.ok(!JSON.stringify(call!.headers).includes(own));
      const used = await world.db
        .select()
        .from(s.usageRecord)
        .where(eq(s.usageRecord.sessionId, id));
      assert.deepEqual(
        used.map((u) => [u.inputTokens, u.outputTokens]),
        [[1200, 40]],
      );
      const all = await world.told(id);
      contains(all, "169.254.169.254");
      assert.ok(!all.includes(own));
      assert.ok(!all.includes(SECRET));
      await until(() => !world.containers().length, 30_000);
      // The key ends with its attempt.
      const late = await fetch(`${world.url}/api/machine/model/v1/messages`, {
        method: "POST",
        headers: { authorization: `Bearer ${own}` },
        body: JSON.stringify({ model: "big", max_tokens: 1, messages: [] }),
      });
      assert.equal(late.status, 401);

      // A new session on this branch resumes the agent's own conversation.
      const next = await world.continue(id, [
        { recall: true },
        { write: "next.txt", text: "follow-up\n" },
        { hold: GATE },
      ]);
      await world.saved(next, "next.txt");
      // A fallback to a new thread can also carry a summary of the last
      // task. Check the original engine conversation was unpacked too.
      assert.ok(await world.inside(next, "cat /lictory/engine/kept.json"));
      await world.pass(next, GATE);
      await world.completed(next);
      const errors = (await world.events(next)).filter(
        (e) => e.type === "error",
      );
      assert.deepEqual(
        errors.map((e) => e.data),
        [],
      );
      contains(await world.said(next), `I remember ${code}.`);
      assert.equal((await world.session(next)).branch, branch);
      assert.equal(await world.file(next, "next.txt"), "follow-up");
    },
  );

  drill(
    "gives an item to an agent with a person's model, words and files",
    async () => {
      const world = await openWorld();
      await world.machine("first");
      const picture = Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
        "base64",
      );
      const secret = `limit-${crypto.randomUUID()}`;
      const id = await world.give(
        "Round refunds to cents",
        [
          { tell: true },
          { model: true },
          { run: "cat /lictory/files/*/limits.txt" },
          { hold: GATE },
        ],
        { "limits.txt": Buffer.from(secret), "screen.png": picture },
        "small",
      );
      await world.reach(id, async () =>
        (await world.said(id)).includes(secret),
      );
      const talk = await world.said(id);
      // Its model was started with the choice, and so was the gateway's call.
      contains(talk, "Model small.");
      assert.equal(world.provider.seen[0]!.body.model, "small");
      contains(talk, "PAY-1: Round refunds to cents");
      contains(talk, `Pictures: image/png of ${picture.length} bytes`);
      assert.match(talk, /\/lictory\/files\/[\w-]+\/screen\.png/);
      assert.ok(!talk.includes("](/api/factory/sessions/"));

      // A message while it works brings its own files.
      await world.tell(
        id,
        [{ run: "cat /lictory/files/*/more.txt" }, { say: "Read it." }],
        { "more.txt": Buffer.from("later-words") },
      );
      await world.pass(id, GATE);
      await world.reach(id, async () =>
        (await world.said(id)).includes("later-words"),
      );
      await world.completed(id);
      assert.equal((await world.session(id)).chosenModel?.model, "small");

      // The work goes on with the same model.
      const next = await world.continue(id, [{ tell: true }]);
      await world.completed(next);
      contains(await world.said(next), "Model small.");
    },
  );

  drill(
    "loses nothing when its machine is killed, and another goes on from the checkpoint",
    async () => {
      const world = await openWorld({ leaseSeconds: 6 });
      const first = await world.machine("first");
      const id = await world.task(parts);
      await world.saved(id, "draft.txt");
      const [held] = first.leases();
      first.kill("SIGKILL");
      // Nobody is there to stop it: the container ends because its leash was
      // let go.
      await until(() => !world.containers().length, 20_000);
      await world.machine("second");
      await world.reach(
        id,
        async () => (await world.attempts(id)).length === 2,
      );
      await world.pass(id, GATE);
      await world.completed(id);

      const [lost, won] = await world.attempts(id);
      assert.deepEqual([lost!.state, lost!.machine], ["lost", "first"]);
      assert.deepEqual([won!.state, won!.machine], ["completed", "second"]);
      assert.equal(await world.file(id, "part-1.txt"), lost!.id);
      assert.equal(await world.file(id, "draft.txt"), lost!.id);
      assert.equal(await world.file(id, "part-2.txt"), won!.id);

      // With all it knew, the first can change nothing any more.
      for (const [step, body] of [
        ["git-credential", { purpose: "publish" }],
        ["start", { baseSha: "a".repeat(40) }],
        ["release", { reason: "x", lastSeq: 0 }],
      ] as const) {
        const answer = await fetch(
          `${world.url}${NODE_API}/attempts/${lost!.id}/${step}`,
          {
            method: "POST",
            headers: {
              authorization: `Bearer ${first.credential()}`,
              "content-type": "application/json",
            },
            body: JSON.stringify({ leaseToken: held!.leaseToken, ...body }),
          },
        );
        assert.equal(answer.status, 409, step);
      }
      const { branch } = await world.session(id);
      const head = world.git("rev-parse", branch!);
      await first.start();
      await until(() => !first.leases().length, 30_000);
      assert.equal(world.git("rev-parse", branch!), head);
      await until(async () => (await world.pulls()).length === 1, 30_000);
    },
  );

  drill(
    "is published once when its machine froze and wakes up without the lease",
    async () => {
      const world = await openWorld({ leaseSeconds: 6 });
      const frozen = await world.machine("first");
      const id = await world.task(parts);
      await world.saved(id, "draft.txt");
      frozen.kill("SIGSTOP");
      // Its agent finishes meanwhile: the machine finds complete work the
      // moment it wakes.
      await world.pass(id, GATE);
      await world.machine("second");
      await world.reach(
        id,
        async () => (await world.attempts(id)).length === 2,
      );
      await world.pass(id, GATE);
      await world.completed(id);
      const { branch } = await world.session(id);
      const head = world.git("rev-parse", branch!);
      const [, won] = await world.attempts(id);
      assert.equal(await world.file(id, "part-2.txt"), won!.id);

      frozen.kill("SIGCONT");
      await until(() => !frozen.leases().length, 60_000);
      assert.equal(world.git("rev-parse", branch!), head);
      assert.deepEqual(
        (await world.attempts(id)).map((a) => a.state),
        ["lost", "completed"],
      );
      assert.equal(frozen.ended(), false);
      await until(async () => (await world.pulls()).length === 1, 30_000);
      await until(() => !world.containers().length, 30_000);
    },
  );

  drill(
    "is saved and given back when its machine is told to stop",
    async () => {
      const world = await openWorld({ leaseSeconds: 60 });
      const first = await world.machine("first");
      const id = await world.task(parts);
      await world.saved(id, "draft.txt");
      first.kill("SIGTERM");
      await until(first.ended, 60_000);
      assert.equal(first.exitCode(), 0);
      assert.deepEqual(world.containers(), []);
      assert.equal((await world.session(id)).status, "queued");
      await world.machine("second");
      await world.reach(
        id,
        async () => (await world.attempts(id)).length === 2,
      );
      await world.pass(id, GATE);
      await world.completed(id);
      const [one, two] = await world.attempts(id);
      assert.deepEqual([one!.state, one!.cause], ["released", "node"]);
      assert.equal(await world.file(id, "part-1.txt"), one!.id);
      assert.equal(await world.file(id, "part-2.txt"), two!.id);
    },
  );

  drill(
    "gets back what it did since the last checkpoint when its machine starts again",
    async () => {
      const world = await openWorld({ leaseSeconds: 30 });
      const machine = await world.machine("first", {
        LICTORY_MACHINE_CHECKPOINT_SECONDS: "600",
      });
      const late = "/lictory/tmp/late";
      const id = await world.task([
        { write: "early.txt", text: "{attempt}\n", once: true },
        { hold: late },
        // After the only checkpoint, and by the first attempt alone.
        { write: "late.txt", text: "{attempt}\n", once: true },
        { hold: GATE },
      ]);
      await world.saved(id, "early.txt");
      await world.pass(id, late);
      await until(async () =>
        (await world.inside(id, "ls /lictory/workspace")).includes("late.txt"),
      );
      machine.kill("SIGKILL");
      await until(machine.ended);
      await machine.start();
      await world.saved(id, "late.txt");
      await world.reach(
        id,
        async () => (await world.attempts(id)).length === 2,
      );
      await world.pass(id, late);
      await world.pass(id, GATE);
      await world.completed(id);
      const [first] = await world.attempts(id);
      assert.equal(first!.state, "released");
      assert.equal(await world.file(id, "late.txt"), first!.id);
      await until(() => !world.containers().length, 30_000);
    },
  );

  drill(
    "drains a streaming call during an API deploy and reconnects the live workspace",
    async () => {
      const world = await openWorld({ leaseSeconds: 60 });
      await world.machine("laptop");
      const release = Promise.withResolvers<void>();
      world.provider.answer = async (_, response) => {
        const frames = events["anthropic-messages"]("The first half ");
        response.writeHead(200, { "content-type": "text/event-stream" });
        response.write(sent(frames.slice(0, 3)));
        await release.promise;
        response.end(
          sent([
            {
              type: "content_block_delta",
              index: 0,
              delta: { type: "text_delta", text: "and the rest." },
            },
            ...frames.slice(3),
          ]),
        );
      };
      const id = await world.task([
        { model: true, stream: true },
        { hold: GATE },
        { write: "finished.txt", text: "{attempt}" },
      ]);
      await world.reach(id, () => world.provider.seen.length === 1);
      const open = await world.workspace(id);
      const before = await open();
      await world.deploy(() => {
        release.resolve();
        assert.equal(before.readyState, before.OPEN);
      });
      assert.equal(before.readyState, before.CLOSED);
      await until(async () => {
        const after = await open();
        after.terminate();
        return true;
      }, 30_000);
      await world.pass(id, GATE);
      await world.completed(id);
      contains(await world.said(id), "The first half and the rest.");
      assert.equal(world.provider.seen.length, 1);
      const usage = await world.db
        .select()
        .from(s.usageRecord)
        .where(eq(s.usageRecord.sessionId, id));
      assert.deepEqual(
        usage.map((row) => [row.inputTokens, row.outputTokens, row.estimated]),
        [[1200, 40, false]],
      );
      const attempts = await world.attempts(id);
      assert.equal(attempts.length, 1);
      assert.equal(await world.file(id, "finished.txt"), attempts[0]!.id);
      assert.deepEqual(
        (await world.events(id)).filter((e) => e.type === "error"),
        [],
      );
    },
  );

  drill("goes on where it was when Lictory starts again", async () => {
    const world = await openWorld({ leaseSeconds: 6 });
    await world.machine("first");
    const id = await world.task([...parts, { model: true }]);
    await world.saved(id, "draft.txt");
    // Longer than a lease: nobody is blamed for the time nobody could hear.
    await world.kill();
    await until(
      async () => (await world.attempts(id))[0]!.expires.getTime() < Date.now(),
      20_000,
    );
    await world.start();
    await world.pass(id, GATE);
    await world.completed(id);
    const [only, ...others] = await world.attempts(id);
    assert.deepEqual([only!.state, others.length], ["completed", 0]);
    assert.equal(await world.file(id, "part-2.txt"), only!.id);
    contains(await world.said(id), "Hello");
  });

  drill(
    "gives its place back while a question waits, and goes on elsewhere with the answer",
    async () => {
      const world = await openWorld({ parkSeconds: 4 });
      const first = await world.machine("first");
      const id = await world.task([
        { write: "asked.txt", text: "{attempt}\n", once: true },
        { request: "echo allowed > allowed.txt" },
        { say: "Done." },
      ]);
      await world.reach(
        id,
        async () => (await world.attempts(id))[0]?.state === "released",
      );
      assert.equal((await world.session(id)).status, "waiting");
      await until(() => !world.containers().length, 30_000);
      // The machine goes for good while the session waits. That is no concern
      // of the session's.
      first.kill("SIGKILL");
      await until(first.ended);
      await world.machine("second");
      await world.answer(id, "approve");
      await world.completed(id);
      const attempts = await world.attempts(id);
      assert.deepEqual(
        attempts.map((a) => a.machine),
        ["first", "second"],
      );
      assert.equal(await world.file(id, "asked.txt"), attempts[0]!.id);
      assert.equal(await world.file(id, "allowed.txt"), "allowed");
    },
  );

  drill(
    "is kept while the code host is away, and published later without an agent",
    async () => {
      const world = await openWorld();
      await world.machine("first");
      const id = await world.task(parts);
      await world.saved(id, "draft.txt");
      world.host(false);
      await world.pass(id, GATE);
      await world.reach(
        id,
        async () => {
          const { waitingFor, nextReason } = await world.session(id);
          return waitingFor?.on === "host" && nextReason === "publish";
        },
        90_000,
      );
      const { branch } = await world.session(id);
      assert.equal(world.git("for-each-ref", `refs/heads/${branch}`), "");
      const before = await world.said(id);
      world.host(true);
      await world.completed(id);
      const attempts = await world.attempts(id);
      assert.equal(await world.said(id), before);
      assert.equal(await world.file(id, "part-1.txt"), attempts[0]!.id);
      assert.equal(await world.file(id, "part-2.txt"), attempts[0]!.id);
      await until(async () => (await world.pulls()).length === 1, 30_000);
    },
  );

  drill(
    "stops at a spent budget without losing work, and goes on when there is more",
    async () => {
      const world = await openWorld();
      await world.machine("first");
      await world.budget(1240);
      const id = await world.task([
        { model: true, unless: "before.txt" },
        { write: "before.txt", text: "{attempt}\n", once: true },
        { model: true },
        { write: "after.txt", text: "{attempt}\n" },
      ]);
      await world.reach(
        id,
        async () => (await world.session(id)).waitingFor?.on === "budget",
      );
      // The call that spent it was the last.
      assert.equal(world.provider.seen.length, 1);
      const usage = await world.db
        .select()
        .from(s.usageRecord)
        .where(eq(s.usageRecord.sessionId, id));
      assert.deepEqual(
        usage.map((u) => u.inputTokens + u.outputTokens),
        [1240],
      );
      assert.equal((await world.session(id)).status, "queued");
      await world.budget(1_000_000);
      await world.completed(id);
      const attempts = await world.attempts(id);
      assert.equal(attempts.length, 2);
      assert.equal(world.provider.seen.length, 2);
      assert.equal(await world.file(id, "before.txt"), attempts[0]!.id);
      assert.equal(await world.file(id, "after.txt"), attempts[1]!.id);
    },
  );

  drill("keeps the state volume and simultaneous sessions apart", async () => {
    const world = await openWorld();
    await world.machine("one");
    const start = () =>
      world.task([{ write: "private.txt", text: "{attempt}" }, { hold: GATE }]);
    const [left, right] = await Promise.all([start(), start()]);
    for (const id of [left, right]) await world.saved(id, "private.txt");
    for (const id of [left, right]) {
      const [own] = await world.attempts(id);
      const files = await world.inside(
        id,
        "find / -name private.txt -exec cat {} + 2>/dev/null || true",
      );
      assert.equal(files, own!.id);
      await world.pass(id, GATE);
      await world.completed(id);
    }
  });

  drill("runs on one machine only, however many ask for it", async () => {
    const world = await openWorld();
    await Promise.all([world.machine("first"), world.machine("second")]);
    const steps = [
      { write: "mine.txt", text: "{attempt}\n" },
      { say: "Done." },
    ];
    const ids = await Promise.all(
      Array.from({ length: 6 }, () => world.task(steps)),
    );
    for (const id of ids) await world.completed(id);
    const machines = new Set<string>();
    for (const id of ids) {
      const [only, ...others] = await world.attempts(id);
      assert.deepEqual(others, []);
      machines.add(only!.machine);
      assert.equal(await world.file(id, "mine.txt"), only!.id);
    }
    assert.deepEqual([...machines].sort(), ["first", "second"]);
    await until(async () => (await world.pulls()).length === 6, 30_000);
  });
});
