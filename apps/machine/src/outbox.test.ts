import { eventLimits, type NodeEvent } from "@lictory/machine-protocol/events";
import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { lacks } from "@lictory/machine/test/check.test-helper";
import { LictoryError } from "@lictory/machine/client";
import { Outbox } from "@lictory/machine/outbox";
import { redactor } from "@lictory/machine/redact";

/** A lictory that keeps events as the real one does: gapless, and a repeat changes nothing. */
function lictory() {
  const kept: NodeEvent[] = [];
  let trouble: ((acked: number) => void) | null = null;
  return {
    kept,
    next: (what: typeof trouble) => (trouble = what),
    send: async ({ events }: { events: NodeEvent[] }) => {
      if (events[0]!.seq > kept.length + 1)
        throw new LictoryError("sequence_gap", "Gap.", kept.length);
      const size = Buffer.byteLength(JSON.stringify(events));
      if (
        events.length > eventLimits.batch ||
        (events.length > 1 && size > eventLimits.batchBytes + 1000)
      )
        throw new LictoryError("invalid", "Too large.");
      kept.push(...events.slice(kept.length + 1 - events[0]!.seq));
      const now = trouble;
      trouble = null;
      now?.(kept.length);
      return { acked: kept.length };
    },
  };
}
const open = (
  h: ReturnType<typeof lictory>,
  onError = mock.fn<(e: unknown) => void>(),
) => ({
  outbox: new Outbox(h.send, redactor("a-secret-value"), onError, 1),
  onError,
});
const say = (outbox: Outbox, text: string) =>
  outbox.add("message", { itemId: "m", text });

void test("events arrive complete, in order and once", async () => {
  const h = lictory();
  const { outbox } = open(h);
  for (let i = 1; i <= 450; i++) say(outbox, `${i} ${"x".repeat(5000)}`);
  await outbox.flush();
  say(outbox, "451");
  await outbox.flush();
  assert.deepEqual(
    h.kept.map((e) => e.seq),
    Array.from({ length: 451 }, (_, i) => i + 1),
  );
  assert.equal(outbox.lastSeq, 451);
});

void test("a Lictory that says it has less gets the rest again", async () => {
  const h = lictory();
  const { outbox, onError } = open(h);
  h.next(() => {
    // It kept two of three, and says so on the next call.
    h.kept.pop();
    throw new LictoryError("sequence_gap", "Gap.", 2);
  });
  for (const text of ["a", "b", "c"]) say(outbox, text);
  await outbox.flush();
  assert.deepEqual(
    h.kept.map((e) => e.data.text),
    ["a", "b", "c"],
  );
  assert.equal(onError.mock.callCount(), 0);
});

void test("nothing is sent after Lictory took the attempt away", async () => {
  const h = lictory();
  const { outbox, onError } = open(h);
  h.next(() => {
    throw new LictoryError("lease_lost", "Gone.");
  });
  say(outbox, "a");
  await assert.rejects(outbox.flush(), /Gone\./);
  say(outbox, "b");
  await assert.rejects(outbox.flush(), /Gone\./);
  assert.equal(h.kept.length, 1);
  assert.equal(onError.mock.callCount(), 1);
});

void test("an event Lictory would refuse does not block the ones after it", async () => {
  const h = lictory();
  const { outbox } = open(h);
  assert.equal(outbox.add("command", { itemId: 5, status: "exploded" }), false);
  const question = { requestId: "q", kind: "question", title: "Which?" };
  assert.equal(
    outbox.add("request", { ...question, detail: "x".repeat(100_000) }),
    false,
  );
  assert.equal(outbox.add("request", question), true);
  say(outbox, "It is a-secret-value.");
  await outbox.flush();
  assert.deepEqual(
    h.kept.map((e) => e.type),
    ["error", "error", "request", "message"],
  );
  lacks(JSON.stringify(h.kept), "a-secret-value");
});

void test("an agent that never stops talking ends its attempt before it fills the machine's memory", async () => {
  const onError = mock.fn<(e: unknown) => void>();
  // A lictory that is away.
  const outbox = new Outbox(
    () => new Promise(() => undefined),
    redactor(),
    onError,
    1,
  );
  for (let i = 0; i < 6000; i++) say(outbox, "x".repeat(12_000));
  assert.equal(onError.mock.callCount(), 1);
  assert.ok(outbox.lastSeq < 3000);
});
