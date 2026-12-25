import { setTimeout as sleep } from "node:timers/promises";
import assert from "node:assert/strict";
import { test } from "node:test";
import { Lease } from "@lictory/machine/lease";

void test("without an answer an attempt stands still, counted from when it was asked for", async () => {
  const lease = new Lease(performance.now() - 200, 260);
  assert.equal(lease.held, true);
  await sleep(90);
  assert.equal(lease.held, false);
  assert.equal(lease.signal.aborted, false);
  const waiting = lease.back();
  lease.renew(performance.now(), 500);
  await waiting;
  assert.equal(lease.held, true);
  lease.close();
});

void test("a late answer to an old request does not shorten it", async () => {
  const lease = new Lease(performance.now(), 300);
  lease.renew(performance.now() - 5000, 5050);
  await sleep(90);
  assert.equal(lease.held, true);
  lease.close();
});

void test("a delayed timer does not hide that time is up", () => {
  const lease = new Lease(performance.now(), 20);
  // Blocks this thread, as a stopped or overloaded machine does.
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 30);
  assert.equal(lease.holding.aborted, true);
  lease.close();
});

void test("a claim already past its lease waits for Lictory", () => {
  const lease = new Lease(performance.now() - 100, 50);
  assert.equal(lease.held, false);
});

void test("what is lost stays lost, and nobody waits for it any more", async () => {
  const lease = new Lease(performance.now() - 100, 50);
  const waiting = lease.back();
  lease.lose("Someone else has it.");
  await assert.rejects(waiting, /Someone else has it\./);
  lease.renew(performance.now(), 1000);
  assert.equal(lease.held, false);
  assert.equal(lease.signal.aborted, true);
});
