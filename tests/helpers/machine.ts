import { installCodeLoop } from "@lictory/core/code/loop";
import {
  keepWork,
  saveChange,
  keepFile,
} from "@lictory/core/factory/machines/work";
import { expect, type APIRequestContext } from "@playwright/test";
import { installFactoryLoop } from "@lictory/core/factory/loop";
import { connectMachine } from "@lictory/core/factory/machine.test-helper";
import { claim } from "@lictory/core/factory/machines/claim";
import { finished } from "@lictory/core/factory/machines/ending";
import {
  started,
  readInputs,
  takeEvents,
} from "@lictory/core/factory/machines/progress";
import {
  sha,
  sessionOf,
} from "@lictory/core/factory/machines/machines.test-helper";
import type { NodeEvent } from "@lictory/machine-protocol/events";
import type { CodingTool } from "@lictory/machine-protocol/profiles";
import type { Assignment } from "@lictory/machine-protocol/protocol";
import { withDb, type Seeded } from "./seed";

// Drive the machine side of a browser conversation through the same operations
// as the HTTP routes. Each step opens its own database connection.
export async function machineFor(
  seeded: Seeded,
  codeHost = false,
  tools: CodingTool[] = [],
) {
  const machine = await withDb((db) =>
    connectMachine(db, seeded.organizationId, seeded.owner.id, {
      codeHost,
      tools,
    }),
  );
  const step = <T>(fn: Parameters<typeof withDb<T>>[0]) =>
    withDb(async (db) => {
      installFactoryLoop(db);
      if (codeHost) installCodeLoop(db);
      return fn(db);
    });
  return async () => {
    let found: Assignment | null = null;
    await expect
      .poll(
        async () => {
          found = await step((db) => claim(db, machine));
          return !!found;
        },
        { timeout: 90000 },
      )
      .toBe(true);
    const given: Assignment = found!;
    const lease = { attemptId: given.attemptId, leaseToken: given.leaseToken };
    await step((db) => started(db, machine, lease, { baseSha: sha(1) }));
    let seq = 0,
      cursor = given.inputCursor;
    const say = (type: NodeEvent["type"], data: Record<string, unknown>) =>
      step((db) =>
        takeEvents(db, machine, lease, {
          events: [{ seq: ++seq, type, at: new Date().toISOString(), data }],
        }),
      );
    return {
      given,
      sessionId: given.job.id,
      handOver: (name: string, text: string | Buffer) =>
        step((db) => keepFile(db, machine, lease, name, Buffer.from(text))),
      addedFile: (path: string, patch: string) =>
        say("file_change", {
          files: [{ path, kind: "add", additions: 1, deletions: 0 }],
          diff: `diff --git a/${path} b/${path}\n--- /dev/null\n+++ b/${path}\n${patch}`,
        }),
      keep: (base: string, head: string) =>
        step((db) =>
          keepWork(
            db,
            machine,
            lease,
            { base, head },
            Buffer.from(
              "# v2 git bundle\n" + head + " refs/heads/change\n\nPACK",
            ),
          ),
        ),
      change: (diff: Parameters<typeof saveChange>[3]) =>
        step((db) => saveChange(db, machine, lease, diff)),
      message: (text: string) =>
        say("message", { itemId: String(seq + 1), text }),
      idle: () => say("status", { phase: "idle", failed: false }),
      ask: (title: string, action?: Record<string, unknown>) =>
        say("request", {
          kind: action ? "permission" : "question",
          requestId: "ask-" + seq,
          title,
          action,
          options: [],
        }),
      async call(
        request: APIRequestContext,
        name: string,
        args: Record<string, unknown>,
      ) {
        const session = await step((db) => sessionOf(db, given.job.id));
        const response = await request.post("/api/mcp", {
          headers: { Authorization: `Bearer ${given.lictory!.token}` },
          data: {
            jsonrpc: "2.0",
            id: 1,
            method: "tools/call",
            params: {
              name,
              arguments: {
                organizationId: seeded.organizationId,
                claimId: session.startedByPolicy?.claimId,
                ...args,
              },
            },
          },
        });
        expect(response.ok()).toBe(true);
        const body = (await response.json()) as {
          result?: { isError?: boolean };
          error?: unknown;
        };
        expect(body.error).toBeUndefined();
        expect(body.result).toBeDefined();
        expect(body.result?.isError, JSON.stringify(body.result)).toBeFalsy();
      },
      async hear() {
        const inputs = await step((db) =>
          readInputs(db, machine, lease, cursor),
        );
        cursor = inputs!.inputs.at(-1)?.seq ?? cursor;
        await step((db) => readInputs(db, machine, lease, cursor));
        return inputs!.inputs;
      },
      end: (
        summary: string,
        extra: Partial<Parameters<typeof finished>[3]> = {},
      ) =>
        step((db) =>
          finished(db, machine, lease, {
            lastSeq: seq,
            summary,
            usage: null,
            pushed: null,
            error: null,
            outcome: "completed",
            ...extra,
          }),
        ),
    };
  };
}
