import type { Context } from "hono";
import { RECHECK_MS, watchSignals } from "@lictory/core/factory/signals";

const shutdown = new AbortController();
export const closeLongPolls = () => shutdown.abort();

// Long-polls `check` until it yields or the wait ends. A watch on Factory
// signals matching `match` is set before each check, so what commits while
// the check runs wakes the wait; while the process's signal connection is
// up nothing else is read until a signal, `due` (milliseconds until the
// clock alone makes the check worth running, from the last check) or the
// deadline. A check that found nothing although `ready` said it might waits
// for a signal or a few seconds before trying again.
export async function poll<T>(
  c: Context,
  seconds: number,
  check: () => Promise<
    { found: T } | { found: null; dueMs: number | null; ready?: boolean }
  >,
  match: Parameters<typeof watchSignals>[0],
) {
  const deadline = Date.now() + seconds * 1000;
  const abort = AbortSignal.any([c.req.raw.signal, shutdown.signal]);
  for (;;) {
    if (abort.aborted) return null;
    const watch = watchSignals(match);
    try {
      const result = await check();
      if (!("dueMs" in result)) return result.found;
      const left = deadline - Date.now();
      if (left <= 0 || abort.aborted) return null;
      const { dueMs, ready } = result;
      await watch.wait(
        Math.max(0, Math.min(left, ready ? RECHECK_MS : (dueMs ?? Infinity))),
        abort,
      );
    } finally {
      watch.close();
    }
  }
}
