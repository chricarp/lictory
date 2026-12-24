import { constants } from "node:fs";
import {
  type FileHandle,
  lstat,
  mkdir,
  open,
  readlink,
  realpath,
  rmdir,
  unlink,
} from "node:fs/promises";
import { join } from "node:path";
import { run } from "@lictory/runner/process";
import type {
  AgentHarness,
  HarnessContext,
  HarnessRun,
} from "@lictory/runner/harness/types";
import { sessionInstructions } from "@lictory/core/factory/instructions";
import { summarize } from "@lictory/runner/harness/shared";
import { runTurns, workspacePath } from "@lictory/runner/harness/turns";
import { tokenCount, type SessionUsage } from "@lictory/core/factory/protocol";

// Gemini CLI through its headless mode (checked against the source and
// documentation of @google/gemini-cli 0.73.0; no live model run):
//
//   gemini --prompt=<text> --output-format stream-json --approval-mode yolo
//
// Each turn is one process printing JSON lines: `init` {session_id, model},
// `message` {role, content, delta} (the assistant's text in chunks),
// `tool_use` {tool_name, tool_id, parameters}, `tool_result` {tool_id,
// status, output?, error?}, `error` {severity, message} and a final
// `result` {status, error?, stats}. A steering message continues the
// session with `--resume <session_id>`; an interrupt sends SIGINT, which
// ends the turn (exit 130).
//
// Headless Gemini CLI asks nobody: whatever would need a person's approval
// is denied, so it runs in `yolo` approval mode (file tools stay inside its
// workspace, commands run unasked) and raises no approval requests. Without
// sign-in it exits 41 with the reason on stderr, and it has no status
// command, so doctor does not check sign-in.
//
// Gemini CLI reads MCP servers only from settings files (a system settings
// file must be owned by root), so the session adds `lictory` to the
// worktree's `.gemini/settings.json` (the token stays in the environment:
// `$LICTORY_SESSION_TOKEN`), keeps that change out of commits and restores
// the file when the session ends.
// GEMINI_CLI_TRUST_WORKSPACE trusts the worktree for these runs: an
// untrusted folder ignores workspace settings and refuses headless runs.

type Line = {
  type?: string;
  session_id?: string;
  role?: string;
  content?: string;
  tool_name?: string;
  tool_id?: string;
  parameters?: Record<string, unknown>;
  status?: string;
  output?: string;
  error?: { type?: string; message?: string };
  severity?: string;
  message?: string;
  model?: string;
  stats?: { input_tokens?: number; output_tokens?: number };
};

const SETTINGS = ".gemini/settings.json";

export const gemini: AgentHarness = {
  id: "gemini",
  async detect(config) {
    const command = config.harnesses.gemini?.command ?? "gemini";
    const result = await run(command, ["--version"], { timeoutMs: 15_000 });
    if (result.code !== 0) return null;
    return /(\d+\.\d+\.\d+[\w.-]*)/.exec(result.stdout)?.[1] ?? null;
  },
  start(ctx) {
    return startGemini(ctx);
  },
};

// The run's usage from Gemini CLI's `result` stats (checked against
// @google/gemini-cli 0.73.0): each turn's process counts only its own model
// calls (a headless `--resume` does not restore earlier totals), so turns
// add up. `input_tokens` includes cached input; `output_tokens` is the
// visible output (the stream does not count thinking). Gemini CLI prices
// nothing. Null until a turn reports stats.
export function geminiUsage() {
  const usage: SessionUsage = { inputTokens: 0, outputTokens: 0, turns: 0 };
  return (line: Line): SessionUsage | null => {
    if (line.type === "init" && line.model)
      usage.model = line.model.slice(0, 200);
    if (line.type !== "result" || !line.stats) return null;
    usage.inputTokens += tokenCount(line.stats.input_tokens);
    usage.outputTokens += tokenCount(line.stats.output_tokens);
    usage.turns++;
    return { ...usage };
  };
}

// Settings files may carry comments (Gemini CLI strips them): removes
// `//` and `/* */` comments outside strings.
export function stripComments(text: string) {
  let out = "";
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (inString) {
      out += c;
      if (c === "\\") out += text[++i] ?? "";
      else if (c === '"') inString = false;
    } else if (c === '"') {
      inString = true;
      out += c;
    } else if (c === "/" && text[i + 1] === "/") {
      while (i < text.length && text[i] !== "\n") i++;
      out += "\n";
    } else if (c === "/" && text[i + 1] === "*") {
      const close = text.indexOf("*/", i + 2);
      i = close < 0 ? text.length : close + 1;
    } else out += c;
  }
  return out;
}

