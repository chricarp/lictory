import { z } from "zod";
import {
  listenForSignals,
  listenerUrl,
  type WorkListener,
} from "@lictory/core/jobs/listener";
import {
  SPACES_ACCESS_CHANNEL,
  spacesAccessSignalSchema,
} from "@lictory/core/spaces/signals";

// Ephemeral signals for the /api/events stream: presence and "refetch your
// inbox". Data synchronization goes through Zero, never through this hub.
// Presence is ephemeral: who is looking at which item. It is never persisted and
// carries no document content; every process learns about it through NOTIFY.
export const presenceSchema = z.object({
  organizationId: z.string(),
  workItemId: z.string().nullable(),
  userId: z.string(),
  at: z.number(),
  // Typing in a channel (Lictory Channels): forwarded only to people who
  // can read that channel.
  channelId: z.string().optional(),
});
export type PresenceEvent = z.infer<typeof presenceSchema>;
// Personal notifications: which users should refetch their inbox. No content.
const notificationSignalSchema = z.object({
  organizationId: z.string(),
  userIds: z.array(z.string()),
});
export type NotificationSignal = z.infer<typeof notificationSignalSchema>;
type AccessListener = (userIds: readonly string[]) => void;
type NotificationListener = (event: NotificationSignal) => void;
type PresenceListener = (event: PresenceEvent) => void;
// Keyed by shape version so a hot-reloaded module never reuses an older hub.
const globalHub = globalThis as {
  realtimeHubV7?: {
    subscribeAccess: (listener: AccessListener) => Promise<() => void>;
    subscribeReconnects: (listener: () => void) => () => void;
    subscribePresence: (listener: PresenceListener) => Promise<() => void>;
    subscribeNotifications: (
      listener: NotificationListener,
    ) => Promise<() => void>;
    connect: () => Promise<unknown>;
    close: () => Promise<void>;
  };
};
function createHub() {
  const presenceListeners = new Set<PresenceListener>();
  const notificationListeners = new Set<NotificationListener>();
  const accessListeners = new Set<AccessListener>();
  const reconnectListeners = new Set<() => void>();
  // The channels ride the process's shared LISTEN connection
  // (jobs/listener.ts), opened on the first subscriber and kept: it
  // reconnects with backoff and tells after every reconnect.
  let channels: {
    presence: WorkListener;
    notification: WorkListener;
    access: WorkListener;
  } | null = null;
  let waiting: { resolve: () => void; reject: (error: unknown) => void }[] = [];
  const listening = () =>
    Boolean(
      channels?.presence.listening() &&
      channels.notification.listening() &&
      channels.access.listening(),
    );
  const settle = (error?: unknown) => {
    if (!error && !listening()) return;
    const settled = waiting;
    waiting = [];
    for (const w of settled)
      if (error) w.reject(error);
      else w.resolve();
  };
  const start = () => {
    const url = listenerUrl();
    if (channels || !url) return;
    channels = {
      presence: listenForSignals(url, "lictory_presence", {
        onSignal(payload) {
          try {
            const event = presenceSchema.parse(JSON.parse(payload));
            for (const callback of presenceListeners) callback(event);
          } catch {
            /* ignore malformed presence */
          }
        },
        onListening(reconnected) {
          // Signals sent while disconnected are lost, so subscribers
          // refetch after a reconnect.
          if (reconnected)
            for (const callback of reconnectListeners) callback();
          settle();
        },
        // Waiting requests fail now; the connection keeps retrying.
        onLost: (error) => settle(error),
      }),
      notification: listenForSignals(url, "lictory_notification", {
        onSignal(payload) {
          try {
            const event = notificationSignalSchema.parse(JSON.parse(payload));
            for (const callback of notificationListeners) callback(event);
          } catch {
            /* ignore malformed signals */
          }
        },
        onListening: () => settle(),
        onLost: () => undefined,
      }),
      access: listenForSignals(url, SPACES_ACCESS_CHANNEL, {
        onSignal(payload) {
          try {
            const { userIds } = spacesAccessSignalSchema.parse(
              JSON.parse(payload),
            );
            for (const callback of accessListeners) callback(userIds);
          } catch {
            /* ignore malformed signals */
          }
        },
        onListening: () => settle(),
        onLost: () => undefined,
      }),
    };
  };
  const connect = () => {
    start();
    if (listening()) return Promise.resolve();
    return new Promise<void>((resolve, reject) =>
      waiting.push({ resolve, reject }),
    );
  };
  return {
    subscribeReconnects(listener: () => void) {
      reconnectListeners.add(listener);
      return () => {
        reconnectListeners.delete(listener);
      };
    },
    async subscribePresence(listener: PresenceListener) {
      await connect();
      presenceListeners.add(listener);
      return () => {
        presenceListeners.delete(listener);
      };
    },
    async subscribeNotifications(listener: NotificationListener) {
      await connect();
      notificationListeners.add(listener);
      return () => {
        notificationListeners.delete(listener);
      };
    },
    // Whose access to spaces, items or drafts may have changed.
    async subscribeAccess(listener: AccessListener) {
      await connect();
      accessListeners.add(listener);
      return () => {
        accessListeners.delete(listener);
      };
    },
    // Resolves once LISTEN is active, so signals sent afterwards arrive.
    connect,
    // Graceful shutdown: drop the channels (and the shared connection when
    // nothing else in the process listens).
    async close() {
      const open = channels;
      channels = null;
      await Promise.all([
        open?.presence.close(),
        open?.notification.close(),
        open?.access.close(),
      ]);
    },
  };
}
export const realtime = (globalHub.realtimeHubV7 ??= createHub());
