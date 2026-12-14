import { createHash } from "node:crypto";
import { appendFile, mkdir, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { limits, type WorkspaceResponse } from "@lictory/core/factory/protocol";
import { outputCap, run } from "@lictory/runner/process";

// Each session works in its own git worktree of a shared, bare cache of the
// repository. Credentials brokered for a session are passed to git as an
// HTTP header for one command at a time; they are never written to a git
// configuration, a remote URL or the disk.

type Repository = NonNullable<WorkspaceResponse["repository"]>;

export type Workspace = {
  path: string;
  // Where session files go (ignored by git).
  scratch: string;
  repository: Repository | null;
  // The commit the session started from.
  baseCommit: string | null;
  cache: string | null;
};

const locks = new Map<string, Promise<unknown>>();
// Serializes work on one cache (fetches, worktree changes).
async function locked<T>(key: string, work: () => Promise<T>) {
  const previous = locks.get(key) ?? Promise.resolve();
  const next = previous.then(work, work);
  locks.set(
    key,
    next.catch(() => undefined),
  );
  return next;
}

function authArgs(repository: Repository) {
  if (!repository.auth) return [];
  const basic = Buffer.from(
    `${repository.auth.username}:${repository.auth.password}`,
  ).toString("base64");
  return ["-c", `http.extraHeader=Authorization: Basic ${basic}`];
}

async function git(args: string[], cwd?: string, timeoutMs = 10 * 60_000) {
  const result = await run("git", args, {
    cwd,
    timeoutMs,
    env: { GIT_TERMINAL_PROMPT: "0" },
  });
  if (result.code !== 0)
    throw new Error(
      `git ${args
        .filter((a) => !a.startsWith("http.extraHeader"))
        .slice(0, 3)
        .join(
          " ",
        )} failed: ${(result.stderr || result.stdout).trim().slice(0, 1000)}`,
    );
  return result.stdout.trim();
}

// Hides credentials from error messages.
const redact = (message: string, repository: Repository | null) =>
  repository?.auth
    ? message.replaceAll(repository.auth.password, "***")
    : message;

async function ignoreScratch(gitDirectory: string) {
  const exclude = join(gitDirectory, "info", "exclude");
  await mkdir(join(gitDirectory, "info"), { recursive: true });
  const current = await readFile(exclude, "utf8").catch(() => "");
  if (!current.split("\n").includes("/.lictory/"))
    await appendFile(
      exclude,
      `${current.endsWith("\n") || !current ? "" : "\n"}/.lictory/\n`,
    );
}

async function defaultBranch(repository: Repository) {
  const output = await git([
    ...authArgs(repository),
    "ls-remote",
    "--symref",
    repository.url,
    "HEAD",
  ]);
  return /^ref: refs\/heads\/(\S+)\s+HEAD/m.exec(output)?.[1] ?? "main";
}

export async function prepareWorkspace(
  workDir: string,
  sessionId: string,
  repository: Repository | null,
): Promise<Workspace> {
  const path = join(workDir, "sessions", sessionId);
  await rm(path, { recursive: true, force: true });
  if (!repository) {
    // No repository: an empty scratch repository, so harnesses that expect
    // git still work.
    await mkdir(path, { recursive: true });
    await git(["init", "--quiet", "--initial-branch", "main"], path);
    await ignoreScratch(join(path, ".git"));
    const scratch = join(path, ".lictory");
    await mkdir(scratch, { recursive: true, mode: 0o700 });
    return { path, scratch, repository: null, baseCommit: null, cache: null };
  }
  const cache = join(
    workDir,
    "repositories",
    `${createHash("sha256").update(repository.url).digest("hex").slice(0, 24)}.git`,
  );
  try {
    return await locked(cache, async () => {
      await mkdir(cache, { recursive: true });
      await git(["init", "--quiet", "--bare"], cache).catch(() => undefined);
      await git(
        [
          ...authArgs(repository),
          "fetch",
          "--quiet",
          "--prune",
          repository.url,
          "+refs/heads/*:refs/remotes/origin/*",
        ],
        cache,
      );
      const base = repository.baseBranch ?? (await defaultBranch(repository));
      // A retried session continues from its branch if an earlier attempt
      // pushed it.
      const existing = await git(
        [
          "rev-parse",
          "--verify",
          "--quiet",
          `refs/remotes/origin/${repository.branch}`,
        ],
        cache,
      ).catch(() => "");
      const start = existing
        ? `refs/remotes/origin/${repository.branch}`
        : `refs/remotes/origin/${base}`;
      await git(["worktree", "prune"], cache);
      await git(
        ["worktree", "add", "--force", "-B", repository.branch, path, start],
        cache,
      );
      await ignoreScratch(cache);
      const baseCommit = await git(["rev-parse", "HEAD"], path);
      const scratch = join(path, ".lictory");
      await mkdir(scratch, { recursive: true, mode: 0o700 });
      return { path, scratch, repository, baseCommit, cache };
    });
  } catch (error) {
    throw new Error(
      redact(
        error instanceof Error ? error.message : String(error),
        repository,
      ),
    );
  }
}

type FileChange = {
  path: string;
  kind: "add" | "modify" | "delete" | "rename";
  // Lines added and removed; absent for a binary file.
  additions?: number;
  deletions?: number;
};

export type Delivered = {
  // The branch that was pushed, when the session changed something.
  branch: string | null;
  commits: number;
  files: FileChange[];
  // The unified diff of the files that fit the event's size limit, whole
  // files only; a file left out has no `diff --git` section.
  diff: string | null;
};

const kinds: Record<string, FileChange["kind"]> = {
  A: "add",
  M: "modify",
  D: "delete",
  R: "rename",
};

// Paths as they are, so the platform can match a diff section to its file.
const plainPaths = ["-c", "core.quotePath=false"];

// `git diff --name-status -z` and `--numstat -z` list the same files in the
// same order; a rename names its old path, then its new one.
function changedFiles(nameStatus: string, numstat: string): FileChange[] {
  const files: FileChange[] = [];
  const names = nameStatus.split("\0");
  for (let i = 0; i < names.length - 1;) {
    const status = names[i++]!;
    const kind = kinds[status[0]!] ?? "modify";
    // Renames and copies carry two paths.
    if (status[0] === "R" || status[0] === "C") i++;
    files.push({ path: names[i++] ?? "", kind });
  }
  const counts = numstat.split("\0");
  for (let i = 0, file = 0; i < counts.length - 1 && file < files.length;) {
    const [additions, deletions, path] = counts[i++]!.split("\t");
    // A rename's paths follow in their own fields.
    if (path === "") i += 2;
    if (additions !== "-" && deletions !== "-")
      Object.assign(files[file]!, {
        additions: Number(additions),
        deletions: Number(deletions),
      });
    file++;
  }
  return files;
}

// The diff, one section per file in the order of `files`, cut to whole
// sections that keep the file_change event inside `limits.eventBytes`.
function boundDiff(diff: string, files: FileChange[]) {
  const room =
    limits.eventBytes -
    JSON.stringify({ changes: files, diff: "", truncated: false }).length;
  const sections = diff
    .split(/^(?=diff --git )/m)
    .filter(Boolean)
    .slice(0, files.length);
  let kept = "";
  for (const section of sections) {
    const next = kept + section;
    if (next.length <= limits.output && JSON.stringify(next).length <= room)
      kept = next;
  }
  return kept || null;
}

// Commits what the agent left uncommitted and pushes the session's branch.
export async function deliverWorkspace(
  workspace: Workspace,
  author: { name: string; email: string },
  message: string,
  fresh?: Repository | null,
): Promise<Delivered> {
  const { path } = workspace;
  const identity = [
    "-c",
    `user.name=${author.name}`,
    "-c",
    `user.email=${author.email}`,
  ];
  await git(["add", "--all"], path);
  const staged = await git(["diff", "--cached", "--name-only"], path);
  if (staged)
    await git([...identity, "commit", "--quiet", "--message", message], path);
  if (!workspace.repository || !workspace.baseCommit)
    return { branch: null, commits: 0, files: [], diff: null };
  const commits = Number(
    await git(["rev-list", "--count", `${workspace.baseCommit}..HEAD`], path),
  );
  const range = `${workspace.baseCommit}..HEAD`;
  const files = changedFiles(
    await git([...plainPaths, "diff", "--name-status", "-z", range], path),
    await git([...plainPaths, "diff", "--numstat", "-z", range], path),
  ).slice(0, 200);
  const diff = files.length
    ? await patch(workspace, range, files, fresh ?? null)
    : null;
  if (!commits) return { branch: null, commits, files, diff };
  const repository = fresh ?? workspace.repository;
  try {
    await git(
      [
        ...authArgs(repository),
        "push",
        "--quiet",
        repository.url,
        `HEAD:refs/heads/${workspace.repository.branch}`,
      ],
      path,
    );
  } catch (error) {
    throw new Error(
      redact(
        error instanceof Error ? error.message : String(error),
        repository,
      ),
    );
  }
  return { branch: workspace.repository.branch, commits, files, diff };
}

// The unified diff for the session page: best effort, never in the way of
// delivering the branch. Credentials are hidden like in error messages.
async function patch(
  workspace: Workspace,
  range: string,
  files: FileChange[],
  fresh: Repository | null,
) {
  const result = await run(
    "git",
    [
      ...plainPaths,
      "diff",
      "--no-color",
      "--no-ext-diff",
      "--no-textconv",
      range,
    ],
    { cwd: workspace.path, timeoutMs: 60_000 },
  );
  if (result.code !== 0) return null;
  // Output past the capture limit is cut mid-file: drop that last file.
  const whole =
    result.stdout.length >= outputCap
      ? result.stdout.slice(0, result.stdout.lastIndexOf("\ndiff --git ") + 1)
      : result.stdout;
  return boundDiff(redact(redact(whole, workspace.repository), fresh), files);
}

export async function removeWorkspace(workspace: Workspace) {
  if (workspace.cache)
    await locked(workspace.cache, async () => {
      await run("git", ["worktree", "remove", "--force", workspace.path], {
        cwd: workspace.cache!,
      });
      await run("git", ["worktree", "prune"], { cwd: workspace.cache! });
    });
  await rm(workspace.path, { recursive: true, force: true });
}
