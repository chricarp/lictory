import assert from "node:assert/strict";
import { test } from "node:test";
import {
  describeTrigger,
  responsibilityTriggerSchema,
  type ScheduleTrigger,
} from "@lictory/core/contracts/responsibilities";
import {
  latestDueSlot,
  nextSlotAfter,
  zonedInstant,
} from "@lictory/core/contracts/schedule";

const at = (iso: string) => new Date(iso);
const schedule = (
  fields: Partial<ScheduleTrigger> & Pick<ScheduleTrigger, "cadence">,
): ScheduleTrigger => ({
  kind: "schedule",
  at: "09:00",
  timezone: "Europe/Rome",
  ...fields,
});
const next = (trigger: ScheduleTrigger, after: string) =>
  nextSlotAfter(trigger, at(after)).toISOString();

void test("a slot is the wall-clock time in the responsibility's time zone, across daylight saving", () => {
  const daily = schedule({ cadence: "daily" });
  // Winter: Rome is UTC+1; summer: UTC+2.
  assert.equal(next(daily, "2026-12-07T06:00:00Z"), "2026-12-07T08:00:00.000Z");
  assert.equal(next(daily, "2026-07-01T06:00:00Z"), "2026-07-01T07:00:00.000Z");
  // The night of the change still runs at 09:00 local the next morning.
  assert.equal(next(daily, "2026-03-28T09:00:00Z"), "2026-03-29T07:00:00.000Z");
  assert.equal(next(daily, "2026-10-24T08:00:00Z"), "2026-10-25T08:00:00.000Z");
  // A time skipped by the spring change runs after it; a repeated one runs
  // at its first occurrence.
  assert.equal(
    new Date(zonedInstant("Europe/Rome", 2026, 3, 29, 2, 30)).toISOString(),
    "2026-03-29T01:30:00.000Z",
  );
  assert.equal(
    new Date(zonedInstant("Europe/Rome", 2026, 10, 25, 2, 30)).toISOString(),
    "2026-10-25T00:30:00.000Z",
  );
  assert.equal(
    next(
      schedule({ cadence: "daily", timezone: "America/New_York" }),
      "2026-03-08T12:00:00Z",
    ),
    "2026-03-08T13:00:00.000Z",
  );
});

void test("weekdays skip the weekend, weekly runs on its day, hourly on its minute", () => {
  const weekdays = schedule({ cadence: "weekdays" });
  // Friday after 09:00 → Monday.
  assert.equal(
    next(weekdays, "2026-12-04T09:00:00Z"),
    "2026-12-07T08:00:00.000Z",
  );
  // Saturday → Monday.
  assert.equal(
    next(weekdays, "2026-12-05T06:00:00Z"),
    "2026-12-07T08:00:00.000Z",
  );
  const weekly = schedule({ cadence: "weekly", dayOfWeek: 3, at: "17:30" });
  // Monday → Wednesday 17:30 local.
  assert.equal(
    next(weekly, "2026-12-07T10:00:00Z"),
    "2026-12-09T16:30:00.000Z",
  );
  // Wednesday after the slot → next Wednesday.
  assert.equal(
    next(weekly, "2026-12-09T16:30:00Z"),
    "2026-12-16T16:30:00.000Z",
  );
  // Hourly at :15 in a zone half an hour off UTC (Kolkata, UTC+5:30).
  const hourly = schedule({
    cadence: "hourly",
    at: "00:15",
    timezone: "Asia/Kolkata",
  });
  assert.equal(
    next(hourly, "2026-12-04T09:00:00Z"),
    "2026-12-04T09:45:00.000Z",
  );
  assert.equal(
    next(hourly, "2026-12-04T09:45:00Z"),
    "2026-12-04T10:45:00.000Z",
  );
});

void test("missed slots fire once, for the latest one due", () => {
  const weekdays = schedule({ cadence: "weekdays" });
  // Due Tuesday; the worker comes back Friday noon: Friday 09:00 fires.
  assert.equal(
    latestDueSlot(
      weekdays,
      at("2026-12-01T08:00:00Z"),
      at("2026-12-04T12:00:00Z"),
    )?.toISOString(),
    "2026-12-04T08:00:00.000Z",
  );
  // A month away: still one slot, the latest.
  assert.equal(
    latestDueSlot(
      weekdays,
      at("2026-10-01T07:00:00Z"),
      at("2026-12-04T12:00:00Z"),
    )?.toISOString(),
    "2026-12-04T08:00:00.000Z",
  );
  // Not due yet.
  assert.equal(
    latestDueSlot(
      weekdays,
      at("2026-12-07T08:00:00Z"),
      at("2026-12-04T12:00:00Z"),
    ),
    null,
  );
});

void test("triggers are validated and said in plain words", () => {
  const parse = (value: unknown) =>
    responsibilityTriggerSchema.safeParse(value);
  assert.equal(
    parse(schedule({ cadence: "daily", timezone: "Mars/Olympus" })).success,
    false,
  );
  assert.equal(parse(schedule({ cadence: "daily", at: "9am" })).success, false);
  assert.equal(parse(schedule({ cadence: "weekly" })).success, false);
  assert.equal(
    parse({ kind: "event", event: "message.posted" }).success,
    false,
  );
  assert.equal(
    parse({ kind: "event", event: "item.created", repositoryId: "r" }).success,
    false,
  );
  assert.equal(
    parse({ kind: "event", event: "issue.opened", repositoryId: "r" }).success,
    true,
  );
  assert.equal(
    describeTrigger(schedule({ cadence: "weekdays" })),
    "Weekdays at 09:00 Europe/Rome",
  );
  assert.equal(
    describeTrigger(schedule({ cadence: "weekly", dayOfWeek: 1 })),
    "Mondays at 09:00 Europe/Rome",
  );
  assert.equal(
    describeTrigger(
      { kind: "event", event: "issue.opened", repositoryId: "r" },
      { repository: "acme/payments" },
    ),
    "When an issue is opened in acme/payments",
  );
});
