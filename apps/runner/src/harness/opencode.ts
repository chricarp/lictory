import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { run } from "@lictory/runner/process";
import type {
  AgentHarness,
  HarnessContext,
  HarnessRun,
  Readiness,
} from "@lictory/runner/harness/types";
import { sessionInstructions } from "@lictory/core/factory/instructions";
import { summarize } from "@lictory/runner/harness/shared";
import { runTurns, workspacePath } from "@lictory/runner/harness/turns";
import { tokenCount, type SessionUsage } from "@lictory/core/factory/protocol";

// OpenCode 2 through `opencode run` (checked against the source and
// documentation of OpenCode 2.5.1; no live model run):
//
//   opencode run --standalone --format json [--session <id>] < prompt
//
// Each turn is one process reading its message from standard input and
// printing JSON lines, each with the `sessionID`: `text` and `reasoning`
// {part: {text}} when a block ends, `tool_use` {part: {id, tool, state:
// {status: "completed" | "error", input, output | error, metadata}}} when a
// tool finishes, `step_start`, `step_finish` and `error` {error: {message}}
// before it exits 1. A steering message continues the session with
// `--session <sessionID>`; an interrupt sends SIGINT, which cancels the
// session's work and exits.
//
// `--standalone` runs a private server for the turn, so the configuration
// below applies (a background OpenCode service would ignore it):
// OPENCODE_CONFIG_CONTENT adds the session instructions, Lictory's MCP
// server (the token stays in the environment: `{env:LICTORY_SESSION_TOKEN}`,
// tools exposed directly rather than through Code Mode) and a rule that
// keeps file tools inside the worktree. `opencode run` asks nobody: a
// permission rule that would ask a person is rejected and the agent
// continues without it, so OpenCode sessions raise no approval requests.
//
// OpenCode 1 (`opencode-ai`) has another configuration and output format;
// the runner does not report it.

type State = {
  status?: string;
  input?: Record<string, unknown>;
  output?: string;
  error?: string;
  metadata?: { metadata?: Record<string, unknown> } & Record<string, unknown>;
};
type Line = {
  type?: string;
  sessionID?: string;
  part?: {
    id?: string;
    type?: string;
    text?: string;
    tool?: string;
    state?: State;
    messageID?: string;
    cost?: number;
    tokens?: {
      input?: number;
      output?: number;
      reasoning?: number;
      cache?: { read?: number; write?: number };
    };
  };
  error?: { message?: string; data?: { message?: string } };
};

const shellTools = new Set(["shell", "bash"]);
const fileStatus: Record<string, "add" | "delete" | "modify"> = {
  added: "add",
  deleted: "delete",
  modified: "modify",
};

// The run's usage from OpenCode's `step_finish` lines (checked against the
// source of OpenCode 2.5.1): each covers one model call (step) alone, so
// steps add up, a step reported again (by its message) replacing its
// earlier report. `tokens.input` leaves out cache reads and writes, and
// `output` leaves out reasoning, so both are added back. The cost is
// OpenCode's own (the provider's charge or its price catalog); a zero
// means it had no price, so none is reported then. Null until a step
// finishes.
export function opencodeUsage(model: string | null) {
  const steps = new Map<
    string,
    { input: number; output: number; cost: number }
  >();
  return (line: Line): SessionUsage | null => {
    const part = line.part;
    if (line.type !== "step_finish" || !part?.tokens) return null;
    const t = part.tokens;
    steps.set(part.messageID ?? `step-${steps.size}`, {
      input:
        tokenCount(t.input) +
        tokenCount(t.cache?.read) +
        tokenCount(t.cache?.write),
      output: tokenCount(t.output) + tokenCount(t.reasoning),
      cost:
        typeof part.cost === "number" && Number.isFinite(part.cost)
          ? Math.max(0, part.cost)
          : 0,
    });
    let input = 0;
    let output = 0;
    let cost = 0;
    for (const step of steps.values()) {
      input += step.input;
      output += step.output;
      cost += step.cost;
    }
    return {
      inputTokens: input,
      outputTokens: output,
      turns: steps.size,
      ...(model ? { model: model.slice(0, 200) } : {}),
      ...(cost > 0 ? { costUsd: cost } : {}),
    };
  };
}

export const opencode: AgentHarness = {
  id: "opencode",
  async detect(config) {
    const command = config.harnesses.opencode?.command ?? "opencode";
    const result = await run(command, ["--version"], { timeoutMs: 15_000 });
    if (result.code !== 0) return null;
    const version = /(\d+)\.\d+\.\d+[\w.-]*/.exec(result.stdout);
    if (!version || Number(version[1]) < 2) return null;
    return version[0];
  },
  ready(config) {
    return opencodeReadiness(config.harnesses.opencode?.command ?? "opencode");
  },
  start(ctx) {
    return startOpencode(ctx);
  },
};

