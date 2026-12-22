import fc from "fast-check";

// Runs an asynchronous property test with a fixed seed, in two budgets:
// - finding: the runs stop after `limitMs`, and a host too slow to finish
//   them fails rather than passing on fewer runs;
// - shrinking: a failure is shrunk from where it was found for at most
//   `shrinkMs` (each attempt replays a whole sequence against a database),
//   and the report names the smallest counterexample found by then, with
//   the seed and path that replay it.
export async function checkProperty<Ts>(
  property: fc.IAsyncProperty<Ts>,
  options: { seed: number; numRuns: number; limitMs: number; shrinkMs: number },
) {
  const found = await fc.check(property, {
    seed: options.seed,
    numRuns: options.numRuns,
    endOnFailure: true,
    interruptAfterTimeLimit: options.limitMs,
    markInterruptAsFailure: true,
  });
  if (!found.failed) return;
  let report = found;
  if (found.counterexamplePath !== null) {
    const shrunk = await fc.check(property, {
      seed: options.seed,
      path: found.counterexamplePath,
      numRuns: 1,
      interruptAfterTimeLimit: options.shrinkMs,
    });
    // A failure that depends on timing may not fail again on replay: the
    // first report stands then.
    if (shrunk.failed) report = shrunk;
  }
  throw new Error(
    (await fc.asyncDefaultReportMessage(report)) ?? "The property failed.",
    { cause: report.errorInstance },
  );
}
