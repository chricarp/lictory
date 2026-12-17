import * as drizzle from "drizzle-orm";
import {
  Column,
  DrizzleQueryError,
  is,
  Param,
  Placeholder,
  SQL,
  sql,
} from "drizzle-orm";
import { PgDialect, PgEnumColumn, QueryBuilder } from "drizzle-orm/pg-core";
import type postgres from "postgres";

// Reads on the write path whose SQL is built once per process instead of on
// every call, and that a transaction can send together as one statement.
//
// Building a query's text with Drizzle costs more API CPU than running it
// (measured 2026-12-16: 41% of the write path's JavaScript time was Drizzle,
// most of it building SQL), and every statement costs a protocol round of
// its own in postgres.js and PostgreSQL. A compiled read is written with the
// query builder as usual, with `p.<name>` placeholders where values go; its
// text is built the first time it runs. `readAll` sends several compiled
// reads as one statement that returns one row per row read, each as JSON,
// and maps them back exactly as Drizzle would have: the same columns,
// decoders and order. No read's size is bounded by one value: a whole
// project's rows come back as rows, as they would on their own.
//
// JSON carries a value as the driver hands it to Drizzle only for some
// types, so every selected column and expression is checked when the read is
// built (`carrierOf`): types the driver leaves as text (timestamps, numerics,
// int8) travel as that text, types JSON represents as the driver does
// (text, integers, booleans, enums, json) travel as they are, and every other
// type is refused (arrays, floats, binary). An expression states its type
// with `typedSql`, which also casts it to that type.
//
// Values travel as parameters, never in the text, so every statement stays
// one prepared statement per connection (`prepared-statements.ts`). Lists go
// as one array parameter (`anyOf` with a placeholder).

type SelectBuilder = {
  getSQL(): SQL;
  // Drizzle keeps these on the builder (`PgSelect`).
  config?: { fields: Record<string, unknown> };
};
type Placeholders = Record<string, Placeholder>;

export type CompiledRead<Row> = {
  name: string;
  // Text with `$n` parameters numbered from 1, and what fills each one.
  compile(): Compiled;
  // The values it reads with, by placeholder name.
  values(all: Values): Values;
  // The row type, for inference only.
  readonly row?: Row;
};

// The rows of each read of a list, in its order.
export type RowsOf<T extends readonly CompiledRead<unknown>[]> = {
  -readonly [K in keyof T]: T[K] extends CompiledRead<infer R> ? R[] : never;
};

type Field = { path: string[]; field: unknown };
type Compiled = {
  text: string;
  params: ParamSource[];
  fields: Field[];
  joins: Record<string, boolean> | undefined;
  // Per selected field: how it travels inside the JSON (`carrierOf`).
  carriers: Carrier[];
};
// A parameter: a constant of the query, or a value named by a placeholder
// (through a column's encoder when the query compared it with one).
type ParamSource =
  | { kind: "constant"; value: unknown }
  | { kind: "value"; name: string; encode?: (value: unknown) => unknown };

// Drizzle's own row mapping, which its select queries run on their rows:
// public at runtime, left out of its type declarations.
const { mapResultRow, orderSelectedFields } = drizzle as unknown as {
  mapResultRow: (
    fields: Field[],
    row: unknown[],
    joins: Record<string, boolean> | undefined,
  ) => unknown;
  orderSelectedFields: (fields: Record<string, unknown>) => Field[];
};

const dialect = new PgDialect();
const builder = new QueryBuilder(dialect);

// Placeholders by name: `p.organizationId`.
const placeholderCache: Placeholders = {};
const placeholders = new Proxy(placeholderCache, {
  get: (cache, name) =>
    typeof name === "string"
      ? (cache[name] ??= sql.placeholder(name))
      : undefined,
});

// How a selected value travels inside the JSON of a statement of several
// reads, so that Drizzle receives what the driver would have given it:
// - "text": types the driver leaves as text for Drizzle to decode
//   (timestamps, dates, times, intervals, numerics, int8), sent as `::text`;
// - "json": types whose JSON value is the driver's value (text and other
//   strings, enums, int2/int4, booleans, json and jsonb).
// Anything else is refused: arrays (the driver reads a NULL element of
// text[] as the string 'NULL', JSON as null; timestamps in arrays come as
// ISO text), floats (NaN and infinities are strings in JSON), binary data
// and types not listed here.
type Carrier = "text" | "json";
const textTypes =
  /^(timestamp|date|time|interval|numeric|decimal|bigint|bigserial)\b/;
const jsonTypes =
  /^(text|uuid|boolean|smallint|integer|smallserial|serial|json|jsonb|varchar|character varying|char|character)(\(\d+\))?$/;
export type CarriedType =
  | "text"
  | "uuid"
  | "boolean"
  | "smallint"
  | "integer"
  | "json"
  | "jsonb"
  | "bigint"
  | "numeric"
  | "date"
  | "timestamp"
  | "timestamp with time zone"
  | "interval";

