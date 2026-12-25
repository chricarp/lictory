import assert from "node:assert/strict";
import { beforeEach, mock, test } from "node:test";
import { fakeTime, finishing } from "@lictory/machine/test/check.test-helper";
import { Clock } from "@lictory/machine/clock";

finishing();
let time: ReturnType<typeof fakeTime>;
beforeEach(() => void (time = fakeTime("setTimeout", "now")));

void test("time runs only while nobody holds the clock", () => {
  const over = mock.fn<() => void>();
  const clock = new Clock(1000, over);
  time.tick(600);
  clock.stop("person");
  clock.stop("hub");
  time.tick(60_000);
  clock.goOn("person");
  // Two held it, and letting go twice counts once.
  clock.goOn("person");
  time.tick(60_000);
  assert.equal(over.mock.callCount(), 0);
  clock.goOn("hub");
  time.tick(399);
  assert.equal(over.mock.callCount(), 0);
  time.tick(1);
  assert.equal(over.mock.callCount(), 1);
});

void test("an ended clock never rings, whoever lets it go on", () => {
  const over = mock.fn<() => void>();
  const clock = new Clock(1000, over);
  clock.stop("hub");
  clock.end();
  clock.goOn("hub");
  time.tick(60_000);
  assert.equal(over.mock.callCount(), 0);
});