function settingsObject(text: string): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stripComments(text));
  } catch (error) {
    throw new Error(
      `${SETTINGS} in the repository is not valid JSON (${error instanceof Error ? error.message : String(error)}), so Gemini CLI cannot get Lictory's MCP server from it. Fix the file, or run this agent with another harness.`,
    );
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
    throw new Error(
      `${SETTINGS} in the repository is not a JSON object, so Gemini CLI cannot get Lictory's MCP server from it. Fix the file, or run this agent with another harness.`,
    );
  return parsed as Record<string, unknown>;
}

const serversOf = (settings: Record<string, unknown>) =>
  settings.mcpServers &&
  typeof settings.mcpServers === "object" &&
  !Array.isArray(settings.mcpServers)
    ? { ...(settings.mcpServers as Record<string, unknown>) }
    : {};

const withoutLictory = (settings: Record<string, unknown>) => {
  const servers = serversOf(settings);
  delete servers.lictory;
  const rest = { ...settings };
  delete rest.mcpServers;
  return Object.keys(servers).length ? { ...rest, mcpServers: servers } : rest;
};

// The files the session changes live in `.gemini/` of a worktree the agent
// controls: it can swap a file or the directory for a symbolic link at any
// time, so the runner never reads or writes them by path. Each file is
// opened once without following a link, checked on the open handle (a
// regular file with one name, at its place in the worktree) and read and
// written through that handle.
const notRegular = (relative: string) =>
  new Error(
    `${relative} in the repository is not a regular file, so the runner does not change it for Gemini CLI. Replace it with a file, or run this agent with another harness.`,
  );

const errorCode = (error: unknown) =>
  error && typeof error === "object" && "code" in error
    ? (error as { code?: unknown }).code
    : undefined;

// The directories between the worktree and `relative` are directories of
// the worktree, not links out of it.
async function ownDirectories(ctx: HarnessContext, relative: string) {
  const parts = relative.split("/").slice(0, -1);
  for (let i = 1; i <= parts.length; i++) {
    const info = await lstat(join(ctx.worktree, ...parts.slice(0, i))).catch(
      () => null,
    );
    if (!info?.isDirectory()) throw notRegular(relative);
  }
}

// Opens `relative` for reading and writing, creating it (only if no file
// of that name exists) when `create` is set; null when it does not exist.
async function openInWorktree(
  ctx: HarnessContext,
  relative: string,
  create: boolean,
): Promise<FileHandle | null> {
  await ownDirectories(ctx, relative);
  const path = join(ctx.worktree, relative);
  const flags = constants.O_RDWR | constants.O_NOFOLLOW;
  let handle: FileHandle;
  try {
    handle = await open(path, flags).catch(async (error: unknown) => {
      if (errorCode(error) !== "ENOENT" || !create) throw error;
      return open(path, flags | constants.O_CREAT | constants.O_EXCL, 0o644);
    });
  } catch (error) {
    if (errorCode(error) === "ENOENT") return null;
    if (
      ["ELOOP", "EMLINK", "EISDIR", "EEXIST"].includes(String(errorCode(error)))
    )
      throw notRegular(relative);
    throw error;
  }
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.nlink !== 1) throw notRegular(relative);
    // Where the handle really is: a directory swapped for a link between
    // the check above and the open would put it outside the worktree.
    const real = await readlink(`/proc/self/fd/${handle.fd}`).catch(() => null);
    if (real !== null) {
      if (real !== join(await realpath(ctx.worktree), relative))
        throw notRegular(relative);
    } else {
      const now = await lstat(path).catch(() => null);
      if (now?.dev !== info.dev || now.ino !== info.ino)
        throw notRegular(relative);
      await ownDirectories(ctx, relative);
    }
    return handle;
  } catch (error) {
    await handle.close();
    throw error;
  }
}

async function readThrough(handle: FileHandle) {
  return handle.readFile("utf8");
}

async function writeThrough(handle: FileHandle, content: string) {
  const bytes = Buffer.from(content);
  await handle.truncate(0);
  await handle.write(bytes, 0, bytes.length, 0);
}

// The file's content, or null when there is none.
async function readInWorktree(ctx: HarnessContext, relative: string) {
  const handle = await openInWorktree(ctx, relative, false);
  if (!handle) return null;
  try {
    return await readThrough(handle);
  } finally {
    await handle.close();
  }
}

