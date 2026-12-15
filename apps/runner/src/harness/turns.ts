import type { ChildProcess } from "node:child_process";
import { onLines, tail } from "@lictory/runner/process";
import {
  IDLE_GRACE_MS,
  PERSON_WAIT_MS,
  type HarnessContext,
  type HarnessResult,
  type HarnessRun,
} from "@lictory/runner/harness/types";

// For harnesses that run one process per turn and continue their own
// session on the next (Gemini CLI, OpenCode): a turn's process prints JSON
// lines, an interrupt stops it with SIGINT, the next message starts the
// next turn. Such harnesses raise no approval requests, so `answer` does
// nothing. Their agent asks a person with Lictory's askPerson tool, over
// the MCP server the adapter configures, and ends its turn: the turn end
// waits through `nextMessage` like any other, the session holds it until
// the answer, and the answer starts the next turn.

// What a turn learned from its output: the error it reported, if any.
export type TurnState = { error: string | null };

export type TurnHarness = {
  // "Gemini CLI", for error messages.
  name: string;
  // Before the first turn (configuration files…).
  prepare?(): Promise<void>;
  // Starts one turn's process.
  spawn(prompt: string): ChildProcess;
  // One line of the turn's standard output.
  line(raw: string, turn: TurnState): void;
  // Whether the next turn continues the harness's session: false until
  // its output named the session (a turn interrupted at startup), and the
  // next message then carries the first prompt again.
  resumable(): boolean;
  // The agent's last message, for the session's summary.
  summary(): string | undefined;
  // After the last turn, also when the run failed or was stopped.
  cleanup?(): Promise<void>;
};

export function runTurns(
  ctx: HarnessContext,
  firstPrompt: string,
  harness: TurnHarness,
): HarnessRun {
  let child: ChildProcess | undefined;
  let interrupted = false;
  let stopped = false;
  const waiting = new AbortController();

  // One turn: resolves with the turn's error, or null.
  const turn = (prompt: string) =>
    new Promise<string | null>((resolve) => {
      const state: TurnState = { error: null };
      const started = harness.spawn(prompt);
      child = started;
      const stderr = tail(started);
      onLines(started, (raw) => harness.line(raw, state));
      started.on("error", (error) => {
        state.error = `${harness.name} could not start: ${error.message}`;
      });
      started.on("close", (code) => {
        child = undefined;
        if (
          !state.error &&
          code !== 0 &&
          code !== null &&
          !interrupted &&
          !stopped
        )
          state.error = stderr() || `${harness.name} exited with code ${code}.`;
        resolve(state.error);
      });
      // `close` waits for the output pipes, which a process the harness
      // started can hold open after the harness was killed: a stopped run
      // ends shortly after the harness itself exits.
      started.on("exit", () => {
        if (!stopped) return;
        setTimeout(() => {
          child = undefined;
          resolve(state.error);
        }, 2_000).unref();
      });
    });

  const done = (async (): Promise<HarnessResult> => {
    try {
      await harness.prepare?.();
      let prompt: string | null = firstPrompt;
      while (prompt !== null && !stopped) {
        interrupted = false;
        const error = await turn(prompt);
        if (stopped) break;
        if (error && !interrupted)
          return { outcome: "failed", error, summary: harness.summary() };
        const next = await ctx.nextMessage(
          interrupted ? PERSON_WAIT_MS : IDLE_GRACE_MS,
          waiting.signal,
        );
        prompt =
          next === null || harness.resumable()
            ? next
            : `${firstPrompt}\n\n---\n\n${next}`;
      }
      return { outcome: "completed", summary: harness.summary() };
    } catch (error) {
      return {
        outcome: "failed",
        error: error instanceof Error ? error.message : String(error),
        summary: harness.summary(),
      };
    } finally {
      await harness
        .cleanup?.()
        .catch((error: unknown) =>
          ctx.log(
            `${harness.name} cleanup failed: ${error instanceof Error ? error.message : String(error)}`,
          ),
        );
    }
  })();

  return {
    interrupt() {
      if (!child) return;
      interrupted = true;
      child.kill("SIGINT");
    },
    answer: () => undefined,
    stop() {
      stopped = true;
      waiting.abort();
      const running = child;
      running?.kill("SIGTERM");
      setTimeout(() => {
        if (running?.exitCode === null && running.signalCode === null)
          running.kill("SIGKILL");
      }, 5_000).unref();
    },
    done,
  };
}

// A path the harness reported, relative to the worktree when inside it.
export function workspacePath(ctx: HarnessContext, path: string) {
  const plain = path.startsWith("file://")
    ? decodeURIComponent(path.slice("file://".length))
    : path;
  const root = ctx.exec.cwd.replace(/\/+$/, "");
  return plain.startsWith(`${root}/`) ? plain.slice(root.length + 1) : plain;
}
