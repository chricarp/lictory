import assert from "node:assert/strict";
import { test } from "node:test";
import {
  canWrite,
  connectionProblem,
  failedAttempt,
  presentation,
  viewStatus,
  type ConnectionName,
} from "@lictory/platform/data/connection";
import { reconcileRows, type RowCache } from "@lictory/platform/data/rows";

void test("the view is hydrating until the first authoritative answer", () => {
  for (const name of ["initializing", "connecting", "connected"] as const)
    assert.equal(viewStatus(name, false), "hydrating");
  assert.equal(viewStatus("disconnected", false), "offline");
  for (const name of ["error", "needs-auth", "closed"] as const)
    assert.equal(viewStatus(name, false), "failed");
  // Once complete, synchronized data stays readable whatever the connection.
  for (const name of ["disconnected", "error", "needs-auth"] as const)
    assert.equal(viewStatus(name, true), "synced");
});

void test("the sync indicator follows the connection and unsent work", () => {
  const base = { everConnected: true, busy: false, rejected: 0 };
  const of = (connection: ConnectionName, extra: Partial<typeof base> = {}) =>
    presentation({ connection, ...base, ...extra });
  assert.equal(of("connected"), "idle");
  assert.equal(of("connected", { busy: true }), "busy");
  assert.equal(of("connected", { rejected: 1 }), "attention");
  assert.equal(of("connecting"), "recovering");
  assert.equal(of("connecting", { everConnected: false }), "idle");
  // A reload while the server is unreachable: still retrying.
  assert.equal(
    presentation({
      ...base,
      connection: "connecting",
      everConnected: false,
      reason: "Failed to connect",
    }),
    "recovering",
  );
  assert.equal(
    of("initializing", { everConnected: false, busy: true }),
    "busy",
  );
  assert.equal(of("disconnected", { rejected: 2 }), "offline");
  assert.equal(of("error"), "attention");
  assert.equal(of("needs-auth"), "access");
  assert.equal(of("closed"), "access");
  // With no network the retry cannot succeed: offline at once, not
  // "Reconnecting…" until Zero gives up. Sign-in problems still win.
  const offline = (connection: ConnectionName) =>
    presentation({ connection, ...base, browserOffline: true });
  assert.equal(offline("connecting"), "offline");
  assert.equal(offline("connected"), "offline");
  assert.equal(offline("needs-auth"), "access");
  assert.equal(offline("error"), "attention");
});

void test("writes are only accepted while Zero can reach the server", () => {
  assert.ok(canWrite("connected"));
  assert.ok(canWrite("connecting"));
  assert.ok(!canWrite("disconnected"));
  assert.ok(!canWrite("needs-auth"));
  assert.match(connectionProblem("needs-auth") ?? "", /Sign in again/);
  assert.equal(connectionProblem("connected"), undefined);
  assert.equal(connectionProblem("connecting"), undefined);
  assert.match(
    connectionProblem("connecting", "timeout") ?? "",
    /interrupted: timeout/,
  );
  assert.match(connectionProblem("error", "push failed") ?? "", /push failed/);
});

void test("a failed attempt's reason is kept through retries, and only through them", () => {
  assert.equal(failedAttempt("connecting", "timeout", undefined), "timeout");
  assert.equal(failedAttempt("connecting", undefined, "timeout"), "timeout");
  assert.equal(failedAttempt("connecting", "refused", "timeout"), "refused");
  assert.equal(failedAttempt("connected", undefined, "timeout"), undefined);
  // Back from a hidden tab or an error: the next attempt has not failed.
  for (const connection of ["disconnected", "error"] as const)
    assert.equal(failedAttempt(connection, "hidden", "timeout"), undefined);
});

void test("zero-cache unable to call the API reads as a server problem", () => {
  const reason = "Fetch from API server threw error: fetch failed";
  for (const connection of ["error", "connecting"] as const) {
    const problem = connectionProblem(connection, reason) ?? "";
    assert.match(problem, /sync service can’t reach the Lictory API/);
    assert.match(problem, /not your connection/);
    // The raw error stays visible for whoever diagnoses it.
    assert.ok(problem.endsWith(reason));
  }
  // An API that answered with an error is a different problem.
  assert.match(
    connectionProblem(
      "error",
      "Fetch from API server returned non-OK status 500",
    ) ?? "",
    /^The workspace connection failed: /,
  );
});

void test("unchanged rows keep their identity across updates", () => {
  const cache: RowCache = new Map();
  const project = { type: "project", id: "p", name: "Payments" };
  const rows = [
    { key: "project:p", type: "project", data: project, updatedAt: 1 },
    { key: "directory:o", type: "directory", data: {}, updatedAt: 1 },
  ];
  const first = reconcileRows(rows, cache, undefined);
  assert.deepEqual(Object.keys(first), ["project:p"]);
  // Same content in a new object: same entity, same record.
  const again = reconcileRows(
    [{ ...rows[0]!, data: { ...project } }, rows[1]!],
    cache,
    first,
  );
  assert.equal(again, first);
  const renamed = reconcileRows(
    [{ ...rows[0]!, data: { ...project, name: "Pay" }, updatedAt: 2 }],
    cache,
    again,
  );
  assert.notEqual(renamed, first);
  assert.equal((renamed["project:p"] as { name: string }).name, "Pay");
  const removed = reconcileRows([], cache, renamed);
  assert.deepEqual(removed, {});
});
