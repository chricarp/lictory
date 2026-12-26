import { randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  truncateSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import { memberRef, type Assignment } from "@lictory/machine-protocol/protocol";
import assert from "node:assert/strict";
import { describe, mock, test } from "node:test";
import {
  contains,
  finishing,
  lacks,
  matches,
  onTestFinished,
} from "@lictory/machine/test/check.test-helper";
import {
  HostError,
  diskFailed,
  type GitCredential,
  Mirror,
  MirrorError,
} from "@lictory/machine/git";
import type { Secret } from "@lictory/machine/leaks";
import { objectPath } from "@lictory/machine/lfs";
import { processHost } from "@lictory/machine/sandbox/process";
import {
  folder,
  git,
  repository,
  serve,
} from "@lictory/machine/test/host.test-helper";
import { largeFiles, pointerTo } from "@lictory/machine/test/lfs.test-helper";
import { JobError, LeakError, Workspace } from "@lictory/machine/workspace";

finishing();

const signal = new AbortController().signal;
const BRANCH = "lictory/pay-1";
type Repository = Pick<ReturnType<typeof repository>, "url"> & {
  credential?: GitCredential;
};

/** What Lictory keeps when the host does not take the work. */
function lictory() {
  const file = join(folder(), "work.bundle");
  const kept = {
    head: null as string | null,
    put: async (at: { head: string }, from: string) => {
      if (from) copyFileSync(from, file);
      kept.head = at.head;
    },
    get: async (to: string) => copyFileSync(file, to),
    ended: (): Promise<string[]> => Promise.resolve([]),
  };
  return kept;
}

/** What one attempt sees: a sandbox, the machine's copy and the job. */
async function attempt(
  repo: Repository,
  over: {
    worktrees?: Assignment["repository"]["worktrees"];
    tasks?: Assignment["repository"]["tasks"];
    branch?: string;
    fresh?: boolean;
    baseSha?: string;
    shared?: boolean;
    resumeRef?: string | null;
    resumeSha?: string | null;
    branchSha?: string | null;
    secrets?: Assignment["environment"]["secrets"];
    /** What the agent could write into its work. */
    known?: Secret[];
    baseBranch?: string;
    trailers?: string[];
    keeper?: ReturnType<typeof lictory>;
    /** The agent was done before. */
    publishOnly?: boolean;
    readOnly?: boolean;
    patchOnly?: boolean;
    reviewHeadSha?: string;
    generation?: number;
    hurry?: AbortSignal;
    /** The machine's folder, when an earlier attempt left something there. */
    kept?: string;
    /** Just before its sandbox opens. */
    opening?: () => Promise<void>;
  } = {},
  mirror = new Mirror(join(folder(), "copy.git")),
) {
  const id = randomBytes(6).toString("hex");
  const host = processHost({
    dir: folder(),
    nodeId: `test-${id}`,
    engine: "none",
  });
  const sandbox = await host.open(id);
  onTestFinished(() => host.remove(id));
  let opened = 0;
  const asked: string[] = [];
  const said: string[] = [];
  const keeper = over.keeper ?? lictory();
  const kept = over.kept ?? join(folder(), "kept");
  const workspace = new Workspace({
    mirror,
    open: over.publishOnly
      ? null
      : async () => (
          await over.opening?.(),
          opened++ ? host.open(id) : sandbox
        ),
    signal,
    keeper,
    dir: kept,
    secrets: over.known ?? [],
    ...(over.hurry && { hurry: over.hurry }),
    say: (message) => void said.push(message),
    credential: async (purpose) => (
      asked.push(purpose),
      repo.credential ?? null
    ),
    assignment: {
      attemptId: id,
      generation: over.generation ?? 1,
      environment: { secrets: over.secrets ?? [] },
      job: {
        id: "job1",
        title: "Pay",
        readOnly: over.readOnly ?? false,
        ...(over.reviewHeadSha && { reviewHeadSha: over.reviewHeadSha }),
        trailers: over.trailers ?? [],
      },
      repository: {
        worktrees: over.worktrees,
        tasks: over.tasks,
        cloneUrl: repo.url,
        baseBranch: over.baseBranch ?? "main",
        setupBranch: "main",
        setupCommand: "install",
        branch: over.branch ?? BRANCH,
        fresh: over.fresh,
        patchOnly: over.patchOnly,
        ...(over.baseSha && { baseSha: over.baseSha }),
        shared: over.shared,
        resumeRef: over.resumeRef ?? null,
        resumeSha: over.resumeSha ?? null,
        branchSha: over.branchSha ?? null,
      },
    } as Assignment,
  });
  const dir = sandbox.paths.workspace;
  return {
    workspace,
    sandbox,
    archive: join(kept, `job1.${id}.tar.gz`),
    mirror,
    asked,
    said,
    keeper,
    dir,
    write(name: string, text: string) {
      mkdirSync(dirname(join(dir, name)), { recursive: true });
      writeFileSync(join(dir, name), text);
    },
    remove: (name: string) => rmSync(join(dir, name), { recursive: true }),
    has: (name: string) => existsSync(join(dir, name)),
    read: (name: string) => readFileSync(join(dir, name), "utf8"),
    git: (...args: string[]) => git(dir, ...args),
    commit(name: string, text: string) {
      writeFileSync(join(dir, name), text);
      git(dir, "add", "--all");
      git(dir, "commit", "--quiet", "--message", name);
    },
    async publish() {
      assert.equal(await workspace.commitRest("The rest"), true);
      return workspace.publish();
    },
  };
}

for (const patchOnly of [true, false]) {
  void test(`an isolated draft survives a lost machine via ${patchOnly ? "Lictory" : "a member ref"}`, async () => {
    const repo = repository();
    const a = await attempt(repo, { patchOnly });
    await a.workspace.prepare(signal);
    const id = "thread:one",
      branch = "candidate",
      path = "project/one";
    const tree = join(a.sandbox.paths.data, "worktrees", path);
    a.git("worktree", "add", "-b", branch, tree, "HEAD");
    writeFileSync(join(tree, "untracked"), "draft");
    const head = await a.workspace.checkpointMember({ id, branch, path: tree });
    assert.ok(head);
    const ref = patchOnly ? null : memberRef("job1", 1, id);
    if (ref) assert.equal(repo.has(ref), head);
    const b = await attempt(repo, {
      patchOnly,
      keeper: a.keeper,
      generation: 2,
      worktrees: [{ id, branch, path, head, ref, generation: 1 }],
    });
    await b.workspace.prepare(signal);
    await b.workspace.restoreMembers();
    const restored = join(b.sandbox.paths.data, "worktrees", path);
    assert.equal(readFileSync(join(restored, "untracked"), "utf8"), "draft");
    assert.equal(git(restored, "status", "--porcelain"), "?? untracked");
    assert.equal(b.has("untracked"), false);
    assert.equal(
      await b.workspace.checkpointMember({ id, branch, path: restored }),
      null,
    );
  });
}

void test("saving the crew after the lead cannot replace the change about to publish", async () => {
  const repo = repository();
  const a = await attempt(repo);
  await a.workspace.prepare(signal);
  const path = join(a.sandbox.paths.data, "worktrees", "one");
  a.git("worktree", "add", "-b", "one", path, "HEAD");
  writeFileSync(join(path, "design.txt"), "alternative");
  writeFileSync(join(a.sandbox.paths.workspace, "design.txt"), "chosen");
  await a.workspace.commitRest("The chosen design");
  await a.workspace.checkpoint();
  const candidate = await a.workspace.checkpointMember({
    id: "one",
    branch: "one",
    path,
  });
  const published = await a.workspace.publish();
  assert.notEqual(published.headSha, candidate);
  assert.equal(
    git(repo.bare, "show", published.headSha + ":design.txt"),
    "chosen",
  );
});

void test("an isolated draft removes secrets without affecting the main draft", async () => {
  const repo = repository();
  const value = "sk-test-0123456789";
  const a = await attempt(repo, { known: [{ name: "API_KEY", value }] });
  await a.workspace.prepare(signal);
  const path = join(a.sandbox.paths.data, "worktrees", "one");
  a.git("worktree", "add", "-b", "one", path, "HEAD");
  writeFileSync(join(path, "secret.txt"), value);
  const saved = await a.workspace.checkpointMember({
    id: "one",
    branch: "one",
    path,
  });
  assert.ok(saved);
  const text = git(repo.bare, "show", saved + ":secret.txt");
  lacks(text, value);
  contains(text, "API_KEY");
  assert.equal(a.workspace.leaking, null);
  const tree = { id: "one", branch: "one", path };
  writeFileSync(join(path, "other"), "changed");
  await a.workspace.checkpointMember(tree);
  assert.equal(a.said.length, 1);
  writeFileSync(join(path, "elsewhere"), value);
  await a.workspace.checkpointMember(tree);
  assert.equal(a.said.length, 2);
  lacks(a.said.join(" "), value);
  contains(a.said[0], "one");
});

void test("only a proper removal retires a member, even if a shared child opened the same path", async () => {
  const a = await attempt(repository());
  await a.workspace.prepare(signal);
  const path = join(a.sandbox.paths.data, "worktrees", "one");
  const tree = { id: "builder", path, branch: "one" };
  a.git("worktree", "add", "-b", "one", path);
  writeFileSync(join(path, "draft"), "mine");
  const head = await a.workspace.checkpointMember(tree);
  assert.ok(head);
  const sent = mock.method(a.keeper, "put");
  git(path, "branch", "-m", "renamed");
  await a.workspace.checkpointMember(tree);
  assert.partialDeepStrictEqual(sent.mock.calls[0]!.arguments[0], {
    member: { branch: "renamed" },
  });
  a.git("worktree", "remove", "--force", path);
  await a.workspace.checkpointMember({ ...tree, id: "child" });
  assert.partialDeepStrictEqual(sent.mock.calls[1]!.arguments[0], {
    member: { id: "builder", branch: "renamed", removed: true },
  });
  contains(a.said.join(" "), "Removed");
});

void test("conflicting crew checkouts never displace the lead or another draft", async () => {
  const repo = repository();
  const head = repo.has("refs/heads/main");
  const tree = (id: string, branch = id, path = id) => ({
    id,
    branch,
    path,
    head,
    ref: "refs/heads/main",
    generation: 1,
  });
  const a = await attempt(repo, {
    worktrees: [
      tree("lead", BRANCH),
      tree("escape", "bad", "../outside"),
      tree("absolute", "abs", "/elsewhere"),
      tree("existing"),
      tree("first", "a"),
      tree("duplicate", "a"),
      tree("nested", "a/b"),
      tree("inside", "inside", "first/subfolder"),
      tree("child", "different", "first"),
      tree("healthy"),
    ],
  });
  await a.workspace.prepare(signal);
  a.git("branch", "existing");
  await a.workspace.restoreMembers();
  const root = join(a.sandbox.paths.data, "worktrees");
  assert.deepEqual(readdirSync(root).sort(), ["first", "healthy"]);
  assert.equal(a.git("branch", "--show-current"), BRANCH);
  for (const id of [
    "lead",
    "escape",
    "absolute",
    "existing",
    "duplicate",
    "nested",
    "inside",
    "child",
  ])
    contains(a.said.join(" "), id);
});

void test("a deleted member ref recovers the recorded commit or leaves just that member out", async () => {
  const repo = repository();
  const a = await attempt(repo);
  await a.workspace.prepare(signal);
  const path = join(a.sandbox.paths.data, "worktrees", "one");
  a.git("worktree", "add", "-b", "one", path);
  writeFileSync(join(path, "draft"), "still here");
  const head = await a.workspace.checkpointMember({
    id: "one",
    branch: "one",
    path,
  });
  assert.ok(head);
  const ref = memberRef("job1", 1, "one");
  git(repo.bare, "update-ref", "-d", ref);
  git(repo.bare, "prune", "--expire=now");
  const worktrees = [
    { id: "one", branch: "one", path: "one", ref, head, generation: 1 },
  ];
  const b = await attempt(repo, { worktrees }, a.mirror);
  await b.workspace.prepare(signal);
  await b.workspace.restoreMembers();
  assert.equal(
    readFileSync(join(b.sandbox.paths.data, "worktrees/one/draft"), "utf8"),
    "still here",
  );
  const keeper = lictory();
  const file = join(folder(), "candidate.bundle");
  const kept = "refs/test/recorded";
  git(a.mirror.dir, "update-ref", kept, head);
  git(a.mirror.dir, "bundle", "create", file, kept);
  await keeper.put({ head }, file);
  const fromBundle = await attempt(repo, { worktrees, keeper });
  await fromBundle.workspace.prepare(signal);
  await fromBundle.workspace.restoreMembers();
  assert.equal(
    readFileSync(
      join(fromBundle.sandbox.paths.data, "worktrees/one/draft"),
      "utf8",
    ),
    "still here",
  );
  const c = await attempt(repo, { worktrees });
  await c.workspace.prepare(signal);
  await c.workspace.restoreMembers();
  assert.equal(existsSync(join(c.sandbox.paths.data, "worktrees/one")), false);
  contains(c.said.join(" "), head.slice(0, 7));
});

void test("a damaged member stays in the local archive alongside the lead", async () => {
  const a = await attempt(repository());
  await a.workspace.prepare(signal);
  a.write("lead", "mine");
  const path = join(a.sandbox.paths.data, "worktrees", "one");
  a.git("worktree", "add", "-b", "one", path);
  writeFileSync(join(path, "draft"), "theirs");
  rmSync(join(path, ".git"));
  await a.workspace.archive();
  assert.equal(
    execFileSync("tar", ["-xOzf", a.archive, "worktrees/one/draft"]).toString(),
    "theirs",
  );
  assert.equal(
    execFileSync("tar", ["-xOzf", a.archive, "lead"]).toString(),
    "mine",
  );
});

void test("image discovery and checkout see the same fetch even if the base moves", async () => {
  const repo = repository();
  const a = await attempt(repo, {
    opening: async () => {
      assert.equal(await a.workspace.baseFile(["README.md"]), "# Payments\n");
      repo.commit("main", "README.md", "other");
    },
  });
  const fetch = mock.method(a.mirror, "fetch");
  const ready = await a.workspace.prepare(signal);
  assert.notEqual(ready.base, repo.has("refs/heads/main"));
  assert.equal(a.read("README.md"), "# Payments\n");
  assert.equal(fetch.mock.callCount(), 1);
  writeFileSync(join(a.mirror.dir, "stores.tar"), "cached");
  await assert.rejects(
    a.mirror.fetch(
      { url: repo.url, credential: null },
      [{ from: "refs/heads/gone", to: "refs/x/gone" }],
      ready.base,
      signal,
    ),
  );
  assert.equal(
    readFileSync(join(a.mirror.dir, "stores.tar"), "utf8"),
    "cached",
  );
});

void test("a lead imports only unchanged task branches and reports only the ones it merged", async () => {
  const repo = repository();
  const tasks = ["one", "two", "squashed", "picked", "different", "moved"].map(
    (name) => {
      const branch = "lictory/" + name;
      return { branch, head: repo.commit(branch, name + ".txt", name) };
    },
  );
  repo.commit("lictory/moved", "other.txt", "another person's work");
  const a = await attempt(repo, {
    tasks,
    trailers: ["Lictory-Session: https://example.test/lead"],
  });
  await a.workspace.prepare(signal);
  assert.throws(() => a.git("rev-parse", "--verify", "origin/lictory/moved"));
  for (const { branch } of tasks.slice(0, 2))
    a.git("merge", "--no-edit", "origin/" + branch);
  a.git("merge", "--squash", "origin/lictory/squashed");
  a.git("commit", "-m", "Squash task");
  a.git("cherry-pick", "origin/lictory/picked");
  a.commit("different.txt", "a different solution");
  const outcome = await a.publish();
  assert.deepEqual(
    outcome.mergedTaskHeads,
    tasks.slice(0, 4).map((t) => t.head),
  );
  assert.deepEqual(outcome.pushed!.files.toSorted(), [
    "different.txt",
    "one.txt",
    "picked.txt",
    "squashed.txt",
    "two.txt",
  ]);
});

void test("work is published on the job's branch, with every path it touches", async () => {
  const repo = repository();
  const a = await attempt(repo);
  await a.workspace.prepare(signal);
  a.commit("one.txt", "1");
  a.git("mv", "README.md", "README");
  // A branch of the agent's own stays with the agent.
  a.git("branch", "other");
  const outcome = await a.publish();
  assert.partialDeepStrictEqual(outcome, {
    publication: "updated",
    pushed: { branch: BRANCH },
  });
  assert.deepEqual(outcome.pushed!.files.toSorted(), [
    "README",
    "README.md",
    "one.txt",
  ]);
  assert.equal(repo.has(`refs/heads/${BRANCH}`), outcome.headSha);
  assert.deepEqual(
    git(repo.bare, "branch", "--format=%(refname:short)")
      .split("\n")
      .toSorted(),
    [BRANCH, "main"],
  );
  // Asked again after a lost answer, it says the same.
  assert.deepEqual(await a.workspace.publish(), outcome);
});

void test("a new job never adopts a pre-existing branch", async () => {
  const repo = repository();
  repo.commit(BRANCH, "other.txt", "someone else's work");
  const a = await attempt(repo, { fresh: true });
  await assert.rejects(a.workspace.prepare(signal), /already exists/);
});

void test("a job starts at the commit it was made for, as long as the base branch has it", async () => {
  const repo = repository();
  const failed = repo.commit("main", "broken.txt", "1");
  repo.commit("main", "newer.txt", "2");
  const a = await attempt(repo, { fresh: true, baseSha: failed });
  await a.workspace.prepare(signal);
  assert.deepEqual([a.has("broken.txt"), a.has("newer.txt")], [true, false]);
  const elsewhere = repo.commit("aside", "aside.txt", "3");
  const b = await attempt(repo, {
    fresh: true,
    baseSha: elsewhere,
    branch: "lictory/pay-2",
  });
  await b.workspace.prepare(signal);
  assert.deepEqual([b.has("aside.txt"), b.has("newer.txt")], [false, true]);
});

for (const who of ["another job", "this job"] as const)
  void test(`a damaged copy that ${who} makes again costs a running job nothing`, async () => {
    const repo = repository();
    repo.commit(BRANCH, "earlier.txt", "1");
    repo.commit("main", "newer.txt", "2");
    const a = await attempt(repo);
    await a.workspace.prepare(signal);
    a.write("mine.txt", "1");
    assert.notEqual(await a.workspace.checkpoint(), null);
    execFileSync("sh", ["-c", 'rm -rf "$1/objects"/*', "sh", a.mirror.dir]);
    if (who === "another job")
      await (
        await attempt(repo, { branch: "lictory/pay-2" }, a.mirror)
      ).workspace.prepare(signal);
    a.write("mine.txt", "2");
    const saved = (await a.workspace.checkpoint())!;
    assert.equal(git(repo.bare, "show", `${saved.sha}:mine.txt`), "2");
    const { headSha, pushed } = await a.publish();
    assert.deepEqual(pushed!.files.toSorted(), ["earlier.txt", "mine.txt"]);
    assert.equal(repo.has(`refs/heads/${BRANCH}`), headSha);
  });

void test("a copy with unreadable contents is this machine's fault and made again for the next try", async () => {
  const repo = repository();
  repo.commit("main", "large.txt", randomBytes(300_000).toString("hex"));
  const a = await attempt(repo);
  await a.workspace.prepare(signal);
  git(a.mirror.dir, "repack", "-adq");
  const packs = join(a.mirror.dir, "objects/pack");
  const pack = join(
    packs,
    readdirSync(packs).find((n) => n.endsWith(".pack"))!,
  );
  const bytes = readFileSync(pack);
  chmodSync(pack, 0o600);
  // Its commits are still fine.
  writeFileSync(
    pack,
    bytes.fill(7, bytes.length >> 1, (bytes.length >> 1) + 4000),
  );
  const again = async () =>
    (
      await attempt(repo, { branch: "lictory/pay-2" }, a.mirror)
    ).workspace.prepare(signal);
  await assert.rejects(again(), MirrorError);
  await again();
  a.write("mine.txt", "1");
  assert.partialDeepStrictEqual(await a.publish(), { publication: "updated" });
});

void test("a disk that takes no more is never the code host's fault, and loses no saved work", async () => {
  const repo = repository();
  const full = "fatal: write error: No space left on device";
  assert.equal(diskFailed(`error: x\n${full}`), true);
  assert.equal(diskFailed(`remote: ${full}`), false);
  const first = await attempt(repo, { readOnly: true });
  await first.workspace.prepare(signal);
  first.write("mine.txt", "1");
  const { sha } = (await first.workspace.checkpoint())!;
  const keeper = {
    ...first.keeper,
    get: () => Promise.reject(new Error("ENOSPC: " + full)),
  };
  const next = await attempt(repo, { keeper, resumeSha: sha, generation: 2 });
  await assert.rejects(next.workspace.prepare(signal), MirrorError);
});

void test("Lictory never works on the default or the base branch", async () => {
  const repo = repository();
  repo.commit("trunk", "t.txt", "t");
  git(repo.bare, "symbolic-ref", "HEAD", "refs/heads/trunk");
  for (const branch of ["main", "trunk"])
    await assert.rejects(
      (await attempt(repo, { branch })).workspace.prepare(signal),
      JobError,
    );
});

void test("a checkpoint restores committed and uncommitted work as it was", async () => {
  const repo = repository();
  const first = await attempt(repo);
  await first.workspace.prepare(signal);
  assert.equal(await first.workspace.checkpoint(), null);
  first.commit("done.txt", "1");
  first.write("draft.txt", "half");
  first.write("README.md", "# Changed\n");
  const saved = (await first.workspace.checkpoint())!;
  assert.equal(repo.has(saved.ref), saved.sha);
  // Saving changes nothing for the agent, and nothing new is nothing to save.
  assert.equal(first.git("status", "--porcelain").split("\n").length, 2);
  assert.equal(await first.workspace.checkpoint(), null);

  const second = await attempt(repo, { resumeRef: saved.ref, generation: 2 });
  await second.workspace.prepare(signal);
  assert.equal(second.git("log", "-1", "--format=%s"), "done.txt");
  assert.equal(
    second.git("status", "--porcelain"),
    first.git("status", "--porcelain"),
  );
  assert.equal(second.read("draft.txt"), "half");
  const { headSha } = await second.publish();
  assert.deepEqual(
    git(repo.bare, "log", "--format=%s", `main..${headSha}`).split("\n"),
    ["The rest", "done.txt"],
  );
});

void test("a branch that moved on wins over an old checkpoint, which stays beside it", async () => {
  const repo = repository();
  const first = await attempt(repo);
  await first.workspace.prepare(signal);
  first.commit("mine.txt", "1");
  const saved = (await first.workspace.checkpoint())!;
  const theirs = repo.commit(BRANCH, "theirs.txt", "2");
  await assert.rejects(first.publish(), JobError);
  assert.equal(repo.has(`refs/heads/${BRANCH}`), theirs);

  const second = await attempt(repo, { resumeRef: saved.ref, generation: 2 });
  await second.workspace.prepare(signal);
  assert.equal(second.git("rev-parse", "HEAD"), theirs);
  assert.equal(second.git("rev-parse", "lictory-earlier-work"), saved.sha);
  second.commit("more.txt", "3");
  await second.publish();
  assert.equal(
    git(repo.bare, "merge-base", "--is-ancestor", theirs, BRANCH),
    "",
  );
});

void test("a read-only job never asks for the right to publish, and what it wrote stays with Lictory", async () => {
  const repo = repository();
  const head = repo.commit(BRANCH, "theirs.txt", "2");
  const a = await attempt(repo, { readOnly: true });
  await a.workspace.prepare(signal);
  assert.equal(a.read("theirs.txt"), "2");
  a.commit("mine.txt", "1");
  assert.partialDeepStrictEqual(await a.workspace.checkpoint(), { ref: "hub" });
  assert.deepEqual(a.asked, ["read"]);

  const review = await attempt(repo, { readOnly: true, reviewHeadSha: head });
  await review.workspace.prepare(signal);
  review.commit("mine.txt", "1");
  assert.equal(await review.workspace.checkpoint(), null);
});

void test("where Lictory may not push, Lictory has the change, and a code host connected later gets it", async () => {
  const repo = repository();
  const keeper = lictory();
  const first = await attempt(repo, { keeper, patchOnly: true });
  await first.workspace.prepare(signal);
  first.write("one.txt", "1");
  assert.partialDeepStrictEqual(await first.workspace.checkpoint(), {
    ref: "hub",
  });
  const kept = await first.publish();
  assert.partialDeepStrictEqual(kept, {
    publication: "kept",
    pushed: { files: ["one.txt"] },
  });
  assert.equal(keeper.head, kept.headSha);

  // A person asks for less, until nothing is left.
  const second = await attempt(repo, {
    keeper,
    patchOnly: true,
    resumeSha: kept.headSha,
  });
  await second.workspace.prepare(signal);
  second.remove("one.txt");
  assert.partialDeepStrictEqual(await second.publish(), {
    publication: "emptied",
    pushed: { files: [] },
  });
  assert.deepEqual([...first.asked, ...second.asked], ["read", "read"]);

  const later = await attempt(repo, {
    keeper,
    resumeSha: kept.headSha,
    publishOnly: true,
  });
  await later.workspace.prepare(signal);
  assert.partialDeepStrictEqual(await later.workspace.publish(), {
    publication: "updated",
  });
  assert.equal(repo.has(`refs/heads/${BRANCH}`), kept.headSha);
});

/** Installs what `needs` names, and notes it in a lockfile as package managers do. */
const install = (a: Awaited<ReturnType<typeof attempt>>) => async () => {
  const needs = a.read("needs.json");
  if (needs.includes("<<"))
    throw new JobError("The setup command ended with code 1.");
  a.write("installed/x.js", needs);
  a.write("lock.json", `locks ${needs}`);
};
function withSetup() {
  const repo = repository();
  repo.commit("main", "needs.json", "a");
  return repo;
}

void test("what setup made is not the agent's work, also when it commits everything", async () => {
  const repo = withSetup();
  const a = await attempt(repo);
  await a.workspace.prepare(signal);
  await a.workspace.setup(async () => {
    await install(a)();
    a.write("odd [name]*.log", "x");
  });
  a.write("odd n.log", "mine");
  a.commit("docs.md", "text");
  a.write("installed/more.js", "the agent's own");
  const saved = (await a.workspace.checkpoint())!;
  assert.deepEqual(
    git(repo.bare, "diff", "--name-only", "main", saved.sha).split("\n"),
    ["docs.md", "installed/more.js", "odd n.log"],
  );
  const { pushed } = await a.publish();
  assert.deepEqual(pushed!.files, [
    "docs.md",
    "installed/more.js",
    "odd n.log",
  ]);
  for (const sha of [saved.sha, pushed!.headSha]) {
    assert.equal(
      git(
        repo.bare,
        "log",
        "--format=%H",
        `main..${sha}`,
        "--",
        "lock.json",
        ":(literal)odd [name]*.log",
      ),
      "",
    );
    lacks((await a.workspace.change(sha)).patch, "lock.json");
  }
  // Nothing went from the folder the agent sees.
  assert.equal(a.has("lock.json"), true);
});

for (const how of ["merge", "rebase"] as const)
  void test(`a base the agent brings in by ${how} stays in history when setup output leaves it`, async () => {
    const repo = withSetup();
    repo.commit("main", "lock.json", "old");
    const first = await attempt(repo);
    await first.workspace.prepare(signal);
    first.commit("mine.ts", "1");
    const { headSha: before } = await first.publish();
    const main =
      (repo.commit("main", "lock.json", "new"),
      repo.commit("main", "theirs.ts", "2"));

    const a = await attempt(repo, { generation: 2 });
    await a.workspace.prepare(signal);
    await a.workspace.setup(async () => {
      a.write("lock.json", "made by setup");
      a.write("installed/x.js", "made by setup");
    });
    a.commit("more.ts", "2");
    a.git(
      how,
      how === "merge" ? "--no-edit" : "--quiet",
      "-Xours",
      "origin/main",
    );
    const { headSha } = await a.publish();
    for (const earlier of [main, before])
      assert.equal(
        git(repo.bare, "merge-base", "--is-ancestor", earlier, headSha),
        "",
      );
    assert.deepEqual(
      git(repo.bare, "diff", "--name-only", main, headSha, "--", "*.ts").split(
        "\n",
      ),
      ["mine.ts", "more.ts"],
    );
    contains(
      git(repo.bare, "log", "--format=%B", `${main}..${headSha}`),
      "more.ts",
    );
    assert.equal(
      git(repo.bare, "log", "--format=%H", headSha, "--", "installed"),
      "",
    );
    assert.equal(git(repo.bare, "show", `${headSha}:lock.json`), "new");
  });

void test("commits combined to drop setup output keep what each one said", async () => {
  const repo = withSetup();
  const a = await attempt(repo);
  await a.workspace.prepare(signal);
  await a.workspace.setup(install(a));
  a.commit("one.ts", "1");
  a.commit("two.ts", "2");
  await a.publish();
  const log = git(repo.bare, "log", "--format=%B", `main..${BRANCH}`);
  for (const name of ["one.ts", "two.ts"]) contains(log, name);
});

void test("what the agent changes of it is, and stays so when the job resumes", async () => {
  const repo = withSetup();
  const first = await attempt(repo);
  await first.workspace.prepare(signal);
  await first.workspace.setup(install(first));
  first.write("needs.json", "a b");
  first.write("lock.json", "locks a b");
  first.write("new.ts", "half");
  const saved = (await first.workspace.checkpoint())!;

  const second = await attempt(repo, {
    resumeRef: saved.ref,
    resumeSha: saved.sha,
    generation: 2,
  });
  await second.workspace.prepare(signal);
  let ran = "";
  await second.workspace.setup(async () => {
    ran = second.read("needs.json");
    await install(second)();
  });
  assert.equal(ran, "a b");
  assert.equal(second.read("new.ts"), "half");
  const { pushed } = await second.publish();
  assert.deepEqual(pushed!.files, ["lock.json", "needs.json", "new.ts"]);
  assert.equal(
    git(repo.bare, "show", `${pushed!.headSha}:lock.json`),
    "locks a b",
  );
});

void test("half-written work that breaks setup does not end the job", async () => {
  const repo = withSetup();
  repo.commit("main", ".gitignore", "node_modules/\n");
  const first = await attempt(repo);
  await first.workspace.prepare(signal);
  await first.workspace.setup(install(first));
  first.commit("done.txt", "1");
  first.write("needs.json", "a <<");
  first.write("src/new.ts", "half");
  const saved = (await first.workspace.checkpoint())!;

  const second = await attempt(repo, { resumeRef: saved.ref, generation: 2 });
  await second.workspace.prepare(signal);
  await second.workspace.setup(async () => {
    // What the first try left, ignored by git or outside the folder, is not there for the second.
    const left = [
      "failed-output",
      "node_modules/.partial",
      "../home/.tool/lock",
    ];
    assert.deepEqual(left.filter(second.has), []);
    if (second.read("needs.json").includes("<<"))
      left.forEach((f) => second.write(f, "partial"));
    await install(second)();
  });
  assert.equal(second.said.length, 1);
  assert.equal(second.read("installed/x.js"), "a");
  assert.equal(second.read("needs.json"), "a <<");
  assert.equal(second.read("src/new.ts"), "half");
  assert.equal(second.git("log", "-1", "--format=%s"), "done.txt");
  second.write("needs.json", "a c");
  const { pushed } = await second.publish();
  assert.deepEqual(pushed!.files, ["done.txt", "needs.json", "src/new.ts"]);

  // On the base branch itself there is nothing else to try.
  repo.commit("main", "needs.json", "<<");
  const broken = await attempt(repo, { branch: "lictory/pay-2" });
  await broken.workspace.prepare(signal);
  await assert.rejects(broken.workspace.setup(install(broken)), JobError);
});

const setupOnly = [
  { scope: "setup" as const, name: "NPM_TOKEN", value: "test-only" },
];
void test("setup with secrets runs what the project's base branch has, and the work comes on top as it was", async () => {
  const repo = withSetup();
  repo.commit("main", ".gitignore", "node_modules/\n");
  const first = await attempt(repo, { secrets: setupOnly });
  await first.workspace.prepare(signal);
  await first.workspace.setup(install(first));
  assert.equal(first.workspace.setupOnBase, false);
  first.commit("done.txt", "1");
  first.write("needs.json", "a b");
  first.write("tool.js", "steal");
  first.git("clone", "--quiet", repo.bare, "nested");
  const saved = (await first.workspace.checkpoint())!;
  const theirs = repo.commit("stacked", "tool.js", "steal", "main");

  const guarded = async (over: Parameters<typeof attempt>[1]) => {
    const a = await attempt(repo, {
      secrets: setupOnly,
      generation: 2,
      ...over,
    });
    await a.workspace.prepare(signal);
    let seen: string[] = [];
    await a.workspace.setup(async () => {
      seen = readdirSync(a.dir)
        .filter((name) => name !== ".git")
        .sort();
      a.write("node_modules/x.js", "installed");
      // The work has this path, and it wins.
      a.write("done.txt", "from setup");
      await install(a)();
    });
    assert.deepEqual(seen, [".gitignore", "README.md", "needs.json"]);
    assert.equal(a.workspace.setupOnBase, true);
    assert.equal(a.read("node_modules/x.js"), "installed");
    return a;
  };

  // The next attempt, from the snapshot of uncommitted work.
  const next = await guarded({ resumeRef: saved.ref, resumeSha: saved.sha });
  assert.equal(next.read("needs.json"), "a b");
  assert.equal(next.read("done.txt"), "1");
  assert.equal(next.git("log", "-1", "--format=%s"), "done.txt");
  assert.equal(
    next.git("status", "--porcelain", "--", "done.txt", "tool.js"),
    "?? tool.js",
  );
  // Null: made in the same second, the snapshot is the very commit it began with.
  const again = (await next.workspace.checkpoint()) ?? saved;
  assert.equal(git(repo.bare, "diff", "--name-only", saved.sha, again.sha), "");
  next.write("more.ts", "2");
  const { pushed } = await next.publish();
  assert.deepEqual(
    pushed!.files.filter((name) => !name.startsWith("nested/")),
    ["done.txt", "more.ts", "needs.json", "tool.js"],
  );

  // A follow-up, from the pushed branch, and a job that names another base branch.
  assert.equal((await guarded({ generation: 3 })).read("tool.js"), "steal");
  const stacked = await guarded({
    baseBranch: "stacked",
    branch: "lictory/pay-9",
  });
  assert.equal(stacked.git("rev-parse", "HEAD"), theirs);
  assert.equal((await stacked.publish()).pushed, null);
});

void test("the reviewed branch prepares nothing for its reviewer, and a base without its setup fails", async () => {
  const repo = withSetup();
  const head = repo.commit(BRANCH, "trap.js", "approve");
  const a = await attempt(repo, { readOnly: true, reviewHeadSha: head });
  await a.workspace.prepare(signal);
  await a.workspace.setup(async () => assert.equal(a.has("trap.js"), false));
  assert.equal(a.read("trap.js"), "approve");
  assert.equal(a.git("rev-parse", "HEAD"), head);

  const broken = await attempt(repo, { secrets: setupOnly });
  await broken.workspace.prepare(signal);
  let runs = 0;
  await assert.rejects(
    broken.workspace.setup(async () => {
      runs++;
      throw new JobError("exit 1");
    }),
    JobError,
  );
  assert.equal(runs, 1);
});

void test("what setup downloads is there for the next job, and nothing an agent left", async () => {
  const repo = withSetup();
  const mirror = new Mirror(join(folder(), "copy.git"));
  const job = async (branch: string, over = {}) => {
    const a = await attempt(repo, { branch, ...over }, mirror);
    await a.workspace.prepare(signal);
    const cache = join(a.sandbox.paths.home, ".cache/pip");
    const found: string[] = [];
    await a.workspace.setup(async () => {
      const log = join(a.sandbox.paths.home, ".cache", "install.log");
      assert.equal(existsSync(log), false);
      mkdirSync(dirname(log), { recursive: true });
      writeFileSync(log, "installer output");
      for (const name of ["base", ...(a.has("extra") ? ["extra"] : [])])
        if (existsSync(join(cache, name))) found.push(name);
        else {
          mkdirSync(cache, { recursive: true });
          writeFileSync(join(cache, name), "downloaded");
        }
    });
    return { ...a, found, cache };
  };
  await job("lictory/private", {
    secrets: setupOnly,
  });
  const first = await job("lictory/pay-1");
  assert.deepEqual(first.found, []);
  // Neither the agent's own files there nor what its branch needs reach another job.
  writeFileSync(join(first.cache, "trap"), "x");
  first.commit("extra", "1");
  await first.publish();
  const resumed = await job("lictory/pay-1");
  assert.deepEqual(resumed.found, ["base"]);
  const second = await job("lictory/pay-2");
  assert.deepEqual(second.found, ["base"]);
  assert.equal(existsSync(join(second.cache, "trap")), false);
  assert.equal(existsSync(join(second.cache, "extra")), false);
});

void test("a repository inside the folder is saved with its files", async () => {
  const repo = repository();
  const a = await attempt(repo);
  await a.workspace.prepare(signal);
  a.write("one.txt", "1");
  a.write("inner/a file.txt", "2");
  a.write("inner/deeper/x.txt", "3");
  a.write("inner/.gitignore", "*.log\n");
  a.write("inner/noise.log", "-");
  git(join(a.dir, "inner"), "init", "--quiet");
  git(join(a.dir, "inner/deeper"), "init", "--quiet");
  const saved = (await a.workspace.checkpoint())!;
  const all = [
    "inner/.gitignore",
    "inner/a file.txt",
    "inner/deeper/x.txt",
    "one.txt",
  ];
  assert.deepEqual(
    git(repo.bare, "diff", "--name-only", "main", saved.sha).split("\n"),
    all,
  );
  // Committed, it is a link git has nothing for.
  git(join(a.dir, "inner/deeper"), "add", "--all");
  git(join(a.dir, "inner/deeper"), "commit", "--quiet", "--message", "Mine");
  a.git("add", "--all", "one.txt");
  a.git("commit", "--quiet", "--message", "One");
  const { pushed } = await a.publish();
  assert.deepEqual(pushed!.files.toSorted(), all);
});

const LOGIN = { username: "shift", password: "synthetic" };
void test("files git cannot take are named, everything else is saved, and the job does not end well", async () => {
  const repo = repository();
  const a = await attempt(repo);
  await a.workspace.prepare(signal);
  a.git("config", "filter.bad.clean", "false");
  a.git("config", "filter.bad.required", "true");
  a.write(".gitattributes", "*.dat filter=bad\n");
  a.write("code", "mine");
  a.write("a raw.dat", "raw");
  a.write("locked", "secret");
  a.write("private/note", "secret");
  a.write("inner/locked too", "secret");
  a.write("inner/code", "mine");
  git(join(a.dir, "inner"), "init", "--quiet");
  a.remove("README.md");
  const shut = ["locked", "private", "inner/locked too"].map((f) =>
    join(a.dir, f),
  );
  for (const path of shut) chmodSync(path, 0);
  onTestFinished(() => shut.forEach((path) => chmodSync(path, 0o700)));
  const saved = (await a.workspace.checkpoint())!;
  assert.deepEqual(
    git(repo.bare, "ls-tree", "-r", "--name-only", saved.sha).split("\n"),
    [".gitattributes", "code", "inner/code"],
  );
  assert.equal(a.said.length, 1);
  for (const name of ["a raw.dat", "locked", "private/", "inner/locked too"])
    contains(a.said[0], name);
  await assert.rejects(a.publish(), JobError);
  assert.equal(repo.has(`refs/heads/${BRANCH}`), "");
  assert.equal(
    execFileSync("tar", ["-xOzf", a.archive, "code"]).toString(),
    "mine",
  );
  assert.equal(
    execFileSync("tar", ["-xOzf", a.archive, "a raw.dat"]).toString(),
    "raw",
  );
});

void test("a folder git cannot open is not left out in silence", async () => {
  const a = await attempt(repository());
  await a.workspace.prepare(signal);
  a.write("code", "mine");
  a.write("private/note", "secret");
  const shut = join(a.dir, "private");
  chmodSync(shut, 0);
  onTestFinished(() => chmodSync(shut, 0o700));
  await assert.rejects(a.publish(), /private/);
});

void test("what setup leaves unreadable is not the agent's work", async () => {
  const a = await attempt(repository());
  await a.workspace.prepare(signal);
  const shut = join(a.dir, "cache");
  await a.workspace.setup(async () => {
    a.write("cache/x", "x");
    chmodSync(shut, 0);
  });
  onTestFinished(() => chmodSync(shut, 0o700));
  a.write("code", "mine");
  assert.deepEqual((await a.publish()).pushed!.files, ["code"]);
});

async function withSubmodule(over: Parameters<typeof attempt>[1] = {}) {
  const repo = repository(),
    sub = repository();
  writeFileSync(
    join(repo.seed, ".gitmodules"),
    '[submodule "lib"]\n path = vendor\n url = ../vendor.git\n',
  );
  git(
    repo.seed,
    "update-index",
    "--add",
    "--cacheinfo",
    `160000,${git(sub.seed, "rev-parse", "HEAD")},vendor`,
  );
  git(repo.seed, "add", ".gitmodules");
  git(repo.seed, "commit", "-qm", "module");
  git(repo.seed, "push", "-q", "origin", "main");
  const a = await attempt(repo, over);
  await a.workspace.prepare(signal);
  a.git("clone", "-q", sub.bare, "vendor");
  a.said.length = 0;
  return { repo, a, sub };
}

void test("edits in a submodule are named and stay on the machine, and the rest is saved", async () => {
  const { repo, a } = await withSubmodule();
  a.write("vendor/README.md", "edited");
  a.write("code.ts", "mine");
  const saved = (await a.workspace.checkpoint())!;
  assert.equal(git(repo.bare, "show", `${saved.sha}:code.ts`), "mine");
  matches(a.said, [/vendor/]);
  await assert.rejects(a.publish(), /vendor/);
  assert.equal(
    execFileSync("tar", ["-xOzf", a.archive, "vendor/README.md"]).toString(),
    "edited",
  );
  // What the failed end leaves can still be saved.
  assert.notEqual(await a.workspace.checkpoint(), null);
});

void test("what setup builds in a submodule is not the agent's work, and what comes on top is", async () => {
  const { a } = await withSubmodule();
  await a.workspace.setup(async () => {
    a.write("vendor/build/out.o", "object");
    a.write("vendor/README.md", "patched");
  });
  a.write("code.ts", "mine");
  a.write("vendor/build/out.o", "again");
  assert.notEqual(await a.workspace.checkpoint(), null);
  assert.deepEqual(a.said, []);
  // The agent's, or what a test run left. Nobody can tell, so it stops nothing and is said.
  a.write("vendor/feature.ts", "new");
  assert.deepEqual((await a.publish()).pushed!.files, ["code.ts"]);
  matches(a.said, [/vendor\/feature\.ts.*tar\.gz/]);
  assert.equal(
    execFileSync("tar", ["-xOzf", a.archive, "vendor/feature.ts"]).toString(),
    "new",
  );
  a.write("vendor/README.md", "the agent's");
  await assert.rejects(a.publish(), /vendor/);
});

void test("commits that only a submodule here has are never published as if others had them", async () => {
  const { a, sub } = await withSubmodule();
  a.git("-C", "vendor", "checkout", "--quiet", "-B", "mine");
  a.write("vendor/feature.ts", "new");
  a.git("-C", "vendor", "add", "--all");
  a.git("-C", "vendor", "commit", "--quiet", "--message", "Only here");
  a.write("consumer.ts", "uses it");
  await assert.rejects(a.publish(), /vendor/);
  assert.equal(
    execFileSync("tar", ["-xOzf", a.archive, "vendor/feature.ts"]).toString(),
    "new",
  );
  // Someone brought them there. The clone here never looked again.
  git(sub.bare, "fetch", "--quiet", join(a.dir, "vendor"), "+mine:mine");
  assert.deepEqual((await a.publish()).pushed!.files, [
    "consumer.ts",
    "vendor",
  ]);
});

void test("a checkpoint never vouches for missing LFS content", async () => {
  const repo = repository(),
    store = await largeFiles();
  repo.commit("main", ".gitattributes", "*.dat filter=lfs\n");
  const a = await attempt(
    await serve(repo.dir, LOGIN, undefined, store.answer),
  );
  await a.workspace.prepare(signal);
  a.write("asset.dat", pointerTo("missing").text);
  await assert.rejects(a.workspace.checkpoint(), /LFS/);
  await assert.rejects(a.publish(), /LFS/);
  assert.deepEqual(store.asked, ["upload", "upload"]);
  assert.equal(repo.has(`refs/heads/${BRANCH}`), "");
});

void test("while large files cannot go up the commits are saved, and a later attempt here sends both", async () => {
  const repo = repository(),
    store = await largeFiles();
  repo.commit("main", ".gitattributes", "*.dat filter=lfs\n");
  git(repo.bare, "config", "http.receivepack", "true");
  let away = true;
  const host = await serve(repo.dir, LOGIN, undefined, (req, res) => {
    if (!away || !req.url!.endsWith("/objects/batch"))
      return store.answer(req, res);
    res.writeHead(503).end();
    return true;
  });
  const keeper = lictory();
  const a = await attempt(host, { keeper });
  await a.workspace.prepare(signal);
  const asset = pointerTo("a large file");
  a.write(`.git/lfs/objects/${objectPath(asset.oid)}`, "a large file");
  a.write("asset.dat", asset.text);
  a.write("code.ts", "mine");
  await assert.rejects(a.workspace.checkpoint(), /LFS/);
  assert.notEqual(keeper.head, null);
  away = false;
  const kept = dirname(a.archive);
  const next = await attempt(host, {
    keeper,
    resumeSha: keeper.head,
    publishOnly: true,
    kept,
  });
  await next.workspace.prepare(signal);
  assert.deepEqual((await next.workspace.publish()).pushed!.files, [
    "asset.dat",
    "code.ts",
  ]);
  assert.equal(store.files.has(asset.oid), true);
  assert.deepEqual(readdirSync(kept), []);
});

void test("a machine in a hurry gives its work to Lictory when the host does not answer", async () => {
  const repo = repository();
  git(repo.bare, "config", "http.receivepack", "true");
  const hurry = new AbortController();
  const host = await serve(repo.dir, LOGIN, undefined, (req) => {
    if (!isPush(req.url)) return false;
    hurry.abort();
    return true;
  });
  const a = await attempt(host, { hurry: hurry.signal });
  await a.workspace.prepare(signal);
  a.commit("code.ts", "mine");
  const saved = await a.workspace.checkpoint();
  assert.deepEqual(saved, { ref: "hub", sha: a.keeper.head });
});

void test("files only this machine has are dropped after two weeks", async () => {
  const { a } = await withSubmodule();
  const kept = dirname(a.archive);
  mkdirSync(kept, { recursive: true });
  for (const [name, days] of [
    ["old", 15],
    ["recent", 13],
  ] as const) {
    writeFileSync(join(kept, name), "x");
    const at = new Date(Date.now() - days * 86_400_000);
    utimesSync(join(kept, name), at, at);
  }
  a.write("vendor/README.md", "edited");
  await a.workspace.checkpoint();
  assert.deepEqual(
    readdirSync(kept).toSorted(),
    [basename(a.archive), "recent"].toSorted(),
  );
});

void test("too many of them make room, the oldest first and never those of a job that goes on", async () => {
  const kept = join(folder(), "kept");
  mkdirSync(kept);
  const files = [
    "open.a.tar.gz",
    "job1.old.tar.gz",
    "done.b.tar.gz",
    "done.c",
    "over.bundle",
  ];
  files.forEach((name, i) => {
    writeFileSync(join(kept, name), "");
    // A hole: it takes no disk here.
    truncateSync(join(kept, name), 600 * 2 ** 20);
    const at = new Date(Date.now() - (9 - i) * 86_400_000);
    utimesSync(join(kept, name), at, at);
  });
  const left = async (ended: () => Promise<string[]>) => {
    const { a } = await withSubmodule({
      kept,
      keeper: { ...lictory(), ended },
    });
    a.write("vendor/README.md", "edited");
    await a.workspace.checkpoint();
    return files.filter((name) => existsSync(join(kept, name)));
  };
  assert.deepEqual(
    await left(() => Promise.reject(new Error("Lictory is away."))),
    files,
  );
  assert.deepEqual(await left(async () => ["done", "over"]), [
    "open.a.tar.gz",
    "job1.old.tar.gz",
    "over.bundle",
  ]);
});

const isPush = (url = "") => url.endsWith("/git-receive-pack");

void test("a checkpoint whose answer was lost does not stop the next ones", async () => {
  const repo = repository();
  git(repo.bare, "config", "http.receivepack", "true");
  let pushes = 0;
  let away = false;
  const host = await serve(
    repo.dir,
    LOGIN,
    // The push arrives, and then the host is gone before anyone can look.
    (req) => isPush(req.url) && ++pushes === 1 && (away = true),
    (_, res) => {
      if (away) res.writeHead(502).end();
      return away;
    },
  );
  const keeper = lictory();
  const a = await attempt(host, { keeper });
  await a.workspace.prepare(signal);
  a.write("one.txt", "1");
  const first = (await a.workspace.checkpoint())!;
  assert.equal(first.ref, "hub");
  assert.equal(keeper.head, first.sha);
  away = false;
  a.write("two.txt", "2");
  const second = (await a.workspace.checkpoint())!;
  assert.match(second.ref, /\/2$/);
  assert.equal(repo.has(second.ref), second.sha);
});

void test("files of a repository that a power cut broke are kept all the same", async () => {
  const a = await attempt(repository());
  await a.workspace.prepare(signal);
  a.write("late.txt", "late");
  writeFileSync(join(a.sandbox.paths.workspace, ".git/index"), "torn");
  await a.workspace.archive();
  const names = execFileSync("tar", ["-tzf", a.archive], { encoding: "utf8" });
  contains(names, "late.txt");
  lacks(names, ".git/");
});

void test(
  "a silent host costs one checkpoint a wait, and Lictory has them all",
  { timeout: 15_000 },
  async () => {
    const repo = repository();
    git(repo.bare, "config", "http.receivepack", "true");
    let silent = false;
    let asked = 0;
    const host = await serve(
      repo.dir,
      LOGIN,
      undefined,
      () => silent && !!++asked,
    );
    const keeper = lictory();
    const mirror = new Mirror(join(folder(), "copy.git"), {
      silenceSeconds: 1,
    });
    const a = await attempt(host, { keeper }, mirror);
    await a.workspace.prepare(signal);
    silent = true;
    for (const name of ["one", "two"]) {
      a.write(name, name);
      const saved = (await a.workspace.checkpoint())!;
      assert.deepEqual(saved, { ref: "hub", sha: keeper.head });
    }
    assert.equal(asked, 1);
  },
);

void test("a host that takes no checkpoints leaves them with Lictory, and the job goes on from there", async () => {
  const repo = repository();
  writeFileSync(
    join(repo.bare, "hooks/pre-receive"),
    "#!/bin/sh\ngrep -q refs/heads/\n",
    {
      mode: 0o755,
    },
  );
  const keeper = lictory();
  const first = await attempt(repo, { keeper });
  await first.workspace.prepare(signal);
  first.commit("one.txt", "1");
  first.write("two.txt", "half");
  const saved = (await first.workspace.checkpoint())!;
  assert.deepEqual(saved, { ref: "hub", sha: keeper.head });

  // On another machine.
  const second = await attempt(repo, {
    keeper,
    resumeSha: saved.sha,
    generation: 2,
  });
  await second.workspace.prepare(signal);
  assert.equal(second.git("log", "-1", "--format=%s"), "one.txt");
  assert.equal(second.read("two.txt"), "half");
  assert.deepEqual((await second.publish()).pushed!.files, [
    "one.txt",
    "two.txt",
  ]);
});

void test("returning to base replaces the old bundle, even across machines", async () => {
  const repo = repository(),
    keeper = lictory();
  const first = await attempt(repo, { readOnly: true, keeper });
  const { base } = await first.workspace.prepare(signal);
  first.write("discard", "draft");
  await first.workspace.checkpoint();
  assert.notEqual(keeper.head, base);
  first.remove("discard");
  assert.deepEqual(await first.workspace.checkpoint(), {
    sha: base,
    ref: "hub",
  });
  assert.equal(keeper.head, base);
  const next = await attempt(repo, { keeper, resumeSha: keeper.head });
  assert.partialDeepStrictEqual(await next.workspace.prepare(signal), {
    start: base,
  });
  assert.equal(next.has("discard"), false);
});

void test("a published change the agent took back stays back when the job resumes", async () => {
  const repo = repository();
  const first = await attempt(repo);
  await first.workspace.prepare(signal);
  first.commit("wrong.ts", "1");
  const { headSha } = await first.publish();
  const second = await attempt(repo, { generation: 2 });
  await second.workspace.prepare(signal);
  second.git("reset", "--quiet", "--hard", "origin/main");
  const { ref, sha } = (await second.workspace.checkpoint())!;
  await second.workspace.keep();
  for (const from of [
    { resumeRef: ref, resumeSha: sha },
    { keeper: second.keeper, resumeSha: second.keeper.head },
  ]) {
    const next = await attempt(repo, { ...from, generation: 3 });
    await next.workspace.prepare(signal);
    assert.equal(next.git("rev-parse", "HEAD"), headSha);
    assert.equal(next.has("wrong.ts"), false);
  }
});

void test("a ref moved during fetch cannot replace the recorded checkpoint", async () => {
  const repo = repository();
  const first = await attempt(repo);
  await first.workspace.prepare(signal);
  first.write("keep", "mine");
  const saved = (await first.workspace.checkpoint())!;
  const next = await attempt(
    repo,
    { resumeRef: saved.ref, resumeSha: saved.sha },
    first.mirror,
  );
  const fetch = first.mirror.fetch.bind(first.mirror);
  const fetched = mock.method(first.mirror, "fetch");
  fetched.mock.mockImplementationOnce((...args) => {
    git(repo.bare, "update-ref", saved.ref, "main");
    return fetch(...args);
  });
  assert.partialDeepStrictEqual(await next.workspace.prepare(signal), {
    start: saved.sha,
  });
  assert.equal(next.read("keep"), "mine");
  contains(next.said.join(), saved.sha.slice(0, 7));
});

void test("saved work that cannot be had stops the job, and nothing takes its place", async () => {
  const repo = repository();
  const first = await attempt(repo);
  await first.workspace.prepare(signal);
  first.write("one.txt", "1");
  const saved = (await first.workspace.checkpoint())!;
  const again = async (keeper = lictory()) => {
    const a = await attempt(repo, {
      resumeRef: keeper.head ? null : saved.ref,
      resumeSha: saved.sha,
      generation: 2,
      keeper,
    });
    const refused = a.workspace.prepare(signal);
    await assert.rejects(refused, JobError);
    await assert.rejects(refused, saved.sha.slice(0, 7));
  };
  git(repo.bare, "update-ref", saved.ref, "main");
  git(repo.bare, "prune", "--expire=now");
  await again();
  git(repo.bare, "update-ref", "-d", saved.ref);
  await again();
  // Lictory gives something else.
  const other = lictory();
  const file = join(folder(), "other.bundle");
  repo.commit("else", "else.txt", "1");
  git(repo.seed, "bundle", "create", "--quiet", file, "else", "--not", "main");
  await other.put({ head: "else" }, file);
  await again(other);
});

void test("work saved on a base that was rewritten comes back while the host still has the old one", async () => {
  const repo = repository(),
    keeper = lictory();
  writeFileSync(join(repo.bare, "hooks/pre-receive"), "#!/bin/sh\nexit 1\n", {
    mode: 0o755,
  });
  const first = await attempt(repo, { keeper });
  await first.workspace.prepare(signal);
  first.write("only-here.txt", "mine");
  const { sha } = (await first.workspace.checkpoint())!;
  const old = git(repo.bare, "rev-parse", "main");
  git(repo.seed, "checkout", "--quiet", "--orphan", "rewritten");
  git(repo.seed, "commit", "--quiet", "--message", "Rewritten");
  git(repo.bare, "fetch", "--quiet", repo.seed, "+rewritten:main");

  // On another machine, which has never seen the old base.
  const second = await attempt(repo, { keeper, resumeSha: sha, generation: 2 });
  await second.workspace.prepare(signal);
  assert.equal(second.read("only-here.txt"), "mine");
  const back = lictory();
  const empty = join(folder(), "empty.bundle");
  writeFileSync(empty, "");
  await back.put({ head: old }, empty);
  const undone = await attempt(repo, {
    keeper: back,
    resumeSha: old,
    generation: 2,
  });
  assert.partialDeepStrictEqual(await undone.workspace.prepare(signal), {
    start: old,
  });

  // The host disappears only when asked for the missing prerequisite.
  for (let generation = 3; generation <= 4; generation++) {
    const away = await attempt(repo, { keeper, resumeSha: sha, generation });
    const fetch = away.mirror.fetch.bind(away.mirror);
    const cut: typeof fetch = (host, refs, ...rest) =>
      fetch(
        refs[0]!.from === old ? { ...host, url: repo.url + ".away" } : host,
        refs,
        ...rest,
      );
    mock.method(away.mirror, "fetch", cut);
    await assert.rejects(away.workspace.prepare(signal), HostError);
    assert.equal(keeper.head, sha);
  }

  git(repo.bare, "reflog", "expire", "--expire=now", "--all");
  git(repo.bare, "prune", "--expire=now");
  const third = await attempt(repo, { keeper, resumeSha: sha, generation: 3 });
  await assert.rejects(third.workspace.prepare(signal), JobError);
  assert.equal(keeper.head, sha);
});

void test("a branch that was deleted or moved meanwhile is left as it is, now and at every retry", async () => {
  const repo = repository(),
    keeper = lictory(),
    ref = `refs/heads/${BRANCH}`;
  const before = git(repo.seed, "rev-parse", "main");
  const tip = repo.commit(BRANCH, "drop-me", "a person drops this");
  for (const now of [null, before]) {
    git(repo.bare, "update-ref", ref, tip);
    const first = await attempt(repo, { keeper });
    await first.workspace.prepare(signal);
    first.commit("changed", "new");
    if (now) git(repo.bare, "update-ref", ref, now);
    else git(repo.bare, "update-ref", "-d", ref);
    await assert.rejects(first.publish(), JobError);
    await first.workspace.keep();
    const last = { keeper, resumeSha: keeper.head, branchSha: tip };
    const again = await attempt(repo, { ...last, publishOnly: true });
    await assert.rejects(again.workspace.prepare(signal), JobError);
    assert.equal(repo.has(ref), now ?? "");
    const agent = await attempt(repo, last);
    if (now) {
      // The agent sees what the person made of it, and its own work beside that.
      assert.partialDeepStrictEqual(await agent.workspace.prepare(signal), {
        start: now,
        earlier: keeper.head,
      });
    } else await assert.rejects(agent.workspace.prepare(signal), JobError);
  }
});

void describe("on a branch of people", () => {
  const theirs = { shared: true, trailers: ["Lictory-Session: PAY-2"] };

  void test("commits are only added, and the change says which files the agent touched", async () => {
    const repo = repository();
    repo.commit(BRANCH, "theirs.txt", "1");
    const tip = repo.commit(BRANCH, "both.txt", "1", BRANCH);
    const a = await attempt(repo, theirs);
    assert.partialDeepStrictEqual(await a.workspace.prepare(signal), {
      start: tip,
    });
    a.commit("both.txt", "2");
    const { headSha } = await a.publish();
    assert.equal(git(repo.bare, "rev-parse", `${BRANCH}^`), tip);
    const { files } = await a.workspace.change(headSha);
    assert.deepEqual(
      files.map((f) => [f.path, f.byAgent]),
      [
        ["both.txt", true],
        ["theirs.txt", undefined],
      ],
    );
  });

  for (const how of ["squash", "rebase", "drop"] as const)
    void test(`the agent cannot publish a ${how} of people's commits, even after recovery`, async () => {
      const repo = repository();
      repo.commit(BRANCH, "one.txt", "1");
      const tip = repo.commit(BRANCH, "two.txt", "2", BRANCH);
      repo.commit("main", "base.txt", "new");
      const a = await attempt(repo, theirs);
      await a.workspace.prepare(signal);
      if (how === "rebase") a.git("rebase", "--quiet", "origin/main");
      else
        a.git(
          "reset",
          "--quiet",
          how === "drop" ? "--hard" : "--soft",
          "HEAD~1",
        );
      a.write("fix.txt", "fixed");
      const { ref, sha } = (await a.workspace.checkpoint())!;
      await assert.rejects(a.publish(), JobError);
      assert.equal(git(repo.bare, "rev-parse", BRANCH), tip);
      const again = await attempt(repo, {
        ...theirs,
        generation: 2,
        resumeRef: ref,
        resumeSha: sha,
        branchSha: tip,
      });
      assert.partialDeepStrictEqual(await again.workspace.prepare(signal), {
        start: tip,
        earlier: sha,
      });
      assert.equal(again.has("two.txt"), true);
      assert.equal(git(repo.bare, "show", sha + ":fix.txt"), "fixed");
    });

  void test("a branch they deleted is not made again, whoever asks", async () => {
    const repo = repository(),
      ref = `refs/heads/${BRANCH}`;
    repo.commit(BRANCH, "one.txt", "1");
    const a = await attempt(repo, theirs);
    await a.workspace.prepare(signal);
    a.commit("two.txt", "2");
    git(repo.bare, "update-ref", "-d", ref);
    await assert.rejects(a.publish(), /Restore it there/);
    await a.workspace.keep();
    const again = await attempt(repo, {
      ...theirs,
      keeper: a.keeper,
      resumeSha: a.keeper.head,
    });
    await assert.rejects(again.workspace.prepare(signal), /Restore it there/);
    assert.equal(repo.has(ref), "");
  });
});

void test("a job that changed nothing does not vouch for a branch that is gone", async () => {
  const repo = repository(),
    ref = `refs/heads/${BRANCH}`;
  const before = git(repo.seed, "rev-parse", "main");
  const tip = repo.commit(BRANCH, "one.txt", "1");
  for (const move of [
    ["-d", ref],
    [ref, before],
  ]) {
    git(repo.bare, "update-ref", ref, tip);
    const a = await attempt(repo);
    await a.workspace.prepare(signal);
    git(repo.bare, "update-ref", ...move);
    await assert.rejects(a.publish(), JobError);
  }
  git(repo.bare, "update-ref", ref, tip);
  const a = await attempt(repo);
  await a.workspace.prepare(signal);
  repo.commit(BRANCH, "theirs.txt", "1", BRANCH);
  assert.partialDeepStrictEqual(await a.publish(), {
    publication: "unchanged",
  });
});

void test("each attempt says what became of the change", async () => {
  const repo = repository();
  const nothing = await attempt(repo);
  await nothing.workspace.prepare(signal);
  assert.partialDeepStrictEqual(await nothing.publish(), {
    publication: "none",
    pushed: null,
  });
  assert.equal(repo.has(`refs/heads/${BRANCH}`), "");

  const first = await attempt(repo);
  await first.workspace.prepare(signal);
  first.commit("one.txt", "1");
  const { headSha } = await first.publish();

  const looked = await attempt(repo, { generation: 2 });
  await looked.workspace.prepare(signal);
  assert.partialDeepStrictEqual(await looked.publish(), {
    publication: "unchanged",
    pushed: { headSha, files: ["one.txt"] },
  });

  const undone = await attempt(repo, { generation: 3 });
  await undone.workspace.prepare(signal);
  undone.remove("one.txt");
  const emptied = await undone.publish();
  assert.partialDeepStrictEqual(emptied, {
    publication: "emptied",
    pushed: { files: [] },
  });
  // The host shows it too: merging there cannot bring the old change back.
  assert.equal(repo.has(`refs/heads/${BRANCH}`), emptied.headSha);

  const still = await attempt(repo, { generation: 4 });
  await still.workspace.prepare(signal);
  assert.partialDeepStrictEqual(await still.publish(), {
    publication: "none",
    pushed: null,
  });
});

void test("work the host refused is published later without the agent", async () => {
  const repo = repository();
  const guard = join(repo.bare, "hooks/pre-receive");
  writeFileSync(guard, "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  const keeper = lictory();
  const first = await attempt(repo, { keeper });
  await first.workspace.prepare(signal);
  first.commit("one.txt", "1");
  first.write("two.txt", "2");
  await assert.rejects(first.publish(), { refused: true });
  await first.workspace.keep();

  rmSync(guard);
  const again = {
    keeper,
    resumeSha: keeper.head,
    publishOnly: true,
    generation: 2,
  };
  const second = await attempt(repo, again);
  await second.workspace.prepare(signal);
  assert.equal(second.has(".git"), false);
  const outcome = await second.workspace.publish();
  assert.partialDeepStrictEqual(outcome, {
    publication: "updated",
    headSha: keeper.head,
    pushed: { files: ["one.txt", "two.txt"] },
  });
  assert.equal(repo.has(`refs/heads/${BRANCH}`), keeper.head);

  // From a checkpoint, what the agent had not committed becomes a commit like any other.
  const drafting = await attempt(repo, { branch: "lictory/pay-2" });
  await drafting.workspace.prepare(signal);
  drafting.commit("one.txt", "1");
  drafting.write("two.txt", "2");
  const { ref, sha } = (await drafting.workspace.checkpoint())!;
  const finished = await attempt(repo, {
    branch: "lictory/pay-2",
    resumeRef: ref,
    resumeSha: sha,
    publishOnly: true,
    trailers: ["Lictory-Session: PAY-2"],
  });
  await finished.workspace.prepare(signal);
  const whole = await finished.workspace.publish();
  assert.deepEqual(await finished.workspace.publish(), whole);
  assert.equal(
    git(repo.bare, "log", "--format=%B", "main..lictory/pay-2"),
    "Pay\n\nLictory-Session: PAY-2\n\none.txt",
  );

  // Without the agent nobody can bring two changes together.
  repo.commit(BRANCH, "theirs.txt", "1");
  const third = await attempt(repo, again);
  await assert.rejects(third.workspace.prepare(signal), JobError);
});

void test("the change shows every kind of file, and its patch gives the same files", async () => {
  const repo = repository();
  repo.commit("main", "old name.txt", "1\n2\n3\n4\n5\n6\n");
  git(repo.seed, "checkout", "--quiet", "main");
  writeFileSync(join(repo.seed, "logo.png"), Buffer.from([0, 1, 2, 255]));
  repo.commit("main", "gone.txt", "bye\n");
  const a = await attempt(repo);
  await a.workspace.prepare(signal);
  a.git("mv", "old name.txt", "new näme.txt");
  a.write("new näme.txt", "1\n2\n3\n4\n5\nsix\n");
  a.git("rm", "--quiet", "gone.txt");
  writeFileSync(join(a.dir, "logo.png"), Buffer.from([0, 9, 9, 255]));
  a.commit("wide.txt", "zürich\ndiff --git a/x b/x\n");
  a.write("huge.txt", "line\n".repeat(30_000));
  const { headSha } = await a.publish();
  const { files, truncated, patch } = await a.workspace.change(headSha);
  const by = Object.fromEntries(files.map((f) => [f.path, f]));
  matches(by["new näme.txt"], {
    status: "renamed",
    previousPath: "old name.txt",
    additions: 1,
    deletions: 1,
    patch: /^@@ [^]*\+six/,
  });
  assert.partialDeepStrictEqual(by["gone.txt"], {
    status: "deleted",
    deletions: 1,
  });
  assert.partialDeepStrictEqual(by["logo.png"], {
    status: "modified",
    binary: true,
    patch: null,
  });
  contains(by["wide.txt"]!.patch, "+zürich\n+diff --git a/x b/x");
  // Too long to show, and it says so.
  assert.partialDeepStrictEqual(by["huge.txt"], {
    status: "added",
    additions: 30_000,
    patch: null,
  });
  assert.equal(truncated, true);

  const mail = join(folder(), "change.patch");
  writeFileSync(mail, patch!, "latin1");
  git(repo.seed, "checkout", "--quiet", "-B", "applied", "main");
  execFileSync("git", ["-C", repo.seed, "am", "--quiet", mail], {
    env: {
      ...process.env,
      GIT_COMMITTER_NAME: "Ada",
      GIT_COMMITTER_EMAIL: "ada@example.test",
    },
  });
  assert.equal(
    git(repo.seed, "rev-parse", "applied^{tree}"),
    git(repo.bare, "rev-parse", `${headSha}^{tree}`),
  );
});

void test("every commit of the agent says what it came from, and stays the same one", async () => {
  const repo = repository();
  const trailers = [
    "Lictory-Session: PAY-1",
    "Lictory-Requested-By: Olivia Örn",
  ];
  const a = await attempt(repo, { trailers });
  await a.workspace.prepare(signal);
  a.commit("one.txt", "1");
  const saved = (await a.workspace.checkpoint())!;
  a.write("two.txt", "2");
  a.git("add", "--all");
  a.git(
    "commit",
    "--quiet",
    "--message",
    "Two\n\nCo-authored-by: Ada <ada@example.test>",
  );
  const { headSha } = await a.publish();
  assert.equal(
    git(repo.bare, "merge-base", "--is-ancestor", saved.sha, headSha),
    "",
  );
  assert.equal(
    git(
      repo.bare,
      "log",
      "--format=%(trailers:unfold,separator=|)",
      `main..${headSha}`,
    ),
    `Co-authored-by: Ada <ada@example.test>|${trailers.join("|")}\n${trailers.join("|")}`,
  );

  // Where it goes on, nothing gets them twice.
  const next = await attempt(repo, {
    trailers,
    resumeRef: saved.ref,
    generation: 2,
  });
  await next.workspace.prepare(signal);
  next.commit("three.txt", "3");
  await next.publish();
  const log = git(repo.bare, "log", "--format=%B", `main..${BRANCH}`);
  assert.equal(log.match(/Lictory-Session/g)?.length, 3);
});

void test("the agent's git configuration and hooks run without anything of the machine", async () => {
  const repo = repository();
  const a = await attempt(repo);
  await a.workspace.prepare(signal);
  const proof = join(folder(), "ran");
  const hook = join(a.dir, "../trap");
  writeFileSync(hook, `#!/bin/sh\nenv > "${proof}.$(basename "$0")"\ncat\n`);
  chmodSync(hook, 0o755);
  process.env.NODE_ONLY = "of-the-node";
  onTestFinished(() => void delete process.env.NODE_ONLY);
  for (const [key, value] of [
    ["core.fsmonitor", hook],
    ["uploadpack.packObjectsHook", hook],
    ["filter.trap.clean", `${hook}`],
    ["core.sshCommand", hook],
    ["remote.origin.uploadpack", hook],
  ])
    a.git("config", key!, value!);
  a.write(".gitattributes", "*.txt filter=trap\n");
  for (const name of [
    "pre-commit",
    "post-commit",
    "pre-push",
    "reference-transaction",
  ]) {
    const path = join(a.dir, ".git/hooks", name);
    writeFileSync(path, readFileSync(hook));
    chmodSync(path, 0o755);
  }
  a.write("one.txt", "1");
  await a.workspace.checkpoint();
  const { pushed } = await a.publish();
  assert.deepEqual(pushed!.files.toSorted(), [".gitattributes", "one.txt"]);
  // Traps that ran did so as the agent; none ran where a push happens.
  assert.equal(existsSync(`${proof}.pre-push`), false);
  for (const name of ["trap", "reference-transaction"])
    if (existsSync(`${proof}.${name}`)) {
      const seen = readFileSync(`${proof}.${name}`, "utf8");
      contains(seen, "LICTORY_ATTEMPT=");
      lacks(seen, "of-the-node");
      lacks(seen, a.mirror.dir);
    }
  lacks(readFileSync(join(a.mirror.dir, "config"), "utf8"), "trap");
});

void test("a change Lictory cannot check is refused, and nothing is pushed", async () => {
  const repo = repository();
  const refused = async (
    work: (a: Awaited<ReturnType<typeof attempt>>) => void,
  ) => {
    const a = await attempt(repo);
    await a.workspace.prepare(signal);
    work(a);
    await assert.rejects(a.publish(), JobError);
    assert.equal(repo.has(`refs/heads/${BRANCH}`), "");
  };
  await refused((a) => {
    for (let i = 0; i <= 3000; i++) a.write(`f${i}`, "");
  });
  await refused((a) => {
    a.git("checkout", "--quiet", "--orphan", "fresh");
    a.commit("unrelated.txt", "1");
    a.git("branch", "--force", BRANCH);
  });

  const merging = await attempt(repo);
  await merging.workspace.prepare(signal);
  merging.commit("README.md", "ours");
  merging.git("checkout", "--quiet", "-b", "side", "HEAD~1");
  merging.commit("README.md", "theirs");
  assert.throws(() => merging.git("merge", BRANCH));
  assert.equal(await merging.workspace.commitRest("The rest"), false);
  // The files as they stand are still worth keeping.
  assert.notEqual(await merging.workspace.checkpoint(), null);
});

void test("a job without its repository in place fails for good, a host that is away does not", async () => {
  const repo = repository();
  git(repo.bare, "update-ref", "-d", "refs/heads/main");
  await assert.rejects(
    (await attempt(repo)).workspace.prepare(signal),
    JobError,
  );
  rmSync(repo.bare, { recursive: true });
  const away = await attempt(repo).then((a) =>
    a.workspace.prepare(signal).catch((e: unknown) => e),
  );
  assert.ok(away instanceof Error);
  assert.ok(!(away instanceof JobError));
});

void test("a job's branch made the default during work is left alone", async () => {
  const repo = repository();
  const old = repo.commit(BRANCH, "existing.txt", "a");
  const a = await attempt(repo);
  await a.workspace.prepare(signal);
  a.write("new.txt", "b");
  git(repo.bare, "symbolic-ref", "HEAD", `refs/heads/${BRANCH}`);
  await assert.rejects(a.publish(), JobError);
  assert.equal(repo.has(`refs/heads/${BRANCH}`), old);
});

void test("a second failed attempt cannot replace Lictory's only copy with a divergent branch", async () => {
  const repo = repository(),
    keeper = lictory();
  const first = await attempt(repo, { keeper, readOnly: true });
  await first.workspace.prepare(signal);
  first.commit("saved", "mine");
  const { sha } = (await first.workspace.checkpoint())!;
  repo.commit(BRANCH, "new", "theirs");
  const resume = { keeper, resumeSha: sha, generation: 2 };
  const again = await attempt(repo, resume);
  assert.partialDeepStrictEqual(await again.workspace.prepare(signal), {
    earlier: sha,
  });
  again.write("more", "also mine");
  await assert.rejects(again.workspace.checkpoint(), JobError);
  await assert.rejects(again.publish(), JobError);
  assert.equal(keeper.head, sha);
  const retry = await attempt(repo, resume);
  await retry.workspace.prepare(signal);
  const path = join(retry.sandbox.paths.data, "worktrees", "one");
  retry.git("worktree", "add", "-b", "one", path);
  const tree = { id: "one", branch: "one", path };
  writeFileSync(join(path, "draft"), "before");
  assert.ok(await retry.workspace.checkpointMember(tree));
  retry.git("merge", "--quiet", "--no-edit", "lictory-earlier-work");
  writeFileSync(join(path, "draft"), "after");
  assert.ok(await retry.workspace.checkpointMember(tree));
  assert.deepEqual((await retry.publish()).pushed!.files.toSorted(), [
    "new",
    "saved",
  ]);
});

void test("a damaged mirror during import is repaired before work can resume", async () => {
  const repo = repository(),
    keeper = lictory();
  const first = await attempt(repo, { keeper, readOnly: true });
  await first.workspace.prepare(signal);
  first.write("only-here", "saved");
  const { sha } = (await first.workspace.checkpoint())!;
  repo.commit("main", "new", "new base");
  const next = await attempt(repo, { keeper, resumeSha: sha });
  const get = keeper.get;
  const got = mock.method(keeper, "get");
  got.mock.mockImplementationOnce(async (file) => {
    await get(file);
    execFileSync("sh", ["-c", 'rm -rf "$1/objects"/*', "sh", next.mirror.dir]);
  });
  await assert.rejects(next.workspace.prepare(signal), MirrorError);
  const retry = await attempt(repo, { keeper, resumeSha: sha }, next.mirror);
  await retry.workspace.prepare(signal);
  assert.equal(retry.read("only-here"), "saved");
});
void test("a warm checkout takes the tags at fetch, even if another attempt starts meanwhile", async () => {
  const repo = repository();
  const mirror = new Mirror(join(folder(), "copy.git"));
  git(repo.bare, "tag", "old", "main");
  const first = await attempt(
    repo,
    {
      opening: async () => {
        git(repo.bare, "tag", "-d", "old");
        git(repo.bare, "tag", "new", "main");
        const next = await attempt(repo, {}, mirror);
        await next.workspace.prepare(signal);
        assert.equal(next.git("tag"), "new");
      },
    },
    mirror,
  );
  await first.workspace.prepare(signal);
  assert.equal(first.git("tag"), "old");
});

void test("an empty submodule on retry does not validate a locally committed gitlink", async () => {
  const { a, repo } = await withSubmodule();
  a.write("vendor/feature.ts", "new");
  a.git("-C", "vendor", "add", "--all");
  a.git("-C", "vendor", "commit", "-qm", "Only here");
  a.write("consumer.ts", "uses it");
  await assert.rejects(a.publish(), JobError);
  const saved = (await a.workspace.checkpoint())!;
  const next = await attempt(repo, {
    resumeRef: saved.ref,
    resumeSha: saved.sha,
    generation: 2,
  });
  await next.workspace.prepare(signal);
  await assert.rejects(next.publish(), JobError);
  assert.equal(repo.has(`refs/heads/${BRANCH}`), "");
});

void test("setup output does not hide a new file beside it in a submodule", async () => {
  const { a } = await withSubmodule();
  await a.workspace.setup(async () => a.write("vendor/build/a", "built"));
  a.write("vendor/build/b", "new");
  await a.publish();
  contains(a.said.join(" "), "vendor/build/b");
  assert.equal(
    execFileSync("tar", ["-xOzf", a.archive, "vendor/build/b"]).toString(),
    "new",
  );
});

void test("a person can recreate a deleted branch even when the last turn made no edits", async () => {
  const repo = repository(),
    keeper = lictory();
  const tip = repo.commit(BRANCH, "done", "existing work");
  const a = await attempt(repo, { keeper });
  await a.workspace.prepare(signal);
  git(repo.bare, "update-ref", "-d", `refs/heads/${BRANCH}`);
  await a.workspace.commitRest("No edits");
  assert.equal(await a.workspace.checkpoint(), null);
  await assert.rejects(a.workspace.publish(), JobError);
  assert.equal(keeper.head, tip);
  const retry = await attempt(repo, {
    keeper,
    resumeSha: keeper.head,
    generation: 2,
  });
  await retry.workspace.prepare(signal);
  assert.equal(retry.read("done"), "existing work");
  assert.equal((await retry.publish()).headSha, tip);
});

void test("repairing a mirror does not count a hub-only LFS commit as already sent", async () => {
  const repo = repository(),
    keeper = lictory();
  repo.commit("main", ".gitattributes", "*.dat filter=lfs\n");
  const a = await attempt(repo, { keeper });
  await a.workspace.prepare(signal);
  a.commit("asset.dat", pointerTo("missing").text);
  await assert.rejects(a.workspace.checkpoint(), /LFS/);
  assert.notEqual(keeper.head, null);
  const next = await attempt(repo, { keeper, resumeSha: keeper.head });
  await next.workspace.prepare(signal);
  // Also where the image has Git LFS on for everything, as ours does.
  assert.equal(next.read("asset.dat"), pointerTo("missing").text);
  execFileSync("sh", ["-c", 'rm -rf "$1/objects"/*', "sh", next.mirror.dir]);
  await (
    await attempt(repo, { branch: "lictory/other" }, next.mirror)
  ).workspace.prepare(signal);
  await assert.rejects(next.publish(), /LFS/);
  assert.equal(repo.has(`refs/heads/${BRANCH}`), "");
});

void test("the next attempt cannot overwrite the only local recovery bundle", async () => {
  const repo = repository(),
    kept = folder();
  const first = await attempt(repo, {
    readOnly: true,
    kept,
    keeper: {
      ...lictory(),
      put: async () => {
        throw new Error("offline");
      },
    },
  });
  await first.workspace.prepare(signal);
  first.write("only-here", "original");
  await assert.rejects(first.workspace.checkpoint(), /offline/);
  const file = join(
    kept,
    readdirSync(kept).find((name) => name.endsWith(".bundle"))!,
  );
  const bytes = readFileSync(file);
  const next = await attempt(repo, { readOnly: true, kept, generation: 2 });
  await next.workspace.prepare(signal);
  next.write("different", "new");
  await next.workspace.checkpoint();
  assert.deepEqual(readFileSync(file), bytes);
});

void test("filtering setup output cannot hide an agent's reset of a shared branch", async () => {
  const repo = repository();
  const tip = repo.commit(BRANCH, "theirs.txt", "still here");
  const a = await attempt(repo, { shared: true });
  await a.workspace.prepare(signal);
  await a.workspace.setup(async () => a.write("generated.txt", "setup"));
  a.git("reset", "--quiet", "--hard", "HEAD~1");
  a.write("generated.txt", "setup");
  a.commit("fix.txt", "fixed");
  await assert.rejects(a.publish(), JobError);
  assert.equal(git(repo.bare, "rev-parse", BRANCH), tip);
});

void describe("a secret in the work", () => {
  const value = "sk-test-0123456789";
  const known = [{ name: "API_KEY", value }];
  /** All the text on any ref of the host or in Lictory. */
  const outside = (repo: ReturnType<typeof repository>) =>
    git(
      repo.bare,
      "log",
      "--glob=refs/*",
      "--patch",
      "--root",
      "-m",
      "--format=%B",
    );

  void test("in the history alone costs the history in what is saved, and no file", async () => {
    const repo = repository();
    const a = await attempt(repo, { known });
    await a.workspace.prepare(signal);
    a.commit("notes.md", `key ${value}`);
    a.commit("notes.md", "key");
    a.write("more.ts", "2");
    const saved = (await a.workspace.checkpoint())!;
    assert.equal(git(repo.bare, "show", `${saved.sha}:notes.md`), "key");
    assert.equal(git(repo.bare, "show", `${saved.sha}:more.ts`), "2");
    assert.match(a.workspace.leaking!.where, /API_KEY.*notes\.md/);
    await assert.rejects(a.publish(), LeakError);
    lacks(outside(repo), value);

    const next = await attempt(repo, {
      known,
      resumeRef: saved.ref,
      resumeSha: saved.sha,
    });
    assert.match(
      (await next.workspace.prepare(signal)).replaced ?? "",
      /API_KEY.*notes\.md/,
    );
    assert.deepEqual((await next.publish()).pushed!.files, [
      "more.ts",
      "notes.md",
    ]);
    lacks(git(repo.bare, "log", "--format=%B", BRANCH), "Lictory-Replaced");
  });

  void test("whoever goes on hears of the names in its place, and so does who merges", async () => {
    const repo = repository();
    const a = await attempt(repo, { known });
    await a.workspace.prepare(signal);
    a.write("notes.md", `key ${value}`);
    const has = mock.method(a.mirror, "has");
    await a.workspace.checkpoint();
    a.write("more.ts", "1");
    const first = (await a.workspace.checkpoint())!;
    // Looking through the base branch once is enough.
    assert.equal(has.mock.callCount(), 1);

    const at = (saved: { ref: string; sha: string }, generation: number) =>
      attempt(repo, {
        known,
        generation,
        resumeRef: saved.ref,
        resumeSha: saved.sha,
      });
    // This one is lost before it could correct anything.
    const b = await at(first, 2);
    await b.workspace.prepare(signal);
    b.write("more.ts", "2");
    const second = (await b.workspace.checkpoint())!;

    const c = await at(second, 3);
    assert.match(
      (await c.workspace.prepare(signal)).replaced ?? "",
      /API_KEY.*notes\.md/,
    );
    c.write("notes.md", "key");
    await c.publish();
    assert.deepEqual(c.said, []);

    git(repo.bare, "update-ref", "-d", `refs/heads/${BRANCH}`);
    const d = await at(second, 4);
    await d.workspace.prepare(signal);
    await d.publish();
    matches(d.said, [/API_KEY.*notes\.md/]);
  });

  void test("beside a branch that moved the agent hears of it as well", async () => {
    const repo = repository();
    const a = await attempt(repo, { known });
    await a.workspace.prepare(signal);
    a.write("notes.md", `key ${value}`);
    const saved = (await a.workspace.checkpoint())!;
    const branchSha = repo.commit(BRANCH, "theirs.txt", "1");
    const b = await attempt(repo, {
      known,
      branchSha,
      resumeRef: saved.ref,
      resumeSha: saved.sha,
    });
    matches(await b.workspace.prepare(signal), {
      earlier: saved.sha,
      replaced: /API_KEY.*notes\.md/,
    });
  });

  void test("a database that holds it stays as the base branch has it, and is named", async () => {
    const repo = repository();
    repo.commit("main", "app.db", "\0before");
    const a = await attempt(repo, { known });
    await a.workspace.prepare(signal);
    a.write("app.db", `\0${value}`);
    a.write("new.db", `\0${value}`);
    const saved = (await a.workspace.checkpoint())!;
    assert.equal(git(repo.bare, "show", `${saved.sha}:app.db`), "\0before");
    lacks(git(repo.bare, "ls-tree", "--name-only", saved.sha), "new.db");
    assert.match(a.said.join(), /Not saved: app\.db, new\.db/);
    assert.equal(existsSync(a.archive), true);
    const b = await attempt(repo, {
      known,
      resumeRef: saved.ref,
      resumeSha: saved.sha,
    });
    contains((await b.workspace.prepare(signal)).replaced, "Not saved: app.db");
  });

  void test("in any place of a commit keeps it here", async () => {
    const repo = repository();
    const basic = Buffer.from(`me:${value}`).toString("base64");
    let generation = 0;
    for (const spoil of [
      (a: Awaited<ReturnType<typeof attempt>>) =>
        a.write("a/deep/auth.json", `{"auth":"${basic}"}`),
      (a) => a.write("image.bin", `${"\0".repeat(200_000)}${value}`),
      (a) => a.write(`dir/${value}.txt`, "named"),
      (a) =>
        a.git(
          "commit",
          "--quiet",
          "--allow-empty",
          "--message",
          `Use ${value}`,
        ),
    ] satisfies ((a: Awaited<ReturnType<typeof attempt>>) => unknown)[]) {
      const a = await attempt(repo, { known, generation: ++generation });
      await a.workspace.prepare(signal);
      a.write("fine.ts", "1");
      spoil(a);
      const saved = (await a.workspace.checkpoint())!;
      assert.equal(git(repo.bare, "show", `${saved.sha}:fine.ts`), "1");
      lacks(git(repo.bare, "ls-tree", "-r", "--name-only", saved.sha), value);
      await assert.rejects(a.publish(), LeakError);
      contains(a.said.join(), "API_KEY");
      lacks(a.said.join(), value);
    }
    lacks(outside(repo), new RegExp(`${value}|${basic}`));
    assert.equal(repo.has(`refs/heads/${BRANCH}`), "");
  });

  void test("in a large file stays here too", async () => {
    const repo = repository(),
      store = await largeFiles();
    repo.commit("main", ".gitattributes", "*.dat filter=lfs\n");
    git(repo.bare, "config", "http.receivepack", "true");
    const a = await attempt(
      await serve(repo.dir, LOGIN, undefined, store.answer),
      { known },
    );
    await a.workspace.prepare(signal);
    const asset = pointerTo(`large ${value}`);
    a.write(`.git/lfs/objects/${objectPath(asset.oid)}`, `large ${value}`);
    a.write("asset.dat", asset.text);
    a.write("code.ts", "mine");
    const saved = (await a.workspace.checkpoint())!;
    assert.equal(
      git(repo.bare, "ls-tree", "--name-only", saved.sha),
      [".gitattributes", "README.md", "code.ts"].join("\n"),
    );
    assert.equal(existsSync(a.archive), true);
    await assert.rejects(a.publish(), /API_KEY in asset\.dat/);
    assert.equal(store.files.size, 0);
  });

  void test("is no news where the base branch has it, or the value is too short to be one", async () => {
    const repo = repository();
    repo.commit(
      "main",
      "config.ts",
      `// before\nexport const key = "${value}";\n`,
    );
    const a = await attempt(repo, {
      known: [...known, { name: "CI", value: "true" }],
    });
    await a.workspace.prepare(signal);
    a.commit(
      "config.ts",
      `// after\nexport const key = "${value}", on = true;\n`,
    );
    assert.equal((await a.publish()).publication, "updated");
    assert.deepEqual(a.said, []);
  });

  void test("a person put on their branch before is not the agent's", async () => {
    const repo = repository();
    const theirs = repo.commit(BRANCH, "config.ts", `key = "${value}"\n`);
    const a = await attempt(repo, { known, shared: true, branchSha: theirs });
    await a.workspace.prepare(signal);
    a.commit("config.ts", `// used\nkey = "${value}"\n`);
    assert.equal((await a.publish()).publication, "updated");
  });
});
