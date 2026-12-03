import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import { meteredDatabase } from "@lictory/core/benchmarks/metered-database";
import { writePathFixture } from "@lictory/core/benchmarks/write-path";

// The write path's cost budget. A domain command should cost in proportion to
// what it touches, not to the size of its project. Time depends on the
// machine, so it is reported by `scripts/benchmark-write-path.ts`; the SQL
// statements a command sends and the rows it reads are counts, and this test
// holds them to a budget in a project of fixed size.
//
// A command over budget fails with its measured numbers. Lower a budget when a
// change makes a command cheaper; raise one only for a cost the command
// really needs, and say why in the change. WRITE_PATH_BUDGET_PRINT=1 prints
// the measured numbers.

const small = 30;
const large = 60;

// Per command, in a project of `large` items: statements sent (with `begin`
// and `commit`), rows read, and how many more rows the command reads there
// than in a project of `small` items.
const budget: Record<
  string,
  { statements: number; rows: number; growth: number }
> = {
  createWorkItem: { statements: 146, rows: 602, growth: 276 },
  "updateWorkItem priority": { statements: 158, rows: 615, growth: 292 },
  "updateWorkItem status": { statements: 156, rows: 615, growth: 278 },
  "updateWorkItem parent": { statements: 149, rows: 617, growth: 272 },
  "updateWorkItem labels": { statements: 148, rows: 610, growth: 262 },
  rankWorkItem: { statements: 147, rows: 609, growth: 260 },
  updateSpecification: { statements: 158, rows: 618, growth: 278 },
  createThread: { statements: 153, rows: 626, growth: 278 },
  replyToThread: { statements: 149, rows: 637, growth: 278 },
  setThreadState: { statements: 151, rows: 650, growth: 278 },
  requestReview: { statements: 151, rows: 632, growth: 263 },
  decideReview: { statements: 152, rows: 655, growth: 264 },
  addRelation: { statements: 150, rows: 648, growth: 262 },
  archiveWorkItem: { statements: 151, rows: 709, growth: 292 },
  createBranch: { statements: 152, rows: 681, growth: 288 },
  commitBranch: { statements: 155, rows: 702, growth: 297 },
  createPullRequest: { statements: 155, rows: 733, growth: 289 },
  createLabel: { statements: 110, rows: 488, growth: 176 },
  updateStatus: { statements: 146, rows: 894, growth: 348 },
  createChannel: { statements: 53, rows: 77, growth: 0 },
};

const adminUrl =
  process.env.SCHEMA_TEST_DATABASE_URL ??
  "postgresql://lictory:lictory@localhost:5432/postgres";
const databaseName = `lictory_write_path_test_${crypto.randomUUID().replaceAll("-", "")}`;
const admin = postgres(adminUrl, { max: 1, onnotice: () => undefined });
const url = new URL(adminUrl);
url.pathname = `/${databaseName}`;
// One connection, so every statement of every sample is counted on a
// connection that is already open.
const metered = meteredDatabase(url.toString(), { max: 1 });
let created = false;
before(async () => {
  await admin`CREATE DATABASE ${admin(databaseName)}`;
  created = true;
  await migrate(metered.db, { migrationsFolder: "drizzle" });
});
after(async () => {
  await metered.client.end();
  if (created) await admin`DROP DATABASE ${admin(databaseName)}`;
  await admin.end();
});

void test("commands stay within their statement and row budgets as the project grows", async () => {
  const fixture = await writePathFixture(metered.db);
  assert.deepEqual(
    fixture.scenarios.map((scenario) => scenario.name).sort(),
    Object.keys(budget).sort(),
    "Every benchmarked command has a budget.",
  );
  const measure = async () => {
    const measured = new Map<string, { statements: number; rows: number }>();
    for (const scenario of fixture.scenarios)
      // The second sample is the measured one: the first has prepared
      // whatever the scenario reuses.
      for (const sample of [0, 1])
        await fixture.sample(scenario, sample, async (execute) => {
          metered.reset();
          await execute();
          const { statements, rows } = metered.read();
          measured.set(scenario.name, { statements, rows });
        });
    return measured;
  };
  await fixture.grow(small);
  const atSmall = await measure();
  await fixture.grow(large);
  const atLarge = await measure();
  const measured = Object.fromEntries(
    [...atLarge].map(([name, { statements, rows }]) => [
      name,
      { statements, rows, growth: rows - atSmall.get(name)!.rows },
    ]),
  );
  if (process.env.WRITE_PATH_BUDGET_PRINT)
    console.log(JSON.stringify(measured));
  const over = Object.entries(measured).flatMap(([name, cost]) =>
    (["statements", "rows", "growth"] as const)
      .filter((key) => cost[key] > budget[name]![key])
      .map(
        (key) =>
          `${name}: ${key} ${cost[key]} is over its budget of ${budget[name]![key]}`,
      ),
  );
  assert.deepEqual(over, []);
});