// `opencode auth list --format json` lists the integrations OpenCode can
// use (stored credentials or provider keys in the environment), each with
// its connections. Only integration names are repeated: a connection's
// label can name the account.
export async function opencodeReadiness(command: string): Promise<Readiness> {
  const result = await run(
    command,
    ["auth", "list", "--standalone", "--format", "json"],
    { timeoutMs: 60_000 },
  );
  type Integration = { name?: unknown; connections?: unknown };
  let integrations: Integration[] | null = null;
  try {
    const parsed: unknown = JSON.parse(result.stdout);
    if (Array.isArray(parsed)) integrations = parsed as Integration[];
  } catch {
    integrations = null;
  }
  const connected = integrations?.filter(
    (i) => Array.isArray(i.connections) && i.connections.length > 0,
  );
  if (result.code === 0 && connected?.length) {
    const names = connected
      .map((i) => (typeof i.name === "string" ? i.name : null))
      .filter(Boolean);
    return {
      state: "ready",
      detail: names.length
        ? `signed in (${names.join(", ")})`.slice(0, 200)
        : "signed in",
    };
  }
  if (result.code === 0 && connected)
    return {
      state: "not-ready",
      detail: "is installed but has no provider",
      fix: "Run `opencode auth login` as the runner's account, or give the runner a provider's API key (a service does not read your shell profile).",
    };
  return {
    state: "unknown",
    detail: "did not say which providers it can use",
    fix: "Run `opencode auth list` as the runner's account (needs OpenCode 2).",
  };
}

function startOpencode(ctx: HarnessContext): HarnessRun {
  const settings = ctx.config.harnesses.opencode ?? {};
  const instructionsFile = "opencode-instructions.md";
  const configuration = JSON.stringify({
    instructions: [join(ctx.scratch.exec, instructionsFile)],
    mcp: {
      servers: {
        lictory: {
          type: "remote",
          url: ctx.lictory.mcpUrl,
          oauth: false,
          headers: { Authorization: "Bearer {env:LICTORY_SESSION_TOKEN}" },
          codemode: false,
        },
      },
    },
    permissions: [
      { action: "external_directory", resource: "*", effect: "deny" },
    ],
  });
  let sessionId: string | null = null;
  let lastMessage = "";
  const trackUsage = opencodeUsage(ctx.model);

  const tool = (part: NonNullable<Line["part"]>) => {
    const callId = part.id ?? "";
    const name = part.tool ?? "tool";
    const state = part.state ?? {};
    const input = state.input ?? {};
    const failed = state.status === "error";
    const output = (failed ? state.error : state.output) ?? "";
    const metadata = state.metadata?.metadata ?? {};
    ctx.emit("tool_call", {
      callId,
      name,
      input,
      summary: summarize(name, input),
    });
    if (shellTools.has(name))
      ctx.emit("command", {
        callId,
        command: typeof input.command === "string" ? input.command : "",
        output,
        exitCode: typeof metadata.exit === "number" ? metadata.exit : null,
      });
    else ctx.emit("tool_result", { callId, output, isError: failed });
    if (failed) return;
    const changes: { path: string; kind: "add" | "delete" | "modify" }[] = [];
    if (Array.isArray(metadata.files))
      for (const file of metadata.files as {
        file?: unknown;
        status?: unknown;
      }[])
        if (typeof file.file === "string")
          changes.push({
            path: workspacePath(ctx, file.file),
            kind: fileStatus[String(file.status)] ?? "modify",
          });
    const path = input.path ?? input.filePath;
    if (!changes.length && (name === "write" || name === "edit"))
      if (typeof path === "string")
        changes.push({
          path: workspacePath(ctx, path),
          kind:
            name === "write" && output.startsWith("Created") ? "add" : "modify",
        });
    if (changes.length) ctx.emit("file_change", { changes });
  };

  return runTurns(ctx, ctx.prompt, {
    name: "OpenCode",
    async prepare() {
      await writeFile(
        join(ctx.scratch.host, instructionsFile),
        sessionInstructions(ctx),
        { mode: 0o600 },
      );
    },
    spawn(prompt) {
      const child = ctx.exec.spawn(
        settings.command ?? "opencode",
        [
          "run",
          "--standalone",
          "--format",
          "json",
          "--thinking",
          ...(sessionId ? ["--session", sessionId] : []),
          ...(ctx.model ? ["--model", ctx.model] : []),
          ...(settings.args ?? []),
        ],
        {
          stdin: "pipe",
          env: {
            LICTORY_SESSION_TOKEN: ctx.lictory.token,
            OPENCODE_CONFIG_CONTENT: configuration,
          },
        },
      );
      child.stdin?.on("error", () => undefined);
      child.stdin?.end(prompt);
      return child;
    },
    line(raw, turn) {
      let line: Line;
      try {
        line = JSON.parse(raw) as Line;
      } catch {
        return;
      }
      if (line.sessionID) sessionId = line.sessionID;
      const usage = trackUsage(line);
      if (usage) ctx.reportUsage(usage);
      const part = line.part;
      switch (line.type) {
        case "text":
          if (part?.text?.trim()) {
            lastMessage = part.text.trim();
            ctx.emit("message", { text: part.text });
          }
          break;
        case "reasoning":
          if (part?.text?.trim()) ctx.emit("reasoning", { text: part.text });
          break;
        case "tool_use":
          if (part) tool(part);
          break;
        case "error":
          turn.error =
            line.error?.message ??
            line.error?.data?.message ??
            "OpenCode reported an error.";
          break;
        default:
          break;
      }
    },
    resumable: () => sessionId !== null,
    summary: () => lastMessage || undefined,
  });
}
