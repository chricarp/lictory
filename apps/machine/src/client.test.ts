import { createServer, type RequestListener } from "node:http";
import type { AddressInfo } from "node:net";
import assert from "node:assert/strict";
import { mock, test } from "node:test";
import {
  finishing,
  onTestFinished,
} from "@lictory/machine/test/check.test-helper";
import { LictoryClient } from "@lictory/machine/client";

finishing();

async function lictory(listener: RequestListener) {
  const server = createServer(listener);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  onTestFinished(() => {
    server.closeAllConnections();
    server.close();
  });
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}
const signal = new AbortController().signal;
const events = {
  events: [
    {
      seq: 1,
      type: "message" as const,
      at: new Date().toISOString(),
      data: { itemId: "m", text: "a" },
    },
  ],
};

void test("a call is repeated until Lictory answers, and what it refuses is not", async () => {
  let calls = 0;
  const url = await lictory((req, res) => {
    calls++;
    if (calls === 1) return void req.socket.destroy();
    if (calls === 2)
      return void res.writeHead(502).end("<html>Bad gateway</html>");
    if (calls === 3) return void res.writeHead(200).end('{"acked":1}');
    res.writeHead(409).end('{"error":{"kind":"lease_lost","message":"Gone."}}');
  });
  const attempt = new LictoryClient(url, "credential").attempt(
    "att1",
    "lease-token",
    signal,
  );
  assert.deepEqual(await attempt.events(events), { acked: 1 });
  await assert.rejects(attempt.events(events), {
    kind: "lease_lost",
  });
  assert.equal(calls, 4);
});

void test("unavailable optional evidence cannot stall a release", async () => {
  let calls = 0;
  const url = await lictory((req, res) => {
    calls++;
    if (req.url!.endsWith("/release")) res.writeHead(200).end("{}");
    else res.writeHead(503).end();
  });
  const a = new LictoryClient(url, "credential").attempt("a", "lease", signal);
  await Promise.all(
    [
      a.diff({
        base: "a".repeat(40),
        head: "b".repeat(40),
        files: [],
        truncated: false,
        patch: null,
      }),
      a.keepSession({ inputSeq: 0 }, Buffer.alloc(1), signal),
    ].map((sent) => assert.rejects(sent, { kind: "unavailable" })),
  );
  await a.release({ reason: "Stop", lastSeq: 0 });
  assert.equal(calls, 3);
});

void test("a long conversation gets the time it takes to send, until the machine has to leave", async () => {
  const url = await lictory(() => undefined);
  const a = new LictoryClient(url, "credential").attempt("a", "lease", signal);
  const limits = mock.method(AbortSignal, "timeout");
  onTestFinished(() => limits.mock.restore());
  const leave = new AbortController();
  const sent = [1, 32 * 2 ** 20].map((bytes) =>
    a.keepSession({ inputSeq: 0 }, Buffer.alloc(bytes), leave.signal),
  );
  const ended = Promise.all(sent.map((s) => assert.rejects(s, /Leaving\./)));
  const [short, long] = limits.mock.calls.map((c) => c.arguments[0]) as [
    number,
    number,
  ];
  assert.ok(short < 31_000);
  // 2 Mbit/s, and never without an end.
  assert.ok(long > 130_000);
  assert.ok(long < 180_000);
  leave.abort(new Error("Leaving."));
  await ended;
});

void test("a lost lease ends a call that waits", async () => {
  const url = await lictory(() => undefined);
  const lost = new AbortController();
  const waiting = new LictoryClient(url, "c")
    .attempt("att1", "t", lost.signal)
    .inputs({ after: 0, wait: 25 });
  setTimeout(() => lost.abort(new Error("Lost.")), 50);
  await assert.rejects(waiting, /Lost\./);
});

void test("the credential does not follow a redirect", async () => {
  const seen: unknown[] = [];
  const elsewhere = await lictory((req, res) => {
    seen.push(req.headers.authorization);
    res.end("{}");
  });
  const url = await lictory(
    (_, res) => void res.writeHead(307, { location: elsewhere }).end(),
  );
  await assert.rejects(
    new LictoryClient(url, "credential").claim(
      { freeSlots: 1, wait: 0 },
      signal,
    ),
  );
  assert.deepEqual(seen, []);
});
