// Write-path benchmark: what one domain command costs as its project grows.
//
//   DATABASE_URL=postgresql://…/disposable bun scripts/benchmark-write-path.ts
//
// For every project size it runs a representative set of commands through
// `executeMutation` on a database handle built like the API's and reports,
// per command: wall time, CPU time of this process, PostgreSQL CPU time, SQL
// statements, rows read, statements repeated inside the transaction, the WAL
// it wrote and the `sync_entity` rows it wrote (each one is replicated to
// zero-cache and pushed to every client that synchronizes it).
//
// The database must be migrated and disposable: the benchmark creates an
// organization with thousands of rows and leaves it there. Never point it at
// a developer's or a production database.
//
// Settings: BENCH_SIZES (items in the project, "25,1000,5000"),
// BENCH_SAMPLES (20 per command and size), BENCH_SPEC_BYTES (220 per
// specification), BENCH_SCENARIOS (comma-separated names; all by default),
// BENCH_PG_CONTAINER (the Docker container running PostgreSQL, to read its
// CPU time; skipped when unset), BENCH_REPORT (a file for the JSON results).
//
// The API runs on Node. To measure there, or to profile:
//   bun build scripts/benchmark-write-path.ts --target node --outfile <file>.mjs
//   node [--cpu-prof] <file>.mjs
//
// Timings depend on the machine and on what else it is doing: take several
// runs. Statements and rows do not, and `bun test
// packages/core/src/benchmarks/write-path.test.ts` holds them to a budget.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import postgres from "postgres";
import { meteredDatabase } from "@lictory/core/benchmarks/metered-database";
import { writePathFixture } from "@lictory/core/benchmarks/write-path";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is required.");
const sizes = (process.env.BENCH_SIZES ?? "25,1000,5000")
  .split(",")
  .map(Number);
const samples = Number(process.env.BENCH_SAMPLES ?? 20);
const only = process.env.BENCH_SCENARIOS?.split(",").map((name) => name.trim());

// PostgreSQL's CPU time, from its container's control group.
const container = process.env.BENCH_PG_CONTAINER;
const cpuStat = container
  ? `/sys/fs/cgroup${readFileSync(
      `/proc/${execFileSync("docker", [
        "inspect",
        "-f",
        "{{.State.Pid}}",
        container,
      ])
        .toString()
        .trim()}/cgroup`,
      "utf8",
    )
      .trim()
      .split(":")
      .at(-1)}/cpu.stat`
  : undefined;
const postgresCpuMs = () =>
  cpuStat
    ? Number(/usage_usec (\d+)/.exec(readFileSync(cpuStat, "utf8"))![1]) / 1000
    : 0;

// WAL position and projection rows written, read on a connection of its own
// outside the measured window.
const observer = postgres(url, { max: 1, onnotice: () => undefined });
const walPosition = async () => {
  // A transaction id first, so rows written afterwards are newer than it.
  const { xid } = (
    await observer<{ xid: string }[]>`select txid_current()::text as xid`
  )[0]!;
  const { lsn } = (
    await observer<
      { lsn: string }[]
    >`select pg_current_wal_insert_lsn()::text as lsn`
  )[0]!;
  return { xid, lsn };
};
const walSince = async (
  organizationId: string,
  since: { xid: string; lsn: string },
) => {
  const { bytes } = (
    await observer<{ bytes: string }[]>`
      select pg_wal_lsn_diff(pg_current_wal_insert_lsn(), ${since.lsn}::pg_lsn)::text as bytes`
  )[0]!;
  const { rows } = (
    await observer<{ rows: string }[]>`
      select count(*)::text as rows from sync_entity
      where organization_id = ${organizationId}
        and xmin::text::bigint > ${since.xid}::bigint`
  )[0]!;
  return { walBytes: Number(bytes), projectionRows: Number(rows) };
};

const metered = meteredDatabase(url);
const fixture = await writePathFixture(metered.db, {
  specificationBytes: Number(process.env.BENCH_SPEC_BYTES ?? 220),
});
const scenarios = fixture.scenarios.filter(
  (scenario) => !only || only.includes(scenario.name),
);
const unknown = only?.filter(
  (name) => !fixture.scenarios.some((scenario) => scenario.name === name),
);
if (unknown?.length)
  throw new Error(`Unknown scenarios: ${unknown.join(", ")}`);