function carrierOf(type: string): Carrier | undefined {
  if (type.endsWith("]")) return undefined;
  if (textTypes.test(type)) return "text";
  if (jsonTypes.test(type)) return "json";
  return undefined;
}

// The decoder `typedSql` gives an expression: Drizzle passes the driver's
// value through it, unchanged; the type it states is what the read carries.
class StatedType {
  constructor(readonly type: CarriedType) {}
  mapFromDriverValue(value: unknown) {
    return value;
  }
}

// A selected SQL expression with its type stated, and cast to it, so the
// driver and a statement of several reads see the same type:
// `count: typedSql<string>("bigint", sql\`count(*) over ()\`)`.
export function typedSql<T>(type: CarriedType, expression: SQL): SQL<T> {
  return sql`(${expression})::${sql.raw(type)}`.mapWith(
    new StatedType(type),
  ) as SQL<T>;
}

// How one selected field travels, or why it cannot.
function fieldCarrier(read: string, field: Field): Carrier {
  const key = field.path.join(".");
  const value = field.field;
  if (is(value, Column)) {
    if (is(value, PgEnumColumn)) return "json";
    const type = value.getSQLType();
    const carrier = carrierOf(type);
    if (!carrier)
      throw new Error(
        `${read}: ${key} is a ${type} column, which a compiled read cannot carry as the driver reads it. Read it with an ordinary query.`,
      );
    return carrier;
  }
  const expression = is(value, SQL.Aliased) ? value.sql : value;
  const decoder = is(expression, SQL)
    ? (expression as unknown as { decoder?: unknown }).decoder
    : undefined;
  if (decoder instanceof StatedType) return carrierOf(decoder.type)!;
  throw new Error(
    `${read}: ${key} is an expression without a stated type. Select it with typedSql(type, expression).`,
  );
}

export function compiledRead<
  B extends SelectBuilder & { readonly _: { readonly result: unknown } },
>(
  name: string,
  build: (q: QueryBuilder, p: Placeholders) => B,
): CompiledRead<B["_"]["result"] extends (infer R)[] ? R : never> {
  let compiled: Compiled | undefined;
  let names: string[] | undefined;
  const read: CompiledRead<B["_"]["result"] extends (infer R)[] ? R : never> = {
    name,
    values(all) {
      names ??= [
        ...new Set(
          this.compile().params.flatMap((param) =>
            param.kind === "value" ? [param.name] : [],
          ),
        ),
      ].sort();
      return Object.fromEntries(names.map((key) => [key, all[key]]));
    },
    compile() {
      if (compiled) return compiled;
      const query = build(builder, placeholders);
      const fields = orderSelectedFields(query.config!.fields);
      const built = dialect.sqlToQuery(query.getSQL());
      // One parameter per distinct value: a placeholder used in several
      // places (the organization) is sent once.
      const params: ParamSource[] = [];
      const slots = new Map<string, number>();
      const slotOf = built.params.map((param) => {
        const source = paramSource(param);
        if (source.kind === "constant") return params.push(source);
        const key = `${source.name}\u0000${source.encode ? "encoded" : ""}`;
        let slot = slots.get(key);
        if (slot === undefined) slots.set(key, (slot = params.push(source)));
        return slot;
      });
      const text = built.sql.replace(/\$(\d+)/g, (_, n: string) => {
        const slot = slotOf[Number(n) - 1];
        if (slot === undefined)
          throw new Error(`${name}: unknown parameter $${n}.`);
        return `$${slot}`;
      });
      const carriers = fields.map((field) => fieldCarrier(name, field));
      compiled = {
        text,
        params,
        fields,
        joins: (query as { joinsNotNullableMap?: Record<string, boolean> })
          .joinsNotNullableMap,
        carriers,
      };
      return compiled;
    },
  };
  compiledReads.push(read);
  return read;
}

// Every compiled read this process defined, for the test that builds them
// all (`compiled-reads.test.ts`).
export const compiledReads: CompiledRead<unknown>[] = [];

function paramSource(param: unknown): ParamSource {
  if (is(param, Placeholder)) return { kind: "value", name: param.name };
  if (is(param, Param) && is(param.value, Placeholder)) {
    const encoder = param.encoder as
      { mapToDriverValue(value: unknown): unknown } | undefined;
    return {
      kind: "value",
      name: param.value.name,
      encode: encoder ? (value) => encoder.mapToDriverValue(value) : undefined,
    };
  }
  return { kind: "constant", value: param };
}

type Values = Record<string, unknown>;
type Sql = postgres.Sql | postgres.TransactionSql;

// The postgres.js client behind a Drizzle database or transaction: the
// prepared-statement wrapper in production (`prepared-statements.ts`).
function clientOf(db: unknown): Sql {
  const client = (db as { session?: { client?: Sql } }).session?.client;
  if (!client?.unsafe)
    throw new Error("Compiled reads need a postgres.js Drizzle database.");
  return client;
}

