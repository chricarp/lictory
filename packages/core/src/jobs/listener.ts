import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "@lictory/core/db/schema";
import {
  WORK_CHANNEL,
  workKinds,
  type WorkKind,
} from "@lictory/core/jobs/signal";

// A database pool for background work, sized by the worker.
export function createJobDatabase(url: string, options: { max: number }) {
  const client = postgres(url, {
    max: options.max,
    // A connection idle for 45 s closes: each one holds a PostgreSQL backend
    // with the catalog cache and plan of the work planner (jobs/due.ts),
    // which reads every queue's table. The pool hands out its longest-idle
    // connection first, so an idle worker would keep all of them; longer
    // than the planner's 30 s period, so the last one stays open.
    idle_timeout: 45,
    onnotice: () => undefined,
  });
  return {
    db: drizzle(client, { schema }),
    close: (timeoutSeconds = 5) => client.end({ timeout: timeoutSeconds }),
  };
}

// The URL every LISTEN of a process uses (a session-level LISTEN cannot go
// through a transaction pooler), so that they share one connection.
export function listenerUrl(
  env: Readonly<Record<string, string | undefined>> = process.env,
) {
  return env.DATABASE_URL_UNPOOLED?.trim()
    ? env.DATABASE_URL_UNPOOLED.trim()
    : env.DATABASE_URL;
}

const connectionError = (what: string, code: string) =>
  Object.assign(new Error(`The signal connection ${what}.`), { code });

export type WorkListener = {
  listening(): boolean;
  close(): Promise<void>;
};

// Holds a dedicated connection LISTENing on the work channel. Every time the
// LISTEN is (re-)established `onListening` fires: signals sent while it was
// down are lost, so the caller should look for work once. A lost connection
// or a failed liveness probe reconnects with backoff, for ever.
export function listenForWork(
  url: string,
  handlers: {
    onSignal(kind: WorkKind): void;
    onListening(reconnected: boolean): void;
    onLost(error: unknown): void;
  },
  options: { probeMs?: number; probeTimeoutMs?: number } = {},
): WorkListener {
  return listenForSignals(
    url,
    WORK_CHANNEL,
    {
      ...handlers,
      onSignal: (payload) => {
        if ((workKinds as readonly string[]).includes(payload))
          handlers.onSignal(payload as WorkKind);
      },
    },
    options,
  );
}

// The same for any channel (the collaboration service listens to
// `lictory_spaces_access`, every API and worker process to
// `lictory_ai_settings`): raw payloads, validated by the caller. Listeners
// on one URL share one connection, so a process holds one LISTEN
// connection however many channels it follows.
export function listenForSignals(
  url: string,
  channel: string,
  handlers: SignalHandlers,
  options: { probeMs?: number; probeTimeoutMs?: number } = {},
): WorkListener {
  if (!/^[a-z_][a-z0-9_]*$/.test(channel))
    throw new Error(`Invalid channel name: ${channel}`);
  let shared = connections.get(url);
  if (!shared) {
    shared = sharedConnection(url, options);
    connections.set(url, shared);
  }
  return shared.add(channel, handlers);
}

type SignalHandlers = {
  onSignal(payload: string): void;
  onListening(reconnected: boolean): void;
  onLost(error: unknown): void;
};
type Subscriber = SignalHandlers & {
  channel: string;
  // Its channel was LISTENed on an earlier connection / is on this one.
  established: boolean;
  listening: boolean;
};

const connections = new Map<string, ReturnType<typeof sharedConnection>>();

