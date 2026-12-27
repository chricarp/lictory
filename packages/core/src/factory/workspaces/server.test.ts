import { once } from "node:events";
import {
  get,
  createServer,
  request,
  type IncomingMessage,
  type Server,
} from "node:http";
import {
  connect as dial,
  createServer as listenRaw,
  type AddressInfo,
} from "node:net";
import { eq } from "drizzle-orm";
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { WebSocket, WebSocketServer } from "ws";
import {
  NODE_API,
  tunnelFrames as f,
} from "@lictory/machine-protocol/protocol";
import {
  frame,
  maxFrame,
  maxPersonStreams,
} from "@lictory/machine-protocol/workspaces";
import { startTunnels } from "@lictory/machine/tunnel";
import { eventually } from "@lictory/machine/test/check.test-helper";
import {
  auditEvent,
  agentSessionEvent as jobEvent,
  member,
  projectMember,
} from "@lictory/core/db/schema";
import { newSecret } from "@lictory/core/factory/machines/base";
import { workspaceFixture } from "@lictory/core/factory/workspaces/workspace.test-helper";
import type { Installation } from "@lictory/core/factory/workspaces/access";
import {
  pagePolicy,
  untrusted,
  workspaceClient,
} from "@lictory/core/factory/workspaces/client";
import { opensShell } from "@lictory/core/factory/workspaces/policy";
import { workspaceServer } from "@lictory/core/factory/workspaces/server";
const { hub, setup, signedIn, colleague } = await workspaceFixture(
  process.env.SCHEMA_TEST_DATABASE_URL,
);

