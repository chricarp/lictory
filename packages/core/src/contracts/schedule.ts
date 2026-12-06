import type { ScheduleTrigger } from "@lictory/core/contracts/responsibilities";

// When a scheduled responsibility runs, in its own time zone, with the
// platform's Intl data only. A slot is an instant: "weekdays at 09:00
// Europe/Rome" is 08:00 UTC in winter and 07:00 UTC in summer. A local time
// skipped by a daylight saving change runs at the same wall-clock distance
// after the change (02:30 on the spring-forward night runs at 03:30); a
// repeated one runs at its first occurrence.

const MINUTE = 60_000;

type Local = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  // ISO: 1 is Monday, 7 is Sunday.
  weekday: number;
};

const formatters = new Map<string, Intl.DateTimeFormat>();
function formatter(zone: string) {
  let f = formatters.get(zone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      weekday: "short",
    });
    formatters.set(zone, f);
  }
  return f;
}

const weekdays: Record<string, number> = {
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
  Sun: 7,
};

export function localParts(instant: number, zone: string): Local {
  const parts: Record<string, string> = {};
  for (const p of formatter(zone).formatToParts(new Date(instant)))
    parts[p.type] = p.value;
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour: Number(parts.hour) % 24,
    minute: Number(parts.minute),
    weekday: weekdays[parts.weekday!]!,
  };
}

// The zone's offset from UTC at an instant, in milliseconds.
function offsetAt(instant: number, zone: string) {
  const l = localParts(instant, zone);
  const asUtc = Date.UTC(l.year, l.month - 1, l.day, l.hour, l.minute);
  return asUtc - Math.floor(instant / MINUTE) * MINUTE;
}

// The instant a wall-clock time in a zone names.
export function zonedInstant(
  zone: string,
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
) {
  const wall = Date.UTC(year, month - 1, day, hour, minute);
  // The offsets in force a day before and a day after (a zone changes its
  // offset at most once in between): the wall time read with each. Both
  // map back in an overlap (take the first), neither in a gap (read it with
  // the offset from before the change, which lands after the gap).
  const DAY = 24 * 60 * MINUTE;
  const before = wall - offsetAt(wall - DAY, zone);
  const after = wall - offsetAt(wall + DAY, zone);
  const matches = [before, after]
    .filter((c) => {
      const l = localParts(c, zone);
      return l.hour === hour && l.minute === minute && l.day === day;
    })
    .sort((a, b) => a - b);
  return matches[0] ?? before;
}

function slotMinute(trigger: ScheduleTrigger) {
  return Number(trigger.at.slice(3, 5));
}

// The first slot strictly after `after`.
export function nextSlotAfter(trigger: ScheduleTrigger, after: Date): Date {
  const zone = trigger.timezone;
  const from = after.getTime();
  if (trigger.cadence === "hourly") {
    // The next instant whose local minute is the slot's. Offsets are whole
    // quarter hours (or close), so it lies within the next hour.
    const minute = slotMinute(trigger);
    let t = Math.floor(from / MINUTE) * MINUTE + MINUTE;
    for (let i = 0; i <= 61; i++, t += MINUTE)
      if (localParts(t, zone).minute === minute) return new Date(t);
    // A zone with an offset that is not whole minutes: once an hour.
    return new Date(
      Math.floor(from / (60 * MINUTE)) * 60 * MINUTE + 60 * MINUTE,
    );
  }
  const hour = Number(trigger.at.slice(0, 2));
  const minute = slotMinute(trigger);
  const today = localParts(from, zone);
  for (let offset = 0; offset <= 8; offset++) {
    // Calendar arithmetic on the local date, not on instants.
    const date = new Date(
      Date.UTC(today.year, today.month - 1, today.day + offset),
    );
    const weekday = ((date.getUTCDay() + 6) % 7) + 1;
    if (trigger.cadence === "weekdays" && weekday > 5) continue;
    if (trigger.cadence === "weekly" && weekday !== trigger.dayOfWeek) continue;
    const t = zonedInstant(
      zone,
      date.getUTCFullYear(),
      date.getUTCMonth() + 1,
      date.getUTCDate(),
      hour,
      minute,
    );
    if (t > from) return new Date(t);
  }
  throw new Error("No schedule slot within eight days.");
}

// The latest slot at or before `now` among those from `due` on: a
// responsibility that missed several slots (the worker was down) fires once,
// for the most recent one.
export function latestDueSlot(
  trigger: ScheduleTrigger,
  due: Date,
  now: Date,
): Date | null {
  if (due.getTime() > now.getTime()) return null;
  // Older than a week: start from a week ago (every cadence has a slot in
  // any eight days).
  const week = 8 * 24 * 60 * MINUTE;
  let slot =
    now.getTime() - due.getTime() > week
      ? nextSlotAfter(trigger, new Date(now.getTime() - week))
      : due;
  for (;;) {
    const next = nextSlotAfter(trigger, slot);
    if (next.getTime() > now.getTime()) return slot;
    slot = next;
  }
}
