// A private PostgreSQL (wal_level=logical) and Mailpit with CI's images and
// flags (scripts/verify.compose.yaml), under a Compose project of their own
// on ports Docker picks. Shared by `bun run verify` (scripts/verify.ts) and
// the driving CLI (scripts/drive.ts); each passes its own command runner, so
// interruption and output follow the caller.
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";

const composeFile = fileURLToPath(
  new URL("verify.compose.yaml", import.meta.url),
);

export type RunCommand = (
  command: string[],
  env: NodeJS.ProcessEnv,
  options?: { capture?: boolean },
) => Promise<{ code: number; output: string }>;

export const hex = () => randomBytes(4).toString("hex");

export const hostAndPort = (address: string) => {
  const at = address.lastIndexOf(":");
  return { host: address.slice(0, at), port: Number(address.slice(at + 1)) };
};

const shellWord = (word: string) =>
  /^[\w@%+=:,./-]+$/.test(word) ? word : `'${word.replaceAll("'", `'\\''`)}'`;
export const shell = (command: string[]) => command.map(shellWord).join(" ");

export type PrivateServices = {
  adminUrl?: string;
  database?: string;
  smtp?: { host: string; port: number };
  mailpitUrl?: string;
};

/**
 * Starts the named services ("postgres", "mailpit"). `cleanup` receives the
 * teardown before anything starts, so a failed start is removed too; `note`
 * receives one line per service for the caller's summary.
 */
export async function startPrivateServices(
  names: string[],
  {
    run,
    cleanup,
    note,
    interrupted,
  }: {
    run: RunCommand;
    cleanup: (label: string, undo: () => Promise<string>) => void;
    note: (line: string) => void;
    interrupted: () => NodeJS.Signals | undefined;
  },
): Promise<PrivateServices> {
  const project = `lictory-verify-${hex()}`;
  const described = names
    .map((name) => ({ postgres: "PostgreSQL", mailpit: "Mailpit" })[name])
    .join(" and ");
  const compose = ["docker", "compose", "-p", project, "-f", composeFile];
  const env = { ...process.env };
  const version = spawnSync("docker", ["compose", "version"], {
    encoding: "utf8",
  });
  if (version.status !== 0)
    throw new Error(
      `Docker with the Compose plugin is required to start ${described} for the run` +
        (version.error ? ` (${version.error.message}).` : ".") +
        " Install Docker, or name running services with --postgres and --mailpit (see --help).",
    );
  const down = [...compose, "down", "--volumes", "--remove-orphans"];
  cleanup(`the private ${described}`, async () => {
    const { code, output } = await run(down, env, { capture: true });
    if (code !== 0)
      throw new Error(`${output.trim()}\nRemove them with: ${shell(down)}`);
    return `Removed the private ${described} (Compose project ${project}) and their data.`;
  });
  console.log(
    `Starting ${described} (Compose project ${project}, scripts/verify.compose.yaml)…`,
  );
  const up = await run(
    [...compose, "up", "--detach", "--wait", "--wait-timeout", "180", ...names],
    env,
  );
  if (up.code !== 0) {
    const signal = interrupted();
    throw new Error(
      signal
        ? `Interrupted (${signal}).`
        : `${described} did not start: \`${shell([...compose, "up", "--detach", "--wait", ...names])}\` exited ${up.code}.`,
    );
  }
  const port = async (service: string, inner: number) => {
    const { code, output } = await run(
      [...compose, "port", service, String(inner)],
      env,
      { capture: true },
    );
    const address = output.trim().split("\n").at(-1) ?? "";
    if (code !== 0 || !/:\d+$/.test(address))
      throw new Error(
        `Docker did not report ${service}'s port ${inner}: ${output.trim()}`,
      );
    return hostAndPort(address);
  };
  const result: PrivateServices = {};
  if (names.includes("postgres")) {
    const { port: postgresPort } = await port("postgres", 5432);
    const database = "lictory_verify";
    const created = await run(
      [
        ...compose,
        "exec",
        "-T",
        "postgres",
        "createdb",
        "-U",
        "lictory",
        database,
      ],
      env,
      { capture: true },
    );
    if (created.code !== 0)
      throw new Error(`Could not create ${database}: ${created.output.trim()}`);
    result.adminUrl = `postgresql://lictory:lictory@127.0.0.1:${postgresPort}/postgres`;
    result.database = database;
    note(
      `PostgreSQL: private, 127.0.0.1:${postgresPort}, database ${database}.`,
    );
  }
  if (names.includes("mailpit")) {
    const smtp = await port("mailpit", 1025);
    const web = await port("mailpit", 8025);
    result.smtp = { host: "127.0.0.1", port: smtp.port };
    result.mailpitUrl = `http://127.0.0.1:${web.port}`;
    note(
      `Mailpit: private, SMTP 127.0.0.1:${smtp.port}, web ${result.mailpitUrl}.`,
    );
  }
  return result;
}
