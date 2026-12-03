// Preloaded by `bun test` (bunfig.toml). Bun's 5 s default fails integration
// tests that create databases or run shell installers whenever a contributor's
// machine is busy, which says nothing about the change under test. Tests keep
// explicit budgets where they need a tighter or longer one.
//
// With --isolate or --parallel this preload applies to every file. A plain
// `bun test` over several files (Bun 1.4) applies it to the first file only and
// the others keep the 5 s default, so focused runs use --isolate as well.
//
// The repository has no Bun type definitions (tests use node:test), hence the
// untyped specifier.
const runner = ["bun", "test"].join(":");
const { setDefaultTimeout } = (await import(runner)) as {
  setDefaultTimeout: (ms: number) => void;
};

setDefaultTimeout(60_000);

// LICTORY_AUDIT_PROJECTIONS=1 checks the projection invariant for every
// mutation a test applies: at the end of the transaction that applied it, the
// stored projections must equal a full rebuild. A drifting command fails where
// it runs. It multiplies the suites' database work, so it is opt-in: run it when
// changing how commands maintain projections. Tests that bypass the domain or
// call a live draft writer without the projection refresh that follows it
// fail under it by design (docs/operations/development.md#tests).
if (process.env.LICTORY_AUDIT_PROJECTIONS) {
  // Test helpers of the core package are not part of this project's types.
  const helper = "@lictory/core/domain/projection-reader.test-helper";
  const { auditProjections } = (await import(helper)) as {
    auditProjections: () => void;
  };
  auditProjections();
}

export {};
