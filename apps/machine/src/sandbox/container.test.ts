import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { setTimeout as sleep } from "node:timers/promises";
import { assignedEnvironment } from "@lictory/machine-protocol/environment";
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import {
  contains,
  eventually,
  matches,
} from "@lictory/machine/test/check.test-helper";
import { readConfig } from "@lictory/machine/config";
import { inspect } from "@lictory/machine/machine";
import { Egress } from "@lictory/machine/egress";
import { busy } from "@lictory/machine/engine/leftovers";
import { servicesOf } from "@lictory/machine/setup";
import { containerHost } from "@lictory/machine/sandbox/container";
import { SandboxGone, type Sandbox } from "@lictory/machine/sandbox/sandbox";

/** The engine image, from `apps/machine/src/release.ts names it`. */
const image = process.env.LICTORY_E2E_IMAGE;
const node = (over: Record<string, string> = {}) =>
  containerHost({
    nodeId: `test-${randomBytes(4).toString("hex")}`,
    config: readConfig({
      LICTORY_URL: "http://127.0.0.1:1",
      LICTORY_MACHINE_IMAGE: image,
      LICTORY_MACHINE_PREFIX: "one-machine-test",
      LICTORY_MACHINE_MEMORY_MB: "600",
      LICTORY_MACHINE_CPUS: "1",
      ...over,
    }),
  });
const long = { timeout: 60_000 };
const id = () => randomBytes(8).toString("hex");
const host = node();
const other = node();
const filtered = node();
after(async () => {
  if (image) await Promise.all([host, other, filtered].map((h) => h.sweep()));
}, long);

void test(
  "image settings and the attempt reach the engine, and no other supervisor marker",
  { skip: !image, timeout: 60000 },
  async () => {
    const attemptId = id();
    const s = await host.open(attemptId);
    try {
      const pre = "/lictory/check.mjs";
      await s.run(["sh", "-c", "cat > " + pre], {
        stdin:
          'import {writeFileSync} from "node:fs";writeFileSync("/lictory/seen",JSON.stringify([process.env.COREPACK_ENABLE_DOWNLOAD_PROMPT,process.env.LICTORY_CONTAINER,process.env.LICTORY_ATTEMPT]));process.exit(0)',
      });
      await s.start(() => [], {}, pre);
      await s.ended;
      assert.deepEqual(
        JSON.parse((await s.run(["cat", "/lictory/seen"])).stdout),
        ["0", null, attemptId],
      );
    } finally {
      await s.destroy();
    }
  },
);

void test(
  "what an agent left running is told from the sandbox's own processes",
  { skip: !image, timeout: 60000 },
  async () => {
    const s = await host.open(id());
    try {
      const pre = "/lictory/lictory.mjs";
      await s.run(["sh", "-c", "cat > " + pre], {
        stdin: `import {spawn} from "node:child_process";
          spawn("sh",["-c","until [ -e /lictory/go ]; do sleep 0.1; done"],{detached:true,stdio:"ignore"});
          await new Promise(()=>setTimeout(()=>{},60000))`,
      });
      await s.start(() => [], {}, pre);
      const look = busy(s);
      await eventually(async () => assert.equal(await look(false), true));
      await s.run(["touch", "/lictory/go"]);
      await eventually(
        async () => assert.equal(await look(false), false),
        10_000,
      );
    } finally {
      await s.destroy();
    }
  },
);

void test(
  "services run under the same runtime and limits as their job",
  { skip: !image, timeout: 10 * 60_000 },
  async () => {
    // Docker knows this one beside its default, so what it says is what this machine asked for.
    const runtime = "io.containerd.runc.v2";
    const strict = node({ LICTORY_MACHINE_OCI_RUNTIME: runtime });
    const environment = assignedEnvironment.parse({
      services: [
        { kind: "postgres" },
        { kind: "mysql" },
        { kind: "redis" },
        // One a project names starts as root, as it is used to.
        {
          kind: "postgres",
          image: "postgres:17-alpine",
          port: 5544,
          environment: { PGPORT: "5544" },
        },
      ],
    });
    const attemptId = id();
    const needs = { image: null, services: servicesOf(environment) };
    const s = await strict.open(attemptId, null, {
      ...needs,
      say: () => undefined,
    });
    try {
      const names = execFileSync(
        "docker",
        [
          "ps",
          `--filter=label=sh.lictory.machine.attempt=${attemptId}`,
          "--format={{.Names}}",
        ],
        { encoding: "utf8" },
      );
      const of = (name: string, ...command: string[]) =>
        execFileSync("docker", [...command, name], { encoding: "utf8" });
      const all = names.trim().split("\n").toSorted();
      assert.equal(all.length, 5);
      for (const [i, name] of all.entries()) {
        const [{ HostConfig: held }] = JSON.parse(of(name, "inspect")) as [
          { HostConfig: Record<string, unknown> },
        ];
        assert.partialDeepStrictEqual(held, {
          Runtime: runtime,
          NanoCpus: 1e9,
          CapDrop: ["ALL"],
        });
        assert.deepEqual(held.SecurityOpt, ["no-new-privileges"]);
        if (i === 4) continue;
        assert.partialDeepStrictEqual(held, {
          ReadonlyRootfs: true,
          CapAdd: null,
        });
        const status = execFileSync(
          "docker",
          ["exec", name, "cat", "/proc/1/status"],
          {
            encoding: "utf8",
          },
        );
        assert.match(status, /^Uid:\s+[1-9]/m);
        assert.match(status, /^CapEff:\s+0+$/m);
      }
    } finally {
      await s.destroy();
    }
  },
);