type Result = {
  items: number;
  command: string;
  wallMsP50: number;
  wallMsMean: number;
  wallMsP95: number;
  wallMsMin: number;
  wallMsMax: number;
  walBytes: number;
  projectionRows: number;
  apiCpuMs: number;
  postgresCpuMs: number | null;
  statements: number;
  reads: number;
  rows: number;
  repeats: number;
  statementTexts: number;
};
const results: Result[] = [];
const round = (value: number) => Math.round(value * 10) / 10;
// CPU and WAL are medians: PostgreSQL's background work (autovacuum, a
// checkpoint) lands in single samples.
const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)]!;
};

for (const size of sizes) {
  await fixture.grow(size, (items) => console.error(`grown to ${items} items`));
  for (const scenario of scenarios) {
    const wall: number[] = [];
    const cpu: number[] = [];
    const postgresCpu: number[] = [];
    const wal: number[] = [];
    const totals = {
      statements: 0,
      reads: 0,
      rows: 0,
      repeats: 0,
      projectionRows: 0,
    };
    let texts = 0;
    // The first samples warm the connection and the JIT and are not kept.
    for (let index = -2; index < samples; index++)
      await fixture.sample(scenario, index + 2, async (execute) => {
        const position = await walPosition();
        metered.reset();
        const postgresBefore = postgresCpuMs();
        const cpuBefore = process.cpuUsage();
        const started = performance.now();
        await execute();
        const elapsed = performance.now() - started;
        const used = process.cpuUsage(cpuBefore);
        const postgresUsed = postgresCpuMs() - postgresBefore;
        if (index < 0) return;
        const counts = metered.read();
        const written = await walSince(fixture.organizationId, position);
        wal.push(written.walBytes);
        totals.projectionRows += written.projectionRows;
        wall.push(elapsed);
        cpu.push((used.user + used.system) / 1000);
        postgresCpu.push(postgresUsed);
        totals.statements += counts.statements;
        totals.reads += counts.reads;
        totals.rows += counts.rows;
        totals.repeats += counts.repeats;
        texts = Math.max(texts, counts.texts);
      });
    wall.sort((a, b) => a - b);
    const result: Result = {
      items: size,
      command: scenario.name,
      wallMsP50: round(wall[Math.floor(samples / 2)]!),
      wallMsMean: round(wall.reduce((sum, ms) => sum + ms, 0) / samples),
      wallMsP95: round(
        wall[Math.min(samples - 1, Math.floor(samples * 0.95))]!,
      ),
      wallMsMin: round(wall[0]!),
      wallMsMax: round(wall.at(-1)!),
      walBytes: Math.round(median(wal)),
      projectionRows: round(totals.projectionRows / samples),
      apiCpuMs: round(median(cpu)),
      postgresCpuMs: cpuStat ? round(median(postgresCpu)) : null,
      statements: Math.round(totals.statements / samples),
      reads: Math.round(totals.reads / samples),
      rows: Math.round(totals.rows / samples),
      repeats: Math.round(totals.repeats / samples),
      statementTexts: texts,
    };
    results.push(result);
    console.log(JSON.stringify(result));
  }
}

const columns: [keyof Result, string][] = [
  ["command", "Command"],
  ["items", "Items"],
  ["wallMsP50", "Wall p50 ms"],
  ["wallMsP95", "Wall p95 ms"],
  ["apiCpuMs", "API CPU p50 ms"],
  ["postgresCpuMs", "PostgreSQL CPU p50 ms"],
  ["statements", "Statements"],
  ["rows", "Rows"],
  ["repeats", "Repeats"],
  ["walBytes", "WAL bytes p50"],
  ["projectionRows", "Projection rows"],
];
console.log(`\n| ${columns.map(([, title]) => title).join(" | ")} |`);
console.log(`|${columns.map(() => "---").join("|")}|`);
for (const scenario of scenarios)
  for (const result of results.filter((r) => r.command === scenario.name))
    console.log(
      `| ${columns.map(([key]) => result[key] ?? "n/a").join(" | ")} |`,
    );
const runtime = process.versions.bun
  ? `bun ${process.versions.bun}`
  : `node ${process.version}`;
console.log(`\n${runtime}, ${samples} samples per command and size.`);
if (process.env.BENCH_REPORT)
  writeFileSync(
    process.env.BENCH_REPORT,
    JSON.stringify({ runtime, samples, results }, null, 2),
  );
await metered.client.end();
await observer.end();
