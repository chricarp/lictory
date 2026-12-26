import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { INSTALLER_PATH, bundlePath } from "@lictory/machine-protocol/releases";
import {
  execFile,
  execFileSync,
  spawn,
  type ChildProcess,
} from "node:child_process";
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { onTestFinished, until } from "@lictory/machine/test/check.test-helper";
import * as lictory from "./lictory";

// The engine image that is on this computer. Without one there are no drills.
export const image = process.env.LICTORY_E2E_IMAGE;
const service = process.env.LICTORY_E2E_MACHINE_IMAGE;
let PREFIX = "";
let tag = "";
const file = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const run = (program: string, args: string[]) =>
  execFileSync(program, args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 2 ** 28,
  }).trim();
const docker = (...args: string[]) => run("docker", args);
const lines = (text: string) => text.split("\n").filter(Boolean);

let program = "";
// Packs the program machines install, Lictory's own processes, and an engine
// image whose Claude Code is the scripted agent.
export async function build() {
  return buildWith("one-machine-e2e");
}
export async function buildWith(prefix: string) {
  PREFIX = `${prefix}-${process.pid}`;
  tag = `${PREFIX}:agent`;
  program = mkdtempSync(join(tmpdir(), "one-machine-program-"));
  run("bun", [file("../../apps/machine/scripts/build.ts"), program, image!]);

  if (process.env.LICTORY_E2E_SCRIPTED_IMAGE)
    docker("tag", process.env.LICTORY_E2E_SCRIPTED_IMAGE, tag);
  else
    execFileSync("docker", ["build", "--quiet", "--tag", tag, "-"], {
      input: `FROM ${image}
COPY --chmod=0444 <<'CREW' /opt/crew-agent.mjs
${readFileSync(file("crew-agent.mjs"), "utf8")}
CREW
COPY --chmod=0444 <<'AGENT' /opt/agent.mjs
${readFileSync(file("agent.mjs"), "utf8")}
AGENT
COPY --chmod=0755 <<'SCRIPT' /usr/local/bin/claude
#!/bin/sh
exec node /opt/agent.mjs "$@"
SCRIPT
`,
      stdio: ["pipe", "ignore", "pipe"],
    });
  await lictory.build(program);
}
// Removes what only these drills made.
export async function clear() {
  try {
    await clearDocker();
  } finally {
    rmSync(program, { recursive: true, force: true });
    await lictory.clear();
  }
}
async function clearDocker() {
  const mine = ["--quiet", "--filter", `name=^${PREFIX}-`];
  const containers = () =>
    lines(docker("ps", "--all", "--quiet", "--filter", `name=^/${PREFIX}-`));
  for (const id of containers()) {
    try {
      docker("rm", "--force", "--volumes", id);
    } catch (error) {
      if (
        !/removal .*already in progress|No such container/.test(String(error))
      )
        throw error;
      await until(() => !containers().includes(id), 15_000);
    }
  }
  for (const id of lines(docker("volume", "ls", ...mine)))
    docker("volume", "rm", id);
  for (const id of lines(docker("network", "ls", ...mine)))
    docker("network", "rm", id);
  docker("image", "rm", "--force", tag);
}

