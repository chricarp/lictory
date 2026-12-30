import { z } from "zod";
import { and, eq, sql } from "drizzle-orm";
import * as s from "@lictory/core/db/schema";
import { targetMember } from "@lictory/core/factory/machines/members";
import { boundEvent, limits } from "@lictory/core/factory/protocol";
import { addInput, memberName } from "@lictory/core/factory/sessions";
import {
  appendEvents,
  factoryWrite,
  lockSession,
  projectSession,
  steeredBy,
  updateSession,
} from "@lictory/core/factory/store";
import {
  current,
  refused,
  type Access,
  type Installation,
} from "@lictory/core/factory/workspaces/access";
import {
  admit,
  opensShell,
  type Deed,
} from "@lictory/core/factory/workspaces/policy";
import { tr } from "@lictory/core/i18n/text";

type Outcome = (succeeded: boolean) => Promise<unknown>;
const refusal = "Manage this from Lictory instead.";
/** Answers the hub waits for on one connection. An engine that never answers fills no memory. */
const maxAwaited = 128;
const rpcId = z.union([z.number(), z.string().max(200)]);
const packet = z.looseObject({
  _tag: z.string(),
  id: rpcId.optional(),
  tag: z.string().optional(),
  payload: z.unknown().optional(),
});
const batch = z.union([packet, z.array(packet).max(maxAwaited)]);
const response = z.object({
  _tag: z.literal("Exit"),
  requestId: rpcId,
  exit: z.object({ _tag: z.string() }),
});

/**
 * Stands between a person's browser and the engine's calls. It refuses what is Lictory’s to decide, and
 * records what a person does before the engine hears of it: what cannot be recorded does not happen.
 */
export function gate(
  hub: Installation,
  access: Access,
  to: {
    engine: (data: Buffer, binary: boolean) => void;
    browser: (text: string) => void;
    /** Whether more may come, or an action is still being recorded. */
    busy: (busy: boolean) => void;
    fail: () => void;
  },
) {
  const outcomes = new Map<string, Outcome>();
  let terminal = false;
  let pending = 0;
  let recording: Promise<void> | null = null;

  function sent(data: Buffer, binary: boolean) {
    const message = batch.parse(JSON.parse(data.toString()));
    const deeds: { id: string; deed: Deed }[] = [];
    let changed = false;
    const items = (Array.isArray(message) ? message : [message]).filter(
      (item) => {
        if (item._tag !== "Request") {
          if (!["Ping", "Ack", "Interrupt", "Eof"].includes(item._tag))
            throw refused();
          return true;
        }
        if (item.id === undefined) throw refused();
        const admitted =
          access.terminal || !opensShell(item.tag, item.payload)
            ? admit(item.tag, item.payload)
            : null;
        changed ||= !admitted || admitted.payload !== item.payload;
        if (!admitted) {
          const exit = {
            _tag: "Failure",
            cause: [{ _tag: "Die", defect: refusal }],
          };
          to.browser(
            JSON.stringify({ _tag: "Exit", requestId: item.id, exit }),
          );
          return false;
        }
        item.payload = admitted.payload;
        const { deed } = admitted;
        // Once per connection: reattaching and every key press would drown the log.
        if (deed && !(deed.name === "terminal.open" && terminal)) {
          terminal ||= deed.name === "terminal.open";
          deeds.push({ id: String(item.id), deed });
        }
        return true;
      },
    );
    const pass = () => {
      if (!items.length) return;
      if (!changed) return to.engine(data, binary);
      to.engine(
        Buffer.from(JSON.stringify(Array.isArray(message) ? items : items[0])),
        false,
      );
    };
    if (!deeds.length && !recording) return pass();

    // Everything after it waits, so the engine sees what a person did in their order.
    const count = Math.max(1, deeds.length);
    pending += count;
    if (pending > maxAwaited) throw refused();
    to.busy(true);
    const mine = (recording ?? Promise.resolve())
      .then(async () => {
        for (const { id, deed } of deeds) {
          outcomes.set(id, await record(hub, access, deed));
          if (outcomes.size > maxAwaited)
            outcomes.delete(outcomes.keys().next().value!);
        }
        pass();
      })
      .catch(to.fail)
      .finally(() => {
        pending -= count;
        if (recording !== mine) return;
        recording = null;
        to.busy(false);
      });
    recording = mine;
  }

  function received(data: Buffer) {
    if (!outcomes.size || !data.includes('"Exit"')) return;
    let items: unknown[];
    try {
      items = [JSON.parse(data.toString()) as unknown].flat();
    } catch {
      return; // One part of a long answer. None of those that matter here are long.
    }
    for (const value of items) {
      const { data: item } = response.safeParse(value);
      if (!item) continue;
      const id = String(item.requestId);
      const outcome = outcomes.get(id);
      outcomes.delete(id);
      outcome?.(item.exit?._tag === "Success").catch(() =>
        console.warn("Could not save how a workspace action ended."),
      );
    }
  }
  return { sent, received };
}

