import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { NODE_API } from "@lictory/machine-protocol/protocol";
import {
  contains,
  finishing,
  lacks,
  until,
} from "@lictory/machine/test/check.test-helper";
import { branchOf, script } from "./lictory";
import { build, clear, image, openWorld, said, told } from "./world";

// The program a machine installs, in Node, with real containers, real engines and a code host that
// wants its credential. Only the agent is a script, and Lictory answers from memory.

const GATE = "/shift/tmp/gate";
/** Two parts, each signed by the attempt that wrote it, with a gate between them. */
const parts = [
  { write: "part-1.txt", text: "{attempt}\n", once: true },
  { commit: "Part 1" },
  { write: "draft.txt", text: "{attempt}\n", once: true },
  { hold: GATE },
  { write: "part-2.txt", text: "{attempt}\n" },
  { say: "Done." },
];

void describe("a machine", { skip: !image }, () => {
  finishing();
  before(build, { timeout: 120_000 });
  after(clear, { timeout: 60_000 });
  const drill = (what: string, run: () => Promise<void>) =>
    void test(what, { timeout: 180_000 }, run);

  drill(
    "publishes a session's work, and its agent sees no credential but the session's",
    async () => {
      const world = await openWorld();
      const machine = await world.machine("first");
      const session = world.lictory.start([
        {
          run: "id -u; grep -E '^(CapEff|NoNewPrivs|Seccomp):' /proc/self/status",
        },
        { run: "touch /opt/x /etc/x /root/x; ls /var/run/docker.sock" },
        { run: "curl -s http://169.254.169.254/latest/meta-data/; true" },
        { use: "lictory", tool: "get_session" },
        { model: true },
        { write: "inside.txt", text: "made in a container\n" },
        { commit: "From a container" },
        { write: "left.txt", text: "left\n" },
        { hold: GATE },
      ]);
      await world.saved(session, "left.txt");
      const [attempt] = session.attempts;
      const seen = world.inside(
        session,
        "cat /proc/[0-9]*/environ /proc/[0-9]*/cmdline 2>/dev/null | tr '\\0' '\\n'; grep -rasI '' /shift /tmp /home 2>/dev/null; git -C /shift/workspace config --list --show-origin; env",
      );
      for (const secret of [
        world.password,
        machine.credential(),
        attempt!.lease,
      ])
        lacks(seen.includes(secret) ? "a secret" : "", "a secret");
      world.pass(session, GATE);
      await world.completed(session);

      assert.equal(world.file(session, "inside.txt"), "made in a container");
      assert.equal(world.file(session, "left.txt"), "left");
      contains(
        world.git("log", "--format=%B", `main..${branchOf(session)}`),
        `Lictory-Session: ${session.id}`,
      );
      const talk = said(session);
      contains(talk, "10001");
      assert.match(talk, /CapEff:\s+0{16}/);
      assert.match(talk, /NoNewPrivs:\s+1/);
      assert.match(talk, /Seccomp:\s+2/);
      assert.ok(
        talk.match(/Read-only file system|Permission denied/g)!.length >= 3,
      );
      contains(talk, "No such file");
      contains(talk, `Session ${session.id}`);
      contains(talk, "Thought.");
      assert.deepEqual(world.lictory.tools, [
        { session: session.id, name: "get_session" },
      ]);
      const all = told(session);
      contains(all, "169.254.169.254");
      lacks(all, attempt!.token);
      lacks(all, attempt!.gatewayKey);
      await until(() => !world.containers().length, 30_000);
    },
  );

  drill(
    "that is killed at work loses nothing, and another goes on from the checkpoint",
    async () => {
      const world = await openWorld({ leaseSeconds: 6 });
      const first = await world.machine("first");
      const session = world.lictory.start(parts);
      await world.saved(session, "draft.txt");
      const [held] = first.leases();
      first.kill("SIGKILL");
      // Nobody is there to stop it: the container ends because its leash was let go.
      await until(() => !world.containers().length, 20_000);
      await world.machine("second");
      await until(() => session.attempts.length === 2, 30_000);
      await until(() => world.containers().length, 30_000);
      await eventuallyPass(world, session);
      await world.completed(session);

      const [lost, won] = session.attempts;
      assert.deepEqual([lost!.state, lost!.machine], ["lost", "first"]);
      assert.deepEqual([won!.state, won!.machine], ["completed", "second"]);
      assert.equal(world.file(session, "part-1.txt"), lost!.id);
      assert.equal(world.file(session, "draft.txt"), lost!.id);
      assert.equal(world.file(session, "part-2.txt"), won!.id);

      // With all it knew, the first can change nothing any more.
      for (const [step, body] of [
        ["git-credential", { purpose: "publish" }],
        ["start", { baseSha: "a".repeat(40) }],
        ["release", { reason: "x", lastSeq: 0 }],
      ] as const) {
        const answer = await fetch(
          `${world.lictory.url}${NODE_API}/attempts/${lost!.id}/${step}`,
          {
            method: "POST",
            headers: { authorization: `Bearer ${first.credential()}` },
            body: JSON.stringify({ leaseToken: held!.leaseToken, ...body }),
          },
        );
        assert.equal(answer.status, 409, step);
      }
      const head = world.git("rev-parse", branchOf(session));
      await first.start();
      await until(() => !first.leases().length, 30_000);
      assert.equal(world.git("rev-parse", branchOf(session)), head);
    },
  );

  drill(
    "that froze and wakes up without its lease publishes nothing",
    async () => {
      const world = await openWorld({ leaseSeconds: 6 });
      const frozen = await world.machine("first");
      const session = world.lictory.start(parts);
      await world.saved(session, "draft.txt");
      frozen.kill("SIGSTOP");
      // Its agent finishes meanwhile: the machine finds complete work the moment it wakes.
      world.pass(session, GATE);
      await world.machine("second");
      await until(() => session.attempts.length === 2, 30_000);
      await eventuallyPass(world, session);
      await world.completed(session);
      const head = world.git("rev-parse", branchOf(session));
      assert.equal(world.file(session, "part-2.txt"), session.attempts[1]!.id);

      frozen.kill("SIGCONT");
      await until(() => !frozen.leases().length, 60_000);
      assert.equal(world.git("rev-parse", branchOf(session)), head);
      assert.equal(session.attempts.length, 2);
      assert.equal(frozen.ended(), false);
      await until(() => !world.containers().length, 30_000);
    },
  );

  drill("that is told to stop saves the work and gives it back", async () => {
    const world = await openWorld({ leaseSeconds: 60 });
    const first = await world.machine("first");
    const session = world.lictory.start(parts);
    await world.saved(session, "draft.txt");
    first.kill("SIGTERM");
    await until(first.ended, 60_000);
    assert.equal(first.exitCode(), 0);
    assert.deepEqual(world.containers(), []);
    assert.equal(session.state, "queued");
    assert.equal(session.attempts[0]!.state, "released");
    await world.machine("second");
    await until(() => session.attempts.length === 2, 30_000);
    await eventuallyPass(world, session);
    await world.completed(session);
    const [one, two] = session.attempts;
    assert.equal(world.file(session, "part-1.txt"), one!.id);
    assert.equal(world.file(session, "part-2.txt"), two!.id);
  });

  drill(
    "that was killed saves what its session did since the last checkpoint",
    async () => {
      const world = await openWorld({ leaseSeconds: 30 });
      const machine = await world.machine("first", {
        LICTORY_MACHINE_CHECKPOINT_SECONDS: "600",
      });
      const session = world.lictory.start([
        { write: "early.txt", text: "{attempt}\n", once: true },
        { hold: "/shift/tmp/late" },
        // After the only checkpoint, and by the first attempt alone.
        { write: "late.txt", text: "{attempt}\n", once: true },
        { hold: GATE },
      ]);
      await world.saved(session, "early.txt");
      world.pass(session, "/shift/tmp/late");
      await until(() =>
        world.inside(session, "ls /shift/workspace").includes("late.txt"),
      );
      machine.kill("SIGKILL");
      await until(machine.ended);
      await machine.start();
      await world.saved(session, "late.txt");
      await until(() => session.attempts.length === 2, 30_000);
      await eventuallyPass(world, session, "/shift/tmp/late");
      await eventuallyPass(world, session);
      await world.completed(session);
      const [first] = session.attempts;
      assert.equal(first!.state, "released");
      assert.equal(world.file(session, "late.txt"), first!.id);
      await until(() => !world.containers().length, 30_000);
    },
  );

  drill(
    "goes on with its agent while Lictory is away for longer than a lease",
    async () => {
      const world = await openWorld({ leaseSeconds: 6 });
      await world.machine("first");
      const session = world.lictory.start([...parts, { model: true }]);
      await world.saved(session, "draft.txt");
      world.lictory.close();
      await sleep(9000);
      // The agent goes on and needs its model while there is no Lictory.
      world.pass(session, GATE);
      await sleep(1000);
      // Nobody could take the session meanwhile.
      session.attempts[0]!.until = Date.now() + 6000;
      await world.lictory.open();
      await world.completed(session);
      assert.equal(session.attempts.length, 1);
      assert.equal(world.file(session, "part-2.txt"), session.attempts[0]!.id);
      contains(said(session), "Thought.");
    },
  );

  drill(
    "gives its place back while a question waits, and the answer is taken up on another",
    async () => {
      const world = await openWorld({ leaseSeconds: 12, parkSeconds: 4 });
      const first = await world.machine("first");
      const session = world.lictory.start([
        { write: "asked.txt", text: "{attempt}\n", once: true },
        { request: "echo allowed > allowed.txt" },
        { say: "Done." },
      ]);
      await until(() => session.state === "waiting", 60_000);
      assert.equal(session.waits, "person");
      assert.equal(session.attempts[0]!.state, "parked");
      await until(() => !world.containers().length, 30_000);
      // The machine goes for good while the session waits. That is no concern of the session's.
      first.kill("SIGKILL");
      await until(first.ended);
      await world.machine("second");
      const asked = session.events.find((e) => e.type === "request")!;
      world.lictory.tell(
        session,
        `Yes, ${String(asked.data.title)} is allowed.\n\n${script([
          { write: "allowed.txt", text: "allowed" },
        ])}`,
      );
      await world.completed(session);
      assert.equal(world.file(session, "asked.txt"), session.attempts[0]!.id);
      assert.equal(world.file(session, "allowed.txt"), "allowed");
      assert.deepEqual(
        session.attempts.map((a) => a.machine),
        ["first", "second"],
      );
    },
  );

  drill(
    "keeps the work with Lictory while the code host is away, and publishes it later without an agent",
    async () => {
      const world = await openWorld();
      await world.machine("first");
      const session = world.lictory.start(parts);
      await world.saved(session, "draft.txt");
      world.host(false);
      world.pass(session, GATE);
      await until(() => session.waits === "host", 120_000);
      assert.ok(session.work);
      assert.equal(world.git("for-each-ref", "refs/heads/lictory"), "");
      const before = said(session);
      world.host(true);
      world.lictory.resume(session);
      await world.completed(session);
      assert.equal(session.attempts.length, 2);
      assert.equal(said(session), before);
      assert.equal(world.file(session, "part-1.txt"), session.attempts[0]!.id);
      assert.equal(world.file(session, "part-2.txt"), session.attempts[0]!.id);
    },
  );

  drill(
    "stops at a spent budget without losing work, and goes on when there is money",
    async () => {
      const world = await openWorld();
      await world.machine("first");
      world.lictory.budget = 1000;
      const session = world.lictory.start([
        { model: true },
        { write: "before.txt", text: "{attempt}\n", once: true },
        { model: true },
        { write: "after.txt", text: "{attempt}\n" },
      ]);
      await until(() => session.waits === "budget", 60_000);
      assert.equal(world.lictory.modelCalls, 1);
      world.lictory.budget = 10_000;
      world.lictory.resume(session);
      await world.completed(session);
      assert.equal(world.file(session, "before.txt"), session.attempts[0]!.id);
      assert.equal(world.file(session, "after.txt"), session.attempts[1]!.id);
    },
  );
});

/** Opens a gate in a sandbox that may still be starting. */
const eventuallyPass = (
  world: Awaited<ReturnType<typeof openWorld>>,
  session: Parameters<typeof said>[0],
  gate = GATE,
) =>
  until(() => {
    world.pass(session, gate);
    return true;
  }, 60_000);
