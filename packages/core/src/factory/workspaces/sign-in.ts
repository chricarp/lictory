import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import type { WebSocket, WebSocketServer } from "ws";
import {
  SIGN_IN_MINUTES,
  type SignInResult,
  signInOpen,
} from "@lictory/machine-protocol/sign-ins";
import { tunnelFrames as f } from "@lictory/machine-protocol/protocol";
import {
  Window,
  frame,
  maxStreams,
  maxPersonStreams,
  maxSockets,
  windowBytes,
} from "@lictory/machine-protocol/workspaces";
import { and, eq, isNull, ne, or } from "drizzle-orm";
import * as s from "@lictory/core/db/schema";
import { recordAuditEvent } from "@lictory/core/domain/audit";
import { DomainError } from "@lictory/core/domain/errors";
import { isAdmin, type Tx } from "@lictory/core/domain/service";
import { own } from "@lictory/core/factory/machines/base";
import { factoryWrite, sharedLock } from "@lictory/core/factory/store";
import {
  issue,
  redeem,
  refused,
  signedIn,
  type Person,
  type Installation,
} from "@lictory/core/factory/workspaces/access";
import type { Login, Tunnel } from "@lictory/core/factory/workspaces/server";
import { tr } from "@lictory/core/i18n/text";
// A person's terminal to a coding tool's own sign-in on a machine. What goes through it can be worth
// an account: codes one way, links the other. The API only carries the bytes. It never looks into
// them, keeps none and says nothing about them, also not when something fails.

/** More than anybody types or pastes there at once. */
const MAX_TYPED = 16 * 1024;
const LOOK_AGAIN_MS = 1000;

type Plan = Person & { connectionId: string; runnerId: string };
const prefix = "/api/machine/sign-in?token=";
export function terminalAt(url: string) {
  const secret = url.slice(prefix.length);
  return url.startsWith(prefix) && /^ws_[a-zA-Z0-9_-]{43}$/.test(secret)
    ? secret
    : null;
}

async function requireTerminal(tx: Tx, who: Plan) {
  const { organizationId, connectionId, runnerId, userId } = who;
  const member = await signedIn(tx, who);
  const c = s.modelConnection,
    r = s.runner;
  const [found] = await tx
    .select({
      ownerId: c.ownerId,
      tool: c.codingTool,
      report: r.report,
      name: r.name,
    })
    .from(c)
    .innerJoin(r, own(r, organizationId, runnerId))
    .where(
      and(
        own(c, organizationId, connectionId),
        eq(c.provider, "plan"),
        eq(c.enabled, true),
        isNull(c.removedAt),
        or(isNull(r.ownerId), isNull(c.ownerId), eq(r.ownerId, c.ownerId)),
        isNull(r.revokedAt),
        ne(r.state, "quarantined"),
        eq(r.protocol, 2),
      ),
    );
  if (
    !found ||
    !(found.ownerId === null ? isAdmin(member) : found.ownerId === userId)
  )
    throw new DomainError(
      "forbidden",
      tr(
        "Choose a plan you can sign in to and a machine in this organization.",
      ),
    );
  const open = signInOpen.safeParse({ connectionId, tool: found.tool });
  if (
    !open.success ||
    !found.report?.harnesses.some((h) => h.id === found.tool)
  )
    throw new DomainError(
      "conflict",
      tr("Choose a machine with this coding tool installed."),
    );
  return { open: open.data, name: found.name };
}

export function startSignIn(hub: Installation, who: Plan) {
  return factoryWrite(hub.db, who.organizationId, async (tx) => {
    await requireTerminal(tx, who);
    return { path: prefix + (await issue(tx, who)) };
  });
}