// One connection LISTENing on every channel its subscribers follow. Every
// time a channel's LISTEN is (re-)established its subscribers'
// `onListening` fires: signals sent while it was down are lost, so they
// should look for work once. A lost connection or a failed liveness probe
// reconnects with backoff, for ever, until the last subscriber closes.
function sharedConnection(
  url: string,
  options: { probeMs?: number; probeTimeoutMs?: number },
) {
  const probeMs = options.probeMs ?? 30_000;
  const probeTimeoutMs = options.probeTimeoutMs ?? 10_000;
  const subscribers = new Set<Subscriber>();
  let client: postgres.Sql | null = null;
  let active = false;
  let failures = 0;
  let retry: ReturnType<typeof setTimeout> | undefined;
  // Channels LISTENed on the current connection.
  const listened = new Set<string>();

  const lost = (c: postgres.Sql, error: unknown) => {
    if (client !== c) return;
    client = null;
    active = false;
    listened.clear();
    void c.end({ timeout: 0 }).catch(() => undefined);
    if (!subscribers.size) return;
    for (const s of subscribers) s.onLost(error);
    const delay = Math.min(1_000 * 2 ** failures, 30_000);
    failures++;
    retry = setTimeout(() => void connect(), delay);
  };

  // LISTENs on every channel a subscriber follows and tells the ones newly
  // covered. Subscribers added meanwhile are covered by the same pass.
  const listenAll = async (c: postgres.Sql) => {
    for (;;) {
      const pending = [...subscribers].find(
        (s) => !listened.has(s.channel),
      )?.channel;
      if (!pending) break;
      await c.unsafe(`listen "${pending}"`);
      if (client !== c) return;
      listened.add(pending);
    }
    active = true;
    failures = 0;
    for (const s of subscribers)
      if (listened.has(s.channel) && !s.listening) {
        s.listening = true;
        s.onListening(s.established);
        s.established = true;
      }
  };

  const connect = async () => {
    retry = undefined;
    if (!subscribers.size) return;
    const c = postgres(url, {
      max: 1,
      idle_timeout: 0,
      max_lifetime: null,
      fetch_types: false,
      connect_timeout: 10,
      onnotice: () => undefined,
      onclose: () => lost(c, connectionError("closed", "CONNECTION_CLOSED")),
      // Supported by postgres.js but missing from its option types.
      ...({
        onnotify: (name: string, payload: string) => {
          for (const s of subscribers)
            if (s.channel === name) s.onSignal(payload);
        },
      } as object),
    });
    client = c;
    for (const s of subscribers) s.listening = false;
    try {
      await listenAll(c);
    } catch (error) {
      lost(c, error);
    }
  };

  // A half-open TCP connection never reports itself closed; a probe that
  // does not answer in time counts as a lost connection.
  let probe: ReturnType<typeof setInterval> | undefined;
  const startProbe = () => {
    probe = setInterval(() => {
      const c = client;
      if (!c || !active) return;
      let timer: ReturnType<typeof setTimeout> | undefined;
      void Promise.race([
        c`select 1`,
        new Promise((_, reject) => {
          timer = setTimeout(
            () =>
              reject(connectionError("stopped answering", "CONNECT_TIMEOUT")),
            probeTimeoutMs,
          );
        }),
      ])
        .catch((error: unknown) => lost(c, error))
        .finally(() => clearTimeout(timer));
    }, probeMs);
    probe.unref();
  };

  return {
    add(channel: string, handlers: SignalHandlers): WorkListener {
      const subscriber: Subscriber = {
        ...handlers,
        channel,
        established: false,
        listening: false,
      };
      subscribers.add(subscriber);
      if (!probe) startProbe();
      // Without a connection and no reconnect pending: connect.
      if (!client && retry === undefined) void connect();
      else if (client && active) {
        // The connection this LISTEN went to, not whichever is current when
        // it fails: by then `client` may be null or a new connection.
        const current = client;
        void listenAll(current).catch((error: unknown) => lost(current, error));
      }
      return {
        listening: () => subscriber.listening && active,
        async close() {
          if (!subscribers.delete(subscriber)) return;
          const c = client;
          if (subscribers.size) {
            if (
              c &&
              listened.has(channel) &&
              ![...subscribers].some((s) => s.channel === channel)
            ) {
              listened.delete(channel);
              await c.unsafe(`unlisten "${channel}"`).catch(() => undefined);
            }
            return;
          }
          connections.delete(url);
          clearInterval(probe);
          probe = undefined;
          clearTimeout(retry);
          retry = undefined;
          client = null;
          active = false;
          listened.clear();
          await c?.end({ timeout: 2 }).catch(() => undefined);
        },
      };
    },
  };
}
