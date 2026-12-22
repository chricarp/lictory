import { getTableName, type Table } from "drizzle-orm";
import { readAll, type CompiledRead } from "@lictory/core/db/compiled-reads";
import { tableWrites } from "@lictory/core/db/table-writes";
import type { Tx } from "@lictory/core/domain/service";

// The reads a command makes of its scope before it runs, kept so that the
// same reads afterwards are answered from memory when nothing they read
// changed. Projections are the difference between the two snapshots, so the
// second must see every change the command made: a read is reused only when
// it is the same read (same name and parameters) and PostgreSQL counted no
// write to any of its tables in between (`tableWrites`). Everything else is
// read again. A read is named with every table it reads, joins and
// subqueries included.
//
// Three phases: reads before `begin` are recorded (the same read twice is
// sent once: nothing is written yet); reads between `begin` and `compare`,
// while the command runs, always go to the database and are not kept; reads
// after `compare` reuse what they can.
export class ScopeReads {
  #phase: "recording" | "running" | "reusing" = "recording";
  #saved = new Map<
    string,
    { tables: readonly string[]; value: Promise<unknown> }
  >();
  #counts?: Map<string, number>;
  // Tables that may have changed since the first snapshot; set once the
  // second begins.
  #changed?: Set<string>;
  // Entities built from a saved row, reused with the row.
  #entities = new WeakMap<object, Map<string, unknown>>();

  read<T>(
    name: string,
    parameters: unknown,
    tables: readonly Table[],
    run: () => PromiseLike<T>,
  ): Promise<T> {
    if (this.#phase === "running") return Promise.resolve(run());
    const key = `${name}:${JSON.stringify(parameters)}`;
    const saved = this.#saved.get(key);
    if (this.#phase === "reusing") {
      const names = tables.map((table) => getTableName(table));
      if (saved && !names.some((table) => this.#changed!.has(table)))
        return saved.value as Promise<T>;
      return Promise.resolve(run());
    }
    if (saved) return saved.value as Promise<T>;
    const value = Promise.resolve(run()).then(frozen);
    this.#saved.set(key, {
      tables: tables.map((table) => getTableName(table)),
      value,
    });
    return value;
  }

  // Compiled reads (`compiled-reads.ts`) under the same rules, the ones that
  // go to the database sent together as one statement. Each is named by its
  // compiled name and the values it reads with.
  async readAll(
    db: unknown,
    entries: readonly ScopeEntry[],
    values: Record<string, unknown>,
  ): Promise<unknown[][]> {
    const keys = entries.map(
      ({ read }) => `${read.name}:${JSON.stringify(read.values(values))}`,
    );
    const results: Promise<unknown>[] = [];
    const missing: number[] = [];
    for (const [index, key] of keys.entries()) {
      const saved =
        this.#phase === "running" ? undefined : this.#saved.get(key);
      const reusable =
        saved &&
        (this.#phase === "recording" ||
          !saved.tables.some((table) => this.#changed!.has(table)));
      if (reusable) results[index] = saved.value;
      else missing.push(index);
    }
    if (missing.length) {
      const fetched = readAll(
        db,
        missing.map((index) => entries[index]!.read),
        values,
      );
      for (const [position, index] of missing.entries()) {
        let value: Promise<unknown> = fetched.then((rows) => rows[position]);
        if (this.#phase === "recording") {
          value = value.then(frozen);
          this.#saved.set(keys[index]!, {
            tables: entries[index]!.tables.map((table) => getTableName(table)),
            value,
          });
        }
        results[index] = value;
      }
    }
    return (await Promise.all(results)) as unknown[][];
  }

  // An entity built from a row: the same object for the same row, so an
  // entity whose row was reused is reused as well.
  entity<E>(row: object, type: string, build: () => E): E {
    let built = this.#entities.get(row);
    if (!built) this.#entities.set(row, (built = new Map<string, unknown>()));
    if (!built.has(type)) built.set(type, frozen(build()));
    return built.get(type) as E;
  }

  // After the first snapshot, before the command writes anything.
  async begin(tx: Tx) {
    this.#counts = await tableWrites(tx, this.#tables());
    this.#phase = "running";
  }

  // Before the second snapshot.
  async compare(tx: Tx) {
    const tables = this.#tables();
    const now = await tableWrites(tx, tables);
    const before = this.#counts;
    this.#changed = new Set(
      tables.filter(
        (table) =>
          before?.get(table) === undefined ||
          now.get(table) === undefined ||
          before.get(table) !== now.get(table),
      ),
    );
    this.#phase = "reusing";
  }

  #tables() {
    return [
      ...new Set([...this.#saved.values()].flatMap((read) => read.tables)),
    ].sort();
  }
}

// A compiled read and every table it reads, joins and subqueries included.
export type ScopeEntry = {
  read: CompiledRead<unknown>;
  tables: readonly Table[];
};

// Compiled reads through a command's memo when there is one, else as one
// statement.
export function readScoped(
  db: unknown,
  reads: ScopeReads | undefined,
  entries: readonly ScopeEntry[],
  values: Record<string, unknown>,
): Promise<unknown[][]> {
  if (!entries.length) return Promise.resolve([]);
  return reads
    ? reads.readAll(db, entries, values)
    : readAll(
        db,
        entries.map((entry) => entry.read),
        values,
      );
}

// Named compiled reads, fetched together: each name gets its rows, a name
// left out (`false`) gets none.
export type Entry<Row> = {
  read: CompiledRead<Row>;
  tables: readonly Table[];
};
export const entry = <Row>(
  read: CompiledRead<Row>,
  tables: readonly Table[],
): Entry<Row> => ({ read, tables });
export async function fetchEntries<
  E extends Record<string, Entry<unknown> | false>,
>(
  db: unknown,
  reads: ScopeReads | undefined,
  entries: E,
  values: Record<string, unknown>,
): Promise<{ [K in keyof E]: E[K] extends Entry<infer R> ? R[] : never[] }> {
  const named = Object.entries(entries).filter(
    (pair): pair is [string, Entry<unknown>] => Boolean(pair[1]),
  );
  const rows = await readScoped(
    db,
    reads,
    named.map(([, value]) => value),
    values,
  );
  const result: Record<string, unknown[]> = {};
  for (const key of Object.keys(entries)) result[key] = [];
  for (const [index, [key]] of named.entries()) result[key] = rows[index]!;
  return result as never;
}

// Under test, values shared between the two snapshots are frozen: code that
// changed one in place would change both and hide its own change.
const freeze = process.env.NODE_ENV === "test";
function frozen<T>(value: T): T {
  if (!freeze) return value;
  const visit = (v: unknown) => {
    // Binary columns (typed arrays) cannot be frozen.
    if (
      v &&
      typeof v === "object" &&
      !ArrayBuffer.isView(v) &&
      !Object.isFrozen(v)
    ) {
      Object.freeze(v);
      for (const child of Object.values(v)) visit(child);
    }
  };
  visit(value);
  return value;
}
