# Dependency patches

Bun applies these at install (`patchedDependencies` in the root
`package.json`); the image's install stages copy this folder. Each patch
names the upstream defect and the test that holds the fix. Drop a patch
when the release that fixes it upstream is installed.

- `postgres@3.4.9.patch`: a transaction's `BEGIN` reserves its connection
  even when the socket is backed up or the connection's pipeline is full.
  Without it the `BEGIN` fails with `UNSAFE_TRANSACTION` and the connection
  goes back to the pool inside the open transaction, so later autocommit
  queries on it are never committed. Test:
  `packages/core/src/db/postgres-begin.test.ts`.
