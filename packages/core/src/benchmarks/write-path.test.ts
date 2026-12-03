import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import { meteredDatabase } from "@lictory/core/benchmarks/metered-database";
import { writePathFixture } from "@lictory/core/benchmarks/write-path";
import { projectionDrift } from "@lictory/core/domain/projection-reader.test-helper";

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
// than in a project of `small` items. A command that reads only what it
// touches still grows a little here: the samples in between add to the
// history of the items it is measured on (activity, messages, commits,
// labels). Project configuration commands (`updateStatus`) compare the whole
// project and grow with it.
const budget: Record<
  string,
  { statements: number; rows: number; growth: number }
> = {
  createWorkItem: { statements: 86, rows: 62, growth: 0 },
  "updateWorkItem priority": { statements: 100, rows: 120, growth: 24 },
  "updateWorkItem status": { statements: 98, rows: 120, growth: 14 },
  "updateWorkItem parent": { statements: 91, rows: 164, growth: 24 },
  "updateWorkItem labels": { statements: 92, rows: 125, growth: 22 },
  rankWorkItem: { statements: 92, rows: 142, growth: 15 },
  updateSpecification: { statements: 98, rows: 123, growth: 26 },
  createThread: { statements: 93, rows: 127, growth: 26 },
  replyToThread: { statements: 89, rows: 134, growth: 26 },
  setThreadState: { statements: 91, rows: 143, growth: 26 },
  requestReview: { statements: 91, rows: 115, growth: 15 },
  decideReview: { statements: 92, rows: 126, growth: 16 },
  addRelation: { statements: 92, rows: 99, growth: 4 },
  archiveWorkItem: { statements: 91, rows: 98, growth: 4 },
  createBranch: { statements: 96, rows: 146, growth: 44 },
  commitBranch: { statements: 99, rows: 163, growth: 49 },
  createPullRequest: { statements: 99, rows: 188, growth: 51 },
  createLabel: { statements: 39, rows: 51, growth: 4 },
  updateStatus: { statements: 145, rows: 902, growth: 357 },
  createChannel: { statements: 36, rows: 42, growth: 0 },
  // The writers outside the command boundary.
  postMessage: { statements: 12, rows: 7, growth: 0 },
  appendDraftUpdates: { statements: 11, rows: 8, growth: 0 },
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
  // Cheap is only worth having while it is right: what every one of these
  // commands wrote equals a rebuild from the domain.
  assert.deepEqual(
    await projectionDrift(metered.db, fixture.organizationId),
    [],
  );
});
