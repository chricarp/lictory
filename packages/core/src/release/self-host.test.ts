import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  lstatSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";

// The self-hosting entry points (deploy/get.sh and deploy/bin/lictory) on a
// stubbed host: GitHub, Docker and the privileged host commands are fakes
// that record their calls, so nothing here touches the machine running it.

const repository = new URL("../../../../", import.meta.url).pathname;
const deploy = join(repository, "deploy");
const registry = "ghcr.io/chricarp";
const api = "https://api.github.com/repos/chricarp/lictory";
const recipient = `age1${"q".repeat(58)}`;
const user = userInfo().username;

function releaseFile(version: string, channel = "stable") {
  return [
    `LICTORY_VERSION=${version}`,
    `LICTORY_GIT_SHA=${"a".repeat(40)}`,
    `LICTORY_CHANNEL=${channel}`,
    ...["API", "MARKETING", "PROXY", "MIGRATE", "OPS"].map(
      (key, i) =>
        `${key}_IMAGE=${registry}/lictory-${key.toLowerCase()}@sha256:${String(i + 1).repeat(64)}`,
    ),
    "",
  ].join("\n");
}
const sha256 = (text: string) =>
  `sha256:${createHash("sha256").update(text).digest("hex")}`;

type Route = { status?: number; body: string };

// Other tests in this process set application variables; the scripts under
// test must see only the host's basics and what each test passes.
function hostEnvironment() {
  return Object.fromEntries(
    Object.entries(process.env).filter(
      ([key]) =>
        !/^(LICTORY_|PLATFORM_URL$|SITE_|APP_HOST$|DEPLOY_USER$)/.test(key),
    ),
  );
}
const dockerEnvironment = () =>
  Object.fromEntries(
    Object.entries(process.env).filter(([key]) =>
      /^(PATH|HOME|USER|TMPDIR|DOCKER_[A-Z_]+)$/.test(key),
    ),
  );