async function writeInWorktree(
  ctx: HarnessContext,
  relative: string,
  content: string | null,
) {
  if (content === null) {
    // Removing a name never follows a link at that name; the directory it
    // is in must be the worktree's own.
    await ownDirectories(ctx, relative);
    await unlink(join(ctx.worktree, relative)).catch((error: unknown) => {
      if (errorCode(error) !== "ENOENT") throw error;
    });
    return;
  }
  const handle = (await openInWorktree(ctx, relative, true))!;
  try {
    await writeThrough(handle, content);
  } finally {
    await handle.close();
  }
}

// One file of the worktree the session changes, and how to put it back.
// A tracked file's change is hidden from git (`--skip-worktree`), so
// neither the agent's commits nor the runner's pick it up.
async function patch(
  ctx: HarnessContext,
  relative: string,
  change: (current: string | null) => string,
) {
  const git = (args: string[]) => run("git", args, { cwd: ctx.worktree });
  let handle = await openInWorktree(ctx, relative, false);
  let original: string | null;
  let written: string;
  let tracked = false;
  try {
    original = handle ? await readThrough(handle) : null;
    written = change(original);
    tracked =
      original !== null &&
      (await git(["ls-files", "--error-unmatch", relative])).code === 0;
    if (tracked) await git(["update-index", "--skip-worktree", relative]);
    handle ??= (await openInWorktree(ctx, relative, true))!;
    await writeThrough(handle, written);
  } catch (error) {
    if (tracked)
      await git(["update-index", "--no-skip-worktree", relative]).catch(
        () => undefined,
      );
    throw error;
  } finally {
    await handle?.close();
  }
  // Gives git its view of the file back.
  const release = async () => {
    if (tracked) await git(["update-index", "--no-skip-worktree", relative]);
  };
  return {
    original,
    written,
    release,
    async restore(content: string | null) {
      try {
        await writeInWorktree(ctx, relative, content);
      } finally {
        await release();
      }
    },
  };
}

// Runs every step even when one fails, then throws the first failure.
async function runAll(steps: (() => Promise<void>)[]) {
  const failures: Error[] = [];
  for (const step of steps)
    await step().catch((error: unknown) => {
      failures.push(error instanceof Error ? error : new Error(String(error)));
    });
  if (failures[0]) throw failures[0];
}

// Adds Lictory's MCP server to the worktree's `.gemini/settings.json`
// (keeping the repository's own settings) and returns how to undo it. A
// new file is ignored through a `.gemini/.gitignore` of this worktree only.
// At the end the file is put back as it was; if the agent changed it, its
// change stays (without Lictory's server) for the runner to commit.
export async function geminiSettings(ctx: HarnessContext) {
  const directory = join(ctx.worktree, ".gemini");
  const existing = await lstat(directory).catch(() => null);
  if (existing && !existing.isDirectory())
    throw new Error(
      ".gemini in the repository is not a directory, so the runner cannot give Gemini CLI Lictory's MCP server. Replace it with a directory, or run this agent with another harness.",
    );
  if (!existing) await mkdir(directory);
  const server = {
    type: "http",
    url: ctx.lictory.mcpUrl,
    headers: { Authorization: "Bearer $LICTORY_SESSION_TOKEN" },
    trust: true,
  };
  const undo: (() => Promise<void>)[] = [];
  const removeDirectory = async () => {
    if (!existing) await rmdir(directory).catch(() => undefined);
  };
  try {
    const settings = await patch(ctx, SETTINGS, (current) => {
      const own = current === null ? {} : settingsObject(current);
      const servers = serversOf(own);
      return `${JSON.stringify({ ...own, mcpServers: { ...servers, lictory: server } }, null, 2)}\n`;
    });
    undo.unshift(async () => {
      let now: string | null;
      try {
        now = await readInWorktree(ctx, SETTINGS);
      } catch (error) {
        // No longer a file the runner may touch: it stays as the agent
        // left it.
        await settings.release();
        throw error;
      }
      if (now === null || now === settings.written)
        return settings.restore(settings.original);
      let kept: Record<string, unknown>;
      try {
        kept = withoutLictory(settingsObject(now));
      } catch {
        // The agent left it unreadable: its file, as it is.
        return settings.restore(now);
      }
      await settings.restore(
        settings.original === null && !Object.keys(kept).length
          ? null
          : `${JSON.stringify(kept, null, 2)}\n`,
      );
    });
    const ignored =
      (
        await run("git", ["check-ignore", "--quiet", SETTINGS], {
          cwd: ctx.worktree,
        })
      ).code === 0;
    const tracked =
      (
        await run("git", ["ls-files", "--error-unmatch", SETTINGS], {
          cwd: ctx.worktree,
        })
      ).code === 0;
    if (!ignored && !tracked) {
      const gitignore = await patch(ctx, ".gemini/.gitignore", (current) =>
        current === null
          ? "settings.json\n.gitignore\n"
          : `${current}${current.endsWith("\n") || !current ? "" : "\n"}settings.json\n`,
      );
      undo.unshift(() => gitignore.restore(gitignore.original));
    }
  } catch (error) {
    await runAll(undo).catch(() => undefined);
    await removeDirectory();
    throw error;
  }
  return async () => {
    try {
      await runAll(undo);
    } finally {
      await removeDirectory();
    }
  };
}

