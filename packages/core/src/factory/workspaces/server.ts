import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import type { Duplex } from "node:stream";
import { WebSocketServer, type WebSocket } from "ws";
import {
  NODE_API,
  tunnelFrames as f,
  tunnelHead,
} from "@lictory/machine-protocol/protocol";
import {
  Window,
  frame,
  maxFrame,
  maxPersonStreams,
  maxQueued,
  maxStreams,
  maxSockets,
  windowBytes,
  type HeadersList,
} from "@lictory/machine-protocol/workspaces";
import { DomainError } from "@lictory/core/domain/errors";
import { hash } from "@lictory/core/factory/machines/base";
import { authenticateMachine } from "@lictory/core/factory/machines/enroll";
import {
  authorize,
  recordOpened,
  refused,
  requireClient,
  same,
  type Access,
  type Installation,
} from "@lictory/core/factory/workspaces/access";
import {
  always,
  pagePolicy,
  readable,
  sendClientFile,
  sendNotice,
  untrusted,
  workspacePath,
} from "@lictory/core/factory/workspaces/client";
import { gate } from "@lictory/core/factory/workspaces/events";
import { mayRequest, pass } from "@lictory/core/factory/workspaces/policy";
import {
  carrySignIn,
  terminalAt,
} from "@lictory/core/factory/workspaces/sign-in";
import { loadMessages } from "@lictory/core/i18n/messages";
import {
  inLocale,
  localeFromHeader,
  tr,
  trServer,
} from "@lictory/core/i18n/text";
export type Login = (
  headers: Headers,
) => Promise<{ session: { id: string; userId: string } } | null>;
const blocked = "You can no longer open this workspace.";
const offline = "The engine is not connected. Wait a moment and reload.";
const crowded =
  "Too much is open here. Close other tabs of this workspace and reload.";
/** One message from a browser. Files go up over HTTP, in pieces. */
const maxMessage = 2 * 1024 * 1024;

/** What one node may send ahead of its browsers before more than a window each is too much. */
const maxAhead = maxFrame * 8;
/** How long a browser may read nothing of what waits for it. */
const maxStall = 60_000;
class SignedOut extends Error {}

const session =
  /^\/_workspace\/([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})(\/[^]*)$/;
/** Which session an address is about, and whether the machine answers it or the page does. */
function placeOf(url: string) {
  const [, sessionId, path] = session.exec(url) ?? [];
  if (!sessionId || !path) return null;
  let plain = path.split("?", 1)[0]!;
  try {
    plain = decodeURIComponent(plain);
  } catch {
    return null;
  }
  return {
    sessionId,
    path,
    data: /^\/(?:api|ws|mcp|oauth|\.well-known)(?:\/|$)/i.test(plain),
  };
}

type Upgrade = { socket: Duplex; head: Buffer };
type Stream = { read: (type: number, data: Buffer) => void; reset: () => void };
export type Tunnel = {
  socket: WebSocket;
  streams: Map<number, Stream>;
  organizationId: string;
  people: Map<string, { streams: number; sockets: number }>;
  next: number;
  ahead: number;
};

