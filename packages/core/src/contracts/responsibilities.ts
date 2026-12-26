import { z } from "zod";
import type { Part } from "@lictory/core/contracts/parts";

// Responsibilities (docs/internals/agents-at-work.md#responsibilities): a
// standing task an agent performs without being asked, on a schedule or
// when an event from a fixed catalog happens. Shared by the server (it
// validates and fires them) and the browser (it says when they run).

export const responsibilityEvents = [
  "issue.opened",
  "pull_request.opened",
  "checks.failed",
  "item.created",
  "item.ready",
  "specification.approved",
  "message.posted",
  "session.failed",
] as const;
export type ResponsibilityEvent = (typeof responsibilityEvents)[number];

// What each event fires on, and which filter it takes: a repository for the
// code host's events, a channel for messages (required: a responsibility
// never listens to every conversation), the responsibility's project for
// work item events. `part`: the event only happens while the organization
// uses that part of Lictory.
export const responsibilityEventMeta: Record<
  ResponsibilityEvent,
  {
    label: string;
    filter: "repository" | "channel" | "project" | "none";
    part?: Part;
  }
> = {
  "issue.opened": { label: "An issue is opened", filter: "repository" },
  "pull_request.opened": {
    label: "A pull request is opened",
    filter: "repository",
  },
  "checks.failed": { label: "Checks fail", filter: "repository" },
  "item.created": { label: "A work item is created", filter: "project" },
  "item.ready": {
    label: "A specification becomes Ready",
    filter: "project",
    part: "work",
  },
  "specification.approved": {
    label: "A specification is accepted for delivery",
    filter: "project",
    part: "work",
  },
  "message.posted": {
    label: "Someone posts in a channel",
    filter: "channel",
    part: "work",
  },
  "session.failed": {
    label: "Another agent's session fails",
    filter: "project",
  },
};

export const scheduleCadences = [
  "hourly",
  "daily",
  "weekdays",
  "weekly",
] as const;
export type ScheduleCadence = (typeof scheduleCadences)[number];

// ISO weekday: 1 is Monday, 7 is Sunday.
export const weekdayNames = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
] as const;

export function validTimeZone(zone: string) {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

const time = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use a 24-hour time such as 09:00.");

export const scheduleTriggerSchema = z
  .object({
    kind: z.literal("schedule"),
    cadence: z.enum(scheduleCadences),
    // Hourly runs use the minutes only.
    at: time,
    dayOfWeek: z.number().int().min(1).max(7).optional(),
    timezone: z
      .string()
      .min(1)
      .max(64)
      .refine(validTimeZone, "Choose a time zone such as Europe/Rome."),
  })
  .refine((t) => t.cadence !== "weekly" || t.dayOfWeek !== undefined, {
    message: "Choose the day of the week.",
    path: ["dayOfWeek"],
  });

export const eventTriggerSchema = z
  .object({
    kind: z.literal("event"),
    event: z.enum(responsibilityEvents),
    repositoryId: z.string().min(1).max(64).nullable().optional(),
    channelId: z.string().min(1).max(64).nullable().optional(),
  })
  .refine((t) => t.event !== "message.posted" || !!t.channelId, {
    message: "Choose the channel to listen to.",
    path: ["channelId"],
  })
  .refine(
    (t) =>
      responsibilityEventMeta[t.event].filter === "repository" ||
      !t.repositoryId,
    {
      message: "Only code host events take a repository.",
      path: ["repositoryId"],
    },
  )
  .refine(
    (t) =>
      responsibilityEventMeta[t.event].filter === "channel" || !t.channelId,
    { message: "Only messages take a channel.", path: ["channelId"] },
  );

export const responsibilityTriggerSchema = z.union([
  scheduleTriggerSchema,
  eventTriggerSchema,
]);
export type ScheduleTrigger = z.infer<typeof scheduleTriggerSchema>;
export type EventTrigger = z.infer<typeof eventTriggerSchema>;
export type ResponsibilityTrigger = z.infer<typeof responsibilityTriggerSchema>;

export const RESPONSIBILITY_MAX_PER_HOUR = 60;
export const RESPONSIBILITY_DEFAULT_PER_HOUR = 6;

// Who set the responsibility a session runs for: "Triage new issues · set
// by Ada".
export type StartedByResponsibility = {
  responsibilityId: string;
  title: string;
  version: number;
  setById: string;
};
export function responsibilityStarter(
  started: Pick<StartedByResponsibility, "title">,
  setByName: string,
) {
  return `${started.title} · set by ${setByName}`;
}

// "Weekdays at 09:00 Europe/Rome", "When an issue is opened in
// acme/payments". Names of what a filter points at come from the caller,
// which knows what the reader may see.
export function describeTrigger(
  trigger: ResponsibilityTrigger,
  names: {
    repository?: string | null;
    channel?: string | null;
    project?: string | null;
  } = {},
) {
  if (trigger.kind === "schedule") {
    const zone = trigger.timezone;
    switch (trigger.cadence) {
      case "hourly":
        return `Every hour at :${trigger.at.slice(3)} ${zone}`;
      case "daily":
        return `Every day at ${trigger.at} ${zone}`;
      case "weekdays":
        return `Weekdays at ${trigger.at} ${zone}`;
      case "weekly":
        return `${weekdayNames[(trigger.dayOfWeek ?? 1) - 1]}s at ${trigger.at} ${zone}`;
    }
  }
  const where = (noun: string | null | undefined, fallback: string) =>
    noun ? ` in ${noun}` : fallback;
  switch (trigger.event) {
    case "issue.opened":
      return `When an issue is opened${where(names.repository, " in any repository")}`;
    case "pull_request.opened":
      return `When a pull request is opened${where(names.repository, " in any repository")}`;
    case "checks.failed":
      return `When checks fail${where(names.repository, " in any repository")}`;
    case "item.created":
      return `When a work item is created${where(names.project, "")}`;
    case "item.ready":
      return `When a specification becomes Ready${where(names.project, "")}`;
    case "specification.approved":
      return `When a specification is accepted for delivery${where(names.project, "")}`;
    case "message.posted":
      return `When someone posts${where(names.channel, " in a channel")}`;
    case "session.failed":
      return `When another agent's session fails${where(names.project, "")}`;
  }
}