void test(
  "two unfiltered jobs of one machine cannot reach each other",
  { skip: !image, timeout: 60_000 },
  async () => {
    const [a, b] = await Promise.all([host.open(id()), host.open(id())]);
    const serve = `require("http").createServer((_, r) => r.end("hello")).listen(3773, "0.0.0.0")`;
    const serving = a.run(["node", "-e", serve]).catch(() => undefined);
    const reach = (address: string) => [
      "curl",
      "-sS",
      "--max-time",
      "3",
      `http://${address}:3773`,
    ];
    const address = (await a.run(["hostname", "-i"])).stdout.trim();
    assert.equal(
      (await a.run(["sh", "-c", `sleep 1; ${reach(address).join(" ")}`]))
        .stdout,
      "hello",
    );
    const across = await b.run(reach(address));
    assert.partialDeepStrictEqual(across, { stdout: "" });
    assert.notEqual(across.code, 0);

    // Another node on the machine leaves them alone; their own ends both.
    assert.equal(await other.sweep(), 0);
    assert.equal((await b.run(["true"])).code, 0);
    assert.equal(await host.sweep(), 2);
    await serving;
    assert.equal((await b.ended).error, undefined);
  },
);

void test(
  "a new start keeps the files of a job it has to save, opens them without a network, and ends the rest",
  { skip: !image, timeout: 120_000 },
  async () => {
    const again = node();
    const [kept, rest] = [id(), id()];
    const s = await again.open(kept);
    await again.open(rest);
    try {
      await s.run(["sh", "-c", "echo late > late.txt"]);
      assert.equal(await again.sweep([kept]), 2);
      await assert.rejects(again.reopen(rest), SandboxGone);
      const back = await again.reopen(kept);
      assert.equal((await back.run(["cat", "late.txt"])).stdout, "late\n");
      assert.equal(
        (await back.run(["ls", "/sys/class/net"])).stdout.trim(),
        "lo",
      );
      await back.destroy(true);
      await (await again.reopen(kept)).destroy();
      await assert.rejects(again.reopen(kept), SandboxGone);
    } finally {
      await again.sweep();
    }
  },
);

void test(
  "an image from a host nobody named is not even asked for",
  { skip: !image, timeout: 60_000 },
  async () => {
    const lictory = "http://127.0.0.1:1";
    const egress = new Egress(
      { mode: "public", allow: [], project: ["ghcr.io"], lictory },
      () => undefined,
    );
    const name = "registry.invalid/team/tool:1";
    const said: string[] = [];
    const needs = {
      services: [],
      say: (message: string) => void said.push(message),
    };
    const own = { ...needs, image: { name, optional: false } };
    await assert.rejects(filtered.open(id(), egress, own), /allowed hosts/);
    const service = {
      label: "Tool",
      image: name,
      port: 9,
      environment: {},
      user: null,
    };
    const beside = { ...needs, image: null, services: [service] };
    await assert.rejects(filtered.open(id(), egress, beside), /allowed hosts/);
    // The repository only suggests its own.
    const usual = await filtered.open(id(), egress, {
      ...own,
      image: { name, optional: true },
    });
    await usual.destroy();
    matches(said, [/allowed hosts/]);
  },
);