// A statement whose text is written once, sent with its values as
// parameters: the hot writes of the write path (`projections.ts`,
// `domain/service.ts`), whose Drizzle build costs more API CPU than they
// cost PostgreSQL. Its text never changes, so it is one prepared statement
// per connection whatever the number of rows it carries (a list goes as
// one array or JSON parameter). A json or jsonb parameter goes as the text
// given: Drizzle's client sends those types as they are, so the caller
// stringifies, as Drizzle's own jsonb columns do. A failure names its
// statement as Drizzle's do (the PostgreSQL error is its cause).
export async function sendStatement<Row = Record<string, unknown>>(
  db: unknown,
  text: string,
  params: unknown[],
): Promise<Row[]> {
  try {
    return (await clientOf(db).unsafe(
      text,
      params as never[],
    )) as unknown as Row[];
  } catch (error) {
    throw new DrizzleQueryError(text, params, error as Error);
  }
}

function fill(params: ParamSource[], values: Values, name: string) {
  return params.map((param) => {
    if (param.kind === "constant") return param.value;
    if (!(param.name in values))
      throw new Error(`${name}: no value for "${param.name}".`);
    const value = values[param.name];
    return param.encode && value !== null && value !== undefined
      ? param.encode(value)
      : value;
  });
}

function mapRows<Row>(compiled: Compiled, rows: unknown[][]): Row[] {
  return rows.map(
    (row) => mapResultRow(compiled.fields, row, compiled.joins) as Row,
  );
}

// One compiled read as its own statement.
export async function readOne<Row>(
  db: unknown,
  read: CompiledRead<Row>,
  values: Values,
): Promise<Row[]> {
  const compiled = read.compile();
  const rows = (await clientOf(db)
    .unsafe(compiled.text, fill(compiled.params, values, read.name) as never[])
    .values()) as unknown as unknown[][];
  return mapRows(compiled, rows);
}

// Marks a statement of several reads in logs and statistics.
export const batchMarker = "/* reads */";

type Batch = {
  text: string;
  params: ParamSource[];
  parts: { name: string; compiled: Compiled }[];
};
const batches = new Map<string, Batch>();

function batchOf(reads: CompiledRead<unknown>[]): Batch {
  const key = reads.map((read) => read.name).join("\u0000");
  const known = batches.get(key);
  if (known) return known;
  const params: ParamSource[] = [];
  const slots = new Map<string, number>();
  const parts = reads.map((read) => ({
    name: read.name,
    compiled: read.compile(),
  }));
  const selects = parts.map(({ name, compiled }, index) => {
    // The read's own parameters, renumbered into the statement's.
    const local = compiled.params.map((source) => {
      if (source.kind === "constant") return params.push(source);
      const key = `${source.name}\u0000${source.encode ? "encoded" : ""}`;
      let slot = slots.get(key);
      if (slot === undefined) slots.set(key, (slot = params.push(source)));
      return slot;
    });
    const text = compiled.text.replace(/\$(\d+)/g, (_, n: string) => {
      const slot = local[Number(n) - 1];
      if (slot === undefined)
        throw new Error(`${name}: unknown parameter $${n}.`);
      return `$${slot}`;
    });
    const names = compiled.fields.map((_, i) => `c${i}`);
    const values = names.map((column, i) =>
      compiled.carriers[i] === "text" ? `q.${column}::text` : `q.${column}`,
    );
    // Each row of the read as one row of the statement, tagged with the
    // read's place. The read's subquery keeps its own order; rows are put
    // back under their read in the order they arrive.
    return `select ${index} as r, json_build_array(${values.join(", ")}) as v from (${text}) as q(${names.join(", ")})`;
  });
  const batch = {
    text: `${batchMarker} ${selects.join(" union all ")}`,
    params,
    parts,
  };
  batches.set(key, batch);
  return batch;
}

// Several compiled reads as one statement. Results come back in the order
// of `reads`. Reads see the same snapshot only inside a transaction that
// has one (READ COMMITTED takes a snapshot per statement, so they share it
// here as well).
export async function readAll<const T extends readonly CompiledRead<unknown>[]>(
  db: unknown,
  reads: T,
  values: Values,
): Promise<RowsOf<T>> {
  if (reads.length === 1)
    return [await readOne(db, reads[0]!, values)] as never;
  const batch = batchOf([...reads]);
  const rows = (await clientOf(db)
    .unsafe(
      batch.text,
      fill(batch.params, values, batch.parts[0]?.name ?? "reads") as never[],
    )
    .values()) as unknown as [number, unknown[]][];
  const byRead: unknown[][][] = batch.parts.map(() => []);
  for (const [index, row] of rows) byRead[index]!.push(row);
  return batch.parts.map(({ compiled }, index) =>
    mapRows(compiled, byRead[index]!),
  ) as never;
}