// A shell result's exit code, from the text Gemini CLI shows when a
// command printed nothing and failed.
const exitCode = (output: string | undefined) => {
  const code = /^Command exited with code: (\d+)$/.exec(output ?? "")?.[1];
  return code ? Number(code) : null;
};

function startGemini(ctx: HarnessContext): HarnessRun {
  const settings = ctx.config.harnesses.gemini ?? {};
  const tools = new Map<
    string,
    { name: string; input: Record<string, unknown> }
  >();
  let sessionId: string | null = null;
  let text = "";
  let lastMessage = "";
  let lastError: string | null = null;
  const trackUsage = geminiUsage();
  let restore: (() => Promise<void>) | null = null;

  const endMessage = () => {
    if (text.trim()) lastMessage = text.trim();
    text = "";
  };

  return runTurns(ctx, `${sessionInstructions(ctx)}\n\n---\n\n${ctx.prompt}`, {
    name: "Gemini CLI",
    async prepare() {
      restore = await geminiSettings(ctx);
    },
    spawn(prompt) {
      text = "";
      lastError = null;
      return ctx.exec.spawn(
        settings.command ?? "gemini",
        [
          `--prompt=${prompt}`,
          "--output-format",
          "stream-json",
          "--approval-mode",
          "yolo",
          ...(sessionId ? ["--resume", sessionId] : []),
          ...(ctx.model ? ["--model", ctx.model] : []),
          ...(settings.args ?? []),
        ],
        {
          stdin: "ignore",
          env: {
            LICTORY_SESSION_TOKEN: ctx.lictory.token,
            GEMINI_CLI_TRUST_WORKSPACE: "true",
          },
        },
      );
    },
    line(raw, turn) {
      let line: Line;
      try {
        line = JSON.parse(raw) as Line;
      } catch {
        return;
      }
      const usage = trackUsage(line);
      if (usage) ctx.reportUsage(usage);
      switch (line.type) {
        case "init":
          if (line.session_id) sessionId = line.session_id;
          break;
        case "message":
          if (line.role === "assistant" && line.content) {
            text += line.content;
            ctx.emitText("message", line.content);
          }
          break;
        case "tool_use": {
          endMessage();
          const callId = line.tool_id ?? "";
          const name = line.tool_name ?? "tool";
          const input = line.parameters ?? {};
          tools.set(callId, { name, input });
          ctx.emit("tool_call", {
            callId,
            name,
            input,
            summary: summarize(name, input),
          });
          break;
        }
        case "tool_result": {
          const callId = line.tool_id ?? "";
          const tool = tools.get(callId);
          const failed = line.status === "error";
          const output = line.output ?? line.error?.message ?? "";
          if (tool?.name === "run_shell_command")
            ctx.emit("command", {
              callId,
              command:
                typeof tool.input.command === "string"
                  ? tool.input.command
                  : "",
              output,
              exitCode: exitCode(line.output) ?? (failed ? 1 : null),
            });
          else ctx.emit("tool_result", { callId, output, isError: failed });
          const path = tool?.input.file_path;
          if (
            tool &&
            !failed &&
            (tool.name === "write_file" || tool.name === "replace") &&
            typeof path === "string"
          )
            ctx.emit("file_change", {
              changes: [
                {
                  path: workspacePath(ctx, path),
                  kind:
                    tool.name === "write_file" ||
                    line.output?.startsWith("Created ")
                      ? "add"
                      : "modify",
                },
              ],
            });
          break;
        }
        case "error":
          if (line.message) {
            ctx.emit("error", { message: line.message });
            if (line.severity === "error") lastError = line.message;
          }
          break;
        case "result":
          endMessage();
          if (line.status === "error")
            turn.error =
              line.error?.message ??
              lastError ??
              "Gemini CLI ended the turn with an error.";
          break;
        default:
          break;
      }
    },
    resumable: () => sessionId !== null,
    summary: () => lastMessage || undefined,
    async cleanup() {
      await restore?.();
    },
  });
}
