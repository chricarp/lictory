import { and, eq } from "drizzle-orm";
import { Hono } from "hono";
import { db } from "@lictory/core/db";
import * as s from "@lictory/core/db/schema";
import { projectReadable } from "@lictory/core/domain/project-access";
import { realtime } from "@lictory/core/domain/realtime";
import { authorize, type Database } from "@lictory/core/domain/service";
import { requestSession } from "@lictory/core/lib/session-lookup";
import { readableChannelIds } from "@lictory/core/channels/access";

// Ephemeral signals for an open workspace: presence and "your inbox
// changed". Data never travels here; Zero synchronizes it. Each stream ends
// after STREAM_LIFETIME so reconnection revalidates session and membership.
const STREAM_LIFETIME = 240_000;
const HEARTBEAT = 20_000;

export async function readsWorkItem(
  database: Database,
  organizationId: string,
  userId: string,
  workItemId: string,
) {
  const [item] = await database
    .select({ id: s.workItem.id })
    .from(s.workItem)
    .where(
      and(
        eq(s.workItem.organizationId, organizationId),
        eq(s.workItem.id, workItemId),
        projectReadable(userId, organizationId, s.workItem.projectId),
      ),
    );
  return !!item;
}

// Open streams, closed on shutdown so the server can drain.
const open = new Set<() => void>();
export function closeEventStreams() {
  for (const close of [...open]) close();
}

export function eventRoutes() {
  const app = new Hono();
  app.get("/api/events", async (c) => {
    const request = c.req.raw;
    const organizationId = c.req.query("organizationId");
    const session = await requestSession(request.headers);
    if (!session) return new Response(null, { status: 401 });
    if (!organizationId) return new Response(null, { status: 400 });
    try {
      await authorize(db, session.user.id, organizationId);
    } catch {
      return new Response(null, { status: 403 });
    }
    const userId = session.user.id;
    // Headers go out only once LISTEN is active: a client that acts right
    // after the stream opens still receives the resulting signals.
    await realtime.connect();
    const encoder = new TextEncoder();
    let dispose = () => undefined as void;
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        let closed = false;
        const write = (chunk: string) => {
          if (!closed) controller.enqueue(encoder.encode(chunk));
        };
        const send = (event: object) =>
          write(`data: ${JSON.stringify(event)}\n\n`);
        // Typing in a channel and looking at an item reach only people who
        // can read it; access is checked once for each and remembered for a
        // minute, or until it changes.
        const readable = new Map<string, { ok: boolean; at: number }>();
        let changes = 0;
        const canRead = async (id: string, check: () => Promise<boolean>) => {
          const hit = readable.get(id);
          if (hit && Date.now() - hit.at < 60_000) return hit.ok;
          const asked = changes;
          const ok = await check();
          if (asked === changes) readable.set(id, { ok, at: Date.now() });
          return ok;
        };
        const unsubscribeAccess = await realtime.subscribeAccess((userIds) => {
          if (!userIds.includes(userId)) return;
          changes++;
          readable.clear();
        });
        const unsubscribePresence = await realtime.subscribePresence(
          (event) => {
            if (event.organizationId !== organizationId) return;
            if (event.channelId) {
              if (event.userId === userId) return;
              const channelId = event.channelId;
              void canRead(channelId, async () =>
                (
                  await readableChannelIds(db, organizationId, userId, [
                    channelId,
                  ])
                ).has(channelId),
              )
                .then((ok) => {
                  if (ok)
                    send({
                      type: "typing",
                      channelId,
                      userId: event.userId,
                      at: event.at,
                    });
                })
                .catch(() => undefined);
              return;
            }
            const { workItemId } = event;
            const seen = () =>
              send({
                type: "presence",
                workItemId,
                userId: event.userId,
                at: event.at,
              });
            if (!workItemId) seen();
            else
              void canRead(workItemId, () =>
                readsWorkItem(db, organizationId, userId, workItemId),
              )
                .then((ok) => {
                  if (ok) seen();
                })
                .catch(() => undefined);
          },
        );
        const unsubscribeNotifications = await realtime.subscribeNotifications(
          (event) => {
            if (
              event.organizationId === organizationId &&
              event.userIds.includes(userId)
            )
              send({ type: "notification" });
          },
        );
        // Signals sent while the LISTEN connection reconnected are lost:
        // clients refetch their inbox.
        const unsubscribeReconnects = realtime.subscribeReconnects(() =>
          send({ type: "notification" }),
        );
        // A comment keeps proxies from closing an idle stream.
        const heartbeat = setInterval(
          () => write(": keep-alive\n\n"),
          HEARTBEAT,
        );
        const expiry = setTimeout(() => dispose(), STREAM_LIFETIME);
        dispose = () => {
          if (closed) return;
          closed = true;
          open.delete(dispose);
          unsubscribeAccess();
          unsubscribePresence();
          unsubscribeNotifications();
          unsubscribeReconnects();
          clearInterval(heartbeat);
          clearTimeout(expiry);
          controller.close();
        };
        open.add(dispose);
        request.signal.addEventListener("abort", dispose, { once: true });
        if (request.signal.aborted) dispose();
        // A new stream may have missed signals while disconnected.
        else send({ type: "ready" });
      },
      cancel() {
        dispose();
      },
    });
    return new Response(stream, {
      headers: {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
      },
    });
  });
  return app;
}
