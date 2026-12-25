#!/usr/bin/env node
import { parseArgs } from "node:util";
import {
  readConfig,
  settingsFolder,
  type Config,
} from "@lictory/machine/config";
import { doctor } from "@lictory/machine/doctor";
import { info, onlyWarn, reason, secrets, warn } from "@lictory/machine/log";
import { CliError, complain, EXIT, say } from "@lictory/machine/output";
import { release } from "@lictory/machine/release";
import { signInHere } from "@lictory/machine/sign-in-here";
import { State } from "@lictory/machine/state";
import { Supervisor } from "@lictory/machine/supervisor";

const usage = `lictory-machine ${release.version}: runs Lictory's agent sessions on this machine

Usage: lictory-machine <command>

  connect --url <address> (--token <token> | --token-stdin) [--name <name>]
              Add this machine to Lictory. The token comes from Machines, Add a machine
  start       Take sessions and run them until stopped. Stopping saves them and gives them back
  status      Say whether it runs, and which sessions are here. Ends with ${EXIT.failed} when it does not run
  doctor      Check the connection, git, Docker and the disk. The first time it also gets
              the image that sessions run in, which is large
  sign-in <plan>
              Sign this machine in to a coding plan
  version     Print the version

Settings are environment variables that begin with LICTORY_MACHINE_.
This machine's state is in ${settingsFolder()} (LICTORY_MACHINE_DIR).`;

/** The settings of this start. A connected machine knows its address. */
async function settings(given: Record<string, string> = {}): Promise<Config> {
  const identity = await new State(settingsFolder()).identity();
  return readConfig({
    ...(identity && { LICTORY_URL: identity.url }),
    ...process.env,
    ...given,
  });
}

function options(args: string[]) {
  try {
    return parseArgs({
      args,
      options: {
        url: { type: "string" },
        token: { type: "string" },
        "token-stdin": { type: "boolean" },
        name: { type: "string" },
      },
    }).values;
  } catch (error) {
    throw new CliError(reason(error), EXIT.usage);
  }
}

async function fromStdin(): Promise<string> {
  let text = "";
  for await (const chunk of process.stdin) text += String(chunk);
  return text.trim();
}

async function connect(args: string[]) {
  const { url, name, ...given } = options(args);
  const token = given["token-stdin"] ? await fromStdin() : given.token;
  if (!url || !token)
    throw new CliError(
      "Usage: lictory-machine connect --url <address> --token <token>",
      EXIT.usage,
    );
  secrets.add(token);
  onlyWarn();
  const config = await settings({
    LICTORY_URL: url,
    LICTORY_MACHINE_TOKEN: token,
    ...(name && { LICTORY_MACHINE_NAME: name }),
  });
  await Supervisor.join(config);
  say(`This machine is connected to ${url}. Next: lictory-machine start`);
}

async function start() {
  const config = await settings();
  secrets.add(config.LICTORY_MACHINE_TOKEN);
  // Nothing that starts from here on inherits it.
  delete process.env.LICTORY_MACHINE_TOKEN;
  const supervisor = await Supervisor.open(config);
  let asked = 0;
  for (const signal of ["SIGTERM", "SIGINT"] as const)
    process.on(signal, () => {
      // A second one means now. The next start ends what is left.
      if (asked++) process.exit(EXIT.failed);
      supervisor.drain();
    });
  info("Ready", {
    version: release.version,
    url: config.LICTORY_URL,
    slots: config.LICTORY_MACHINE_SLOTS,
    isolation: config.LICTORY_MACHINE_ISOLATION,
  });
  await supervisor.run();
  info("Stopped");
}

async function status(): Promise<number> {
  const state = new State(settingsFolder());
  const identity = await state.identity();
  if (!identity) {
    say("Not connected. Run: lictory-machine connect");
    return EXIT.failed;
  }
  const pid = await state.running();
  say(`Connected to ${identity.url}`);
  say(
    pid ? `Runs (process ${pid})` : "Does not run. Run: lictory-machine start",
  );
  const here = pid ? await state.leases() : [];
  say(here.length ? `Sessions here: ${here.length}` : "No sessions here");
  return pid ? EXIT.ok : EXIT.failed;
}

async function main([command, ...args]: string[]): Promise<number> {
  switch (command) {
    case "connect":
      await connect(args);
      return EXIT.ok;
    case "start":
      await start();
      return EXIT.ok;
    case "status":
      return status();
    case "doctor":
      return (await doctor(await settings())) ? EXIT.ok : EXIT.failed;
    case "sign-in":
      onlyWarn();
      return signInHere(await settings(), args.join(" "));
    case "version":
    case "--version":
      // Everything is loaded by now, so this also says that it starts here.
      say(release.version);
      return EXIT.ok;
    case undefined:
    case "help":
    case "--help":
    case "-h":
      say(usage);
      return command ? EXIT.ok : EXIT.usage;
    default:
      throw new CliError(
        `There is no command ${command}. See lictory-machine help.`,
        EXIT.usage,
      );
  }
}

// Names are looked up on these threads, and each session may keep a few of them waiting.
process.env.UV_THREADPOOL_SIZE ??= "128";
// Node would print the error as it is, and it may hold a secret.
process.on("uncaughtException", (error) => {
  warn("Lictory crashed on this machine", {
    error: reason(error),
    stack: error?.stack,
  });
  process.exit(EXIT.failed);
});
main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (error: unknown) => {
    if (process.argv[2] === "start")
      warn("Lictory stopped on this machine", { error: reason(error) });
    else complain(reason(error));
    process.exit(error instanceof CliError ? error.code : EXIT.failed);
  },
);
