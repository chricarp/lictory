import {
  execFile,
  execFileSync,
  spawn,
  type ChildProcess,
} from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { onTestFinished, until } from "@lictory/machine/test/check.test-helper";
import { repository, serve } from "@lictory/machine/test/host.test-helper";
import { branchOf, StubLictory, type Session } from "./lictory";

/** The engine image that is on this computer. Without one there are no drills. */
export const image = process.env.LICTORY_E2E_IMAGE;
const PREFIX = "one-machine-e2e";
const tag = `${PREFIX}:${process.pid}`;
const here = fileURLToPath(new URL(".", import.meta.url));
const docker = (...args: string[]) =>
  execFileSync("docker", args, {
    encoding: "utf8",
    stdio: ["pipe", "pipe", "pipe"],
    maxBuffer: 2 ** 28,
  }).trim();
const lines = (text: string) => text.split("\n").filter(Boolean);

let program = "";
/** Packs the program machines install, and an engine image whose Copilot is the scripted agent. */
export function build(): void {
  program = mkdtempSync(join(tmpdir(), "one-machine-program-"));
  execFileSync(
    process.execPath,
    [join(here, "../scripts/build.ts"), program, image!],
    { stdio: ["ignore", "ignore", "inherit"] },
  );
  execFileSync("tar", ["-xzf", join(program, "machine.tar.gz"), "-C", program]);
  const agent = readFileSync(join(here, "agent.mjs"), "utf8");
  execFileSync("docker", ["build", "--quiet", "--tag", tag, "-"], {
    input: `FROM ${image}
COPY --chmod=0444 <<'AGENT' /opt/agent.mjs
${agent}
AGENT
COPY --chmod=0755 <<'SCRIPT' /usr/local/bin/copilot
#!/bin/sh
exec node /opt/agent.mjs "$@" --http-tools
SCRIPT
`,
    stdio: ["pipe", "ignore", "pipe"],
  });
}
/** Removes what only these drills made. */
export function clear(): void {
  const mine = ["--quiet", "--filter", `name=^${PREFIX}-`];
  for (const id of lines(docker("ps", "--all", ...mine)))
    docker("rm", "--force", "--volumes", id);
  for (const id of lines(docker("volume", "ls", ...mine)))
    docker("volume", "rm", id);
  for (const id of lines(docker("network", "ls", ...mine)))
    docker("network", "rm", id);
  docker("image", "rm", "--force", tag);
  rmSync(program, { recursive: true, force: true });
}

/** One Lictory, a code host and as many machines as a drill starts. All of it goes when the drill ends. */
export async function openWorld({ leaseSeconds = 12, parkSeconds = 300 } = {}) {
  const repo = repository();
  repo.commit("main", ".gitignore", "ignored/\n");
  execFileSync("git", ["-C", repo.bare, "config", "http.receivepack", "true"]);
  const password = "host-password-0123456789";
  const credential = { username: "x-access-token", password };
  let away = false;
  const host = await serve(
    repo.dir,
    credential,
    () => false,
    (_, res) => {
      if (away) res.writeHead(503).end();
      return away;
    },
  );
  const lictory = new StubLictory({
    leaseSeconds,
    parkSeconds,
    repository: { url: host.url, credential },
  });
  await lictory.open();
  onTestFinished(() => lictory.close());

  const machine = async (name: string, more: Record<string, string> = {}) => {
    const dir = join(repo.dir, name);
    mkdirSync(dir);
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
      LICTORY_MACHINE_PREFIX: PREFIX,
      LICTORY_MACHINE_SLOTS: "2",
      LICTORY_MACHINE_MEMORY_MB: "1500",
      LICTORY_MACHINE_CPUS: "2",
      LICTORY_MACHINE_MIN_DISK_MB: "500",
      LICTORY_MACHINE_CHECKPOINT_SECONDS: "1",
      ...more,
    };
    const cli = join(program, "machine.mjs");
    await promisify(execFile)(
      "node",
      [cli, "connect", "--url", lictory.url, "--token", lictory.invite()],
      { env },
    );
    let child: ChildProcess;
    let log = "";
    const start = async () => {
      log = "";
      child = spawn("node", [cli, "start"], {
        env,
        stdio: ["ignore", "pipe", "pipe"],
      });
      for (const stream of [child.stdout!, child.stderr!])
        stream.on("data", (chunk) => (log += String(chunk)));
      await until(() => {
        if (child.exitCode !== null) throw new Error(log);
        return log.includes('"Ready"');
      }, 60_000);
    };
    await start();
    const kill = (signal: NodeJS.Signals) => child.kill(signal);
    const ended = () => child.exitCode !== null || child.signalCode !== null;
    onTestFinished(async () => {
      kill("SIGCONT");
      kill("SIGKILL");
      await until(ended);
      if (process.env.LICTORY_E2E_LOG) console.log(`--- ${name}\n${log}`);
    });
    const files = (folder: string) => readdirSync(join(dir, folder));
    return {
      name,
      dir,
      start,
      kill,
      ended,
      exitCode: () => child.exitCode,
      leases: () =>
        files("leases").map(
          (file) =>
            JSON.parse(readFileSync(join(dir, "leases", file), "utf8")) as {
              attemptId: string;
              leaseToken: string;
            },
        ),
      credential: () =>
        (
          JSON.parse(readFileSync(join(dir, "machine.json"), "utf8")) as {
            credential: string;
          }
        ).credential,
    };
  };

  const current = (session: Session) =>
    `${PREFIX}-${session.attempts.at(-1)!.id}`;
  return {
    lictory,
    machine,
    repo,
    password,
    /** Whether the code host answers. */
    host: (there: boolean) => void (away = !there),
    git: (...args: string[]) =>
      execFileSync("git", ["-C", repo.bare, ...args], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      }).trim(),
    file: (session: Session, name: string) =>
      execFileSync(
        "git",
        ["-C", repo.bare, "show", `${branchOf(session)}:${name}`],
        { encoding: "utf8" },
      ).trim(),
    /** Runs a command beside the agent, as its user. */
    inside: (session: Session, command: string) =>
      docker("exec", current(session), "sh", "-c", command),
    /** Lets the agent go on that holds at this file. */
    pass: (session: Session, gate: string) =>
      void docker("exec", current(session), "touch", gate),
    containers: () =>
      lines(
        docker(
          "ps",
          "--quiet",
          "--filter",
          `name=^${PREFIX}-`,
          "--filter",
          "status=running",
        ),
      ),
    /** A checkpoint that has this file, by what Lictory knows: only that one is taken up again. */
    saved: (session: Session, file: string) =>
      until(
        () =>
          session.saved &&
          execFileSync(
            "git",
            ["-C", repo.bare, "ls-tree", "--name-only", session.saved.sha],
            { encoding: "utf8" },
          )
            .split("\n")
            .includes(file),
        60_000,
      ),
    completed: (session: Session, ms = 90_000) =>
      until(() => {
        if (session.state === "failed")
          throw new Error(session.finished?.error ?? "It failed.");
        return session.state === "completed";
      }, ms),
  };
}
export const said = (session: Session) =>
  session.events
    .filter((e) => e.type === "message")
    .map((e) => String(e.data.text))
    .join("\n");
/** What a drill that failed says about its session. */
export const told = (session: Session) =>
  session.events
    .map((e) => `${e.type} ${JSON.stringify(e.data).slice(0, 400)}`)
    .join("\n");
