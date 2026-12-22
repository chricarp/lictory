import { sql } from "drizzle-orm";
import type { Tx } from "@lictory/core/domain/service";
import {
  listenForSignals,
  listenerUrl,
  type WorkListener,
} from "@lictory/core/jobs/listener";
import { signalWork } from "@lictory/core/jobs/signal";

// Wakes runner long-polls when a session is queued or receives a steering
// input. Signals are sent with NOTIFY (delivered on commit, to every API
// process) and received on the process's shared LISTEN connection
// (jobs/listener.ts). While that connection is up, a long-poll waits for a
// signal or its own deadline without polling; while it is down (or before it
// first connected) long-polls check every few seconds, and when it comes
// back every waiter checks once for what it missed.

export const FACTORY_CHANNEL = "lictory_factory";
type Signal = { organizationId: string; sessionId?: string };
type Waiter = { match: (signal: Signal) => boolean; wake: () => void };

// How often a long-poll checks again when signals may be lost.
export const RECHECK_MS = 3_000;

const waiters = new Set<Waiter>();
let listener: WorkListener | undefined;

// On the process's shared LISTEN connection (jobs/listener.ts), from the
// first wait on; it reconnects by itself.
function listen() {
  if (listener) return listener;
  const url = listenerUrl();
  if (!url) return undefined;
  listener = listenForSignals(url, FACTORY_CHANNEL, {
    onSignal(payload) {
      let signal: Signal;
      try {
        signal = JSON.parse(payload) as Signal;
      } catch {
        return;
      }
      for (const waiter of waiters) if (waiter.match(signal)) waiter.wake();
    },
    // Signals sent while the connection was down are lost: every waiter
    // looks again once.
    onListening() {
      for (const waiter of waiters) waiter.wake();
    },
    onLost(error) {
      console.warn(
        JSON.stringify({
          event: "factory.listen_failed",
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    },
  });
  return listener;
}

// Closes this process's subscription (tests, shutdown).
export async function stopFactoryListener() {
  const current = listener;
  listener = undefined;
  await current?.close();
}

export async function signalFactory(tx: Tx, signal: Signal) {
  await tx.execute(
    sql`select pg_notify(${FACTORY_CHANNEL}, ${JSON.stringify(signal)})`,
  );
  // Lictory's worker runs hosted agents' sessions: the same moments (a
  // session queued, a steering input) wake its `hosted-agents` job.
  await signalWork(tx, "hosted-agents");
}

// Watches for matching signals from the moment it is made, so a caller can
// watch first and then read: a signal committed after the read began is
// never missed. `wait` resolves at once if a signal arrived since the last
// wait. Close it when done.
export function watchSignals(match: (signal: Signal) => boolean) {
  const current = listen();
  let woken = false;
  let wake: (() => void) | undefined;
  const waiter: Waiter = {
    match,
    wake: () => {
      woken = true;
      wake?.();
    },
  };
  waiters.add(waiter);
  return {
    // Whether every signal sent from now on reaches this watch.
    reliable: () => Boolean(current?.listening()),
    // Resolves after `ms` (capped at RECHECK_MS while signals may be lost),
    // when a matching signal arrives or arrived since the last wait, or
    // when `abort` fires.
    wait(ms: number, abort?: AbortSignal) {
      return new Promise<void>((resolve) => {
        if (woken || abort?.aborted) {
          woken = false;
          return resolve();
        }
        const limit = current?.listening() ? ms : Math.min(ms, RECHECK_MS);
        const done = () => {
          clearTimeout(timer);
          wake = undefined;
          woken = false;
          abort?.removeEventListener("abort", done);
          resolve();
        };
        const timer = setTimeout(done, limit);
        wake = done;
        abort?.addEventListener("abort", done, { once: true });
      });
    },
    close: () => {
      waiters.delete(waiter);
    },
  };
}

// Resolves after `ms`, or earlier when a matching signal arrives or the
// request is aborted.
export async function waitForSignal(
  match: (signal: Signal) => boolean,
  ms: number,
  abort?: AbortSignal,
) {
  const watch = watchSignals(match);
  try {
    await watch.wait(ms, abort);
  } finally {
    watch.close();
  }
}