// One Lictory, a code host, a model provider and as many machines as a drill
// starts. All of it goes when the drill ends.
export async function openWorld({ leaseSeconds = 12, parkSeconds = 300 } = {}) {
  const prefix = `${PREFIX}-${crypto.randomUUID().slice(0, 8)}`;
  const server = await lictory.openLictory({ leaseSeconds, parkSeconds });

  const machine = async (name: string, more: Record<string, string> = {}) => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), "one-machine-")));
    onTestFinished(() =>
      rmSync(dir, { recursive: true, force: true, maxRetries: 5 }),
    );
    const env = {
      PATH: process.env.PATH!,
      HOME: dir,
      DOCKER_HOST: docker(
        "context",
        "inspect",
        "--format",
        "{{.Endpoints.docker.Host}}",
      ),
      LICTORY_MACHINE_DIR: dir,
      LICTORY_MACHINE_NAME: name,
      LICTORY_MACHINE_IMAGE: tag,
      LICTORY_MACHINE_PREFIX: prefix,
      LICTORY_MACHINE_SLOTS: "2",
      LICTORY_MACHINE_MEMORY_MB: "1500",
      LICTORY_MACHINE_CPUS: "2",
      LICTORY_MACHINE_MIN_DISK_MB: "500",
      LICTORY_MACHINE_CHECKPOINT_SECONDS: "1",
      ...more,
    };
    const installer = await fetch(server.url + INSTALLER_PATH);
    assert.ok(installer.ok);
    const script = await installer.text();
    assert.ok(script.includes(`URL='${server.url}'`));
    execFileSync("sh", ["-s", "--", "--help"], { input: script });
    const version = /^VERSION='(.+)'$/m.exec(script)![1]!;
    const bundle = await fetch(server.url + bundlePath(version));
    assert.ok(bundle.ok);
    const archive = Buffer.from(await bundle.arrayBuffer());
    const checksum = createHash("sha256").update(archive).digest("hex");
    assert.ok(script.includes(`SHA256='${checksum}'`));
    execFileSync("tar", ["-xzf", "-", "-C", dir], { input: archive });
    const cli = join(dir, "machine.mjs");
    assert.ok(
      run("node", [cli, "--help"]).includes(`lictory-machine ${version}`),
    );
    if (service) {
      // The API and fake git server only listen on loopback. On Linux the
      // machine can share that network. Attempts still have no network.
      const container = `${prefix}-machine-${name}`;
      const state = container + "-state";
      const settings = Object.entries(env)
        .filter(
          ([key]) =>
            key.startsWith("LICTORY_MACHINE_") && key !== "LICTORY_MACHINE_DIR",
        )
        .map(([key, value]) => `--env=${key}=${value}`);
      const args = [
        "--network=host",
        "--env=LICTORY_MACHINE_DIR=/machine",
        "--init",
        ...settings,
        "--mount=type=bind,src=" +
          env.DOCKER_HOST.replace(/^unix:\/\//, "") +
          ",dst=/var/run/docker.sock",
        "--mount=type=volume,src=" + state + ",dst=/machine",
      ];
      const invite = await server.invite();
      const join = spawn(
        "docker",
        [
          "run",
          "--rm",
          "-i",
          "--name",
          container + "-join",
          ...args,
          service,
          "connect",
          "--url",
          server.url,
          "--token-stdin",
        ],
        { stdio: ["pipe", "ignore", "pipe"] },
      );
      join.stdin.end(invite);
      let failure = "";
      join.stderr.on("data", (chunk) => (failure += String(chunk)));
      await until(() => join.exitCode !== null, 60_000);
      assert.equal(join.exitCode, 0, failure);
      docker("create", "--name", container, ...args, service, "start");
      const inspect = (field: string) =>
        docker("inspect", "--format={{.State." + field + "}}", container);
      const ended = () => inspect("Running") === "false";
      const exec = (...command: string[]) =>
        docker("exec", container, ...command);
      const start = async () => {
        docker("start", container);
        await until(() => {
          if (ended()) throw new Error(docker("logs", container));
          return exec("node", "/opt/lictory/machine.mjs", "status").includes(
            "Runs (process",
          );
        }, 60_000);
      };
      const kill = (signal: NodeJS.Signals) => {
        if (signal === "SIGSTOP") docker("pause", container);
        else if (signal === "SIGCONT") docker("unpause", container);
        else docker("kill", "--signal=" + signal, container);
      };
      onTestFinished(() => {
        if (process.env.LICTORY_E2E_LOG) console.log(docker("logs", container));
        if (inspect("Paused") === "true") kill("SIGCONT");
        docker("rm", "-fv", container);
      });
      await start();
      const credential = (
        JSON.parse(exec("cat", "/machine/machine.json")) as {
          credential: string;
        }
      ).credential;
      return {
        start,
        kill,
        ended,
        credential: () => credential,
        exitCode: () => Number(inspect("ExitCode")),
        doctor: () =>
          promisify(execFile)("docker", [
            "exec",
            container,
            "node",
            "/opt/lictory/machine.mjs",
            "doctor",
          ]),
        leases: () =>
          lines(exec("ls", "/machine/leases")).map(
            (file) =>
              JSON.parse(exec("cat", "/machine/leases/" + file)) as {
                attemptId: string;
                leaseToken: string;
              },
          ),
      };
    }
    await promisify(execFile)(
      "node",
      [cli, "connect", "--url", server.url, "--token", await server.invite()],
      { env },
    );
    const doctor = () => promisify(execFile)("node", [cli, "doctor"], { env });
    let child: ChildProcess;
    let log = "";
    const start = async () => {
      let said = "";
      const started = spawn("node", [cli, "start"], {
        env,
        stdio: ["ignore", "pipe", "pipe"],
      });
      child = started;
      for (const stream of [started.stdout, started.stderr])
        stream.on("data", (chunk) => {
          said += String(chunk);
          log += String(chunk);
        });
      await until(() => {
        if (started.exitCode !== null) throw new Error(said);
        return said.includes('"Ready"');
      }, 60_000);
    };
    const kill = (signal: NodeJS.Signals) => child.kill(signal);
    const ended = () => child.exitCode !== null || child.signalCode !== null;
    onTestFinished(async () => {
      kill("SIGCONT");
      kill("SIGKILL");
      await until(ended);
      if (process.env.LICTORY_E2E_LOG) console.log(`--- ${name}\n${log}`);
    });
    await start();
    const read = <T>(path: string) =>
      JSON.parse(readFileSync(join(dir, path), "utf8")) as T;
    return {
      doctor,
      start,
      kill,
      ended,
      exitCode: () => child.exitCode,
      leases: () =>
        readdirSync(join(dir, "leases")).map((name) =>
          read<{ attemptId: string; leaseToken: string }>(`leases/${name}`),
        ),
      credential: () => read<{ credential: string }>("machine.json").credential,
    };
  };

  // Of the attempt that has the session now.
  const sandbox = async (id: string) =>
    `${prefix}-${(await server.attempts(id)).at(-1)!.id}`;
  const inside = async (id: string, command: string) =>
    docker("exec", await sandbox(id), "sh", "-c", command);
  const git = (...args: string[]) => run("git", ["-C", server.gitDir, ...args]);
  const told = async (id: string) => JSON.stringify(await server.events(id));
  // Waits, and says what became of the session when it waits for nothing.
  const reach = (id: string, look: () => unknown, ms = 90_000) =>
    until(look, ms).catch(async (error: unknown) => {
      const { status, error: why, waitingFor } = await server.session(id);
      const at = JSON.stringify({
        now: new Date(),
        status,
        why,
        waitingFor,
        machines: await server.machines(),
      });
      throw new Error(`${at}\n${(await told(id)).slice(-4000)}`, {
        cause: error,
      });
    });
  return {
    ...server,
    machine,
    git,
    reach,
    // What the session's branch has on the code host.
    file: async (id: string, name: string) =>
      git("show", `${(await server.session(id)).branch}:${name}`),
    // Runs a command beside the agent, as its user.
    inside,
    // Lets the agent go on that waits for this file, also in a sandbox that is
    // still starting.
    pass: (id: string, gate: string) =>
      until(async () => {
        await inside(id, `touch ${gate}`);
        return true;
      }, 60_000),
    containers: () =>
      lines(
        docker(
          "ps",
          "--quiet",
          "--filter",
          `name=^/${prefix}-`,
          "--filter",
          "status=running",
          "--filter",
          "label=sh.lictory.machine.attempt",
        ),
      ),
    // A checkpoint that has this file, by what Lictory knows: only that one is
    // taken up again.
    saved: (id: string, name: string) =>
      reach(id, async () => {
        const { checkpointSha } = await server.session(id);
        return (
          checkpointSha &&
          lines(git("ls-tree", "--name-only", checkpointSha)).includes(name)
        );
      }),
    completed: (id: string) =>
      reach(
        id,
        async () => (await server.session(id)).status === "completed",
        90_000,
      ),
    // What the agent said, and everything the session's log has.
    said: async (id: string) =>
      (await server.events(id))
        .filter((e) => e.type === "message")
        .map((e) => String((e.data as { text?: string }).text))
        .join("\n"),
    told,
  };
}