async function record(
  hub: Installation,
  access: Access,
  deed: Deed,
): Promise<Outcome> {
  const { organizationId, userId, sessionId, attemptId } = access;
  const { message, memberId, name } = deed;
  const callId = crypto.randomUUID();
  const i = s.agentSessionInput;
  const command =
    message &&
    and(
      eq(i.organizationId, organizationId),
      eq(i.sessionId, sessionId),
      eq(i.kind, "message"),
      sql`${i.data}->>'workspaceAttempt' = ${attemptId}`,
      sql`${i.data}->>'workspaceCommand' = ${message.commandId}`,
    );
  const generation = await factoryWrite(hub.db, organizationId, async (tx) => {
    const row = await lockSession(tx, organizationId, sessionId);
    if (!row) throw refused();
    await current(tx, access);
    if (message || name === "thread.stop") {
      if (!memberId) throw refused();
      await targetMember(tx, row, memberId, message ? "message" : "interrupt");
    } else if (memberId) {
      const m = s.sessionMember;
      const [member] = await tx
        .select({ id: m.memberId })
        .from(m)
        .where(
          and(
            eq(m.organizationId, organizationId),
            eq(m.sessionId, sessionId),
            eq(m.generation, row.generation),
            eq(m.memberId, memberId),
          ),
        );
      if (!member) throw refused();
    }
    const authorName = await memberName(tx, userId);
    const by = { authorId: userId, authorName, memberId };
    const data = message
      ? {
          ...by,
          text: (message.text.trim() || "(No text)").slice(0, limits.text),
          ...message.more,
        }
      : { ...by, callId, name, input: deed.input };
    if (command && "text" in data) {
      const [previous] = await tx
        .select({ data: i.data })
        .from(i)
        .where(command)
        .limit(1);
      if (previous) {
        if (
          previous.data.authorId !== userId ||
          previous.data.memberId !== memberId ||
          previous.data.text !== data.text
        )
          throw refused();
        return row.generation;
      }
    }
    const inputSequence = await addInput(
      tx,
      row,
      message ? "message" : "workspace",
      {
        ...boundEvent(data),
        workspaceAttempt: attemptId,
        workspaceCommand: message?.commandId,
        memberId,
      },
      userId,
    );
    const eventSequence = await appendEvents(tx, row, [
      { type: message ? "user_message" : "tool_call", data, memberId },
    ]);
    await projectSession(
      tx,
      await updateSession(tx, row, {
        inputSequence,
        eventSequence,
        steeredBy: steeredBy(row, userId),
      }),
    );
    return row.generation;
  });
  return async (succeeded) => {
    if (message && succeeded) return;
    await factoryWrite(hub.db, organizationId, async (tx) => {
      const row = await lockSession(tx, organizationId, sessionId);
      if (row?.generation !== generation) return;
      // A refused message stays in the log, but must never become a retry prompt.
      if (command) await tx.update(i).set({ kind: "workspace" }).where(command);
      const eventSequence = await appendEvents(tx, row, [
        {
          type: "tool_result",
          memberId,
          data: {
            authorId: userId,
            memberId,
            callId,
            name,
            output: succeeded ? "" : tr("The engine refused this action."),
            isError: !succeeded,
          },
        },
      ]);
      await projectSession(tx, await updateSession(tx, row, { eventSequence }));
    });
  };
}
