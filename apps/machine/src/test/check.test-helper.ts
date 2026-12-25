import { AsyncLocalStorage } from "node:async_hooks";
import assert from "node:assert/strict";
import { afterEach } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

type Some<T> = string | Iterable<T> | null | undefined;
const has = <T>(all: Some<T>, one: T) =>
  typeof all === "string"
    ? all.includes(String(one))
    : [...(all ?? [])].includes(one);

/** That a text has these words, or a list this entry. */
export const contains = <T>(all: Some<T>, one: T) =>
  assert.ok(has(all, one), `${JSON.stringify(all)} lacks ${String(one)}`);
export const lacks = <T>(all: Some<T>, one: T) =>
  assert.ok(!has(all, one), `${JSON.stringify(all)} has ${String(one)}`);

/** Waits until a check holds, and fails as it does when it never does. */
export async function eventually(
  check: () => unknown,
  ms = 5000,
): Promise<void> {
  const until = performance.now() + ms;
  for (;;)
    try {
      return void (await check());
    } catch (error) {
      if (performance.now() > until) throw error;
      await sleep(20);
    }
}
/** Waits until something is there. */
export const until = (look: () => unknown, ms = 5000) =>
  eventually(async () => assert.ok(await look(), "It did not happen."), ms);

type Cleanup = () => unknown;
const ends: Cleanup[] = [];
const scope = new AsyncLocalStorage<AsyncDisposableStack>();

/** Independent drills run at the same time. Each closes only what it opened. */
export async function isolated(run: () => Promise<void>) {
  await using stack = new AsyncDisposableStack();
  await scope.run(stack, run);
}
/** What a test, or a helper of it, has to undo when it ends: the last first. */
export function onTestFinished(end: Cleanup) {
  const stack = scope.getStore();
  if (stack) stack.defer(async () => void (await end()));
  else ends.push(end);
}
/** Each file that uses one of these helpers calls this, because a hook belongs to the file that sets it. */
export function finishing(): void {
  afterEach(async () => {
    for (const end of ends.splice(0).reverse()) await end();
  });
}

/** Sets a variable of this process until the test ends. */
export function stubEnv(name: string, value: string): void {
  const before = process.env[name];
  process.env[name] = value;
  onTestFinished(() => {
    if (before === undefined) delete process.env[name];
    else process.env[name] = before;
  });
}

/** What a value has to look like: a pattern stands for a text, an object for one with at least that. */
export type Shape =
  | RegExp
  | string
  | number
  | boolean
  | bigint
  | null
  | undefined
  | Buffer
  | readonly Shape[]
  | { readonly [key: string]: Shape };

/** Without this name at all, even one that has no value. */
export const without = (value: object, name: string) =>
  assert.ok(!(name in value), `${JSON.stringify(value)} has ${name}`);

export function matches(value: unknown, shape: Shape): void {
  if (shape instanceof RegExp) {
    assert.equal(typeof value, "string");
    assert.match(value as string, shape);
  } else if (Buffer.isBuffer(shape)) assert.deepEqual(value, shape);
  else if (Array.isArray(shape)) {
    assert.ok(Array.isArray(value), `${JSON.stringify(value)} is no list`);
    assert.equal(value.length, shape.length, JSON.stringify(value));
    shape.forEach((one: Shape, i) => matches(value[i], one));
  } else if (shape && typeof shape === "object") {
    assert.ok(value && typeof value === "object", `${String(value)}`);
    const all = new Map(Object.entries(value));
    for (const [key, one] of Object.entries(shape)) matches(all.get(key), one);
  } else assert.deepEqual(value, shape);
}
/** That one of a list looks like this. */
export function matchesOne(values: readonly unknown[], shape: Shape): void {
  const fits = values.some((value) => {
    try {
      matches(value, shape);
      return true;
    } catch {
      return false;
    }
  });
  assert.ok(fits, `None fits in ${JSON.stringify(values)}`);
}

type Held = "setTimeout" | "setInterval" | "now";
/**
 * Holds these of the global clock until the test lets time pass or ends. Timers of `node:timers/promises`
 * go on by themselves.
 */
export function fakeTime(...held: Held[]) {
  const real = {
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout,
    setInterval: globalThis.setInterval,
    clearInterval: globalThis.clearInterval,
  };
  const now = performance.now.bind(performance);
  const start = now();
  let at = 0;
  let ids = 0;
  const due = new Map<
    object,
    { at: number; id: number; every: number | null; run: () => void }
  >();
  const timer =
    (repeats: boolean) =>
    (run: (...args: unknown[]) => void, ms = 0, ...args: unknown[]) => {
      const handle = { ref: () => handle, unref: () => handle };
      due.set(handle, {
        at: at + ms,
        id: ids++,
        every: repeats ? ms : null,
        run: () => run(...args),
      });
      return handle;
    };
  if (held.includes("setTimeout"))
    Object.assign(globalThis, {
      setTimeout: timer(false),
      clearTimeout: (handle?: NodeJS.Timeout) => {
        if (handle && !due.delete(handle)) real.clearTimeout(handle);
      },
    });
  if (held.includes("setInterval"))
    Object.assign(globalThis, {
      setInterval: timer(true),
      clearInterval: (handle?: NodeJS.Timeout) => {
        if (handle && !due.delete(handle)) real.clearInterval(handle);
      },
    });
  if (held.includes("now")) performance.now = () => start + at;
  const next = (until: number) => {
    const [found] = [...due]
      .filter(([, one]) => one.at <= until)
      .sort(([, a], [, b]) => a.at - b.at || a.id - b.id);
    if (!found) return false;
    const [handle, one] = found;
    if (one.every === null) due.delete(handle);
    at = Math.max(at, one.at);
    if (one.every !== null) one.at += Math.max(1, one.every);
    one.run();
    return true;
  };
  const restore = () => {
    Object.assign(globalThis, real);
    performance.now = now;
  };
  onTestFinished(restore);
  return {
    tick(ms: number) {
      const until = at + ms;
      while (next(until));
      at = until;
    },
    /** The same, with room for what each timer started. */
    async pass(ms: number) {
      const until = at + ms;
      const settled = () => new Promise((done) => setImmediate(done));
      await settled();
      while (next(until)) await settled();
      at = until;
      await settled();
    },
    restore,
  };
}