/** What anybody in the workspace may read of the engine. */
const read = "/api/orchestration/read";
const ending: (() => void)[] = [];
afterEach(() => {
  for (const end of ending.splice(0).toReversed()) end();
});
async function listen(server: Server) {
  ending.push(() => {
    server.close();
    server.closeAllConnections();
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return (server.address() as AddressInfo).port;
}

/** A running session, someone in its workspace, a real tunnel and an engine that remembers what reached it. */
async function open(
  over: {
    hub?: Installation;
    through?: (port: number) => Promise<number>;
    /** Somebody of the project who did not start it, with a terminal or without. */
    member?: { terminal: boolean };
  } = {},
) {
  const { world, person: owner, as, job, credential, given } = await setup();
  const person = over.member
    ? await as(await colleague(world, "member", over.member.terminal))
    : owner;
  const cookie = "login=" + person.loginId;
  const base = "/_workspace/" + job.id;

  const reached: string[] = [];
  const engine = createServer((req, res) => {
    if (req.url === "/api/auth/browser-session") {
      res.setHeader("set-cookie", "engine=yes; HttpOnly");
      return void res.end();
    }
    reached.push(req.method + " " + req.url);
    if (req.url === "/api/assets/x/page.html") {
      res.setHeader("content-security-policy", "sandbox allow-scripts");
      res.setHeader("content-type", "text/html");
    }
    if (req.url === "/api/assets/x/evil.js")
      res.setHeader("content-type", "text/javascript");
    req.resume();
    req.on("end", () => res.end("ok"));
  });
  const heard: Record<string, unknown>[] = [];
  const engineSockets = new WebSocketServer({ server: engine });
  engineSockets.on("connection", (ws) =>
    ws.on("message", (data: Buffer) => {
      const message = JSON.parse(data.toString()) as Record<string, unknown>;
      heard.push(message);
      if (message.tag === "terminal.clear") return ws.close();
      ws.send(
        JSON.stringify({
          _tag: "Exit",
          requestId: message.id,
          exit: { _tag: "Success" },
        }),
      );
    }),
  );
  const enginePort = await listen(engine);
  const server = workspaceServer(over.hub ?? hub, signedIn, (_, res) =>
    res.end("console"),
  );
  const port = await listen(server);
  const ended = new AbortController();
  const paired: boolean[] = [];
  const attempt = {
    engine: {
      address: "http://127.0.0.1:" + enginePort,
      pair: async (_ttl: number, terminal: boolean) => {
        paired.push(terminal);
        return { credential: newSecret("sample") };
      },
    },
    workspaceSignal: ended.signal,
  };
  const stop = startTunnels(
    ["http://127.0.0.1:" + ((await over.through?.(port)) ?? port)],
    credential,
    {
      attempt: (id) => (id === given.attemptId ? attempt : null),
      signIns: { terminal: () => Promise.reject(new Error()) },
    },
  );
  ending.push(stop);
  const origin = hub.platform;
  const headers = { host: "localhost", cookie };
  const call = (
    method: string,
    path: string,
    more: Record<string, string> = {},
    body?: Buffer,
  ) =>
    new Promise<IncomingMessage>((resolve, reject) =>
      request(
        {
          host: "127.0.0.1",
          port,
          method,
          path: path.startsWith("/_workspace/") ? path : base + path,
          headers: { ...headers, ...more },
        },
        resolve,
      )
        .on("error", reject)
        .end(body),
    );
  const socket = async (from: string | null = origin, as = cookie) => {
    const ws = new WebSocket("ws://127.0.0.1:" + port + base + "/ws", {
      headers: { ...headers, cookie: as, ...(from && { origin: from }) },
    });
    ws.on("error", () => undefined);
    ending.push(() => ws.terminate());
    await once(ws, "open");
    return ws;
  };
  await eventually(async () =>
    assert.equal((await call("GET", read)).resume().statusCode, 200),
  );
  reached.length = 0;
  return {
    world,
    as,
    base,
    paired,
    person,
    job,
    credential,
    stop,
    server,
    port,
    origin,
    reached,
    heard,
    call,
    socket,
  };
}
const rpc = (id: number, tag: string, payload: unknown = {}) =>
  JSON.stringify({
    _tag: "Request",
    id: String(id),
    tag,
    payload,
    headers: [],
  });

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const logged = async (jobId: string) =>
  (
    await hub.db.select().from(jobEvent).where(eq(jobEvent.sessionId, jobId))
  ).map((e) => e.data);

void test("the engine gets one request for each that was allowed", async () => {
  const { call, reached, origin, socket } = await open();
  await assert.rejects(socket(null));
  await assert.rejects(socket("http://other.localhost"));
  const foreign: Record<string, string>[] = [
    { origin: "http://other.localhost" },
    { origin, "service-worker": "script" },
    { origin, "sec-fetch-site": "cross-site" },
    { origin, "sec-fetch-site": "same-site" },
    ...[
      "script",
      "style",
      "worker",
      "sharedworker",
      "serviceworker",
      "object",
      "embed",
      "manifest",
    ].map((dest) => ({ origin, "sec-fetch-dest": dest })),
  ];
  for (const headers of foreign)
    assert.equal(
      (await call("GET", read, headers)).resume().statusCode,
      403,
      JSON.stringify(headers),
    );
  assert.equal(
    (await call("POST", "/api/auth/websocket-ticket")).resume().statusCode,
    403,
  );
  const second =
    "POST /api/projects/mutate HTTP/1.1\r\nHost: x\r\nContent-Length: 0\r\n\r\n";
  const smuggled = await call(
    "GET",
    read,
    { "content-length": String(second.length) },
    Buffer.from(second),
  );
  assert.equal(smuggled.statusCode, 403);
  for (const [method, path] of [
    ["POST", "/api/projects/mutate"],
    ["POST", "/api/auth/pairing-token"],
    ["POST", "/api/attachments/upload/../../projects/mutate"],
    ["POST", "/api/attachments/upload/%2e%2e/%2e%2e/projects/mutate"],
    ["DELETE", read],
    ["GET", "/api//evil.test/"],
    ["GET", "/api/\\evil.test/"],
    ["GET", "/mcp/up/x"],
    ["GET", "/%61pi/connect/link-state"],
    ["GET", "/API/connect/link-state"],
  ])
    assert.equal(
      (await call(method!, path!, { origin })).resume().statusCode,
      403,
      path,
    );
  // What is no data is the page, never the engine's word.
  for (const path of ["/", "/%", "//evil.test/", "/x/../api/projects"])
    (await call("GET", path)).resume();
  assert.equal((await call("POST", "/", { origin })).resume().statusCode, 405);
  assert.deepEqual(reached, []);
});

void test("the page is Lictory's own, and the machine's bytes are never one", async () => {
  const { call, job, port, reached } = await open();
  const body = async (r: IncomingMessage) => {
    let text = "";
    for await (const part of r) text += part;
    return text;
  };
  const page = await call("GET", "/any/route?x=1");
  assert.equal(page.statusCode, 200);
  const policy = String(page.headers["content-security-policy"]);
  assert.match(await body(page), /<p>Workspace/);
  assert.match(policy, /script-src http:\/\/localhost\/_workspace\/app\/ /);
  assert.ok(
    !/script-src[^;]*'(?:self|unsafe-inline|unsafe-eval)'/.test(policy),
  );
  assert.match(policy, /default-src 'none'/);
  assert.match(policy, /frame-ancestors http:\/\/localhost(?:;|$)/);
  // It talks to this session and to no other place, Lictory's own API included.
  const connect = /connect-src ([^;]*)/.exec(policy)![1]!.split(" ");
  assert.ok(connect.length > 3);
  for (const source of connect)
    assert.match(
      source,
      new RegExp(
        `^(?:(?:http|ws)://localhost/_workspace/(?:app|${job.id})/|data:|blob:)`,
      ),
    );
  assert.deepEqual(reached, []);

  const script = await call("GET", "/_workspace/app/assets/app.js", {
    cookie: "",
  });
  assert.equal(script.statusCode, 200);
  assert.match(String(script.headers["content-type"]), /javascript/);
  assert.equal(await body(script), "app()");
  for (const path of [
    "/_workspace/app/index.html",
    "/_workspace/app/../../package.json",
    "/_workspace/app/%2e%2e/package.json",
    "/_workspace/app/.env",
    "/_workspace/app/assets",
    "/_workspace/app/assets//app.js",
  ])
    assert.equal((await call("GET", path)).resume().statusCode, 404, path);

  const evil = await call("GET", "/api/assets/x/evil.js");
  assert.match(String(evil.headers["content-type"]), /^text\/plain/);
  for (const answer of [evil, await call("GET", "/api/assets/x/page.html")]) {
    const policies = String(
      answer.resume().headers["content-security-policy"],
    ).split(", ");
    const ours = policies.at(-1)!;
    assert.match(ours, /^sandbox; default-src 'none';/);
    assert.ok(!/allow-|script-src/.test(ours));
    assert.equal(answer.headers["x-content-type-options"], "nosniff");
    assert.equal(answer.headers["cache-control"], "no-store");
    assert.equal(answer.headers["set-cookie"], undefined);
  }
  // Everything that is not a workspace goes on to Lictory.
  const rest = await fetch(`http://127.0.0.1:${port}/api/assets/x`);
  assert.equal(await rest.text(), "console");
});

void test("a page for each person who cannot be let in, and nothing for their programs", async () => {
  const { call, world, as, reached, base, socket } = await open();
  const answer = async (cookie: string, path: string) => {
    const r = await call("GET", path, { cookie });
    let text = "";
    for await (const part of r) text += part;
    return {
      status: r.statusCode,
      text,
      policy: r.headers["content-security-policy"],
    };
  };
  const out = await answer("", "/");
  assert.equal(out.status, 401);
  assert.ok(
    out.text.includes(`/sign-in?callbackUrl=${encodeURIComponent(base + "/")}`),
  );
  assert.equal((await answer("", read)).status, 401);
  const outsider = await as(await colleague(world, null));
  const other = await setup();
  for (const who of [outsider, other.person]) {
    const cookie = "login=" + who.loginId;
    const refusal = await answer(cookie, "/");
    assert.equal(refusal.status, 403);
    assert.ok(!refusal.text.includes("<script"));
    assert.match(String(refusal.policy), /default-src 'none'/);
    assert.equal((await answer(cookie, read)).status, 403);
    await assert.rejects(socket(undefined, cookie));
  }
  assert.deepEqual(reached, []);
});

void test("without the permission no terminal, and it goes at once when taken away", async () => {
  const { socket, heard, person, paired, job } = await open({
    member: { terminal: true },
  });
  const refused = async (ws: WebSocket, tag: string, payload = {}) => {
    const answer = once(ws, "message");
    ws.send(rpc(90, tag, payload));
    return String((await answer)[0]);
  };
  const before = await socket();
  before.send(rpc(1, "terminal.open"));
  await eventually(() => assert.equal(heard.length, 1));
  assert.deepEqual(paired, [true]);
  const closed = once(before, "close");
  await hub.db
    .update(projectMember)
    .set({ terminalAccess: false })
    .where(eq(projectMember.userId, person.userId));
  await closed;
  heard.length = 0;
  const after = await socket();
  for (const [tag, payload] of [
    ["terminal.open", {}],
    ["terminal.attach", {}],
    ["terminal.write", {}],
    ["terminal.observe", {}],
    ["subscribeTerminalMetadata", {}],
    ["projects.writeFile", { relativePath: "x/../.git/hooks/pre-commit" }],
  ] as const)
    assert.match(await refused(after, tag, payload), /Failure/, tag);
  assert.match(await refused(after, "server.getConfig"), /Success/);
  assert.match(
    await refused(after, "projects.writeFile", { relativePath: "a.ts" }),
    /Success/,
  );
  assert.deepEqual(
    heard.map((m) => m.tag),
    ["server.getConfig", "projects.writeFile"],
  );
  // The engine holds the same line for whatever gets past Lictory.
  assert.deepEqual(paired, [true, false]);
  const audit = await hub.db
    .select({ action: auditEvent.action, detail: auditEvent.detail })
    .from(auditEvent)
    .where(eq(auditEvent.targetId, job.id));
  assert.deepEqual(
    audit
      .filter((e) => e.action === "agent_session.workspace_opened")
      .map((e) => (e.detail as { terminal: boolean }).terminal)
      .sort(),
    [false, true],
  );
});

void test("somebody taken out of the project loses what they have open", async () => {
  const { socket, call, person } = await open({ member: { terminal: false } });
  const ws = await socket();
  const closed = once(ws, "close");
  await hub.db
    .delete(projectMember)
    .where(eq(projectMember.userId, person.userId));
  await closed;
  for (const path of ["/", read])
    assert.equal((await call("GET", path)).resume().statusCode, 403);
});

void test("what counts as a shell, a page and a script", () => {
  for (const path of [
    ".git/hooks/pre-commit",
    "sub/.GIT/config",
    "a\\.git\\config",
    ".git",
    ".git./hooks/x",
  ])
    assert.ok(opensShell("projects.writeFile", { relativePath: path }), path);
  for (const path of [".github/workflows/ci.yml", ".gitignore", "git/x"])
    assert.ok(!opensShell("projects.writeFile", { relativePath: path }), path);
  const typeOf = (type?: string) =>
    untrusted(type ? [["content-type", type]] : [], hub.platform).find(
      ([k]) => k === "content-type",
    )?.[1];
  for (const type of [
    undefined,
    "text/javascript",
    "application/ecmascript; charset=utf-8",
    "text/css",
    "application/wasm",
    "text/html, text/javascript",
  ])
    assert.equal(typeOf(type), "text/plain; charset=utf-8", type);
  assert.equal(typeOf("image/png"), "image/png");
  const client = workspaceClient()!;
  assert.notEqual(
    pagePolicy(hub.platform, "a", client),
    pagePolicy(hub.platform, "b", client),
  );
});

void test("a person's calls stay inside the job", async () => {
  const { socket, heard, job } = await open();
  const ws = await socket();
  const answers: string[] = [];
  ws.on("message", (data: Buffer) => {
    const { requestId, exit } = JSON.parse(data.toString()) as {
      requestId: string;
      exit: { _tag: string };
    };
    answers.push(requestId + " " + exit._tag);
  });
  const command = (type: string, more = {}) => ({
    type,
    commandId: type,
    threadId: "t",
    ...more,
  });
  ws.send(
    rpc(1, "orchestration.launchThread", { modelSelection: { model: "dear" } }),
  );
  ws.send(
    rpc(2, "orchestration.dispatchCommand", command("thread.runtime-mode.set")),
  );
  ws.send(rpc(3, "orchestration.dispatchCommand", command("thread.fork")));
  ws.send(rpc(4, "server.updateSettings"));
  ws.send(rpc(5, "git.runStackedAction"));
  ws.send(rpc(6, "__proto__"));
  ws.send(
    rpc(
      7,
      "orchestration.dispatchCommand",
      command("message.dispatch", {
        messageId: "m",
        text: "Go on",
        attachments: [],
        dispatchMode: { type: "start_immediately" },
        modelSelection: { model: "dear" },
        senderThreadId: "someone",
        createdBy: "agent",
      }),
    ),
  );
  // One frame may hold several calls. What is refused must not hide behind what is not.
  ws.send(
    "[" + rpc(8, "server.getConfig") + "," + rpc(9, "projects.mutate") + "]",
  );
  await eventually(() => assert.equal(heard.length, 2));
  const { tag, payload } = heard[0] as {
    tag: string;
    payload: Record<string, unknown>;
  };
  assert.equal(tag, "orchestration.dispatchCommand");
  assert.equal(payload.text, "Go on");
  assert.equal(payload.createdBy, "user");
  assert.ok(!("modelSelection" in payload));
  assert.ok(!("senderThreadId" in payload));
  assert.deepEqual(
    [heard[1]].flat().map((m) => m!.tag),
    ["server.getConfig"],
  );
  await eventually(() =>
    assert.equal(answers.filter((a) => a.endsWith("Failure")).length, 7),
  );
  assert.equal(
    (await logged(job.id)).filter((d) => d.text === "Go on").length,
    1,
  );
  ws.send(rpc(10, "orchestration.dispatchCommand", command("thread.stop")));
  await eventually(() => assert.equal(heard.length, 3));
  assert.equal(
    (await logged(job.id)).find((d) => d.name === "thread.stop")?.memberId,
    "t",
  );
  const outsider = await socket();
  outsider.send(
    rpc(
      11,
      "orchestration.dispatchCommand",
      command("thread.stop", { threadId: "another-session" }),
    ),
  );
  await once(outsider, "close");
  assert.equal(heard.length, 3);
  assert.ok(
    !(await logged(job.id)).some((d) => d.memberId === "another-session"),
  );
  // What the API cannot read, the engine might.
  ws.send("\ufeff" + rpc(11, "projects.mutate"));
  await once(ws, "close");
  assert.equal(heard.length, 3);
});

void test("nothing reaches the engine that is not on record", async () => {
  const { socket, heard, job, person } = await open();
  const ws = await socket();
  ws.send(rpc(1, "terminal.open"));
  ws.send(rpc(2, "terminal.clear"));
  await once(ws, "close");
  assert.equal(
    (await logged(job.id)).find((d) => d.name === "terminal.open")?.authorId,
    person.userId,
  );
  const later = await socket();
  heard.length = 0;
  await hub.db.delete(member).where(eq(member.userId, person.userId));
  later.send(rpc(3, "projects.writeFile", { relativePath: "a" }));
  await once(later, "close");
  assert.deepEqual(heard, []);
});

void test("an oversized message ends its own connection only", async () => {
  const { socket } = await open();
  const [mine, other] = [await socket(), await socket()];
  mine.on("error", () => undefined);
  mine.send(Buffer.alloc(maxFrame + 3));
  await once(mine, "close");
  await pause(300);
  assert.equal(other.readyState, WebSocket.OPEN);
});

void test("uploads over a slow line leave the others connected", async () => {
  let slow = false;
  const { call, socket, origin } = await open({
    // Between node and hub: takes 64 KB at a time from the hub when slow.
    through: async (port) => {
      const line = listenRaw((node) => {
        const up = dial(port, "127.0.0.1");
        node.pipe(up);
        up.on("data", (chunk) => {
          node.write(chunk);
          if (!slow) return;
          up.pause();
          setTimeout(() => up.resume(), 10);
        });
        for (const [a, b] of [
          [node, up],
          [up, node],
        ] as const)
          a.on("error", () => undefined).on("close", () => b.destroy());
      });
      ending.push(() => line.close());
      line.listen(0, "127.0.0.1");
      await once(line, "listening");
      return (line.address() as AddressInfo).port;
    },
  });
  const other = await socket();
  slow = true;
  const uploads = Array.from({ length: 48 }, () =>
    call(
      "POST",
      "/api/attachments/upload/x",
      { origin },
      Buffer.alloc(450_000),
    ),
  );
  const done = await Promise.all(uploads);
  assert.deepEqual(
    done.map((r) => r.resume().statusCode),
    uploads.map(() => 200),
  );
  assert.equal(other.readyState, WebSocket.OPEN);
});

void test("a broken machine harms only its own streams", async () => {
  const { call, credential, stop, port, socket } = await open();
  stop();
  const node = new WebSocket("ws://127.0.0.1:" + port + NODE_API + "/tunnel", {
    headers: { authorization: "Bearer " + credential },
  });
  node.on("error", () => undefined);
  ending.push(() => node.terminate());
  await once(node, "open");
  const head = (status: number, headers: unknown = []) =>
    JSON.stringify({ status, headers });
  const replies: ((id: number) => Buffer[])[] = [
    (id) => [frame(f.data, id, "early")],
    (id) => [frame(f.ack, id)],
    (id) => [frame(f.head, id, "not json")],
    (id) => [frame(f.head, id, head(101))],
    (id) => [frame(f.head, id, head(700))],
    (id) => [
      frame(
        f.head,
        id,
        head(200, [["content-disposition", "a\r\nset-cookie: x=1"]]),
      ),
    ],
    (id) => [
      frame(f.head, id + 1, head(200)),
      frame(f.end, id + 1),
      frame(f.reset, id),
    ],
  ];
  node.on("message", (data: Buffer) => {
    if (data[0] === f.open)
      for (const b of replies[0]!(data.readUInt32BE(1))) node.send(b);
  });
  for (; replies.length; replies.shift()) {
    const answer = await call("GET", read);
    assert.equal(answer.resume().statusCode, 502);
    assert.equal(answer.headers["set-cookie"], undefined);
  }
  // It ignores credits: the stream ends before the hub holds more than its bound.
  const piece = Buffer.alloc(1024 * 1024);
  replies.push((id) => [
    frame(f.head, id, head(200)),
    ...Array.from({ length: 40 }, () => frame(f.data, id, piece)),
  ]);
  const flooded = await call("GET", read);
  await pause(500);
  let received = 0;
  flooded.on("data", (chunk: Buffer) => (received += chunk.length));
  if (!flooded.destroyed) await once(flooded, "error");
  assert.ok(received < 40 * piece.length);
  replies[0] = (id) => [
    frame(f.head, id, head(200)),
    frame(f.end, id),
    frame(f.data, id, "late"),
  ];
  assert.equal((await call("GET", read)).resume().statusCode, 200);
  await assert.rejects(socket());
});

void test("one person cannot use up a machine's connections", async () => {
  const { call, credential, stop, port } = await open();
  stop();
  const node = new WebSocket("ws://127.0.0.1:" + port + NODE_API + "/tunnel", {
    headers: { authorization: "Bearer " + credential },
  });
  node.on("error", () => undefined);
  ending.push(() => node.terminate());
  await once(node, "open");
  let opened = 0;
  node.on("message", (data: Buffer) => (opened += Number(data[0] === f.open)));
  const waiting = Array.from({ length: maxPersonStreams }, () =>
    call("GET", read),
  );
  for (const w of waiting) w.catch(() => undefined);
  await eventually(() => assert.equal(opened, maxPersonStreams));
  assert.equal((await call("GET", read)).resume().statusCode, 503);
});

void test("files the agent wrote keep the engine's sandbox too", async () => {
  const { call } = await open();
  const page = await call("GET", "/api/assets/x/page.html");
  const policies = page.resume().headers["content-security-policy"];
  assert.ok(String(policies).startsWith("sandbox allow-scripts, sandbox;"));
});

void test(
  "a database that stops answering ends every workspace",
  { timeout: 15_000 },
  async () => {
    let hangs = false;
    const db = new Proxy(hub.db, {
      get: (target, key) =>
        hangs && key === "select"
          ? () => {
              const never: unknown = new Proxy(() => undefined, {
                get: (_, k) => (k === "then" ? () => undefined : never),
                apply: () => never,
              });
              return never;
            }
          : (Reflect.get(target, key, target) as unknown),
    });
    const { socket } = await open({ hub: { ...hub, db } });
    const sockets = await Promise.all([socket(), socket()]);
    const closed = Promise.all(sockets.map((ws) => once(ws, "close")));
    hangs = true;
    const from = performance.now();
    await closed;
    assert.ok(performance.now() - from < 10_000);
  },
);

void test("the API can stop while tunnels and workspaces are open", async () => {
  const { server, socket } = await open();
  await socket();
  const closed = once(server, "close");
  server.close();
  server.closeAllConnections();
  await closed;
});

void test("a request with an upgrade nobody offers is answered", async () => {
  const { port } = await open();
  const client = dial(port, "127.0.0.1");
  ending.push(() => client.destroy());
  client.write(
    "GET /healthz HTTP/1.1\r\nHost: localhost\r\nConnection: Upgrade\r\nUpgrade: h2c\r\n\r\n",
  );
  const answer: unknown = (
    await Promise.race([once(client, "data"), once(client, "close")])
  )[0];
  assert.ok(String(answer).includes("200 OK"));
});

void test("two API replicas reach the same attempt, isolate headers and make progress past a stalled download", async () => {
  const { job, given, credential, person } = await setup();
  const listen = async (s: Server) => {
    s.listen(0, "127.0.0.1");
    await once(s, "listening");
    return "http://127.0.0.1:" + (s.address() as AddressInfo).port;
  };
  let issued = 0;
  const engineCookie = newSecret("engine");
  const engine = createServer((req, res) => {
    if (req.url === "/api/auth/browser-session") {
      issued++;
      req.resume();
      res.setHeader("Set-Cookie", "local=" + engineCookie + "; HttpOnly");
      res.end();
      return;
    }
    if (req.url === "/api/orchestration/long") {
      const chunk = Buffer.alloc(64 * 1024);
      const fill = () => {
        while (!res.destroyed && res.write(chunk)) {}
      };
      res.on("drain", fill);
      fill();
      return;
    }
    res.writeHead(200, {
      "content-type": "application/json",
      "set-cookie": "console=bad",
      "access-control-allow-origin": "*",
      connection: "content-disposition",
      "content-disposition": "attachment",
      "x-user": "someone",
    });
    res.end(
      JSON.stringify({
        paired: req.headers.cookie === "local=" + engineCookie,
        spoofed:
          req.headers.authorization ??
          req.headers["x-user"] ??
          req.headers["x-forwarded-for"],
      }),
    );
  });
  const address = await listen(engine);
  const replicas = [1, 2].map(() =>
    workspaceServer(hub, signedIn, () => {
      throw new Error("Reached the console");
    }),
  );
  const urls = await Promise.all(replicas.map(listen));
  const attempt = {
    engine: {
      address,
      pair: async () => ({ credential: newSecret("sample") }),
    },
    workspaceSignal: new AbortController().signal,
  };
  const stop = startTunnels(urls, credential, {
    attempt: (id) => (id === given.attemptId ? attempt : null),
    signIns: { terminal: () => Promise.reject(new Error()) },
  });
  const ask = (index: number, path = read, origin?: string) =>
    new Promise<IncomingMessage>((resolve, reject) => {
      get(
        urls[index]! + "/_workspace/" + job.id + path,
        {
          headers: {
            host: "localhost",
            cookie: "login=" + person.loginId + "; extra=test",
            authorization: "Bearer test",
            "x-user": "fake",
            "x-forwarded-for": "192.0.2.1",
            ...(origin && { origin }),
          },
        },
        resolve,
      ).on("error", reject);
    });
  try {
    for (const index of [0, 1]) {
      for (let tries = 0; ; tries++) {
        const res = await ask(index);
        if (res.statusCode === 503 && tries < 100) {
          res.resume();
          await new Promise((r) => setTimeout(r, 25));
          continue;
        }
        assert.equal(res.statusCode, 200);
        assert.equal(res.headers["set-cookie"], undefined);
        assert.equal(res.headers["content-disposition"], undefined);
        assert.equal(res.headers["access-control-allow-origin"], undefined);
        assert.equal(res.headers["x-user"], undefined);
        let data = "";
        for await (const part of res) data += part;
        assert.deepEqual(JSON.parse(data), { paired: true });
        break;
      }
    }
    assert.equal(issued, 1);
    const forbidden = await ask(0, read, "http://other.localhost");
    assert.equal(forbidden.statusCode, 403);
    forbidden.resume();
    const slow = await ask(0, "/api/orchestration/long");
    const fast = await ask(0);
    assert.equal(fast.statusCode, 200);
    fast.resume();
    slow.destroy();
  } finally {
    stop();
    for (const s of [...replicas, engine]) {
      s.close();
      s.closeAllConnections();
    }
  }
});
