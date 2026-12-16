// `bun scripts/drive.ts <feature> --out <dir>`: opens one feature of the
// workspace in a browser against a disposable database and records it.
//
// The feature's route comes from the feature map (scripts/feature-map.ts,
// docs/internals/feature-map.md). The browser suite's runner
// (scripts/test-e2e.ts) does the rest, as for any browser test: it migrates
// a fresh database, builds and starts the applications on their own ports,
// runs tests/drive/drive.spec.ts (seed through the domain, sign in, open the
// route, record) and drops the database afterwards. Unless --postgres names
// one, a private PostgreSQL is started for the run and removed afterwards,
// as `bun run verify` does (scripts/private-services.ts).
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { constants } from "node:os";
import { fileURLToPath } from "node:url";
import { freeE2eOffset } from "./e2e-ports";
import { featureMap } from "./feature-map";
import { startPrivateServices, type RunCommand } from "./private-services";

const root = fileURLToPath(new URL("..", import.meta.url));
const features = featureMap();

const usage = `Usage: bun scripts/drive.ts <feature> --out <dir> [options]

Opens a feature against a disposable database with seeded data and writes
screenshot.png, trace.zip (open with \`bunx playwright show-trace\`),
video.webm and drive.json into <dir>.

Features (docs/internals/feature-map.md):
${features.map((feature) => `  ${feature.id.padEnd(16)} ${feature.route}`).join("\n")}

Options:
  --out <dir>        Where to write the recordings (created if missing).
  --postgres <url>   Use this PostgreSQL (wal_level=logical) instead of
                     starting a private one: the URL of its admin database.
  --skip-build       Reuse the builds of an earlier run (E2E_SKIP_BUILD=1).
  -h, --help         Show this help.

E2E_PORT_OFFSET picks the ports (default: the first free offset). The first
run builds every application it serves, which takes a few minutes.`;

class UsageError extends Error {}

function parseArguments(args: string[]) {
  const options: {
    feature?: string;
    out?: string;
    postgres?: string;
    skipBuild?: boolean;
  } = {};
  for (let index = 0; index < args.length; index++) {
    const arg = args[index]!;
    if (arg === "-h" || arg === "--help") {
      console.log(usage);
      process.exit(0);
    }
    const [flag, inline] = arg.startsWith("--") ? arg.split(/=(.*)/s) : [arg];
    const take = () => {
      const value = inline ?? args[++index];
      if (!value) throw new UsageError(`${flag} needs a value.`);
      return value;
    };
    if (flag === "--out") options.out = take();
    else if (flag === "--postgres") options.postgres = take();
    else if (flag === "--skip-build") options.skipBuild = true;
    else if (!arg.startsWith("-") && !options.feature) options.feature = arg;
    else throw new UsageError(`Unknown argument: ${arg}`);
  }
  if (!options.feature) throw new UsageError("Name a feature.");
  if (!options.out) throw new UsageError("--out <dir> is required.");
  if (!features.some((feature) => feature.id === options.feature))
    throw new UsageError(
      `Unknown feature "${options.feature}". Features: ${features.map((feature) => feature.id).join(", ")}.`,
    );
  return options as Required<Pick<typeof options, "feature" | "out">> &
    typeof options;
}

let options: ReturnType<typeof parseArguments>;
try {
  options = parseArguments(process.argv.slice(2));
} catch (error) {
  if (!(error instanceof UsageError)) throw error;
  console.error(`${error.message}\n\n${usage}`);
  process.exit(64);
}
const feature = features.find((candidate) => candidate.id === options.feature)!;
const out = resolve(options.out);
mkdirSync(out, { recursive: true });

// ------------------------------------------------------------- processes

let current: ChildProcess | undefined;
let interrupted: NodeJS.Signals | undefined;
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const)
  process.on(signal, () => {
    if (interrupted) return;
    interrupted = signal;
    console.error(`\n${signal}: stopping, then cleaning up.`);
    // The browser suite's runner stops its services and drops its database.
    try {
      if (current?.pid) process.kill(-current.pid, "SIGTERM");
    } catch {
      // Already gone.
    }
  });

const run: RunCommand = (command, env, { capture = false } = {}) =>
  new Promise((done) => {
    let output = "";
    const child = spawn(command[0]!, command.slice(1), {
      cwd: root,
      env,
      stdio: capture
        ? ["ignore", "pipe", "pipe"]
        : ["ignore", "inherit", "inherit"],
      detached: true,
    });
    current = child;
    const collect = (chunk: Buffer) => (output += chunk.toString());
    child.stdout?.on("data", collect);
    child.stderr?.on("data", collect);
    child.on("error", (error) => {
      output += error.message;
      if (child.pid === undefined) done({ code: 127, output });
    });
    child.on("close", (code, signal) => {
      if (current === child) current = undefined;
      done({ code: code ?? 128 + (constants.signals[signal!] ?? 15), output });
    });
  });

// ------------------------------------------------------------- main

const cleanups: { label: string; undo: () => Promise<string> }[] = [];
let exitCode = 1;
try {
  let adminUrl = options.postgres;
  if (!adminUrl) {
    const services = await startPrivateServices(["postgres"], {
      run,
      cleanup: (label, undo) => cleanups.push({ label, undo }),
      note: (line) => console.log(line),
      interrupted: () => interrupted,
    });
    adminUrl = services.adminUrl!;
  }
  const offset =
    process.env.E2E_PORT_OFFSET ?? String((await freeE2eOffset()) ?? "");
  if (!offset)
    throw new Error(
      "No free port offset for the applications; set E2E_PORT_OFFSET to a multiple of 10 whose ports are free.",
    );
  console.log(
    `Driving ${feature.label} (${feature.route}) with E2E_PORT_OFFSET=${offset}; recordings go to ${out}.`,
  );
  const result = await run(["bun", "scripts/test-e2e.ts", "--project=drive"], {
    ...process.env,
    SCHEMA_TEST_DATABASE_URL: adminUrl,
    E2E_PORT_OFFSET: offset,
    E2E_WORKERS: "1",
    ...(options.skipBuild && { E2E_SKIP_BUILD: "1" }),
    DRIVE_FEATURE: feature.id,
    DRIVE_ROUTE: feature.route,
    DRIVE_OUT: out,
  });
  const files = ["screenshot.png", "trace.zip", "video.webm", "drive.json"].map(
    (name) => resolve(out, name),
  );
  const missing = files.filter(
    (file) => !existsSync(file) || statSync(file).size === 0,
  );
  if (interrupted) exitCode = 130;
  else if (result.code !== 0 || missing.length) {
    console.error(
      `Driving ${feature.id} failed (exit ${result.code})${missing.length ? `; missing ${missing.join(", ")}` : ""}. The Playwright output above names the step; trace.zip, when written, shows the page at each step.`,
    );
  } else {
    console.log(`\nDrove ${feature.label}:`);
    for (const file of files) console.log(`  ${file}`);
    exitCode = 0;
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  if (interrupted) exitCode = 130;
} finally {
  for (const { label, undo } of cleanups.reverse())
    try {
      console.log(await undo());
    } catch (error) {
      console.error(
        `Could not remove ${label}: ${error instanceof Error ? error.message : String(error)}`,
      );
      exitCode = exitCode || 1;
    }
}
process.exit(exitCode);
