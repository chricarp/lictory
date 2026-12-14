import {
  appendFile,
  mkdir,
  readFile,
  rm,
  rmdir,
  writeFile,
} from "node:fs/promises";
import { join, resolve } from "node:path";
import { run } from "@lictory/runner/process";
import type {
  AgentHarness,
  HarnessContext,
  HarnessRun,
} from "@lictory/runner/harness/types";
import { sessionInstructions, summarize } from "@lictory/runner/harness/shared";
import { runTurns, workspacePath } from "@lictory/runner/harness/turns";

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
// Gemini CLI reads MCP servers only from settings files, so the session
// adds `lictory` to the worktree's `.gemini/settings.json` (the token stays
// in the environment: `$LICTORY_SESSION_TOKEN`), keeps that change out of
// commits and restores the file when the session ends.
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

// The worktree's `.gemini/settings.json` with Lictory's MCP server added,
// and how to put it back. A repository's own file keeps its settings; git
// skips the change (`--skip-worktree`) so it is never committed. A file the
// session creates is excluded from git and removed at the end.
export async function geminiSettings(ctx: HarnessContext) {
  const file = join(ctx.worktree, SETTINGS);
  const directory = join(ctx.worktree, ".gemini");
  const original = await readFile(file, "utf8").catch(() => null);
  let settings: Record<string, unknown> = {};
  if (original !== null) {
    try {
      const parsed: unknown = JSON.parse(original);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
        throw new Error("not a JSON object");
      settings = parsed as Record<string, unknown>;
    } catch (error) {
      throw new Error(
        `Gemini CLI reads Lictory's MCP server from ${SETTINGS}, and the repository's copy could not be read as JSON (${error instanceof Error ? error.message : String(error)}). Remove its comments, or run this agent with another harness.`,
      );
    }
  }
  const servers =
    settings.mcpServers && typeof settings.mcpServers === "object"
      ? (settings.mcpServers as Record<string, unknown>)
      : {};
  const merged = {
    ...settings,
    mcpServers: {
      ...servers,
      lictory: {
        type: "http",
        url: ctx.lictory.mcpUrl,
        headers: { Authorization: "Bearer $LICTORY_SESSION_TOKEN" },
        trust: true,
      },
    },
  };
  const git = (args: string[]) => run("git", args, { cwd: ctx.worktree });
  const createdDirectory = await mkdir(directory, { recursive: true });
  if (original === null) {
    const exclude = await git(["rev-parse", "--git-path", "info/exclude"]);
    if (exclude.code === 0) {
      const path = resolve(ctx.worktree, exclude.stdout.trim());
      const current = await readFile(path, "utf8").catch(() => "");
      if (!current.split("\n").includes(`/${SETTINGS}`))
        await appendFile(
          path,
          `${current && !current.endsWith("\n") ? "\n" : ""}/${SETTINGS}\n`,
        );
    }
  } else await git(["update-index", "--skip-worktree", SETTINGS]);
  await writeFile(file, `${JSON.stringify(merged, null, 2)}\n`);
  return async () => {
    if (original === null) {
      await rm(file, { force: true });
      if (createdDirectory) await rmdir(directory).catch(() => undefined);
      return;
    }
    await writeFile(file, original);
    await git(["update-index", "--no-skip-worktree", SETTINGS]);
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
          if (line.message) ctx.emit("error", { message: line.message });
          break;
        case "result":
          endMessage();
          if (line.status === "error")
            turn.error =
              line.error?.message ?? "Gemini CLI ended the turn with an error.";
          break;
        default:
          break;
      }
    },
    summary: () => lastMessage || undefined,
    async cleanup() {
      await restore?.();
    },
  });
}
