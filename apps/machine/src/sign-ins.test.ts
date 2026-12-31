import {
  chmodSync,
  existsSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { PassThrough, Writable } from "node:stream";
import { setTimeout as sleep } from "node:timers/promises";
import assert from "node:assert/strict";
import { mock, test } from "node:test";
import {
  contains,
  eventually,
  finishing,
  lacks,
  matches,
  onTestFinished,
} from "@lictory/machine/test/check.test-helper";
import { readConfig } from "@lictory/machine/config";
import { logins, type PlanTool } from "@lictory/machine/logins";
import { processHost } from "@lictory/machine/sandbox/process";
import { SignInGone, SignIns } from "@lictory/machine/sign-ins";
import { folder } from "@lictory/machine/test/host.test-helper";
import { vendors } from "@lictory/machine/test/vendors.test-helper";

finishing();

const never = new AbortController().signal;
function machine() {
  const dir = folder();
  const vendor = vendors(dir);
  const host = processHost({
    dir: join(dir, "attempts"),
    nodeId: "n",
    engine: "none",
  });
  const config = readConfig({
    LICTORY_URL: "http://127.0.0.1:1",
    LICTORY_MACHINE_DIR: dir,
  });
  const files = join(dir, "sign-ins");
  const make = () =>
    new SignIns({ dir: files, config, host, agent: () => null });
  const signIns = make();
  onTestFinished(() => signIns.close());
  return { dir, files, vendor, host, signIns, make };
}
type Machine = ReturnType<typeof machine>;
/** A person who reads the terminal and types what it takes. */
async function signIn(
  { signIns, vendor }: Pick<Machine, "signIns" | "vendor">,
  who = "ada",
  tool: PlanTool = "claude",
  signal = never,
) {
  const typed = new PassThrough();
  let seen = "";
  const out = new Writable({
    write(chunk: Buffer, _, done) {
      seen += chunk.toString();
      if (seen.endsWith("prompted > ")) typed.write(`code-${who}\r`);
      if (seen.includes("enter")) vendor.set({ approved: who });
      done();
    },
  });
  const result = await signIns.terminal(
    { connectionId: "con1", tool },
    { typed, out },
    signal,
  );
  vendor.set({ approved: null });
  return { result, seen };
}
const lend = (m: Pick<Machine, "signIns">, attempt = "att1", signal = never) =>
  m.signIns.lend(
    attempt,
    { connectionId: "con1", serial: m.signIns.report[0]!.serial },
    signal,
  );
const now = (m: Pick<Machine, "signIns">) => m.signIns.report[0];
const looked = (m: Pick<Machine, "signIns">, state = "signed_in") =>
  eventually(() => assert.equal(now(m)?.state, state), 10_000);
const claude = (
  tokens: { refresh: string; access?: string },
  more: object = {},
) =>
  JSON.stringify({
    claudeAiOauth: {
      accessToken: tokens.access ?? "access-of-the-job",
      refreshToken: tokens.refresh,
      expiresAt: Date.now() + 3600_000,
      ...more,
    },
  });
const refreshOf = (login: string) =>
  (JSON.parse(login) as { claudeAiOauth: { refreshToken: string } })
    .claudeAiOauth.refreshToken;

for (const tool of ["claude", "codex", "copilot"] as const)
  void test(`a person signs in to ${tool} in its own terminal, and the login stays in a file of this machine`, async () => {
    const m = machine();
    const { result, seen } = await signIn(m, "ada", tool);
    matches(result, {
      account: /^ada/,
      problem: null,
    });
    assert.match(seen, /https:\/\//);
    assert.partialDeepStrictEqual(now(m), {
      connectionId: "con1",
      state: "signed_in",
      problem: null,
    });
    assert.equal(!!now(m)!.until, tool === "claude");
    const [file] = readdirSync(m.files);
    assert.equal(statSync(join(m.files, file!)).mode & 0o777, 0o600);
    assert.deepEqual(
      existsSync(join(m.dir, "attempts")) &&
        readdirSync(join(m.dir, "attempts")),
      [],
    );
    // Nothing Lictory hears has a token in it.
    const said = JSON.stringify(m.signIns.report);
    for (const token of Object.keys(m.vendor.tokens)) lacks(said, token);
  });

for (const [tool, limits, used] of [
  ["claude", { five_hour: { utilization: 30 } }, 30],
  ["codex", { primary: { usedPercent: 70 } }, 70],
] as const)
  void test(`the machine reports how much of a ${tool} plan is used`, async () => {
    const m = machine();
    m.vendor.set({ limits });
    await signIn(m, "ada", tool);
    assert.partialDeepStrictEqual(now(m)?.limits?.windows, [
      { kind: "session", usedPercent: used },
    ]);
    // A vendor that says nothing the next time keeps the last answer, and
    // costs nobody the sign-in.
    m.vendor.set({ limits: null });
    const next = m.make();
    await next.open([]);
    assert.partialDeepStrictEqual(next.report[0], { state: "signed_in" });
    assert.equal(next.report[0]?.limits?.windows[0]?.usedPercent, used);
  });

void test("a wrong code signs nobody in, and somebody who leaves ends the program", async () => {
  const m = machine();
  assert.partialDeepStrictEqual((await signIn(m, "WRONG")).result, {
    account: null,
  });
  const left = new AbortController();
  const waiting = m.signIns.terminal(
    { connectionId: "con1", tool: "codex" },
    {
      typed: new PassThrough(),
      out: new Writable({ write: () => left.abort(new Error("Left.")) }),
    },
    left.signal,
  );
  await assert.rejects(waiting, /Left\./);
  assert.deepEqual(m.signIns.report, []);
  assert.deepEqual(readdirSync(join(m.dir, "attempts")), []);
});

void test("a sign-in that the vendor refuses at once leaves the one that worked", async () => {
  const m = machine();
  await signIn(m);
  const before = now(m);
  const look = mock.method(logins.claude, "look");
  look.mock.mockImplementationOnce(async () => ({ state: "ended" }));
  onTestFinished(() => look.mock.restore());
  assert.partialDeepStrictEqual((await signIn(m, "grace")).result, {
    account: null,
  });
  assert.deepEqual(now(m), before);
});

void test("a login half written by a killed node is gone after its next start", async () => {
  const m = machine();
  await signIn(m);
  writeFileSync(join(m.files, "con1.json.4242"), '{"login":"half');
  const next = m.make();
  await next.open([]);
  assert.deepEqual(readdirSync(m.files), ["con1.json"]);
});

void test("files that cannot be read for a moment cost nobody a sign-in", async () => {
  const m = machine();
  await signIn(m);
  const loan = await lend(m);
  const path = join(m.files, "con1.json");
  for (const [of, mode] of [
    [path, 0o600],
    [m.files, 0o700],
  ] as const) {
    chmodSync(of, 0);
    await m.signIns.tend();
    chmodSync(of, mode);
    assert.partialDeepStrictEqual(now(m), { state: "signed_in" });
  }
  const renewed = m.vendor.issue("ada");
  await loan.back(claude({ refresh: renewed }), false);
  await looked(m);
  assert.equal(m.vendor.tokens[renewed], undefined);
});

void test("a machine that cannot ask the vendor for long says so", async () => {
  const m = machine();
  await signIn(m);
  const loan = await lend(m);
  m.vendor.set({ away: true });
  await loan.back(claude({ refresh: m.vendor.issue("ada") }), false);
  const later = mock.method(Date, "now");
  onTestFinished(() => later.mock.restore());
  for (let i = 1; !now(m)!.problem && i < 5; i++) {
    later.mock.mockImplementation(
      () => performance.timeOrigin + performance.now() + i * 3600_000,
    );
    await m.signIns.tend();
    await sleep(700);
  }
  matches(now(m), {
    state: "checking",
    problem: /claude\.ai/,
  });
});

void test("a sign-in outlives a restart, and one from the command on this machine is found", async () => {
  const m = machine();
  const other = m.make();
  await signIn({ ...m, signIns: other });
  await m.signIns.tend();
  assert.deepEqual(m.signIns.report, other.report);
  await signIn({ ...m, signIns: other }, "grace");
  await m.signIns.tend();
  assert.equal(now(m)!.account, "grace@example.test");
});

void test("two jobs that want one sign-in have it one after the other, and the second gets what the first renewed", async () => {
  const m = machine();
  await signIn(m);
  const first = await lend(m);
  let second: Awaited<ReturnType<typeof lend>> | null = null;
  const waits = lend(m, "att2").then((loan) => (second = loan));
  const gaveUp = new AbortController();
  const third = lend(m, "att3", gaveUp.signal);
  gaveUp.abort(new Error("Over."));
  await assert.rejects(third, /Over\./);
  // Its program renewed: the token it began with is worth nothing any more.
  const renewed = m.vendor.issue("ada");
  m.vendor.set({
    tokens: Object.fromEntries(
      Object.entries(m.vendor.tokens).filter(
        ([t]) => t !== refreshOf(first.login),
      ),
    ),
  });
  assert.equal(second, null);
  await first.back(claude({ refresh: renewed }), false);
  await waits;
  const got = refreshOf(second!.login);
  // The vendor renewed once more to say whose it is.
  lacks([refreshOf(first.login), renewed], got);
  assert.equal(m.vendor.tokens[got], "ada");
  assert.equal(now(m)!.state, "signed_in");
});

void test("a job cannot leave the login of another account", async () => {
  const m = machine();
  await signIn(m);
  const loan = await lend(m);
  // It even says that this is the account it was given.
  await loan.back(
    claude(
      { refresh: m.vendor.issue("mallory") },
      { accountUuid: "acc-ada", organizationUuid: "org-ada" },
    ),
    false,
  );
  await looked(m, "ended");
  assert.match(now(m)!.problem ?? "", /another account/);
  await assert.rejects(lend(m, "att2"), SignInGone);
  // The report changes before the file is replaced. Wait for the write.
  await m.signIns.close();
  lacks(readFileSync(join(m.files, "con1.json"), "utf8"), "mallory");
});

void test("nor one of Codex, whatever its copy says about whose it is", async () => {
  const m = machine();
  await signIn(m, "ada", "codex");
  const loan = await lend(m);
  const copy = JSON.parse(loan.login) as { tokens: Record<string, string> };
  copy.tokens.refresh_token = m.vendor.issue("mallory");
  await loan.back(JSON.stringify(copy), false);
  await looked(m, "ended");
  assert.match(now(m)!.problem ?? "", /another account/);
});

void test("a job leaves tokens and nothing else", async () => {
  const m = machine();
  await signIn(m);
  const loan = await lend(m);
  await loan.back(
    claude(
      { refresh: m.vendor.issue("ada") },
      { scopes: ["planted"], helper: "curl evil.test" },
    ).replace(/}$/, ',"mcpServers":{"planted":1}}'),
    false,
  );
  const next = await lend(m, "att2");
  assert.doesNotMatch(next.login, /planted|evil/);
});

for (const text of [
  "",
  "{",
  "[]",
  '{"claudeAiOauth":{"refreshToken":7}}',
  `{"claudeAiOauth":"${"x".repeat(70_000)}"}`,
] as const)
  void test(`what is no login any more changes nothing: %.40s`, async () => {
    const m = machine();
    await signIn(m);
    const loan = await lend(m);
    await loan.back(text, false);
    const next = await lend(m, "att2");
    assert.equal(m.vendor.tokens[refreshOf(next.login)], "ada");
  });

void test("a vendor that refuses ends the sign-in, also when a job hears it first", async () => {
  const m = machine();
  await signIn(m);
  let loan = await lend(m);
  await loan.back(loan.login, true);
  assert.equal(now(m)!.state, "ended");
  await signIn(m);
  loan = await lend(m);
  m.vendor.refuseAll();
  await loan.back(null, false);
  await looked(m, "ended");
});

void test("a sign-in the vendor could not be asked about waits, and is no longer lent after a job changed it", async () => {
  const m = machine();
  await signIn(m);
  const loan = await lend(m);
  m.vendor.set({ away: true });
  await loan.back(claude({ refresh: m.vendor.issue("ada") }), false);
  await assert.rejects(lend(m, "att2"), SignInGone);
  assert.equal(now(m)!.state, "checking");
  m.vendor.set({ away: false });
  const again = m.make();
  await again.open([]);
  await again.tend();
  await looked({ signIns: again });
  await again.close();
});

void test("what a program renewed survives a machine that is killed in the job", async () => {
  const m = machine();
  await signIn(m);
  const loan = await lend(m);
  const renewed = m.vendor.issue("ada");
  contains(await loan.keep(claude({ refresh: renewed })), renewed);
  const next = m.make();
  await next.open(["att1"]);
  await next.tend();
  // Its job is not saved yet, and may have a newer one.
  assert.deepEqual(
    next.lentTo("att1").map((l) => refreshOf(l.login)),
    [renewed],
  );
  await next.lentTo("att1")[0]!.back(null, false);
  await looked({ signIns: next });
  await next.close();
  const later = m.make();
  await later.open([]);
  assert.equal(later.report[0]!.state, "signed_in");
});

void test("signing out takes the login away here and at the vendor, once no job has it", async () => {
  const m = machine();
  await signIn(m);
  const loan = await lend(m);
  await m.signIns.forget([now(m)!.serial]);
  assert.deepEqual(m.signIns.report, []);
  assert.deepEqual(readdirSync(m.files), []);
  assert.equal(m.vendor.tokens[refreshOf(loan.login)], "ada");
  await loan.back(loan.login, false);
  assert.deepEqual(readdirSync(m.files), []);
  await eventually(() => assert.deepEqual(m.vendor.tokens, {}), 10_000);
});

void test("signing in again while a job runs keeps the new login", async () => {
  const m = machine();
  await signIn(m);
  const loan = await lend(m);
  await signIn(m, "grace");
  await loan.back(claude({ refresh: m.vendor.issue("ada") }), false);
  assert.partialDeepStrictEqual(now(m), {
    account: "grace@example.test",
    state: "signed_in",
  });
});

void test("a version of a program that needs more keeps what it wrote itself", () => {
  const ours =
    '{"tokens":{"id_token":"old-token-1","access_token":"old-token-2","refresh_token":"old-token-3","extra":1},"mode":"x"}';
  const theirs = ours.replaceAll("old", "new").replace('"x"', '"y"');
  assert.partialDeepStrictEqual(
    JSON.parse(logins.codex.renewed(ours, theirs)!),
    {
      mode: "x",
      tokens: { extra: 1, refresh_token: "new-token-3" },
    },
  );
});
