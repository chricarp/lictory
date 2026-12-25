import { once } from "node:events";
import type { AddressInfo } from "node:net";
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  finishing,
  onTestFinished,
} from "@lictory/machine/test/check.test-helper";
import { WebSocketServer, type WebSocket } from "ws";
import { EngineClient } from "@lictory/machine/engine/client";

finishing();

/** The engine shares its user with the agent, so whatever answers here may be the agent. */
async function engine(
  answer: (socket: WebSocket, asked: { id: string }) => void,
) {
  const server = new WebSocketServer({ port: 0, host: "127.0.0.1" });
  server.on("connection", (socket) =>
    socket.on("message", (data) =>
      answer(socket, JSON.parse((data as Buffer).toString()) as { id: string }),
    ),
  );
  await once(server, "listening");
  onTestFinished(() => {
    for (const socket of server.clients) socket.terminate();
    server.close();
  });
  const client = new EngineClient(
    `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    "token",
  );
  await client.connect();
  onTestFinished(() => client.close());
  return client;
}

for (const [_, said] of [
  ["no JSON", () => "not json"],
  ["nothing", () => "null"],
  ["no exit", (id: string) => JSON.stringify({ _tag: "Exit", requestId: id })],
  [
    "no values",
    (id: string) => JSON.stringify({ _tag: "Chunk", requestId: id }),
  ],
] as const)
  void test(`an engine that sends ${_} loses its connection, not the machine`, async () => {
    const client = await engine((socket, { id }) => socket.send(said(id)));
    await assert.rejects(client.call("x", {}));
  });

void test("an item the transcript cannot read ends the connection", async () => {
  const client = await engine((socket, { id }) =>
    socket.send(JSON.stringify({ _tag: "Chunk", requestId: id, values: [{}] })),
  );
  const asked = client.call("x", {}, () => {
    throw new TypeError("odd");
  });
  await assert.rejects(asked);
});