function fixture(t: TestContext) {
  const base = mkdtempSync(join(tmpdir(), "lictory-self-host-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const root = join(base, "root");
  const fake = join(base, "fake-bin");
  const bundle = join(base, "bundle");
  const calls = join(base, "calls.jsonl");
  mkdirSync(fake);
  // The deployment bundle as the ops image ships it, with install.sh
  // replaced: it would create users and systemd units on this machine.
  cpSync(deploy, bundle, { recursive: true });
  cpSync(join(deploy, "deploy.sh"), join(bundle, "bin/deploy.sh"));
  const recorder = (path: string, name: string, body = "") =>
    writeFileSync(
      path,
      `#!/usr/bin/env bun
import { appendFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
const args = process.argv.slice(2);
const stdin = ${JSON.stringify(name)} === "deploy.sh" && ["release", "prepare"].includes(args[1]) ? readFileSync(0, "utf8") : "";
appendFileSync(${JSON.stringify(calls)}, JSON.stringify({ name: ${JSON.stringify(name)}, args, stdin,
  environments: process.env.LICTORY_ENVIRONMENTS, root: process.env.LICTORY_ROOT,
  databaseAdminUrl: process.env.DATABASE_ADMIN_URL }) + "\\n");
${body}
`,
      { mode: 0o755 },
    );
  // install.sh: the layout deploy.sh and the CLI expect, nothing else.
  // A shell script hands over to the recorder (the CLI runs it with bash).
  writeFileSync(
    join(bundle, "provision/install.sh"),
    `#!/bin/sh\nexec ${JSON.stringify(join(base, "install-stub"))} "$@"\n`,
  );
  recorder(
    join(base, "install-stub"),
    "install.sh",
    `const root = process.env.LICTORY_ROOT;
for (const env of process.env.LICTORY_ENVIRONMENTS.split(" ")) mkdirSync(root + "/" + env + "/releases", { recursive: true });
mkdirSync(root + "/bin", { recursive: true });
cpSync(${JSON.stringify(join(base, "deploy.sh"))}, root + "/bin/deploy.sh");`,
  );
  // deploy.sh: records the release it is given and activates it. Bun runs
  // files named *.sh as shell scripts, so a wrapper hands over again.
  writeFileSync(
    join(base, "deploy.sh"),
    `#!/bin/sh\nexec ${JSON.stringify(join(base, "deploy-stub"))} "$@"\n`,
    { mode: 0o755 },
  );
  recorder(
    join(base, "deploy-stub"),
    "deploy.sh",
    `const home = process.env.LICTORY_ROOT + "/" + args[0];
if (args[1] === "release" && process.env.FAKE_RELEASE_FAILS) process.exit(1);
if (args[1] === "release") {
  const version = /^LICTORY_VERSION=(.*)$/m.exec(stdin)[1];
  mkdirSync(home + "/releases/" + version, { recursive: true });
  writeFileSync(home + "/releases/" + version + "/release.env", stdin);
  rmSync(home + "/current", { force: true });
  symlinkSync("releases/" + version, home + "/current");
  console.log(version);
}
if (args[1] === "status") console.log("{}");
// FAKE_ACTIVATE_EDITS: someone edits .env by hand while activation runs.
if (args[1] === "activate" && process.env.FAKE_ACTIVATE_EDITS) appendFileSync(home + "/.env", process.env.FAKE_ACTIVATE_EDITS);
// FAKE_ACTIVATE_FAILS_WITH: activation fails while .env contains this text.
const failsWith = process.env.FAKE_ACTIVATE_FAILS_WITH;
if (args[1] === "activate" && failsWith && readFileSync(home + "/.env", "utf8").includes(failsWith)) {
  console.log("api did not become healthy");
  process.exit(1);
}`,
  );
  const routes: Record<string, Route> = {};
  const writeRoutes = () =>
    writeFileSync(join(base, "routes.json"), JSON.stringify(routes));
  writeRoutes();
  recorder(
    join(fake, "curl"),
    "curl",
    `if (args[0] === "--version") { console.log(process.env.FAKE_CURL_VERSION ?? "curl 8.5.0 (x86_64-pc-linux-gnu) libcurl/8.5.0"); process.exit(0); }
const url = args.find((arg) => /^https?:\\/\\//.test(arg));
// Whether the request carried a token (headers come from a file: -H @file).
const headerFile = args.find((arg) => arg.startsWith("@"));
const headers = headerFile && existsSync(headerFile.slice(1)) ? readFileSync(headerFile.slice(1), "utf8") : "";
appendFileSync(${JSON.stringify(join(base, "curl-auth.log"))}, url + " " + (headers.includes("Authorization: Bearer ") ? "auth" : "anon") + "\\n");
const routes = JSON.parse(readFileSync(${JSON.stringify(join(base, "routes.json"))}, "utf8"));
const route = routes[url] ?? (url.endsWith("/readyz") ? { body: "" } : { status: 404, body: "{}" });
const status = route.status ?? 200;
const out = args.indexOf("-o");
if (out >= 0) writeFileSync(args[out + 1], route.body); else process.stdout.write(route.body);
if (args.includes("-w")) process.stdout.write(String(status));
const failOnError = args.some((arg) => /^-[A-Za-z]*f/.test(arg));
process.exit(failOnError && status >= 400 ? 22 : 0);`,
  );
  recorder(
    join(fake, "docker"),
    "docker",
    `if (args[0] === "version") console.log("29.0.0");
else if (args[0] === "compose" && args[1] === "version") console.log("2.30.0");
else if (args[0] === "info") console.log(${JSON.stringify(base)});
else if (args[0] === "pull" && process.env.FAKE_PULL_ERROR) { console.error(process.env.FAKE_PULL_ERROR); process.exit(1); }
else if (args[0] === "create") console.log("bundle-container");
// Volumes: removed ones are gone. FAKE_VOLUME_STAYS_AFTER=<file>: the first
// removal of the database volume works, every later one fails (the file
// marks it). FAKE_COPY_FAILS fails copying a database volume.
else if (args[0] === "volume" && args[1] === "inspect") process.exit(process.env.FAKE_VOLUME_STAYS_AFTER && existsSync(process.env.FAKE_VOLUME_STAYS_AFTER + ".again") ? 0 : 1);
else if (args[0] === "volume" && args[1] === "rm" && process.env.FAKE_VOLUME_STAYS_AFTER && args.some((a) => a.endsWith("_postgres_data"))) {
  const marker = process.env.FAKE_VOLUME_STAYS_AFTER;
  if (existsSync(marker)) { writeFileSync(marker + ".again", ""); process.exit(1); }
  writeFileSync(marker, "");
}
else if (args[0] === "run" && args.includes("cp") && process.env.FAKE_COPY_FAILS) process.exit(1);
else if (args[0] === "cp") cpSync(${JSON.stringify(bundle)}, args.at(-1), { recursive: true });`,
  );
  const script = (name: string, body: string) =>
    writeFileSync(join(fake, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  // A root-like host: Linux, uid 0, util-linux; runuser drops "-u <user> --".
  script("uname", 'case "$1" in -s) echo Linux ;; -m) echo x86_64 ;; esac');
  script("id", '[ "$1" = -u ] && echo 0 || exec /usr/bin/id "$@"');
  script("flock", "exit 0");
  script("ss", "exit 0");
  script("systemctl", "exit 0");
  script("runuser", 'shift 3\nexec "$@"');

  const env = {
    ...hostEnvironment(),
    PATH: `${fake}:${process.env.PATH}`,
    LICTORY_ROOT: root,
    DEPLOY_USER: user,
    LICTORY_CLI_PATH: "none",
  };
  const recorded = () => {
    const lines = existsSync(calls)
      ? readFileSync(calls, "utf8").trim().split("\n")
      : [];
    rmSync(calls, { force: true });
    return lines.map(
      (line) =>
        JSON.parse(line) as {
          name: string;
          args: string[];
          stdin: string;
          environments?: string;
          databaseAdminUrl?: string;
        },
    );
  };
  const run = (
    command: string,
    args: string[],
    extra: Record<string, string> = {},
  ) => {
    const result = spawnSync(command, args, {
      env: { ...env, ...extra },
      input: "",
      encoding: "utf8",
    });
    return { ...result, calls: recorded() };
  };
  return {
    base,
    root,
    bundle,
    route(url: string, body: string, status?: number) {
      routes[url] = { body, status };
      writeRoutes();
    },
    getSh: (extra: Record<string, string> = {}, shellOptions: string[] = []) =>
      run("sh", [...shellOptions, join(deploy, "get.sh")], extra),
    lictory: (args: string[], extra: Record<string, string> = {}) =>
      run("bash", [join(root, "bin/lictory"), ...args], extra),
  };
}

function githubRelease(
  f: ReturnType<typeof fixture>,
  version: string,
  options: { channel?: string; digest?: string; published?: string } = {},
) {
  const channel = options.channel ?? "stable";
  const file = releaseFile(version, channel);
  const asset = `https://github.com/chricarp/lictory/releases/download/v${version}/release.env`;
  f.route(asset, file);
  f.route(`${api}/releases/assets/${version.replace(/\W/g, "")}`, file);
  return {
    tag_name: `v${version}`,
    html_url: `https://github.com/chricarp/lictory/releases/tag/v${version}`,
    draft: false,
    prerelease: channel === "nightly",
    published_at: options.published ?? "2026-11-01T00:00:00Z",
    assets: [
      {
        name: "release.env",
        browser_download_url: asset,
        url: `${api}/releases/assets/${version.replace(/\W/g, "")}`,
        digest: options.digest ?? sha256(file),
      },
    ],
  };
}

// Tests that run several installs take seconds on a shared CI runner.
const slow = { timeout: 30_000 };

// The api container's administration CLI (apps/api/dist/admin.js) behind
// lictory-compose: records each call with its stdin and answers like the
// server. FAKE_ADMINS sets the administrator count; FAKE_ADMIN_ERROR makes
// every command except status fail with that message.
function stubAdministration(f: ReturnType<typeof fixture>) {
  writeFileSync(
    join(f.root, "bin/lictory-compose"),
    `#!/usr/bin/env bun
import { appendFileSync, readFileSync } from "node:fs";
const args = process.argv.slice(2);
const stdin = readFileSync(0, "utf8");
appendFileSync(${JSON.stringify(join(f.base, "calls.jsonl"))}, JSON.stringify({ name: "lictory-compose", args, stdin }) + "\\n");
const script = args.indexOf("apps/api/dist/admin.js");
if (script < 0) process.exit(0);
const [command, ...rest] = args.slice(script + 1);
const value = (flag) => rest[rest.indexOf(flag) + 1];
const user = (email) => ({ id: "user-1", name: value("--name") ?? "Grace Hopper", email });
const answer = (body, code = 0) => { console.log(JSON.stringify(body)); process.exit(code); };
if (command === "status")
  answer({ administrators: Number(process.env.FAKE_ADMINS ?? 0), users: 1, organizations: 1,
    signUpMode: "invite", organizationCreation: "administrators", allowedEmailDomains: [],
    passwordLogin: true, sso: null, email: true });
if (process.env.FAKE_ADMIN_ERROR)
  answer({ error: { code: "last_administrator", message: process.env.FAKE_ADMIN_ERROR } }, 1);
if (command === "setup")
  answer({ user: user(value("--email")), organization: { id: "org-1", name: value("--organization"), slug: value("--organization-handle") },
    url: "https://lictory.example.test/" + value("--organization-handle") });
if (command === "grant-admin" || command === "revoke-admin")
  answer({ user: user(rest[0]), instanceAdmin: command === "grant-admin" });
if (command === "set-password") answer({ user: user(rest[0]) });
// AI providers: the real catalog; a save answers with what it saved.
const off = { state: "disabled" };
if (command === "ai-status")
  answer({ source: "console", editable: true, consoleAllowed: true, stored: null, problems: [], warnings: [], hostModelServer: false, text: off, dictation: off });
if (command === "ai-check") answer({ ok: false, text: { ...off, checks: [] }, dictation: { ...off, checks: [] } }, 1);
if (command === "ai-providers") {
  const catalog = await import(${JSON.stringify(join(import.meta.dirname, "../contracts/ai-provider.ts"))});
  answer({ text: catalog.textProviders, transcription: catalog.transcriptionProviders, fieldLabels: catalog.aiFieldLabels });
}
if (command === "ai-save") {
  const saved = JSON.parse(stdin).text;
  answer({ text: { state: "configured", label: "Mistral", hosting: "cloud", model: saved.model, endpoint: "https://api.mistral.ai/v1", authenticated: true, keySetting: "console" }, dictation: off });
}
answer({ error: { code: "usage", message: "unknown command " + command } }, 64);
`,
    { mode: 0o755 },
  );
}
const adminCalls = (calls: { name: string; args: string[]; stdin: string }[]) =>
  calls
    .filter((call) => call.name === "lictory-compose")
    .map((call) => ({
      args: call.args.slice(call.args.indexOf("apps/api/dist/admin.js") + 1),
      stdin: call.stdin,
      exec: call.args.slice(0, call.args.indexOf("apps/api/dist/admin.js")),
    }));

const acmeInstall = [
  "install",
  "--yes",
  "--ignore-requirements",
  "--host",
  "lictory.example.test",
  "--acme-email",
  "ops@example.test",
  "--backup",
  "none",
];

// The state get.sh leaves behind: tooling in <root>/bin and the verified
// bundle with its release.env in <root>/share/bundle.
function bootstrapped(t: TestContext, version = "1.2.3") {
  const f = fixture(t);
  f.route(`${api}/releases/latest`, JSON.stringify(githubRelease(f, version)));
  const result = f.getSh();
  assert.equal(result.status, 0, result.stderr);
  // deploy.sh activations install the release's tools, the CLI among them.
  cpSync(join(deploy, "bin/lictory"), join(f.root, "bin/lictory"));
  return f;
}

void test("get.sh installs the tooling of the newest stable release after verifying its digest", (t) => {
  const f = fixture(t);
  f.route(`${api}/releases/latest`, JSON.stringify(githubRelease(f, "1.2.3")));
  const result = f.getSh();
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /release\.env matches GitHub's digest/);
  const pulls = result.calls.filter(
    (call) => call.name === "docker" && call.args[0] === "pull",
  );
  assert.deepEqual(
    pulls.map((call) => call.args.at(-1)),
    [`${registry}/lictory-ops@sha256:${"5".repeat(64)}`],
  );
  const install = result.calls.find((call) => call.name === "install.sh")!;
  assert.equal(install.environments, "production");
  assert.equal(
    readFileSync(join(f.root, "share/bundle/release.env"), "utf8"),
    releaseFile("1.2.3"),
  );
  assert.ok(
    existsSync(join(f.root, "share/bundle/env/self-hosted.env.example")),
  );
  assert.match(result.stdout, /sudo lictory install /);
  // Another environment name reaches the printed next command.
  const staging = f.getSh({ LICTORY_ENV: "staging" });
  assert.equal(staging.status, 0, staging.stderr);
  assert.match(staging.stdout, /sudo lictory install --env staging /);
});

void test("get.sh refuses a release.env that does not match GitHub's digest", (t) => {
  const f = fixture(t);
  f.route(
    `${api}/releases/latest`,
    JSON.stringify(githubRelease(f, "1.2.3", { digest: sha256("tampered") })),
  );
  const result = f.getSh();
  assert.equal(result.status, 1);
  assert.match(result.stderr, /does not match the digest GitHub publishes/);
  assert.ok(
    !result.calls.some(
      (call) => call.name === "docker" && call.args[0] === "pull",
    ),
  );
  assert.ok(!existsSync(f.root));
});

void test("get.sh picks the newest nightly and explains a refused image pull", (t) => {
  const f = fixture(t);
  const nightly = (version: string, published: string) =>
    githubRelease(f, version, { channel: "nightly", published });
  f.route(
    `${api}/releases?per_page=50`,
    JSON.stringify([
      nightly("1.3.0-nightly.20261101.1", "2026-11-01T00:00:00Z"),
      githubRelease(f, "1.2.3", { published: "2026-11-03T00:00:00Z" }),
      nightly("1.3.0-nightly.20261102.4", "2026-11-02T00:00:00Z"),
    ]),
  );
  const result = f.getSh({
    LICTORY_CHANNEL: "nightly",
    FAKE_PULL_ERROR: "Error response from daemon: denied: denied",
  });
  assert.equal(result.status, 1);
  assert.match(
    result.stdout,
    /Lictory 1\.3\.0-nightly\.20261102\.4 \(nightly\)/,
  );
  assert.match(
    result.stderr,
    /may not be public yet[\s\S]*docker login ghcr\.io/,
  );
});

void test("the CLI refuses invalid input before touching the server", (t) => {
  const f = bootstrapped(t);
  for (const [args, message] of [
    [
      ["install", "--host", "https://lictory.example.test"],
      /--host: a lowercase host name/,
    ],
    [
      ["install", "--tls", "letsencrypt"],
      /--tls: one of acme, proxy, internal, http/,
    ],
    [["install", "--http-port", "70000"], /--http-port: a port number/],
    [["install", "--smtp-password", "it's"], /must not contain a single quote/],
    [["install", "--json"], /install --json requires --plan/],
    [["install", "--host"], /--host needs a value/],
    [["status", "--env", "../production"], /--env: use lowercase letters/],
    [["upgrade", "latest"], /version: a release version/],
    [["logs", "database"], /Unknown service database/],
    [["deploy"], /Unknown command: deploy/],
    [
      ["install", "--signup-mode", "public"],
      /--signup-mode: one of invite, closed, open/,
    ],
    [
      ["install", "--organization-creation", "anyone"],
      /--organization-creation: administrators or everyone/,
    ],
    [
      ["install", "--allowed-email-domains", "example.test, not a domain"],
      /--allowed-email-domains: comma-separated lowercase email domains/,
    ],
    [
      ["install", "--organization-handle", "Acme Corp"],
      /--organization-handle: lowercase letters/,
    ],
    [["admin", "grant", "nobody"], /nobody is not an email address/],
    [["admin", "grant"], /Usage: lictory admin grant <email>/],
    [["admin", "promote"], /Unknown admin command: promote/],
  ] as const) {
    const result = f.lictory([...args]);
    assert.equal(result.status, 64, args.join(" "));
    assert.match(result.stderr, message);
    assert.deepEqual(result.calls, [], args.join(" "));
  }
  // Without an environment, everyday commands point to install.
  const status = f.lictory(["status"]);
  assert.equal(status.status, 1);
  assert.match(status.stderr, /Run: sudo lictory install/);
});

void test(
  "install converges: secrets survive re-runs and only answered settings change",
  slow,
  (t) => {
    const f = bootstrapped(t);
    const home = join(f.root, "production");
    const first = f.lictory(
      [
        "install",
        "--yes",
        "--ignore-requirements",
        "--host",
        "lictory.example.test",
        "--acme-email",
        "ops@example.test",
        "--email",
        "smtp",
        "--smtp-host",
        "smtp.example.test",
        "--smtp-user",
        "lictory",
        "--smtp-from",
        "Lictory <lictory@example.test>",
        "--backup-age-recipient",
        recipient,
      ],
      { LICTORY_SMTP_PASSWORD: "pa$$word #1" },
    );
    assert.equal(first.status, 0, first.stderr + first.stdout);
    const created = readFileSync(join(home, ".env"), "utf8");
    assert.equal(statSync(join(home, ".env")).mode & 0o777, 0o600);
    assert.match(created, /^BETTER_AUTH_SECRET=[0-9a-f]{64}$/m);
    assert.match(created, /^APP_HOST=lictory\.example\.test$/m);
    assert.match(created, /^SMTP_PASSWORD='pa\$\$word #1'$/m);
    assert.match(created, /^LICTORY_IMAGE_REGISTRY=ghcr\.io\/chricarp$/m);
    assert.match(created, /^LICTORY_RELEASE_CHANNEL=stable$/m);
    assert.match(
      created,
      new RegExp(`^BACKUP_AGE_RECIPIENTS=${recipient}$`, "m"),
    );
    assert.doesNotMatch(created, /^SITE_HOST=/m);
    // The release get.sh verified is deployed; GitHub is not asked again.
    const releases = first.calls.filter((call) => call.name === "deploy.sh");
    assert.deepEqual(releases[0]!.args, ["production", "release"]);
    assert.equal(releases[0]!.stdin, releaseFile("1.2.3"));
    assert.ok(
      !first.calls.some(
        (call) =>
          call.name === "curl" && call.args.some((a) => a.startsWith(api)),
      ),
    );
    assert.match(
      first.stdout,
      /Lictory is up: https:\/\/lictory\.example\.test/,
    );
    // Nine counted steps, then an uncounted "Next steps" (not "[10/9]").
    assert.match(first.stdout, /== \[9\/9\] First administrator/);
    assert.match(first.stdout, /^== Next steps$/m);
    // The model step applies only to Work & Spaces.
    assert.match(
      first.stdout,
      /2\. For Work & Spaces, connect an AI model: sudo lictory ai setup .*\n.*\n\s*3\. Open the admin console/,
    );

    const secret = /^BETTER_AUTH_SECRET=.*$/m.exec(created)![0];
    const second = f.lictory([
      "install",
      "--yes",
      "--ignore-requirements",
      "--smtp-host",
      "mail.example.test",
    ]);
    assert.equal(second.status, 0, second.stderr + second.stdout);
    const changed = readFileSync(join(home, ".env"), "utf8");
    assert.ok(changed.includes(secret));
    assert.match(changed, /^SMTP_HOST=mail\.example\.test$/m);
    assert.match(changed, /^SMTP_PASSWORD='pa\$\$word #1'$/m);
    assert.equal(
      changed.replace(/^SMTP_HOST=.*$/m, ""),
      created.replace(/^SMTP_HOST=.*$/m, ""),
    );
    assert.match(second.stdout, /Changes to .*\.env: SMTP_HOST/);
    const backups = readdirSync(home).filter((name) =>
      name.startsWith(".env.backup-"),
    );
    assert.equal(backups.length, 1);
    assert.equal(readFileSync(join(home, backups[0]!), "utf8"), created);
    // An active environment is re-activated with its release, not upgraded.
    assert.deepEqual(
      second.calls
        .filter((call) => call.name === "deploy.sh")
        .map((call) => call.args),
      [["production", "activate", "1.2.3"]],
    );

    const third = f.lictory(["install", "--yes", "--ignore-requirements"]);
    assert.equal(third.status, 0, third.stderr + third.stdout);
    assert.equal(readFileSync(join(home, ".env"), "utf8"), changed);
    assert.match(third.stdout, /Nothing changed/);
    assert.ok(!third.calls.some((call) => call.name === "deploy.sh"));
  },
);

void test(
  "upgrade follows the environment's channel, forward only, with verified files",
  slow,
  (t) => {
    const f = bootstrapped(t);
    const install = f.lictory([
      "install",
      "--yes",
      "--ignore-requirements",
      "--host",
      "lictory.example.test",
      "--acme-email",
      "ops@example.test",
      "--backup",
      "none",
    ]);
    assert.equal(install.status, 0, install.stderr + install.stdout);

    const current = f.lictory(["upgrade", "--check"]);
    assert.equal(current.status, 0, current.stderr + current.stdout);
    assert.match(current.stdout, /runs 1\.2\.3, the newest stable release/);

    f.route(
      `${api}/releases/latest`,
      JSON.stringify(githubRelease(f, "1.3.0")),
    );
    // --check reports a newer release (exit 10) and changes nothing.
    const check = f.lictory(["upgrade", "--check"]);
    assert.equal(check.status, 10, check.stderr + check.stdout);
    assert.match(check.stdout, /Lictory 1\.3\.0 is available for production/);
    assert.ok(!check.calls.some((call) => call.name === "deploy.sh"));
    const checkJson = f.lictory(["upgrade", "--check", "--json"]);
    assert.equal(checkJson.status, 10);
    assert.deepEqual(JSON.parse(checkJson.stdout), {
      environment: "production",
      version: "1.2.3",
      channel: "stable",
      latest: "1.3.0",
      notes: "https://github.com/chricarp/lictory/releases/tag/v1.3.0",
      upgradeAvailable: true,
    });

    const upgrade = f.lictory(["upgrade", "--yes"]);
    assert.equal(upgrade.status, 0, upgrade.stderr + upgrade.stdout);
    assert.match(upgrade.stdout, /1\.2\.3 -> 1\.3\.0 \(stable\)/);
    assert.match(upgrade.stdout, /releases\/tag\/v1\.3\.0/);
    const release = upgrade.calls.find((call) => call.name === "deploy.sh")!;
    assert.deepEqual(release.args, ["production", "release"]);
    assert.equal(release.stdin, releaseFile("1.3.0"));

    const again = f.lictory(["upgrade", "--yes"]);
    assert.match(again.stdout, /already runs 1\.3\.0/);

    f.route(
      `${api}/releases/tags/v1.2.3`,
      JSON.stringify(githubRelease(f, "1.2.3")),
    );
    const older = f.lictory(["upgrade", "1.2.3", "--yes"]);
    assert.equal(older.status, 1);
    assert.match(
      older.stderr,
      /older than the active 1\.3\.0[\s\S]*lictory rollback/,
    );

    const nightly = "1.4.0-nightly.20261103.1";
    f.route(
      `${api}/releases/tags/v${nightly}`,
      JSON.stringify(githubRelease(f, nightly, { channel: "nightly" })),
    );
    const wrongChannel = f.lictory(["upgrade", nightly, "--yes"]);
    assert.equal(wrongChannel.status, 1);
    assert.match(
      wrongChannel.stderr,
      /is a nightly release; environment production follows stable/,
    );

    f.route(
      `${api}/releases/tags/v1.4.0`,
      JSON.stringify(githubRelease(f, "1.4.0", { digest: sha256("other") })),
    );
    const tampered = f.lictory(["upgrade", "1.4.0", "--yes"]);
    assert.equal(tampered.status, 1);
    assert.match(tampered.stderr, /does not match the digest/);
    for (const result of [older, wrongChannel, tampered])
      assert.ok(!result.calls.some((call) => call.name === "deploy.sh"));
  },
);

void test("an installation with only an app host name renders without a website", (t) => {
  if (spawnSync("docker", ["compose", "version"]).status !== 0) {
    t.skip("Docker Compose is not available");
    return;
  }
  const base = mkdtempSync(join(tmpdir(), "lictory-compose-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const created = spawnSync(
    "bash",
    [join(deploy, "provision/new-environment.sh"), "production"],
    {
      env: {
        ...hostEnvironment(),
        LICTORY_ROOT: base,
        LICTORY_ENV_TEMPLATE: join(deploy, "env/self-hosted.env.example"),
      },
      encoding: "utf8",
    },
  );
  assert.equal(created.status, 0, created.stderr);
  const env = join(base, "production/.env");
  writeFileSync(join(base, "release.env"), releaseFile("1.2.3"));
  const render = (extra: string) => {
    writeFileSync(env, readFileSync(env, "utf8") + extra);
    const result = spawnSync(
      "docker",
      [
        "compose",
        "--project-name",
        "lictory-render-test",
        "--file",
        join(deploy, "compose.production.yaml"),
        "--env-file",
        env,
        "--env-file",
        join(base, "release.env"),
        "config",
        "--format",
        "json",
      ],
      // Compose prefers shell variables over env files: only Docker's own.
      { encoding: "utf8", env: dockerEnvironment() },
    );
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout) as {
      services: Record<
        string,
        {
          environment: Record<string, string>;
          ports?: { host_ip?: string; published?: string; target: number }[];
        }
      >;
    };
  };
  const single = render(
    "APP_HOST=lictory.example.test\nACME_EMAIL=ops@example.test\n",
  );
  assert.equal(single.services.api!.environment.SITE_URL, "");
  assert.equal(
    single.services.api!.environment.PLATFORM_URL,
    "https://lictory.example.test",
  );
  assert.equal(single.services.proxy!.environment.PROXY_SCHEME, "https");
  // The collaboration service checks WebSocket origins against the same
  // public origin as the proxy.
  assert.equal(
    single.services.collaboration!.environment.PLATFORM_URL,
    single.services.proxy!.environment.PLATFORM_URL,
  );

  // Plain HTTP on loopback keeps 443 off the public interface.
  const http = render(
    "PROXY_SCHEME=http\nPLATFORM_URL=http://localhost:8080\nHTTP_PORT=8080\nHTTP_BINDING=127.0.0.1:8080:80\nHTTPS_BINDING=127.0.0.1::443\n",
  );
  for (const port of http.services.proxy!.ports!)
    assert.equal(port.host_ip, "127.0.0.1");

  // lictory.com keeps its separate marketing site.
  const site = render("SITE_HOST=lictory.example.com\n");
  assert.equal(
    site.services.worker!.environment.SITE_URL,
    "https://lictory.example.com",
  );
});

void test(
  "install restricts access by default and records the chosen policy",
  slow,
  (t) => {
    const f = bootstrapped(t);
    stubAdministration(f);
    const env = join(f.root, "production/.env");
    const first = f.lictory(acmeInstall);
    assert.equal(first.status, 0, first.stderr + first.stdout);
    const created = readFileSync(env, "utf8");
    assert.match(created, /^LICTORY_SIGNUP_MODE=invite$/m);
    assert.match(created, /^LICTORY_ALLOWED_EMAIL_DOMAINS=$/m);
    assert.match(created, /^LICTORY_ORGANIZATION_CREATION=administrators$/m);
    // Without administrator details the install asks the server and points to
    // `lictory admin setup` instead of creating anyone.
    assert.deepEqual(
      adminCalls(first.calls).map((call) => call.args[0]),
      ["status"],
    );
    assert.deepEqual(adminCalls(first.calls)[0]!.exec, [
      "production",
      "exec",
      "-T",
      "api",
      "node",
    ]);
    assert.match(first.stdout, /sudo lictory admin setup/);
    assert.match(
      first.stdout,
      /people join when an administrator invites them/,
    );
    assert.doesNotMatch(first.stdout, /create the first account/i);

    const closed = f.lictory([
      ...acmeInstall,
      "--signup-mode",
      "closed",
      "--allowed-email-domains",
      "Example.test, corp.example.test",
      "--organization-creation",
      "everyone",
    ]);
    assert.equal(closed.status, 0, closed.stderr + closed.stdout);
    const changed = readFileSync(env, "utf8");
    assert.match(changed, /^LICTORY_SIGNUP_MODE=closed$/m);
    assert.match(
      changed,
      /^LICTORY_ALLOWED_EMAIL_DOMAINS=example\.test,corp\.example\.test$/m,
    );
    assert.match(changed, /^LICTORY_ORGANIZATION_CREATION=everyone$/m);
    assert.match(closed.stdout, /only instance administrators create accounts/);
  },
);

void test(
  "install creates the first administrator, the password only on stdin",
  slow,
  (t) => {
    const f = bootstrapped(t);
    stubAdministration(f);
    const password = "Correct-horse-battery-9";
    const install = f.lictory(
      [
        ...acmeInstall,
        "--admin-email",
        "ada@example.test",
        "--admin-name",
        "Ada Lovelace",
        "--organization",
        "Acme Corp",
      ],
      { LICTORY_ADMIN_PASSWORD: password },
    );
    assert.equal(install.status, 0, install.stderr + install.stdout);
    const calls = adminCalls(install.calls);
    assert.deepEqual(
      calls.map((call) => call.args),
      [
        ["status", "--json"],
        [
          "setup",
          "--organization",
          "Acme Corp",
          "--name",
          "Ada Lovelace",
          "--email",
          "ada@example.test",
          "--organization-handle",
          "acme-corp",
          "--password-stdin",
          "--json",
        ],
      ],
    );
    assert.equal(calls[1]!.stdin, `${password}\n`);
    for (const call of install.calls)
      assert.ok(!call.args.some((arg) => arg.includes(password)), call.name);
    assert.match(
      install.stdout,
      /ada@example\.test is the instance administrator/,
    );
    assert.match(
      install.stdout,
      /Sign in at https:\/\/lictory\.example\.test as ada@example\.test/,
    );
    assert.match(install.stdout, /https:\/\/lictory\.example\.test\/admin/);

    // Once an administrator exists, installs leave administration alone.
    const again = f.lictory(acmeInstall, { FAKE_ADMINS: "1" });
    assert.equal(again.status, 0, again.stderr + again.stdout);
    assert.deepEqual(
      adminCalls(again.calls).map((call) => call.args[0]),
      ["status"],
    );
    assert.match(again.stdout, /1 instance administrator\(s\) already exist/);

    // A password the server would refuse is caught before it is sent.
    const weak = f.lictory(
      [
        ...acmeInstall,
        "--admin-email",
        "ada@example.test",
        "--admin-name",
        "Ada",
        "--organization",
        "Acme",
      ],
      { LICTORY_ADMIN_PASSWORD: "short" },
    );
    assert.equal(weak.status, 0, weak.stderr + weak.stdout);
    assert.match(
      weak.stderr,
      /LICTORY_ADMIN_PASSWORD: use 10 to 64 characters/,
    );
    assert.ok(!adminCalls(weak.calls).some((call) => call.args[0] === "setup"));
  },
);

void test("lictory ai setup saves the settings and reports what the server saved", (t) => {
  const f = bootstrapped(t);
  stubAdministration(f);
  mkdirSync(join(f.root, "production"), { recursive: true });
  writeFileSync(
    join(f.root, "production/.env"),
    "APP_HOST=lictory.example.test\n",
    { mode: 0o600 },
  );
  const setup = f.lictory(
    [
      "ai",
      "setup",
      "--yes",
      "--no-test",
      "--provider",
      "mistral",
      "--model",
      "mistral-small-latest",
      "--dictation",
      "none",
    ],
    { FAKE_ADMINS: "1", LICTORY_AI_API_KEY: "mistral-secret" },
  );
  assert.equal(setup.status, 0, setup.stderr + setup.stdout);
  const save = adminCalls(setup.calls).find((c) => c.args[0] === "ai-save")!;
  // The key travels on stdin, never as an argument.
  assert.ok(!save.args.join(" ").includes("mistral-secret"));
  assert.deepEqual(JSON.parse(save.stdin), {
    text: {
      provider: "mistral",
      model: "mistral-small-latest",
      apiKey: "mistral-secret",
    },
    transcription: null,
  });
  // The summary is the save's answer, not an earlier command's output.
  assert.match(setup.stdout, /Mistral \(cloud\) · model mistral-small-latest/);

  // The explicit AI check requires a model even when Factory can run.
  const check = f.lictory(["ai", "check"], { FAKE_ADMINS: "1" });
  assert.equal(check.status, 1);
  assert.match(check.stderr, /No AI model is connected.*sudo lictory ai setup/);
  const json = f.lictory(["ai", "check", "--json"], { FAKE_ADMINS: "1" });
  assert.equal(json.status, 1);
});

void test("lictory admin passes commands to the api container", (t) => {
  const f = bootstrapped(t);
  stubAdministration(f);
  mkdirSync(join(f.root, "production"), { recursive: true });
  writeFileSync(
    join(f.root, "production/.env"),
    "APP_HOST=lictory.example.test\n",
    { mode: 0o600 },
  );
  const grant = f.lictory(["admin", "grant", "Grace@Example.test"]);
  assert.equal(grant.status, 0, grant.stderr + grant.stdout);
  assert.deepEqual(adminCalls(grant.calls)[0]!.args, [
    "grant-admin",
    "grace@example.test",
    "--json",
  ]);
  assert.match(
    grant.stdout,
    /<grace@example\.test> is an instance administrator/,
  );

  // Server refusals reach the operator as they are.
  const revoke = f.lictory(["admin", "revoke", "grace@example.test", "--yes"], {
    FAKE_ADMIN_ERROR: "Grace Hopper is the last active instance administrator.",
  });
  assert.equal(revoke.status, 1);
  assert.match(revoke.stderr, /last active instance administrator/);

  // Without a terminal, a removal needs --yes.
  const unconfirmed = f.lictory(["admin", "revoke", "grace@example.test"]);
  assert.equal(unconfirmed.status, 1);
  assert.match(unconfirmed.stderr, /pass --yes/);
  assert.deepEqual(adminCalls(unconfirmed.calls), []);

  const reset = f.lictory(["admin", "set-password", "grace@example.test"], {
    LICTORY_USER_PASSWORD: "Another-long-password-7",
  });
  assert.equal(reset.status, 0, reset.stderr + reset.stdout);
  const call = adminCalls(reset.calls)[0]!;
  assert.deepEqual(call.args, [
    "set-password",
    "grace@example.test",
    "--password-stdin",
    "--json",
  ]);
  assert.equal(call.stdin, "Another-long-password-7\n");

  const status = f.lictory(["admin", "status"], { FAKE_ADMINS: "2" });
  assert.equal(status.status, 0, status.stderr + status.stdout);
  assert.match(status.stdout, /administrators: 2/);
});

void test("every command explains itself with --help", (t) => {
  const f = bootstrapped(t);
  for (const [args, text] of [
    [
      ["install", "--help"],
      /--database-host[\s\S]*--smtp-host[\s\S]*--backup-age-recipient/,
    ],
    [["help", "upgrade"], /Usage: lictory upgrade \[version\]/],
    [["database", "check", "--help"], /Usage: lictory database check/],
    [["help", "database"], /database setup[\s\S]*docs\.lictory\.com/],
    [["restore", "-h"], /--drill/],
    [["config", "--help"], /set <KEY=value>/],
    [["config", "set", "--help"], /unset <KEY>/],
    [["admin", "grant", "--help"], /Usage: lictory admin <command>/],
    [["ai", "--help"], /lictory help ai setup/],
    [["help", "ai", "setup"], /--no-test[\s\S]*LICTORY_AI_API_KEY/],
    [["ai", "setup", "--help"], /Usage: lictory ai setup/],
    [["help"], /config <command>/],
  ] as const) {
    const result = f.lictory([...args]);
    assert.equal(result.status, 0, args.join(" ") + result.stderr);
    assert.match(result.stdout, text, args.join(" "));
    // An installed server has no repository checkout: guides are links.
    assert.doesNotMatch(result.stdout, /docs\/operations\//, args.join(" "));
    assert.deepEqual(result.calls, [], args.join(" "));
  }
  const adminHelp = f.lictory(["admin", "--help"]);
  assert.doesNotMatch(adminHelp.stdout, /ai-check/);
});

void test(
  "lictory config changes settings, refuses typos and generated secrets, and undoes a change the services reject",
  // About 25 CLI runs, each a full shell start on the stubbed host.
  { timeout: 90_000 },
  (t) => {
    const f = bootstrapped(t);
    const home = join(f.root, "production");
    const installed = f.lictory([...acmeInstall], {
      LICTORY_SMTP_PASSWORD: "first-password",
      LICTORY_EMAIL: "smtp",
      LICTORY_SMTP_HOST: "smtp.example.test",
    });
    assert.equal(installed.status, 0, installed.stderr + installed.stdout);
    const env = () => readFileSync(join(home, ".env"), "utf8");
    const before = env();
    // Applying starts or recreates PostgreSQL first (deploy.sh rolls only
    // the services in front of it).
    const composeLog = join(f.base, "compose.log");
    writeFileSync(
      join(f.root, "bin/lictory-compose"),
      `#!/bin/sh\necho "$*" >> "${composeLog}"\n`,
      { mode: 0o755 },
    );

    // show masks secrets unless asked; get prints one value for scripts.
    const shown = f.lictory(["config", "show"]);
    assert.equal(shown.status, 0, shown.stderr);
    assert.match(shown.stdout, /^APP_HOST=lictory\.example\.test$/m);
    assert.match(shown.stdout, /^SMTP_PASSWORD=\*\*\*\*$/m);
    assert.doesNotMatch(shown.stdout, /first-password/);
    const json = f.lictory(["config", "show", "--json", "--reveal"]);
    assert.equal(
      (JSON.parse(json.stdout) as Record<string, string>).SMTP_PASSWORD,
      "first-password",
    );
    assert.equal(
      f.lictory(["config", "get", "SMTP_HOST"]).stdout,
      "smtp.example.test\n",
    );
    assert.equal(f.lictory(["config", "get", "SMTP_USER"]).status, 1);

    // A change is written, keeps a copy of the previous file and is applied.
    const set = f.lictory([
      "config",
      "set",
      "SMTP_HOST=mail.example.test",
      "SMTP_PASSWORD=pa$$ #2",
    ]);
    assert.equal(set.status, 0, set.stderr + set.stdout);
    assert.match(
      set.stdout,
      /SMTP_HOST: smtp\.example\.test -> mail\.example\.test/,
    );
    assert.match(
      set.stdout,
      /SMTP_PASSWORD: \*\*\*\* -> \*\*\*\* \(new value\)/,
    );
    assert.doesNotMatch(set.stdout + set.stderr, /pa\$\$ #2|first-password/);
    assert.match(env(), /^SMTP_PASSWORD='pa\$\$ #2'$/m);
    assert.equal(
      env().replace(/^SMTP_(HOST|PASSWORD)=.*$/gm, ""),
      before.replace(/^SMTP_(HOST|PASSWORD)=.*$/gm, ""),
    );
    assert.deepEqual(
      set.calls
        .filter((call) => call.name === "deploy.sh")
        .map((call) => call.args),
      [["production", "activate", "1.2.3"]],
    );
    assert.equal(
      readFileSync(composeLog, "utf8"),
      "production up -d --wait --wait-timeout 180 postgres\n",
    );
    const backups = readdirSync(home).filter((name) =>
      name.startsWith(".env.backup-"),
    );
    assert.equal(backups.length, 1);
    assert.equal(readFileSync(join(home, backups[0]!), "utf8"), before);
    assert.equal(statSync(join(home, ".env")).mode & 0o777, 0o600);
    assert.ok(!readdirSync(home).some((name) => name.startsWith(".env.edit.")));

    // Typos and generated secrets are refused before anything is written.
    const current = env();
    for (const [args, message] of [
      [
        ["config", "set", "SMPT_HOST=mail.example.test"],
        /SMPT_HOST is not a setting this release reads/,
      ],
      [
        ["config", "set", "BETTER_AUTH_SECRET=short"],
        /changing it means everyone is signed out/,
      ],
      [
        ["config", "set", "LICTORY_APP_PASSWORD=x"],
        /PostgreSQL keeps the role's current password/,
      ],
    ] as const) {
      const refused = f.lictory([...args]);
      assert.equal(refused.status, 65, args.join(" "));
      assert.match(refused.stderr + refused.stdout, message);
      assert.equal(env(), current);
      assert.ok(!refused.calls.some((call) => call.name === "deploy.sh"));
    }
    assert.equal(f.lictory(["config", "set", "smtp_host=x"]).status, 64);
    const forced = f.lictory([
      "config",
      "set",
      "--no-apply",
      "--force",
      "LICTORY_SCRATCH=1",
    ]);
    assert.equal(forced.status, 0, forced.stderr);
    assert.match(env(), /^LICTORY_SCRATCH=1$/m);
    assert.ok(!forced.calls.some((call) => call.name === "deploy.sh"));
    assert.match(forced.stdout, /lictory config apply/);

    // Settings the services reject are undone and the previous ones applied.
    const good = env();
    const rejected = f.lictory(["config", "set", "SMTP_PORT=2525"], {
      FAKE_ACTIVATE_FAILS_WITH: "SMTP_PORT=2525",
    });
    assert.equal(rejected.status, 1);
    assert.match(rejected.stderr, /runs with the previous ones/);
    assert.equal(env(), good);
    assert.deepEqual(
      rejected.calls
        .filter((call) => call.name === "deploy.sh")
        .map((call) => call.args),
      [
        ["production", "activate", "1.2.3"],
        ["production", "activate", "1.2.3"],
      ],
    );

    // A hand edit made while the failed change was applied is not undone.
    const edited = f.lictory(["config", "set", "SMTP_PORT=2526"], {
      FAKE_ACTIVATE_FAILS_WITH: "SMTP_PORT=2526",
      FAKE_ACTIVATE_EDITS: "LEGAL_TERMS_URL=https://example.test/terms\n",
    });
    assert.equal(edited.status, 1);
    assert.match(edited.stderr, /changed meanwhile, so it was left as it is/);
    assert.match(env(), /^LEGAL_TERMS_URL=https:\/\/example\.test\/terms$/m);
    assert.match(env(), /^SMTP_PORT=2526$/m);
    writeFileSync(join(home, ".env"), good);

    // Another settings change holds the lock: nothing is written.
    writeFileSync(join(f.base, "fake-bin/flock"), "#!/bin/sh\nexit 1\n", {
      mode: 0o755,
    });
    const busy = f.lictory(["config", "set", "SMTP_PORT=2600"]);
    assert.equal(busy.status, 75);
    assert.match(
      busy.stderr,
      /Another change to the settings of production is running/,
    );
    assert.equal(env(), good);
    writeFileSync(join(f.base, "fake-bin/flock"), "#!/bin/sh\nexit 0\n", {
      mode: 0o755,
    });

    // Two changes within a second keep two backups.
    const count = () =>
      readdirSync(home).filter((name) => name.startsWith(".env.backup-"))
        .length;
    const before2 = count();
    assert.equal(
      f.lictory(["config", "set", "--no-apply", "SMTP_PORT=2601"]).status,
      0,
    );
    assert.equal(
      f.lictory(["config", "set", "--no-apply", "SMTP_PORT=2602"]).status,
      0,
    );
    assert.equal(count(), before2 + 2);

    // unset clears a setting; apply re-activates after a hand edit.
    assert.equal(
      f.lictory(["config", "unset", "--no-apply", "LICTORY_SCRATCH"]).status,
      0,
    );
    assert.match(env(), /^LICTORY_SCRATCH=$/m);
    const applied = f.lictory(["config", "apply"]);
    assert.equal(applied.status, 0, applied.stderr);
    assert.deepEqual(
      applied.calls
        .filter((call) => call.name === "deploy.sh")
        .map((call) => call.args),
      [["production", "activate", "1.2.3"]],
    );
  },
);

void test(
  "settings behind a symbolic link are refused instead of being replaced",
  slow,
  (t) => {
    const f = bootstrapped(t);
    assert.equal(f.lictory([...acmeInstall]).status, 0);
    const home = join(f.root, "production");
    const target = join(f.base, "managed.env");
    writeFileSync(target, readFileSync(join(home, ".env")), { mode: 0o600 });
    rmSync(join(home, ".env"));
    symlinkSync(target, join(home, ".env"));
    for (const args of [
      ["config", "set", "SMTP_PORT=2525"],
      ["install", "--yes", "--ignore-requirements", "--signup-mode", "closed"],
    ]) {
      const refused = f.lictory(args);
      assert.equal(refused.status, 64, args.join(" "));
      assert.match(refused.stderr, /is a symbolic link/);
      assert.ok(lstatSync(join(home, ".env")).isSymbolicLink());
    }
    assert.equal(
      f.lictory(["config", "get", "APP_HOST"]).stdout,
      "lictory.example.test\n",
    );
  },
);

void test(
  "lictory backup list shows the stored backups with the keys restore takes",
  slow,
  (t) => {
    const f = bootstrapped(t);
    const installed = f.lictory([
      ...acmeInstall.filter((arg) => arg !== "none" && arg !== "--backup"),
      "--backup-age-recipient",
      recipient,
    ]);
    assert.equal(installed.status, 0, installed.stderr + installed.stdout);
    // The ops container answers list-backups.sh with FAKE_BACKUPS.
    writeFileSync(
      join(f.root, "bin/lictory-compose"),
      `#!/bin/sh\nprintf '%s' "$FAKE_BACKUPS"\n`,
      { mode: 0o755 },
    );
    const backups = [
      {
        key: "production/manual/lictory-production-20261105T120000Z-manual.dump.age",
        kind: "manual",
        name: "lictory-production-20261105T120000Z-manual.dump.age",
        bytes: 1_520_000,
        modified: "2026-11-05T12:00:12Z",
        encrypted: true,
      },
    ];
    const listed = f.lictory(["backup", "list"], {
      FAKE_BACKUPS: JSON.stringify(backups),
    });
    assert.equal(listed.status, 0, listed.stderr);
    assert.match(
      listed.stdout,
      /manual +2026-11-05 12:00 +1\.5 MB +production\/manual\/lictory-production-20261105T120000Z-manual\.dump\.age/,
    );
    assert.match(listed.stdout, /sudo lictory restore <identity-file> <key>/);
    const json = f.lictory(["backup", "list", "--json"], {
      FAKE_BACKUPS: JSON.stringify(backups),
    });
    assert.deepEqual(JSON.parse(json.stdout), backups);
    const none = f.lictory(["backup", "list"], { FAKE_BACKUPS: "[]" });
    assert.match(none.stdout, /No backups of production in local yet/);
    assert.equal(f.lictory(["backup", "lst"]).status, 64);
  },
);

void test("lictory support-bundle collects a redacted archive", slow, (t) => {
  const f = bootstrapped(t);
  const installed = f.lictory([...acmeInstall], {
    LICTORY_EMAIL: "smtp",
    LICTORY_SMTP_HOST: "smtp.example.test",
    LICTORY_SMTP_PASSWORD: "smtp-secret-1234",
  });
  assert.equal(installed.status, 0, installed.stderr + installed.stdout);
  const env = readFileSync(join(f.root, "production/.env"), "utf8");
  const authSecret = /^BETTER_AUTH_SECRET=(.*)$/m.exec(env)![1]!;
  // A short secret is redacted too.
  writeFileSync(
    join(f.root, "production/.env"),
    env + "RESEND_API_KEY=tiny!\n",
  );
  // Service logs that leak a secret, an address and a token.
  writeFileSync(
    join(f.root, "bin/lictory-compose"),
    `#!/bin/sh
case "$*" in *" logs "*) echo "api | session for grace@example.test signed with ${authSecret}"
  echo "api | smtp login smtp-secret-1234 refused; Authorization: Bearer abc.def-ghi"
  echo "worker | resend key tiny! rejected; Authorization: BEARER   XYZ-987" ;; esac
`,
    { mode: 0o755 },
  );
  const out = join(f.base, "bundle.tar.gz");
  const result = f.lictory([
    "support-bundle",
    "--output",
    out,
    "--since",
    "2h",
  ]);
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.equal(statSync(out).mode & 0o777, 0o600);
  const extracted = join(f.base, "extracted");
  mkdirSync(extracted);
  assert.equal(spawnSync("tar", ["-xzf", out, "-C", extracted]).status, 0);
  const [folder] = readdirSync(extracted);
  const dir = join(extracted, folder!);
  for (const file of [
    "README.txt",
    "host.txt",
    "status.json",
    "doctor.txt",
    "settings.txt",
    "logs/api.log",
  ])
    assert.ok(existsSync(join(dir, file)), file);
  const api = readFileSync(join(dir, "logs/api.log"), "utf8");
  assert.match(api, /session for \[email\] signed with \[redacted\]/);
  assert.match(
    api,
    /smtp login \[redacted\] refused; Authorization: Bearer \[redacted\]/,
  );
  const everything = spawnSync(
    "sh",
    ["-c", `cat "${dir}"/*.* "${dir}"/logs/*`],
    {
      encoding: "utf8",
    },
  ).stdout;
  assert.ok(!everything.includes(authSecret));
  assert.ok(!everything.includes("smtp-secret-1234"));
  assert.ok(!everything.includes("tiny!"));
  assert.ok(!everything.includes("XYZ-987"));
  assert.match(
    readFileSync(join(dir, "settings.txt"), "utf8"),
    /^SMTP_PASSWORD=\*\*\*\*$/m,
  );
  assert.equal(f.lictory(["support-bundle", "--since", "2d"]).status, 64);
});

void test(
  "lictory restore names the backup it will use and refuses one that cannot work",
  slow,
  (t) => {
    const f = bootstrapped(t);
    const installed = f.lictory([
      ...acmeInstall.filter((arg) => arg !== "none" && arg !== "--backup"),
      "--backup-age-recipient",
      recipient,
    ]);
    assert.equal(installed.status, 0, installed.stderr + installed.stdout);
    writeFileSync(
      join(f.root, "bin/lictory-compose"),
      `#!/bin/sh\nprintf '%s' "$FAKE_BACKUPS"\n`,
      { mode: 0o755 },
    );
    writeFileSync(
      join(f.root, "bin/lictory-restore-drill"),
      `#!/bin/sh\necho "drill $*"\n`,
      { mode: 0o755 },
    );
    const key =
      "production/daily/lictory-production-20261104T023000Z-scheduled.dump.age";
    const backups = JSON.stringify([
      {
        key,
        kind: "daily",
        name: key.split("/").at(-1),
        bytes: 2_100_000,
        modified: "2026-11-04T02:30:41Z",
        encrypted: true,
      },
    ]);
    const identity = join(f.base, "identity.txt");
    writeFileSync(identity, "AGE-SECRET-KEY-1TEST\n", { mode: 0o600 });

    const drill = f.lictory(["restore", identity, "latest", "--drill"], {
      FAKE_BACKUPS: backups,
    });
    assert.equal(drill.status, 0, drill.stderr + drill.stdout);
    assert.match(
      drill.stdout,
      new RegExp(`Backup +${key.replace(/\./g, "\\.")}`),
    );
    assert.match(drill.stdout, /Taken +2026-11-04 02:30 UTC \(daily\)/);
    assert.match(drill.stdout, /Size +2\.1 MB/);
    // "latest" is resolved once: the drill gets the key that was shown.
    assert.ok(
      drill.stdout.includes(`drill production`) &&
        drill.stdout.includes(` ${key}`),
    );
    assert.doesNotMatch(drill.stdout, /drill production .* latest$/m);

    for (const [args, message] of [
      [["restore", "none", "latest", "--yes"], /That backup is encrypted/],
      [
        [
          "restore",
          identity,
          "production/daily/lictory-production-20260101T000000Z-scheduled.dump.age",
          "--drill",
        ],
        /There is no backup production\/daily\/.*lictory backup list/,
      ],
    ] as const) {
      const refused = f.lictory([...args], { FAKE_BACKUPS: backups });
      assert.equal(refused.status, 1, args.join(" "));
      assert.match(refused.stderr, message);
      assert.ok(!refused.stdout.includes("drill production"));
    }
    const empty = f.lictory(["restore", identity, "latest", "--drill"], {
      FAKE_BACKUPS: "[]",
    });
    assert.match(empty.stderr, /There is no backup of production in local yet/);
  },
);

void test(
  "lictory uninstall keeps data by default; --purge backs up off the server, then deletes",
  slow,
  (t) => {
    const f = bootstrapped(t);
    const home = join(f.root, "production");
    const installed = f.lictory([...acmeInstall]);
    assert.equal(installed.status, 0, installed.stderr + installed.stdout);
    const log = join(f.base, "host.log");
    for (const tool of ["lictory-compose", "lictory-backup"])
      writeFileSync(
        join(f.root, "bin", tool),
        `#!/bin/sh\necho "${tool} $*" >> "${log}"\n[ -z "$FAKE_BACKUP_FAILS" ] || [ "${tool}" != lictory-backup ] || exit 1\n`,
        { mode: 0o755 },
      );
    const host = () => {
      const lines = existsSync(log)
        ? readFileSync(log, "utf8").trim().split("\n")
        : [];
      rmSync(log, { force: true });
      return lines;
    };

    // Without --yes on no terminal, nothing happens.
    assert.equal(f.lictory(["uninstall"]).status, 1);
    assert.deepEqual(host(), []);

    const stopped = f.lictory(["uninstall", "--yes"]);
    assert.equal(stopped.status, 0, stopped.stderr + stopped.stdout);
    assert.deepEqual(host(), [
      "lictory-compose production down --remove-orphans",
    ]);
    assert.ok(existsSync(join(home, ".env")));
    assert.match(stopped.stdout, /sudo lictory config apply/);
    // The documented restart brings PostgreSQL back before the release.
    const restarted = f.lictory(["config", "apply"]);
    assert.equal(restarted.status, 0, restarted.stderr + restarted.stdout);
    assert.deepEqual(host(), [
      "lictory-compose production up -d --wait --wait-timeout 180 postgres",
    ]);

    // Backups inside the environment's directory are not "off the server":
    // no final backup that the purge would delete, and a warning instead.
    writeFileSync(
      join(home, ".env"),
      readFileSync(join(home, ".env"), "utf8").replace(
        /^BACKUP_TARGET=.*$/m,
        "BACKUP_TARGET=local",
      ) + "BACKUP_LOCAL_PATH=backups\n",
    );
    const insideTarget = f.lictory(["uninstall", "--purge"]);
    assert.equal(insideTarget.status, 1); // no terminal, no --yes: nothing happens
    assert.match(
      insideTarget.stderr,
      /backups are in .*\/production\/backups, inside .*production, and are deleted too/,
    );
    assert.doesNotMatch(insideTarget.stdout, /A final backup goes to/);
    assert.deepEqual(host(), []);

    // Off-server backups: a failed final backup deletes nothing.
    writeFileSync(
      join(home, ".env"),
      readFileSync(join(home, ".env"), "utf8").replace(
        /^BACKUP_TARGET=.*$/m,
        "BACKUP_TARGET=s3",
      ),
    );
    const failed = f.lictory(["uninstall", "--purge", "--yes"], {
      FAKE_BACKUP_FAILS: "1",
    });
    assert.equal(failed.status, 1);
    assert.match(failed.stderr, /final backup failed, so nothing was deleted/);
    assert.deepEqual(host(), ["lictory-backup production manual"]);
    assert.ok(existsSync(join(home, ".env")));

    const purged = f.lictory(["uninstall", "--purge", "--yes"]);
    assert.equal(purged.status, 0, purged.stderr + purged.stdout);
    assert.deepEqual(host(), [
      "lictory-backup production manual",
      "lictory-compose production down --volumes --remove-orphans",
    ]);
    assert.ok(!existsSync(home));
    assert.match(purged.stdout, /No environment is left/);
    assert.ok(existsSync(join(f.root, "bin/lictory")));
  },
);

void test(
  "lictory doctor --json reports every check for monitoring",
  slow,
  (t) => {
    const f = bootstrapped(t);
    const installed = f.lictory([...acmeInstall]);
    assert.equal(installed.status, 0, installed.stderr + installed.stdout);
    stubAdministration(f);
    const text = f.lictory(["doctor"]);
    const json = f.lictory(["doctor", "--json"]);
    // The fake deploy.sh reports no services, so both fail the same way.
    assert.equal(text.status, 1);
    assert.equal(json.status, 1);
    const report = JSON.parse(json.stdout) as {
      environment: string;
      healthy: boolean;
      failures: number;
      warnings: number;
      checks: { status: string; section: string; message: string }[];
    };
    assert.equal(report.environment, "production");
    assert.equal(report.healthy, false);
    assert.equal(
      report.failures,
      report.checks.filter((check) => check.status === "fail").length,
    );
    assert.match(
      text.stdout,
      new RegExp(
        `${report.failures} failure\\(s\\), ${report.warnings} warning\\(s\\)`,
      ),
    );
    assert.ok(
      report.checks.some(
        (check) =>
          check.status === "warn" &&
          check.message.includes("Factory machines can run without") &&
          check.message.includes("Work & Spaces"),
      ),
    );
    assert.ok(
      report.checks.some(
        (check) => check.section === "Host" && check.message === "Linux",
      ),
    );
    assert.ok(
      report.checks.some(
        (check) =>
          check.status === "warn" &&
          check.message.includes("Backups are disabled"),
      ),
    );
  },
);

void test(
  "a live restore checks the backup before stopping anything, holds the lock and undoes a failed cutover",
  slow,
  (t) => {
    const f = bootstrapped(t);
    const installed = f.lictory([
      ...acmeInstall.filter((arg) => arg !== "none" && arg !== "--backup"),
      "--backup-age-recipient",
      recipient,
    ]);
    assert.equal(installed.status, 0, installed.stderr + installed.stdout);
    const log = join(f.base, "compose.log");
    // The ops container: lists backups, checks one (RESTORE_CHECK_ONLY) and
    // restores it; FAKE_CHECK_FAILS / FAKE_RESTORE_FAILS make a step fail.
    writeFileSync(
      join(f.root, "bin/lictory-compose"),
      `#!/bin/sh
echo "compose $*" >> "${log}"
case "$*" in
  *list-backups.sh*) printf '%s' "$FAKE_BACKUPS" ;;
  *"config --format json"*) echo '{"services":{"postgres":{"image":"postgres:17"}}}' ;;
  *"grep -q RESTORE_CHECK_ONLY"*) exit 0 ;;
  *RESTORE_CHECK_ONLY=1*) [ -z "$FAKE_CHECK_FAILS" ] || { echo "age: no identity matched any of the recipients" >&2; exit 1; } ;;
  *verify.sh*) [ -z "$FAKE_RESTORE_FAILS" ] || exit 1 ;;
esac
`,
      { mode: 0o755 },
    );
    const steps = () => {
      const lines = existsSync(log)
        ? readFileSync(log, "utf8").trim().split("\n")
        : [];
      rmSync(log, { force: true });
      return lines
        .map((line) =>
          line.includes("RESTORE_CHECK_ONLY=1")
            ? "check"
            : line.includes("verify.sh")
              ? "restore"
              : line.includes(" stop proxy")
                ? "stop"
                : line.includes(" create postgres")
                  ? "recreate"
                  : null,
        )
        .filter(Boolean);
    };
    const key =
      "production/daily/lictory-production-20261104T023000Z-scheduled.dump.age";
    const backups = JSON.stringify([
      {
        key,
        kind: "daily",
        name: key.split("/").at(-1),
        bytes: 2_100_000,
        modified: "2026-11-04T02:30:41Z",
        encrypted: true,
      },
    ]);
    const identity = join(f.base, "identity.txt");
    writeFileSync(identity, "AGE-SECRET-KEY-1TEST\n", { mode: 0o600 });
    const restore = (extra: Record<string, string> = {}) =>
      f.lictory(["restore", identity, "latest", "--yes"], {
        FAKE_BACKUPS: backups,
        ...extra,
      });
    const activations = (calls: { name: string; args: string[] }[]) =>
      calls
        .filter((call) => call.name === "deploy.sh")
        .map((call) => call.args.slice(1).join(" "));

    // A backup that cannot be decrypted is found before the services stop.
    const unreadable = restore({ FAKE_CHECK_FAILS: "1" });
    assert.equal(unreadable.status, 1);
    assert.match(
      unreadable.stderr,
      /cannot be restored \(see above\); nothing was changed/,
    );
    assert.deepEqual(steps(), ["check"]);
    assert.deepEqual(activations(unreadable.calls), []);

    // Another deployment holds the lock: nothing starts.
    writeFileSync(join(f.base, "fake-bin/flock"), "#!/bin/sh\nexit 1\n", {
      mode: 0o755,
    });
    const busy = restore();
    assert.equal(busy.status, 75);
    assert.match(busy.stderr, /Another deployment of production is running/);
    assert.deepEqual(steps(), []);
    writeFileSync(join(f.base, "fake-bin/flock"), "#!/bin/sh\nexit 0\n", {
      mode: 0o755,
    });

    // The restore itself fails after the old volume is gone: the kept copy
    // goes back and the release starts on it again.
    const failed = restore({ FAKE_RESTORE_FAILS: "1" });
    assert.equal(failed.status, 1);
    assert.match(failed.stderr, /runs 1\.2\.3 on its previous database again/);
    assert.deepEqual(steps(), ["check", "stop", "restore", "recreate"]);
    assert.deepEqual(activations(failed.calls), ["activate 1.2.3"]);
    const copies = failed.calls.filter(
      (call) => call.name === "docker" && call.args.includes("cp"),
    );
    assert.equal(copies.length, 2); // keep the database, then put it back
    assert.match(
      copies[1]!.args.join(" "),
      /postgres_data-before-restore-.*:\/from:ro/,
    );

    // Copying the current database fails (a full disk): nothing changed, and
    // PostgreSQL is started before the release.
    const copyFailed = restore({ FAKE_COPY_FAILS: "1" });
    assert.equal(copyFailed.status, 1);
    assert.match(
      copyFailed.stderr,
      /is the disk full\?\); nothing was changed/,
    );
    assert.match(
      copyFailed.stderr,
      /stopped before changing the database; production runs 1\.2\.3 again/,
    );
    const afterCopy = readFileSync(log, "utf8");
    assert.match(
      afterCopy,
      /compose production up -d --wait --wait-timeout 180 postgres/,
    );
    steps();
    assert.deepEqual(activations(copyFailed.calls), ["activate 1.2.3"]);

    // After the cutover, the failed restore's volume cannot be removed: the
    // kept copy is never copied over it, and the manual steps are printed.
    const stuck = restore({
      FAKE_RESTORE_FAILS: "1",
      FAKE_VOLUME_STAYS_AFTER: join(f.base, "volume-removed"),
    });
    assert.equal(stuck.status, 1);
    assert.match(
      stuck.stderr,
      /Putting it back failed too\. The previous database is intact/,
    );
    assert.match(stuck.stdout, /it must be gone before the next step/);
    const stuckCopies = stuck.calls.filter(
      (call) => call.name === "docker" && call.args.includes("cp"),
    );
    assert.equal(stuckCopies.length, 1); // only the copy kept before the cutover
    assert.deepEqual(activations(stuck.calls), []);
    steps();

    // A successful restore migrates and activates inside the held lock.
    const restored = restore();
    assert.equal(restored.status, 0, restored.stderr + restored.stdout);
    // The check and the restore use the backup the preview showed.
    const pinned = readFileSync(log, "utf8");
    assert.ok(
      pinned.includes(`check ${key}`) && pinned.includes(`restore ${key}`),
    );
    assert.deepEqual(steps(), ["check", "stop", "restore"]);
    assert.deepEqual(activations(restored.calls), [
      "migrate 1.2.3",
      "activate 1.2.3",
    ]);
    assert.match(restored.stdout, /Restored\. Check the data/);
  },
);

// Each config command decodes every setting of .env, which takes seconds on a
// busy machine: these tests share one concern each so that none comes near
// its budget.
void test(
  "settings an install does not mention are kept across installs",
  slow,
  (t) => {
    const f = bootstrapped(t);
    const home = join(f.root, "production");
    const first = f.lictory(
      [
        ...acmeInstall,
        "--storage",
        "s3",
        "--s3-endpoint",
        "https://minio.example.test",
        "--s3-bucket",
        "attachments",
        "--s3-access-key-id",
        "lictory",
        "--s3-force-path-style",
        "true",
      ],
      { LICTORY_S3_SECRET_ACCESS_KEY: "minio-secret" },
    );
    assert.equal(first.status, 0, first.stderr + first.stdout);
    assert.match(
      readFileSync(join(home, ".env"), "utf8"),
      /^S3_FORCE_PATH_STYLE=true$/m,
    );
    // A re-run that does not mention path-style requests keeps them.
    const again = f.lictory([
      "install",
      "--yes",
      "--ignore-requirements",
      "--signup-mode",
      "closed",
    ]);
    assert.equal(again.status, 0, again.stderr + again.stdout);
    assert.match(
      readFileSync(join(home, ".env"), "utf8"),
      /^S3_FORCE_PATH_STYLE=true$/m,
    );
  },
);

void test(
  "settings are read like Compose reads them, and listed, masked and redacted in every form",
  slow,
  (t) => {
    const f = bootstrapped(t);
    const home = join(f.root, "production");
    const installed = f.lictory(acmeInstall);
    assert.equal(installed.status, 0, installed.stderr + installed.stdout);

    // Inline comments, as the reverse-proxy examples used to show them.
    writeFileSync(
      join(home, ".env"),
      readFileSync(join(home, ".env"), "utf8") +
        "LEGAL_TERMS_URL=https://example.test/terms   # our terms\nLEGAL_PRIVACY_URL='https://example.test/#privacy' # quoted\n",
    );
    assert.equal(
      f.lictory(["config", "get", "LEGAL_TERMS_URL"]).stdout,
      "https://example.test/terms\n",
    );
    assert.equal(
      f.lictory(["config", "get", "LEGAL_PRIVACY_URL"]).stdout,
      "https://example.test/#privacy\n",
    );
    // Compose's other forms: export, spaces around =, escapes in quotes.
    writeFileSync(
      join(home, ".env"),
      readFileSync(join(home, ".env"), "utf8") +
        'export LEGAL_TERMS_URL=https://example.test/new\n  SMTP_FROM = "Lictory \\"Ops\\" <ops@example.test>"\n',
    );
    assert.equal(
      f.lictory(["config", "get", "LEGAL_TERMS_URL"]).stdout,
      "https://example.test/new\n",
    );
    assert.equal(
      f.lictory(["config", "get", "SMTP_FROM"]).stdout,
      'Lictory "Ops" <ops@example.test>\n',
    );
    // Every form is listed (and so masked and redacted).
    const listed = f.lictory(["config", "show", "--json"]).stdout;
    assert.equal(
      (JSON.parse(listed) as Record<string, string>).LEGAL_TERMS_URL,
      "https://example.test/new",
    );
    // show reads the whole file in one pass: the values config get decodes.
    const revealed = JSON.parse(
      f.lictory(["config", "show", "--json", "--reveal"]).stdout,
    ) as Record<string, string>;
    assert.deepEqual(
      [revealed.LEGAL_PRIVACY_URL, revealed.SMTP_FROM, revealed.APP_HOST],
      [
        "https://example.test/#privacy",
        'Lictory "Ops" <ops@example.test>',
        f.lictory(["config", "get", "APP_HOST"]).stdout.trim(),
      ],
    );
    writeFileSync(
      join(home, ".env"),
      readFileSync(join(home, ".env"), "utf8") +
        "export RESEND_API_KEY=EXPORTED-SECRET-77\n",
    );
    assert.match(
      f.lictory(["config", "show"]).stdout,
      /^RESEND_API_KEY=\*\*\*\*$/m,
    );
    writeFileSync(
      join(f.root, "bin/lictory-compose"),
      `#!/bin/sh\ncase "$*" in *" logs "*) echo "worker | resend refused EXPORTED-SECRET-77" ;; esac\n`,
      { mode: 0o755 },
    );
    const bundle = join(f.base, "export-bundle.tar.gz");
    assert.equal(f.lictory(["support-bundle", "--output", bundle]).status, 0);
    const unpacked = join(f.base, "export-bundle");
    mkdirSync(unpacked);
    spawnSync("tar", ["-xzf", bundle, "-C", unpacked]);
    const archived = spawnSync(
      "sh",
      ["-c", `cat "${unpacked}"/*/*.* "${unpacked}"/*/logs/*`],
      { encoding: "utf8" },
    ).stdout;
    assert.ok(!archived.includes("EXPORTED-SECRET-77"));
  },
);

void test(
  "changing a setting written as export KEY= changes the value Compose reads, whitespace included",
  slow,
  (t) => {
    const f = bootstrapped(t);
    const home = join(f.root, "production");
    const installed = f.lictory(acmeInstall);
    assert.equal(installed.status, 0, installed.stderr + installed.stdout);
    // Changing a key written as "export KEY=" changes the value Compose reads.
    writeFileSync(
      join(home, ".env"),
      readFileSync(join(home, ".env"), "utf8") +
        "export LEGAL_TERMS_URL=https://example.test/new\n",
    );
    assert.equal(
      f.lictory([
        "config",
        "set",
        "--no-apply",
        "LEGAL_TERMS_URL=https://example.test/v2",
      ]).status,
      0,
    );
    assert.equal(
      f.lictory(["config", "get", "LEGAL_TERMS_URL"]).stdout,
      "https://example.test/v2\n",
    );
    // Leading or trailing whitespace (a tab) survives a round trip.
    assert.equal(
      f.lictory(["config", "set", "--no-apply", "SMTP_PASSWORD=secret\t"])
        .status,
      0,
    );
    assert.equal(
      f.lictory(["config", "get", "SMTP_PASSWORD"]).stdout,
      "secret\t\n",
    );
  },
);

void test(
  "a value that only ends with a quote is literal text, and clearing the quote is a change",
  slow,
  (t) => {
    const f = bootstrapped(t);
    const installed = f.lictory(acmeInstall);
    assert.equal(installed.status, 0, installed.stderr + installed.stdout);

    // A value that only ends with a quote is the literal text (Compose reads
    // it so); clearing the quote is a real change.
    assert.equal(
      f.lictory(["config", "set", "--no-apply", 'SMTP_PASSWORD=a"']).status,
      0,
    );
    assert.equal(f.lictory(["config", "get", "SMTP_PASSWORD"]).stdout, 'a"\n');
    const cleared = f.lictory([
      "config",
      "set",
      "--no-apply",
      "SMTP_PASSWORD=a",
    ]);
    assert.match(
      cleared.stdout,
      /SMTP_PASSWORD: \*\*\*\* -> \*\*\*\* \(new value\)/,
    );
    assert.equal(f.lictory(["config", "get", "SMTP_PASSWORD"]).stdout, "a\n");
  },
);

void test("every host script decodes .env with the same function", () => {
  const copy = (file: string) => {
    const text = readFileSync(join(deploy, file), "utf8");
    const start = text.indexOf(
      "# env_value <file> <key>: the last assignment of <key>, decoded as Docker",
    );
    assert.ok(start >= 0, file);
    // Through the env_value wrapper: env_decode, env_decode_line, env_value.
    const end = text.indexOf("\nenv_value() {", start);
    assert.ok(end > start, file);
    return text.slice(start, text.indexOf("\n", end + 1) + 1);
  };
  const reference = copy("bin/lictory");
  for (const file of [
    "deploy.sh",
    "bin/lictory-backup",
    "bin/lictory-monitor",
    "bin/lictory-restore-drill",
  ])
    assert.equal(copy(file), reference, file);
});

void test(
  "credentials inside an rclone connection string never reach the output",
  slow,
  (t) => {
    const f = bootstrapped(t);
    const remote =
      ":sftp,host=nas.example.test,user=backup,pass=SFTP-SECRET-9f2:lictory";
    const installed = f.lictory(
      [
        ...acmeInstall.filter((arg) => arg !== "none" && arg !== "--backup"),
        "--backup",
        "rclone",
        "--backup-age-recipient",
        recipient,
      ],
      { LICTORY_BACKUP_RCLONE_REMOTE: remote },
    );
    assert.equal(installed.status, 0, installed.stderr + installed.stdout);
    assert.match(
      installed.stdout,
      /rclone :sftp,host=nas\.example\.test,user=backup,pass=\*\*\*\*:lictory/,
    );
    const shown = f.lictory(["config", "show"]);
    assert.match(
      shown.stdout,
      /^BACKUP_RCLONE_REMOTE=:sftp,host=nas\.example\.test,user=backup,pass=\*\*\*\*:lictory$/m,
    );
    const json = f.lictory(["config", "show", "--json"]);
    assert.equal(
      (JSON.parse(json.stdout) as Record<string, string>).BACKUP_RCLONE_REMOTE,
      ":sftp,host=nas.example.test,user=backup,pass=****:lictory",
    );
    writeFileSync(
      join(f.root, "bin/lictory-compose"),
      `#!/bin/sh\ncase "$*" in *" logs "*) echo "ops | rclone: failed to connect with pass SFTP-SECRET-9f2" ;; esac\n`,
      { mode: 0o755 },
    );
    const out = join(f.base, "bundle.tar.gz");
    assert.equal(f.lictory(["support-bundle", "--output", out]).status, 0);
    const dir = join(f.base, "extracted-bundle");
    mkdirSync(dir);
    spawnSync("tar", ["-xzf", out, "-C", dir]);
    const all = spawnSync(
      "sh",
      ["-c", `cat "${dir}"/*/*.* "${dir}"/*/logs/*`],
      { encoding: "utf8" },
    ).stdout;
    // A quoted password with a doubled quote is masked whole.
    const envFile = join(f.root, "production/.env");
    writeFileSync(
      envFile,
      readFileSync(envFile, "utf8").replace(
        /^BACKUP_RCLONE_REMOTE=.*$/m,
        `BACKUP_RCLONE_REMOTE=':sftp,host=nas,pass="first,part""SECOND-SECRET,tail":backups'`,
      ),
    );
    const quoted = f.lictory(["config", "show"]).stdout;
    assert.match(
      quoted,
      /^BACKUP_RCLONE_REMOTE=:sftp,host=nas,pass=\*\*\*\*:backups$/m,
    );
    assert.ok(!quoted.includes("SECOND-SECRET"));
    for (const output of [
      installed.stdout,
      installed.stderr,
      shown.stdout,
      json.stdout,
      all,
    ])
      assert.ok(!output.includes("SFTP-SECRET-9f2"));
  },
);

void test(
  "doctor judges backup age and upgrade reports what actually runs after a failure",
  slow,
  (t) => {
    const f = bootstrapped(t);
    const installed = f.lictory([
      ...acmeInstall.filter((arg) => arg !== "none" && arg !== "--backup"),
      "--backup-age-recipient",
      recipient,
    ]);
    assert.equal(installed.status, 0, installed.stderr + installed.stdout);
    // The ops container's database checks pass; FAKE_LAST_BACKUP is the
    // completion time recorded by the last successful backup.
    writeFileSync(
      join(f.root, "bin/lictory-compose"),
      `#!/bin/sh\ncase "$*" in *checks.sql*) echo "backup | $FAKE_LAST_BACKUP" ;; esac\n`,
      { mode: 0o755 },
    );
    const backupCheck = (when: string) => {
      const report = JSON.parse(
        f.lictory(["doctor", "--json"], { FAKE_LAST_BACKUP: when }).stdout,
      ) as { checks: { status: string; message: string }[] };
      return report.checks.find(
        (check) =>
          check.message.includes("backup") && /last|old/.test(check.message),
      )!;
    };
    const recent = new Date(Date.now() - 2 * 3600_000)
      .toISOString()
      .replace(/\.\d+Z$/, "Z");
    assert.equal(backupCheck(recent).status, "ok");
    const stale = backupCheck("2026-01-01T02:30:00Z");
    assert.equal(stale.status, "warn");
    assert.match(stale.message, /hours old .* more than 30/);

    // A failed upgrade whose recovery also failed does not claim the
    // previous release is serving.
    f.route(
      `${api}/releases/latest`,
      JSON.stringify(githubRelease(f, "1.3.0")),
    );
    const failed = f.lictory(["upgrade", "--yes"], { FAKE_RELEASE_FAILS: "1" });
    assert.equal(failed.status, 1);
    assert.match(
      failed.stderr,
      /did not activate, and production is not healthy now .*Investigate immediately/,
    );
    assert.doesNotMatch(failed.stderr, /keeps its previous images/);
  },
);

void test(
  "lictory status --json adds the address, channel and access policy",
  slow,
  (t) => {
    const f = bootstrapped(t);
    const installed = f.lictory([...acmeInstall]);
    assert.equal(installed.status, 0, installed.stderr + installed.stdout);
    const withoutApi = f.lictory(["status", "--json"]);
    assert.equal(withoutApi.status, 0, withoutApi.stderr);
    const plainStatus = JSON.parse(withoutApi.stdout) as {
      url: string;
      releaseChannel: string;
      access: null;
      activatedAt: string | null;
      backups: { target: string; timer: { active: boolean } | null };
    };
    assert.equal(plainStatus.url, "https://lictory.example.test");
    assert.equal(plainStatus.releaseChannel, "stable");
    assert.equal(plainStatus.access, null);
    assert.equal(plainStatus.backups.target, "none");
    // The timer is reported where systemd runs (the stubbed systemctl says active).
    assert.ok(
      plainStatus.backups.timer === null || plainStatus.backups.timer.active,
    );
    // Piped, the same facts as the terminal panel.
    const piped = f.lictory(["status"]);
    assert.match(piped.stdout, /^url: https:\/\/lictory\.example\.test$/m);
    assert.match(piped.stdout, /^backups: none/m);
    stubAdministration(f);
    const status = JSON.parse(
      f.lictory(["status", "--json"], { FAKE_ADMINS: "1" }).stdout,
    ) as {
      access: { signUpMode: string; administrators: number };
    };
    assert.equal(status.access.signUpMode, "invite");
    assert.equal(status.access.administrators, 1);
  },
);

void test(
  "lictory version lists the tools and every environment's release",
  slow,
  (t) => {
    const f = bootstrapped(t);
    const before = f.lictory(["version", "--json"]);
    assert.deepEqual(JSON.parse(before.stdout), {
      tools: "1.2.3",
      environments: [],
    });
    assert.equal(f.lictory([...acmeInstall]).status, 0);
    const text = f.lictory(["--version"]);
    assert.match(text.stdout, /^lictory tools 1\.2\.3/m);
    assert.match(text.stdout, /^production +1\.2\.3 \(stable\)$/m);
    assert.deepEqual(JSON.parse(f.lictory(["version", "--json"]).stdout), {
      tools: "1.2.3",
      environments: [
        { name: "production", version: "1.2.3", channel: "stable" },
      ],
    });
  },
);

void test("lictory completion bash completes commands, subcommands, environments and settings", (t) => {
  const f = bootstrapped(t);
  mkdirSync(join(f.root, "staging"));
  writeFileSync(
    join(f.root, "staging/.env"),
    "APP_HOST=staging.example.test\n",
  );
  const script = f.lictory(["completion", "bash"]);
  assert.equal(script.status, 0, script.stderr);
  const file = join(f.base, "completion.bash");
  writeFileSync(file, script.stdout);
  const complete = (...words: string[]) =>
    spawnSync(
      "bash",
      [
        "-c",
        `source "$1"; shift; COMP_WORDS=("$@"); COMP_CWORD=$(($# - 1)); _lictory; printf '%s\\n' "\${COMPREPLY[@]}"`,
        "complete",
        file,
        ...words,
      ],
      {
        encoding: "utf8",
        env: { PATH: process.env.PATH, LICTORY_ROOT: f.root },
      },
    )
      .stdout.trim()
      .split("\n");
  assert.deepEqual(complete("lictory", "con"), ["config"]);
  assert.deepEqual(complete("lictory", "config", "s"), ["show", "set"]);
  assert.ok(
    complete("lictory", "config", "set", "SMTP_H").includes("SMTP_HOST"),
  );
  assert.deepEqual(complete("lictory", "status", "--env", "st"), ["staging"]);
  assert.deepEqual(complete("lictory", "logs", "zer"), ["zero-cache"]);
  assert.deepEqual(complete("lictory", "ai", "s"), ["status", "setup"]);
  assert.ok(complete("lictory", "ai", "setup", "--no-t").includes("--no-test"));
  assert.ok(
    complete("lictory", "install", "--smtp-p").includes("--smtp-password"),
  );
});

void test(
  "lictory config rotate replaces a generated secret everywhere it is used",
  { timeout: 90_000 },
  (t) => {
    const f = bootstrapped(t);
    const home = join(f.root, "production");
    assert.equal(f.lictory([...acmeInstall]).status, 0);
    const log = join(f.base, "compose.log");
    const sql = join(f.base, "psql.stdin");
    // PostgreSQL behind lictory-compose: FAKE_ROLES_FAIL makes the role
    // script fail; psql's stdin is kept.
    writeFileSync(
      join(f.root, "bin/lictory-compose"),
      `#!/bin/sh
echo "$*" >> "${log}"
case "$*" in
  *psql*) cat >> "${sql}" ;;
  # FAKE_ROLES_FAIL=<file>: the role script fails once (the file marks it).
  *10-lictory-roles.sh*) [ -z "$FAKE_ROLES_FAIL" ] || [ -e "$FAKE_ROLES_FAIL" ] || { : > "$FAKE_ROLES_FAIL"; exit 1; } ;;
esac
`,
      { mode: 0o755 },
    );
    const value = (key: string) =>
      new RegExp(`^${key}=(.*)$`, "m").exec(
        readFileSync(join(home, ".env"), "utf8"),
      )![1]!;
    const calls = () => {
      const lines = existsSync(log)
        ? readFileSync(log, "utf8").trim().split("\n")
        : [];
      rmSync(log, { force: true });
      return lines;
    };

    // A role password: PostgreSQL gets it first, then the services.
    const before = value("LICTORY_APP_PASSWORD");
    const rotated = f.lictory([
      "config",
      "rotate",
      "LICTORY_APP_PASSWORD",
      "--yes",
    ]);
    assert.equal(rotated.status, 0, rotated.stderr + rotated.stdout);
    assert.match(value("LICTORY_APP_PASSWORD"), /^[0-9a-f]{64}$/);
    assert.notEqual(value("LICTORY_APP_PASSWORD"), before);
    const sequence = calls();
    assert.equal(
      sequence[0],
      "production up -d --wait --wait-timeout 180 postgres",
    );
    assert.equal(
      sequence[1],
      "production exec -T postgres sh /docker-entrypoint-initdb.d/10-lictory-roles.sh",
    );
    // A real login with the new password, which reaches psql only through
    // the environment.
    assert.match(
      sequence[2]!,
      /^production exec -T -e RESTORE_PGPASSWORD postgres sh -c .* login lictory_app$/,
    );
    assert.equal(
      sequence[3],
      "production up -d --wait --wait-timeout 180 postgres",
    );
    assert.deepEqual(
      rotated.calls
        .filter((call) => call.name === "deploy.sh")
        .map((call) => call.args),
      [["production", "activate", "1.2.3"]],
    );
    assert.ok(
      !(rotated.stdout + rotated.stderr).includes(
        value("LICTORY_APP_PASSWORD"),
      ),
    );

    // The superuser: ALTER ROLE on stdin, never as an argument.
    const superuser = f.lictory([
      "config",
      "rotate",
      "POSTGRES_SUPERUSER_PASSWORD",
      "--yes",
    ]);
    assert.equal(superuser.status, 0, superuser.stderr + superuser.stdout);
    assert.equal(
      readFileSync(sql, "utf8"),
      `ALTER ROLE postgres PASSWORD '${value("POSTGRES_SUPERUSER_PASSWORD")}';\n`,
    );
    assert.ok(
      !calls().some((line) =>
        line.includes(value("POSTGRES_SUPERUSER_PASSWORD")),
      ),
    );

    // PostgreSQL refuses: the previous value stays and nothing restarts.
    const kept = value("ZERO_DB_PASSWORD");
    const failed = f.lictory(
      ["config", "rotate", "ZERO_DB_PASSWORD", "--yes"],
      { FAKE_ROLES_FAIL: join(f.base, "roles-failed") },
    );
    assert.equal(failed.status, 1);
    assert.match(failed.stderr, /uses the previous ZERO_DB_PASSWORD again/);
    // The previous value is applied in PostgreSQL again (the role script
    // may have changed it before failing).
    assert.equal(
      calls().filter((line) => line.includes("10-lictory-roles.sh")).length,
      2,
    );
    assert.equal(value("ZERO_DB_PASSWORD"), kept);
    assert.ok(!failed.calls.some((call) => call.name === "deploy.sh"));
    calls();

    // Another deployment holds the lock: nothing changes.
    writeFileSync(join(f.base, "fake-bin/flock"), "#!/bin/sh\nexit 1\n", {
      mode: 0o755,
    });
    const locked = value("LICTORY_OPS_PASSWORD");
    const busy = f.lictory([
      "config",
      "rotate",
      "LICTORY_OPS_PASSWORD",
      "--yes",
    ]);
    assert.equal(busy.status, 75);
    assert.equal(value("LICTORY_OPS_PASSWORD"), locked);
    assert.deepEqual(calls(), []);
    writeFileSync(join(f.base, "fake-bin/flock"), "#!/bin/sh\nexit 0\n", {
      mode: 0o755,
    });

    // Refusals: the credentials key, and the auth secret without its own key.
    assert.equal(
      f.lictory(["config", "rotate", "DELIVERY_CREDENTIALS_KEY", "--yes"])
        .status,
      65,
    );
    const cleared = f.lictory([
      "config",
      "set",
      "--no-apply",
      "--force",
      "DELIVERY_CREDENTIALS_KEY=",
    ]);
    assert.equal(cleared.status, 0, cleared.stderr + cleared.stdout);
    assert.equal(
      f.lictory([
        "config",
        "set",
        "--no-apply",
        "--force",
        "DELIVERY_CREDENTIALS_KEY=",
      ]).status,
      0,
    );
    const auth = f.lictory(["config", "rotate", "BETTER_AUTH_SECRET", "--yes"]);
    assert.equal(auth.status, 65);
    assert.match(auth.stderr, /Set DELIVERY_CREDENTIALS_KEY first/);
    // config set points at rotate for generated secrets.
    assert.match(
      f.lictory(["config", "set", "LICTORY_OPS_PASSWORD=x"]).stdout,
      /sudo lictory config rotate LICTORY_OPS_PASSWORD/,
    );
  },
);

void test(
  "doctor says when the host tools and the environment's release drift apart",
  slow,
  (t) => {
    const f = bootstrapped(t);
    assert.equal(f.lictory([...acmeInstall]).status, 0);
    const tools = join(f.root, "share/bundle/release.env");
    const check = () =>
      (
        JSON.parse(f.lictory(["doctor", "--json"]).stdout) as {
          checks: { status: string; message: string }[];
        }
      ).checks.find((c) => c.message.includes("host tools"));
    // Same release: nothing to say.
    assert.equal(check(), undefined);
    // Tools from a newer release line (another environment was upgraded).
    writeFileSync(
      tools,
      readFileSync(tools, "utf8").replace(
        /^LICTORY_VERSION=.*$/m,
        "LICTORY_VERSION=1.3.0",
      ),
    );
    assert.match(
      check()!.message,
      /another release line than production's 1\.2\.3/,
    );
    // Same line: fine.
    writeFileSync(
      tools,
      readFileSync(tools, "utf8").replace(
        /^LICTORY_VERSION=.*$/m,
        "LICTORY_VERSION=1.2.9",
      ),
    );
    assert.equal(check()!.status, "ok");
    // Older tools than the release.
    writeFileSync(
      tools,
      readFileSync(tools, "utf8").replace(
        /^LICTORY_VERSION=.*$/m,
        "LICTORY_VERSION=1.2.0",
      ),
    );
    assert.match(check()!.message, /older than production's release/);
  },
);

void test("lictory logs reads an incident window with --since", slow, (t) => {
  const f = bootstrapped(t);
  assert.equal(f.lictory([...acmeInstall]).status, 0);
  const log = join(f.base, "compose.log");
  writeFileSync(
    join(f.root, "bin/lictory-compose"),
    `#!/bin/sh\necho "$*" >> "${log}"\n`,
    { mode: 0o755 },
  );
  const last = () => readFileSync(log, "utf8").trim().split("\n").at(-1);
  assert.equal(f.lictory(["logs", "api"]).status, 0);
  assert.equal(last(), "production logs --tail 200 api");
  assert.equal(
    f.lictory(["logs", "worker", "--since", "2h", "--timestamps"]).status,
    0,
  );
  assert.equal(last(), "production logs --since 2h --timestamps worker");
  assert.equal(
    f.lictory(["logs", "--since", "2026-11-05T14:00Z", "--tail", "50"]).status,
    0,
  );
  assert.equal(last(), "production logs --tail 50 --since 2026-11-05T14:00Z");
  const bad = f.lictory(["logs", "--since", "yesterday"]);
  assert.equal(bad.status, 64);
  assert.match(bad.stderr, /--since: a duration such as 30m/);
});

void test("a private repository installs with GITHUB_TOKEN, and says so without one", (t) => {
  const f = fixture(t);
  const release = githubRelease(f, "1.2.3");
  // A private repository: the public asset address answers 404.
  f.route(release.assets[0]!.browser_download_url, "Not Found", 404);
  const authLog = join(f.base, "curl-auth.log");
  const auth = () => readFileSync(authLog, "utf8");

  f.route(`${api}/releases/latest`, JSON.stringify(release));
  const anonymous = f.getSh();
  assert.equal(anonymous.status, 1);
  assert.match(anonymous.stderr, /Could not download release\.env/);

  rmSync(authLog, { force: true });
  const withToken = f.getSh({ GITHUB_TOKEN: "ghp_test-token" });
  assert.equal(withToken.status, 0, withToken.stderr);
  assert.match(
    auth(),
    /^https:\/\/api\.github\.com\/repos\/chricarp\/lictory\/releases\/latest auth$/m,
  );
  assert.match(
    auth(),
    /^https:\/\/api\.github\.com\/repos\/chricarp\/lictory\/releases\/assets\/123 auth$/m,
  );
  // The token is never an argument.
  assert.ok(
    !withToken.calls.some((call) =>
      call.args.join(" ").includes("ghp_test-token"),
    ),
  );

  // Upgrades of a private repository use the token the same way.
  cpSync(join(deploy, "bin/lictory"), join(f.root, "bin/lictory"));
  assert.equal(f.lictory([...acmeInstall]).status, 0);
  const next = githubRelease(f, "1.3.0");
  f.route(next.assets[0]!.browser_download_url, "Not Found", 404);
  f.route(`${api}/releases/latest`, JSON.stringify(next));
  assert.equal(f.lictory(["upgrade", "--yes"]).status, 1);
  const upgraded = f.lictory(["upgrade", "--yes"], {
    GITHUB_TOKEN: "ghp_test-token",
  });
  assert.equal(upgraded.status, 0, upgraded.stderr + upgraded.stdout);
  assert.match(auth(), /releases\/assets\/130 auth$/m);

  // Tracing never shows the token, and curl that would forward it on the
  // storage redirect is refused.
  const traced = f.getSh({ GITHUB_TOKEN: "ghp_test-token" }, ["-x"]);
  assert.equal(traced.status, 0, traced.stderr);
  assert.ok(!traced.stderr.includes("ghp_test-token"));
  const oldCurl = f.getSh({
    GITHUB_TOKEN: "ghp_test-token",
    FAKE_CURL_VERSION: "curl 7.57.0 (x86_64-pc-linux-gnu)",
  });
  assert.equal(oldCurl.status, 1);
  assert.match(
    oldCurl.stderr,
    /curl 7\.57\.0 may send GITHUB_TOKEN .* 7\.58\.0/,
  );

  // A repository GitHub hides (private, no token) names the likely cause.
  f.route(`${api}/releases/latest`, "{}", 404);
  assert.match(
    f.getSh().stderr,
    /If chricarp\/lictory is private, set GITHUB_TOKEN/,
  );
});

void test(
  "a fork's repository and registry stick after the bootstrap",
  slow,
  (t) => {
    const f = bootstrapped(t);
    // get.sh hands the bootstrap the repository and registry it used.
    const recorded = f.lictory(
      [
        "bootstrap",
        "--bundle",
        f.bundle,
        "--release-file",
        join(f.root, "share/bundle/release.env"),
      ],
      {
        LICTORY_REPOSITORY: "acme/lictory-fork",
        LICTORY_IMAGE_REGISTRY: "ghcr.io/acme",
      },
    );
    assert.equal(recorded.status, 0, recorded.stderr);
    // install and later runs are not told again.
    assert.equal(f.lictory([...acmeInstall]).status, 0);
    const env = readFileSync(join(f.root, "production/.env"), "utf8");
    assert.match(env, /^LICTORY_REPOSITORY=acme\/lictory-fork$/m);
    assert.match(env, /^LICTORY_IMAGE_REGISTRY=ghcr\.io\/acme$/m);
    const check = f.lictory(["upgrade", "--yes"]);
    assert.ok(
      check.calls.some(
        (call) =>
          call.name === "curl" &&
          call.args.some((a) =>
            a.startsWith("https://api.github.com/repos/acme/lictory-fork/"),
          ),
      ),
      check.stderr,
    );
  },
);

void test(
  "install with an external database records its connection, takes no backups and uses the administrator URL once",
  slow,
  (t) => {
    const f = bootstrapped(t);
    stubAdministration(f);
    const env = join(f.root, "production/.env");
    const adminUrl =
      "postgresql://admin:synthetic-admin-secret@db.example.test:5432/postgres?sslmode=require";
    const external = [
      ...acmeInstall,
      "--database",
      "external",
      "--database-host",
      "db.example.test",
      "--database-sslmode",
      "require",
    ];
    const installed = f.lictory(external, {
      LICTORY_DATABASE_ADMIN_URL: adminUrl,
    });
    assert.equal(installed.status, 0, installed.stderr + installed.stdout);
    const written = readFileSync(env, "utf8");
    assert.match(written, /^LICTORY_DATABASE=external$/m);
    assert.match(written, /^DATABASE_HOST=db\.example\.test$/m);
    assert.match(written, /^DATABASE_PORT=5432$/m);
    assert.match(written, /^DATABASE_SSLMODE=require$/m);
    assert.match(written, /^BACKUP_TARGET=none$/m);
    assert.ok(!written.includes("synthetic-admin-secret"));
    assert.match(installed.stdout, /external: db\.example\.test:5432/);
    assert.match(installed.stdout, /your database provider's/);
    const deployed = installed.calls.find(
      (call) => call.name === "deploy.sh" && call.args[1] === "release",
    );
    assert.equal(deployed?.databaseAdminUrl, adminUrl);
    assert.ok(
      !installed.calls.some((call) =>
        call.args.join(" ").includes("synthetic-admin-secret"),
      ),
    );

    // Changing something else keeps the installed certificate bundle.
    const ca = join(f.root, "ca.pem");
    writeFileSync(ca, "-----BEGIN CERTIFICATE-----\n");
    const pinned = f.lictory([...external, "--database-ca-file", ca]);
    assert.equal(pinned.status, 0, pinned.stderr);
    const changed = f.lictory([
      "install",
      "--yes",
      "--ignore-requirements",
      "--signup-mode",
      "closed",
    ]);
    assert.equal(changed.status, 0, changed.stderr);
    assert.match(
      readFileSync(env, "utf8"),
      /^DATABASE_CA_FILE=.*\/production\/database-ca\.pem$/m,
    );

    const backup = f.lictory(["backup"]);
    assert.notEqual(backup.status, 0);
    assert.match(backup.stderr, /external database: Lictory takes no backups/);
    const restore = f.lictory(["restore", "none", "latest", "--yes"]);
    assert.notEqual(restore.status, 0);
    assert.match(restore.stderr, /point-in-time recovery/);
    const logs = f.lictory(["logs", "postgres"]);
    assert.equal(logs.status, 64);

    // Moving data between databases is a migration, not a setting.
    const moved = f.lictory([...acmeInstall, "--database", "bundled"]);
    assert.notEqual(moved.status, 0);
    assert.match(moved.stderr, /migration of the data/);
    assert.match(readFileSync(env, "utf8"), /^LICTORY_DATABASE=external$/m);
  },
);

void test("the external database override removes the bundled postgres and encrypts every connection", (t) => {
  if (spawnSync("docker", ["compose", "version"]).status !== 0) {
    t.skip("Docker Compose is not available");
    return;
  }
  const base = mkdtempSync(join(tmpdir(), "lictory-compose-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const created = spawnSync(
    "bash",
    [join(deploy, "provision/new-environment.sh"), "production"],
    {
      env: {
        ...hostEnvironment(),
        LICTORY_ROOT: base,
        LICTORY_ENV_TEMPLATE: join(deploy, "env/self-hosted.env.example"),
      },
      encoding: "utf8",
    },
  );
  assert.equal(created.status, 0, created.stderr);
  const env = join(base, "production/.env");
  writeFileSync(join(base, "release.env"), releaseFile("1.2.3"));
  writeFileSync(
    env,
    readFileSync(env, "utf8") +
      "APP_HOST=lictory.example.test\nACME_EMAIL=ops@example.test\n",
  );
  const render = (extra: string, profiles: string[] = []) => {
    writeFileSync(join(base, "extra.env"), extra);
    return spawnSync(
      "docker",
      [
        "compose",
        "--project-name",
        "lictory-render-test",
        ...profiles.flatMap((profile) => ["--profile", profile]),
        "--file",
        join(deploy, "compose.production.yaml"),
        "--file",
        join(deploy, "compose.external-database.yaml"),
        "--env-file",
        env,
        "--env-file",
        join(base, "release.env"),
        "--env-file",
        join(base, "extra.env"),
        "config",
        "--format",
        "json",
      ],
      { encoding: "utf8", env: dockerEnvironment() },
    );
  };
  // Without a host the override refuses to render.
  const missing = render("LICTORY_DATABASE=external\n");
  assert.notEqual(missing.status, 0);
  assert.match(missing.stderr, /DATABASE_HOST/);

  const result = render(
    "LICTORY_DATABASE=external\nDATABASE_HOST=db.example.test\nDATABASE_CA_FILE=/srv/lictory/production/database-ca.pem\n",
    ["tools", "ops"],
  );
  assert.equal(result.status, 0, result.stderr);
  const config = JSON.parse(result.stdout) as {
    services: Record<
      string,
      {
        environment: Record<string, string>;
        networks: Record<string, unknown>;
        depends_on?: Record<string, unknown>;
        volumes?: { source: string; target: string }[];
      }
    >;
  };
  assert.ok(!("postgres" in config.services));
  for (const name of [
    "migrate",
    "zero-cache",
    "api",
    "worker",
    "collaboration",
    "database",
  ]) {
    const service = config.services[name]!;
    assert.ok("egress" in service.networks, name);
    assert.ok(!("postgres" in (service.depends_on ?? {})), name);
    assert.equal(
      service.environment.NODE_EXTRA_CA_CERTS,
      "/run/lictory/database-ca.pem",
      name,
    );
    assert.ok(
      service.volumes?.some(
        (volume) =>
          volume.source === "/srv/lictory/production/database-ca.pem" &&
          volume.target === "/run/lictory/database-ca.pem",
      ),
      name,
    );
  }
  const urls = [
    config.services.migrate!.environment.DATABASE_MIGRATION_URL!,
    config.services["zero-cache"]!.environment.ZERO_UPSTREAM_DB!,
    config.services["zero-cache"]!.environment.ZERO_CVR_DB!,
    config.services.api!.environment.DATABASE_URL!,
    config.services.worker!.environment.DATABASE_URL!,
    config.services.collaboration!.environment.DATABASE_URL!,
  ];
  for (const url of urls) {
    const parsed = new URL(url);
    assert.equal(parsed.hostname, "db.example.test");
    assert.equal(parsed.searchParams.get("sslmode"), "verify-full");
  }
  assert.equal(
    config.services.migrate!.environment.DATABASE_MIGRATION_TRANSPORT,
    "tls",
  );
  assert.equal(
    config.services.migrate!.environment.DATABASE_MIGRATION_EXPECTED_HOST,
    "db.example.test",
  );
  assert.equal(config.services.ops!.environment.PGHOST, "db.example.test");
  assert.equal(config.services.ops!.environment.LICTORY_DATABASE, "external");
});

void test(
  "install plan collects missing inputs without deploying or disclosing values",
  slow,
  (t) => {
    const f = bootstrapped(t);
    const home = join(f.root, "production");
    const result = f.lictory(
      [
        "install",
        "--plan",
        "--json",
        "--oidc",
        "yes",
        "--email",
        "smtp",
        "--smtp-user",
        "lictory",
        "--ignore-requirements",
      ],
      { LICTORY_OIDC_CLIENT_SECRET: "private-test-value" },
    );
    assert.equal(result.status, 64, result.stderr);
    const parsePlan = (output: string) =>
      JSON.parse(output) as {
        ready: boolean;
        missing: string[];
        changedKeys: string[];
      };
    const plan = parsePlan(result.stdout);
    assert.equal(plan.ready, false);
    assert.deepEqual(plan.missing, [
      "host",
      "acme-email",
      "smtp-host",
      "smtp-password",
      "oidc-issuer",
      "oidc-client-id",
    ]);
    assert.doesNotMatch(result.stdout + result.stderr, /private-test-value/);
    assert.ok(
      result.calls.every(
        ({ name, args }) =>
          name === "docker" &&
          ["version", "compose", "info"].includes(args[0]!),
      ),
    );
    assert.equal(existsSync(join(home, ".env")), false);
    const complete = f.lictory([...acmeInstall, "--plan", "--json"]);
    assert.equal(complete.status, 0, complete.stderr);
    assert.equal(parsePlan(complete.stdout).ready, true);
    assert.equal(existsSync(join(home, ".env")), false);
    // What the installation would refuse later, the preview refuses now.
    const identity = join(f.root, "identity.txt");
    writeFileSync(identity, "taken");
    const taken = f.lictory([
      ...acmeInstall,
      "--plan",
      "--json",
      "--backup",
      "local",
      "--backup-age-recipient",
      "generate",
      "--backup-identity-file",
      identity,
    ]);
    assert.equal(parsePlan(taken.stdout).ready, false, taken.stderr);
    assert.match(taken.stdout, /identity\.txt already exists/);
    const nightly = f.lictory([
      ...acmeInstall,
      "--plan",
      "--json",
      "--version",
      "1.2.4-nightly.20261225.190",
    ]);
    assert.equal(parsePlan(nightly.stdout).ready, false, nightly.stderr);
    assert.match(nightly.stdout, /is not a stable release/);
    assert.equal(
      f.lictory([...acmeInstall, "--plan", "--json", "--deploy-user", "9-x"])
        .status,
      64,
    );
    assert.equal(f.lictory([...acmeInstall, "--json"]).status, 64);
    assert.equal(existsSync(join(home, ".env")), false);

    const installed = f.lictory(acmeInstall);
    assert.equal(installed.status, 0, installed.stderr);
    const file = join(home, ".env");
    const before = readFileSync(file, "utf8");
    const files = readdirSync(home);
    const changes = f.lictory([
      "install",
      "--plan",
      "--json",
      "--ignore-requirements",
      "--signup-mode",
      "closed",
    ]);
    assert.equal(changes.status, 0, changes.stderr);
    assert.ok(
      parsePlan(changes.stdout).changedKeys.includes("LICTORY_SIGNUP_MODE"),
    );
    assert.equal(readFileSync(file, "utf8"), before);
    assert.deepEqual(readdirSync(home), files);
  },
);

void test(
  "CLI reference and operator skill use options exposed by installed help",
  slow,
  (t) => {
    const f = bootstrapped(t);
    const options = (text: string) =>
      [...new Set(text.match(/--[a-z][a-z0-9-]*/g) ?? [])].sort();
    const result = f.lictory(["help", "--json"]);
    assert.equal(result.status, 0, result.stderr);
    const { commands, exitCodes } = JSON.parse(result.stdout) as {
      commands: { name: string; options: string[] }[];
      exitCodes: Record<string, string>;
    };
    const reference = readFileSync(
      join(repository, "apps/docs/content/docs/self-hosting/commands.mdx"),
      "utf8",
    );
    const all = new Set<string>();
    for (const command of commands) {
      const help = f.lictory([...command.name.split(" "), "--help"]);
      assert.equal(help.status, 0, command.name + ": " + help.stderr);
      assert.deepEqual(command.options, options(help.stdout), command.name);
      for (const option of command.options) all.add(option);
    }
    assert.deepEqual(options(reference), [...all].sort());
    for (const code of Object.keys(exitCodes))
      assert.ok(reference.includes("| `" + code + "`"), code);
    const skill = join(repository, "skills/lictory");
    for (const file of [
      "SKILL.md",
      ...readdirSync(join(skill, "references")).map(
        (name) => "references/" + name,
      ),
    ]) {
      // MCP client setup commands belong to Claude Code and Codex.
      const markdown = readFileSync(join(skill, file), "utf8").replace(
        /^(?:claude|codex) mcp .*$/gm,
        "",
      );
      for (const option of options(markdown))
        assert.ok(all.has(option), file + ": " + option);
    }
  },
);