void describe("a filtered job", { skip: !image }, () => {
  const refused: string[] = [];
  let sandbox: Sandbox;
  let lictory: Server;
  let address = "";
  before(async () => {
    if (!image) return;
    lictory = createServer((_, res) => res.end("Lictory")).listen(
      0,
      "127.0.0.1",
    );
    await once(lictory, "listening");
    address = `http://127.0.0.1:${(lictory.address() as AddressInfo).port}`;
    const egress = new Egress(
      {
        mode: "allowlist",
        allow: ["registries", "github.com"],
        project: null,
        lictory: address,
      },
      (target) => refused.push(target),
    );
    // A machine of its own: the tests beside this one sweep theirs.
    sandbox = await filtered.open(id(), egress);
  }, long);
  after(async () => {
    lictory?.close();
    await sandbox?.destroy();
  }, long);
  const sh = (command: string) =>
    sandbox.run(["sh", "-c", command], {
      cwd: sandbox.paths.tmp,
      timeoutMs: 90_000,
    });

  void test("has loopback only, no names, and Lictory", async () => {
    assert.equal((await sh("ls /sys/class/net")).stdout.trim(), "lo");
    assert.notEqual((await sh("getent hosts registry.npmjs.org")).code, 0);
    assert.notEqual(
      (await sh("curl -sS --noproxy '*' --max-time 5 https://1.1.1.1")).code,
      0,
    );
    assert.equal(
      (await sh(`curl -sS ${sandbox.serverUrl(address)}`)).stdout,
      "Lictory",
    );
    const other = await sh("curl -sS https://example.com");
    assert.notEqual(other.code, 0);
    contains(
      (await sh("curl -s http://169.254.169.254/latest/meta-data/")).stdout,
      "169.254.169.254",
    );
    assert.deepEqual(refused, ["example.com:443", "169.254.169.254:80"]);
  });

  for (const [name, command] of [
    [
      "npm",
      "mkdir npm && cd npm && npm init -y >/dev/null && npm install --no-audit --no-fund is-number && test -d node_modules/is-number",
    ],
    [
      "pnpm",
      "mkdir pnpm && cd pnpm && pnpm init >/dev/null && pnpm add is-odd && test -d node_modules/is-odd",
    ],
    [
      "pip",
      "python3 -m venv venv && venv/bin/pip install --quiet idna && venv/bin/python -c 'import idna'",
    ],
    [
      "yarn 4",
      `mkdir yarn && cd yarn && echo '{"name":"a","packageManager":"yarn@4.9.2"}' > package.json && touch yarn.lock && yarn add is-even && grep -q is-even yarn.lock`,
    ],
    [
      "uv",
      "uv venv uv && uv pip install --python uv/bin/python idna && uv/bin/python -c 'import idna'",
    ],
    ["git", "git ls-remote https://github.com/octocat/Hello-World.git HEAD"],
    [
      "node",
      `node -e 'fetch("https://registry.npmjs.org/is-number").then((r) => process.exit(r.ok ? 0 : 1))'`,
    ],
  ] as const)
    void test(`${name} finds the way out`, { timeout: 120_000 }, async () =>
      assert.partialDeepStrictEqual(await sh(command), { code: 0 }),
    );
});

void test(
  "a command that takes too long is ended inside, and memory has a limit",
  { skip: !image, timeout: 60_000 },
  async () => {
    const sandbox = await host.open(id());
    const slow = await sandbox.run(["sh", "-c", "sleep 60 & echo $!; wait"], {
      timeoutMs: 1000,
    });
    assert.equal(slow.code, 124);
    assert.equal(await sandbox.starved(), false);
    const hungry = await sandbox.run(
      ["node", "-e", "for (const a = []; ; ) a.push(Buffer.alloc(5e7, 1))"],
      {
        timeoutMs: 30_000,
      },
    );
    assert.notEqual(hungry.code, 0);
    // Its agent only saw that something ended.
    assert.equal(await sandbox.starved(), true);
    await sandbox.destroy();
  },
);

void test(
  "an agent that somebody built into an image is found, and Lictory's own image has none",
  { skip: !image, timeout: 60_000 },
  async () => {
    assert.deepEqual((await inspect(host, ["node"])).harnesses, []);
    const own = `one-machine-test-${id()}`;
    const install = `printf '#!/bin/sh\\necho 1.2.3\\n' > /usr/local/bin/pi && chmod +x /usr/local/bin/pi`;
    execFileSync("docker", ["build", "--quiet", `--tag=${own}`, "-"], {
      input: `FROM ${image}\nUSER root\nRUN ${install}\nUSER lictory\n`,
    });
    const its = node({ LICTORY_MACHINE_IMAGE: own });
    try {
      assert.deepEqual((await inspect(its, ["node"])).harnesses, [
        { id: "pi", version: "1.2.3" },
      ]);
    } finally {
      await its.sweep();
      execFileSync("docker", ["image", "rm", "--force", own]);
    }
  },
);

void test(
  "a container that is held still goes on where it was",
  { skip: !image, timeout: 60_000 },
  async () => {
    const sandbox = await host.open(id());
    let over = false;
    const work = sandbox
      .run(["sh", "-c", "for i in 1 2 3 4 5 6; do sleep 0.2; done; echo done"])
      .finally(() => (over = true));
    await sleep(300);
    await sandbox.freeze(true);
    await sleep(2500);
    assert.equal(over, false);
    await sandbox.freeze(false);
    assert.equal((await work).stdout, "done\n");
    await sandbox.destroy();
  },
);

void test(
  "a killed container's files can still be checkpointed without starting the agent",
  { skip: !image, timeout: 60_000 },
  async () => {
    const attemptId = id();
    const sandbox = await host.open(attemptId);
    try {
      assert.equal(
        (await sandbox.run(["sh", "-c", "echo kept > work"])).code,
        0,
      );
      execFileSync("docker", ["kill", `one-machine-test-${attemptId}`]);
      await sandbox.ended;
      await sandbox.recover?.();
      assert.equal((await sandbox.run(["cat", "work"])).stdout, "kept\n");
      assert.equal(
        (await sandbox.run(["ls", "/sys/class/net"])).stdout.trim(),
        "lo",
      );
    } finally {
      await sandbox.destroy();
    }
  },
);