export function workspaceServer(
  hub: Installation,
  login: Login,
  listener: (req: IncomingMessage, res: ServerResponse) => unknown,
) {
  const platform = new URL(hub.platform);
  function reject(res: ServerResponse, status = 403, message = blocked) {
    if (res.headersSent) res.destroy();
    else
      res
        .writeHead(status, {
          ...always,
          "cache-control": "no-store",
          "content-type": "text/plain; charset=utf-8",
          "content-security-policy": "sandbox; default-src 'none'",
        })
        .end(message);
  }

  const tunnels = new Map<string, Tunnel>();
  const checks = new Map<string, Promise<Access>>();
  // Who opened which attempt from which sign-in: one line in the audit log for each.
  const opened = new Set<string>();
  const upgraded = new Set<Duplex>();
  const options = {
    noServer: true,
    perMessageDeflate: false,
    clientTracking: false,
  } as const;
  const nodes = new WebSocketServer({ ...options, maxPayload: maxFrame + 5 });
  const browsers = new WebSocketServer({ ...options, maxPayload: maxMessage });

  /** All that one sign-in opens shares one look at the database, at most a second old. */
  function check(sessionId: string, cookie = ""): Promise<Access> {
    const key = sessionId + ":" + hash(cookie);
    const known = checks.get(key);
    if (known) return known;
    const access = login(new Headers({ cookie })).then((found) => {
      if (!found) throw new SignedOut();
      return authorize(hub, sessionId, found.session);
    });
    checks.set(key, access);
    setTimeout(() => checks.delete(key), 950).unref();
    return access;
  }

  async function page(
    req: IncomingMessage,
    sessionId: string,
    res: ServerResponse,
  ) {
    try {
      const { engineVersion } = await check(sessionId, req.headers.cookie);
      const client = requireClient(engineVersion);
      res
        .writeHead(200, {
          ...always,
          "cache-control": "no-store",
          "content-type": "text/html; charset=utf-8",
          "cross-origin-opener-policy": "same-origin",
          "permissions-policy":
            "camera=(), display-capture=(), geolocation=(), microphone=()",
          "content-security-policy": pagePolicy(
            platform.origin,
            sessionId,
            client,
          ),
        })
        .end(req.method === "HEAD" ? undefined : client.html);
    } catch (error) {
      if (!(error instanceof SignedOut || error instanceof DomainError))
        throw error;
      // Nobody is signed in for sure: the language the browser asks for.
      const messages = await loadMessages(
        localeFromHeader(req.headers["accept-language"]),
      );
      inLocale(messages, () => {
        if (error instanceof SignedOut)
          sendNotice(
            res,
            platform.origin,
            401,
            tr("Sign in to Lictory to open this workspace."),
            {
              href: `/sign-in?callbackUrl=${encodeURIComponent(`${workspacePath}/${sessionId}/`)}`,
              text: tr("Sign in"),
            },
          );
        else
          sendNotice(res, platform.origin, 403, trServer(error.message), {
            href: "/",
            text: tr("Go to Lictory"),
          });
      });
    }
  }

  async function request(req: IncomingMessage, res: ServerResponse) {
    const url = req.url!;
    if (!url.startsWith(workspacePath + "/")) return listener(req, res);
    const reading = req.method === "GET" || req.method === "HEAD";
    // Nothing here may stay behind in a browser and answer for Lictory.
    if (
      req.headers["service-worker"] !== undefined ||
      req.headers["sec-fetch-dest"] === "serviceworker"
    )
      return reject(res);
    if (url.startsWith(workspacePath + "/app/"))
      return reading
        ? sendClientFile(url, res, platform.origin)
        : reject(res, 405);
    const at = placeOf(url);
    if (!at) return reject(res, 404, "Not found.");
    if (at.data) return proxy(req, at.sessionId, at.path, res);
    return reading ? page(req, at.sessionId, res) : reject(res, 405);
  }
  const server = createServer(
    // Any other upgrade is only an offer, which HTTP lets us ignore.
    {
      shouldUpgradeCallback: (req) =>
        req.headers.upgrade?.toLowerCase() === "websocket",
    },
    (req, res) => {
      request(req, res).catch((error) =>
        error instanceof SignedOut
          ? reject(res, 401)
          : error instanceof DomainError
            ? reject(res)
            : reject(res, 503, offline),
      );
    },
  );
  // Upgraded connections are outside Node's HTTP drain.
  const close = server.close.bind(server);
  server.close = (callback) => {
    for (const socket of upgraded) socket.destroy();
    return close(callback);
  };
  server.on("upgrade", (req, socket, head) => {
    upgraded.add(socket);
    socket.once("close", () => upgraded.delete(socket));
    socket.on("error", () => socket.destroy());
    upgrade(req, { socket, head }).catch(() => socket.destroy());
  });
  async function upgrade(req: IncomingMessage, u: Upgrade) {
    const { socket, head } = u;
    if (
      req.method !== "GET" ||
      req.headers["transfer-encoding"] ||
      Number(req.headers["content-length"])
    )
      return socket.destroy();
    const at = placeOf(req.url!);
    if (req.url === NODE_API + "/tunnel" && req.headers.origin === undefined) {
      const credential = req.headers.authorization?.match(
        /^Bearer (lmachine_\S+)$/,
      )?.[1];
      if (!credential) return socket.destroy();
      const node = await authenticateMachine(hub.db, credential);
      if (!node || node.state === "quarantined") return socket.destroy();
      nodes.handleUpgrade(req, socket, head, (ws) => {
        const streams = new Map<number, Stream>();
        tunnels.get(node.id)?.socket.terminate();
        const { organizationId } = node;
        const people: Tunnel["people"] = new Map();
        tunnels.set(node.id, {
          streams,
          socket: ws,
          organizationId,
          people,
          next: 0,
          ahead: 0,
        });
        let alive = true;
        ws.on("pong", () => (alive = true));
        const timer = setInterval(() => {
          if (!alive) return ws.terminate();
          alive = false;
          ws.ping();
          authenticateMachine(hub.db, credential)
            .then((machine) => {
              if (!machine || machine.state === "quarantined") ws.terminate();
            })
            .catch(() => ws.terminate());
        }, 15000);
        ws.on("error", () => ws.terminate());
        ws.on("close", () => {
          clearInterval(timer);
          if (tunnels.get(node.id)?.socket === ws) tunnels.delete(node.id);
          for (const stream of streams.values()) stream.reset();
        });
        ws.on("message", (data: Buffer) => {
          if (data.length < 5) return ws.terminate();
          const stream = streams.get(data.readUInt32BE(1));
          try {
            stream?.read(data[0]!, data.subarray(5));
          } catch {
            stream?.reset();
          }
        });
      });
      return;
    }
    const terminal = terminalAt(req.url!);
    if (
      terminal &&
      req.headers.host === platform.host &&
      req.headers.origin === platform.origin
    )
      return carrySignIn(hub, login, tunnels, browsers, req, u, terminal);
    if (!at?.data || req.headers.origin !== platform.origin)
      return socket.destroy();
    await proxy(req, at.sessionId, at.path, undefined, u);
  }

  async function proxy(
    req: IncomingMessage,
    sessionId: string,
    path: string,
    res?: ServerResponse,
    u?: Upgrade,
  ) {
    const method = req.method!;
    const reading = method === "GET" || method === "HEAD";
    if (
      !mayRequest(method, path, !!u) ||
      // The machine's bytes are never a script, a worker or a stylesheet of Lictory's.
      !readable.test(req.headers["sec-fetch-dest"] ?? "empty") ||
      (req.headers.origin && req.headers.origin !== platform.origin) ||
      (!reading && !req.headers.origin) ||
      // The engine would read a body that no header announces as the next request.
      (reading &&
        (req.headers["transfer-encoding"] ||
          Number(req.headers["content-length"]))) ||
      (req.headers["sec-fetch-site"] &&
        !["none", "same-origin"].includes(req.headers["sec-fetch-site"]))
    )
      throw refused();
    const { cookie } = req.headers;
    const access = await check(sessionId, cookie);
    const visit = hash(
      `${access.loginId}:${access.attemptId}:${access.terminal}`,
    );
    if (u && !opened.has(visit)) {
      await recordOpened(hub, access);
      if (opened.size >= 10_000) opened.delete(opened.values().next().value!);
      opened.add(visit);
    }
    if (res?.destroyed || u?.socket.destroyed) return;
    const refuse = (why: string) =>
      res ? reject(res, 503, why) : u!.socket.destroy();
    const tunnel = tunnels.get(access.runnerId);
    if (tunnel?.organizationId !== access.organizationId)
      return refuse(offline);
    const { streams, socket, people } = tunnel;
    const { userId } = access;
    const theirs = people.get(userId) ?? { streams: 0, sockets: 0 };
    if (
      streams.size >= maxStreams ||
      theirs.streams >= maxPersonStreams ||
      (u && theirs.sockets >= maxSockets)
    )
      return refuse(crowded);
    do tunnel.next = (tunnel.next + 1) >>> 0;
    while (streams.has(tunnel.next));
    const id = tunnel.next;
    const window = new Window();
    let ws: WebSocket | undefined;
    let ready = false;
    let recording = false;
    let queued = 0;
    const flow = () => {
      if (!ws && !ready) return;
      if (recording || queued || window.full) (ws ?? req).pause?.();
      else (ws ?? req).resume?.();
    };
    const send = (type: number, body?: Buffer | string) => {
      if (streams.has(id) && socket.readyState === socket.OPEN)
        socket.send(frame(type, id, body));
    };
    const forward = (chunk: Buffer, binary = true) => {
      if (!streams.has(id)) return;
      if (window.full && ws && !ws.pause) return reset();
      window.send(chunk.length);
      const data = frame(binary ? f.data : f.text, id, chunk);
      if (socket.bufferedAmount < maxQueued) socket.send(data);
      else {
        // The tunnel is slow. Only who fills it waits, until this much of it is gone.
        queued++;
        socket.send(data, () => (queued--, flow()));
      }
      flow();
    };
    let outstanding = 0;
    let writes = 0;
    let moved = 0;
    people.set(userId, theirs);
    theirs.streams++;
    if (u) theirs.sockets++;
    const close = () => {
      if (!streams.delete(id)) return;
      clearInterval(timer);
      clearTimeout(deadline);
      clearTimeout(wait);
      tunnel.ahead -= outstanding;
      if (u) theirs.sockets--;
      if (!--theirs.streams) people.delete(userId);
    };
    const reset = () => {
      if (!streams.has(id)) return;
      send(f.reset);
      close();
      if (res && !res.destroyed) reject(res, 502, offline);
      u?.socket.destroy();
    };
    const acknowledged = (size: number) => (err?: Error | null) => {
      if (!streams.has(id)) return;
      outstanding -= size;
      tunnel.ahead -= size;
      moved = performance.now();
      writes--;
      if (err) reset();
      else send(f.ack);
    };
    let checking = false;
    const timer = setInterval(() => {
      if (outstanding && performance.now() - moved > maxStall) return reset();
      if (checking) return;
      checking = true;
      check(sessionId, cookie).then((latest) => {
        checking = false;
        if (!same(access, latest)) reset();
        else if (streams.has(id)) deadline.refresh();
      }, reset);
    }, 1000);
    const deadline = setTimeout(reset, 6000);
    const wait = setTimeout(reset, 45000);
    const calls = gate(hub, access, {
      engine: forward,
      browser: (text) =>
        ws!.bufferedAmount > maxMessage ? reset() : ws!.send(text),
      busy: (busy) => ((recording = busy), flow()),
      fail: reset,
    });
    res?.on("close", reset);
    u?.socket.once("close", reset);
    streams.set(id, {
      reset,
      read(type, body) {
        if (type === f.ack) {
          window.ack();
          return flow();
        }
        if (type === f.ready && res && !ready) {
          ready = true;
          req
            .on("data", forward)
            .on("end", () => send(f.end))
            .on("error", reset);
          return;
        }
        if (type === f.head) {
          clearTimeout(wait);
          const { status, headers } = tunnelHead.parse(
            JSON.parse(body.toString()),
          );
          if (u && status === 101 && !ws) {
            browsers.handleUpgrade(req, u.socket, u.head, (client) => {
              ws = client;
              ws.on("message", (data: Buffer, binary) => {
                try {
                  calls.sent(data, binary);
                } catch {
                  reset();
                }
              })
                .on("error", reset)
                .on("close", reset);
            });
          } else if (res && status >= 200 && status < 600) {
            const own = headers.filter(
              ([k]) => k.toLowerCase() === "content-security-policy",
            );
            for (const [k, v] of untrusted(
              [...pass(headers, "out"), ...own],
              platform.origin,
            ))
              res.appendHeader(k, v);
            res.writeHead(status);
          } else reset();
          return;
        }
        if (type === f.end && res?.headersSent && !res.writableEnded)
          return void res.end(close);
        if ((type !== f.data && type !== f.text) || res?.writableEnded)
          return reset();
        if (!outstanding) moved = performance.now();
        outstanding += body.length;
        tunnel.ahead += body.length;
        // Bounds hold even if a node ignores its credits.
        if (
          outstanding > maxFrame * 2 ||
          (tunnel.ahead > maxAhead && outstanding > windowBytes * 2) ||
          ++writes > 256
        )
          return reset();
        const ack = acknowledged(body.length);
        if (ws) {
          calls.received(body);
          ws.send(body, { binary: type === f.data }, ack);
        } else if (res?.headersSent) res.write(body, ack);
        else reset();
      },
    });
    const headers = pass(
      Object.entries(req.headers).filter(
        ([, v]) => typeof v === "string",
      ) as HeadersList,
      "in",
    );
    send(
      f.open,
      JSON.stringify({
        browser: visit,
        attemptId: access.attemptId,
        terminal: access.terminal,
        method,
        path,
        headers,
        websocket: !!u,
      }),
    );
  }
  return server;
}