export async function carrySignIn(
  hub: Installation,
  login: Login,
  tunnels: Map<string, Tunnel>,
  sockets: WebSocketServer,
  req: IncomingMessage,
  { socket: raw, head }: { socket: Duplex; head: Buffer },
  secret: string,
) {
  const current = await login(
    new Headers({ cookie: req.headers.cookie ?? "" }),
  );
  if (!current) throw refused();
  const { who, plan } = await hub.db.transaction(async (tx) => {
    const who = (await redeem(tx, secret)) as Plan;
    if (who.loginId !== current.session.id) throw refused();
    await sharedLock(tx, who.organizationId);
    const { open, name } = await requireTerminal(tx, who);
    await recordAuditEvent(tx, {
      organizationId: who.organizationId,
      actor: { id: who.userId },
      action: "model_connection.sign_in_started",
      target: { type: "model_connection", id: who.connectionId },
      detail: { machine: name },
    });
    return { who, plan: open };
  });
  const ws = await new Promise<WebSocket>((resolve) =>
    sockets.handleUpgrade(req, raw, head, resolve),
  );
  // Nothing typed is lost while the machine is being asked.
  ws.pause?.();
  ws.on("error", () => ws.terminate());
  const say = (problem: string) => {
    if (ws.readyState !== ws.OPEN) return;
    ws.send(JSON.stringify({ account: null, problem } satisfies SignInResult));
    ws.close();
    ws.resume?.();
  };
  const tunnel = tunnels.get(who.runnerId);
  if (
    tunnel?.organizationId !== who.organizationId ||
    tunnel.streams.size >= maxStreams ||
    (tunnel.people.get(who.userId)?.sockets ?? 0) >= maxSockets
  )
    return say(
      tr("This machine is not connected. Try again when it is online."),
    );
  const { streams, socket, people } = tunnel;
  const theirs = people.get(who.userId) ?? { streams: 0, sockets: 0 };
  if (theirs.streams >= maxPersonStreams)
    return say(tr("Close another terminal and try again."));
  people.set(who.userId, theirs);
  theirs.streams++;
  theirs.sockets++;
  do tunnel.next = (tunnel.next + 1) >>> 0;
  while (streams.has(tunnel.next));
  const id = tunnel.next;
  const send = (type: number, body?: Buffer | string) => {
    if (streams.has(id) && socket.readyState === socket.OPEN)
      socket.send(frame(type, id, body));
  };
  const typed = new Window();
  let unread = 0;
  let pending = 0;
  /** `problem`: what the person reads when the machine did not say how it ended. */
  const end = (problem: string | null, tell = true) => {
    if (!streams.has(id)) return;
    if (tell) send(f.reset);
    streams.delete(id);
    theirs.sockets--;
    if (!--theirs.streams) people.delete(who.userId);
    clearTimeout(deadline);
    clearInterval(looking);
    clearTimeout(limit);
    if (problem) say(problem);
    else {
      ws.close();
      ws.resume?.();
    }
  };
  const lost = () => end(tr("You can no longer sign in here."));
  const deadline = setTimeout(lost, 6000);
  let checking = false;
  const looking = setInterval(() => {
    if (checking) return;
    checking = true;
    factoryWrite(hub.db, who.organizationId, (tx) =>
      requireTerminal(tx, who),
    ).then(() => {
      checking = false;
      if (streams.has(id)) deadline.refresh();
    }, lost);
  }, LOOK_AGAIN_MS);
  const limit = setTimeout(
    () =>
      end(
        tr("This took longer than {count} minutes. Start again.", {
          count: SIGN_IN_MINUTES,
        }),
      ),
    SIGN_IN_MINUTES * 60_000,
  );
  streams.set(id, {
    reset: () => end(tr("The connection to this machine broke. Start again.")),
    read(type, body) {
      if (type === f.ack) {
        typed.ack();
        if (!typed.full) ws.resume?.();
        return;
      }
      if (type === f.reset)
        return end(tr("The machine ended this. Start again."), false);
      if (type === f.end) return end(null, false);
      if (type !== f.data && type !== f.text) throw new Error();
      unread += body.length;
      if (unread > windowBytes * 2 || ++pending > 128)
        return end(tr("Start again."));
      ws.send(body, { binary: type === f.data }, () => {
        pending--;
        unread -= body.length;
        send(f.ack);
      });
    },
  });
  ws.on("close", () => end(null));
  ws.on("message", (data: Buffer) => {
    if (typed.full || data.length > MAX_TYPED)
      return end(tr("That is too long to paste here."));
    typed.send(data.length);
    send(f.data, data);
    if (typed.full) ws.pause?.();
  });
  send(f.signIn, JSON.stringify(plan));
  ws.resume?.();
}
