import { z } from "zod";
import type { Part } from "@lictory/core/contracts/parts";
import { msg, tr, type Message } from "@lictory/core/i18n/text";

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
    label: Message;
    filter: "repository" | "channel" | "project" | "none";
    part?: Part;
  }
> = {
  "issue.opened": { label: msg("An issue is opened"), filter: "repository" },
  "pull_request.opened": {
    label: msg("A pull request is opened"),
    filter: "repository",
  },
  "checks.failed": { label: msg("Checks fail"), filter: "repository" },
  "item.created": { label: msg("A work item is created"), filter: "project" },
  "item.ready": {
    label: msg("A specification becomes Ready"),
    filter: "project",
    part: "work",
  },
  "specification.approved": {
    label: msg("A specification is accepted for delivery"),
    filter: "project",
    part: "work",
  },
  "message.posted": {
    label: msg("Someone posts in a channel"),
    filter: "channel",
    part: "work",
  },
  "session.failed": {
    label: msg("Another agent's session fails"),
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
  msg("Monday"),
  msg("Tuesday"),
  msg("Wednesday"),
  msg("Thursday"),
  msg("Friday"),
  msg("Saturday"),
  msg("Sunday"),
] as const;
const weeklyAt: ((when: { at: string; zone: string }) => string)[] = [
  (when) => tr("Mondays at {at} {zone}", when),
  (when) => tr("Tuesdays at {at} {zone}", when),
  (when) => tr("Wednesdays at {at} {zone}", when),
  (when) => tr("Thursdays at {at} {zone}", when),
  (when) => tr("Fridays at {at} {zone}", when),
  (when) => tr("Saturdays at {at} {zone}", when),
  (when) => tr("Sundays at {at} {zone}", when),
];

export function validTimeZone(zone: string) {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, {
  error: () => tr("Use a 24-hour time such as 09:00."),
});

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
      .refine(validTimeZone, {
        error: () => tr("Choose a time zone such as Europe/Rome."),
      }),
  })
  .refine((t) => t.cadence !== "weekly" || t.dayOfWeek !== undefined, {
    error: () => tr("Choose the day of the week."),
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
    error: () => tr("Choose the channel to listen to."),
    path: ["channelId"],
  })
  .refine(
    (t) =>
      responsibilityEventMeta[t.event].filter === "repository" ||
      !t.repositoryId,
    {
      error: () => tr("Only code host events take a repository."),
      path: ["repositoryId"],
    },
  )
  .refine(
    (t) =>
      responsibilityEventMeta[t.event].filter === "channel" || !t.channelId,
    { error: () => tr("Only messages take a channel."), path: ["channelId"] },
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
  return tr("{title} · set by {name}", {
    title: started.title,
    name: setByName,
  });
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
        return tr("Every hour at :{minutes} {zone}", {
          minutes: trigger.at.slice(3),
          zone,
        });
      case "daily":
        return tr("Every day at {at} {zone}", { at: trigger.at, zone });
      case "weekdays":
        return tr("Weekdays at {at} {zone}", { at: trigger.at, zone });
      case "weekly":
        return weeklyAt[(trigger.dayOfWeek ?? 1) - 1]!({
          at: trigger.at,
          zone,
        });
    }
  }
  const { repository, channel, project } = names;
  switch (trigger.event) {
    case "issue.opened":
      return repository
        ? tr("When an issue is opened in {repository}", { repository })
        : tr("When an issue is opened in any repository");
    case "pull_request.opened":
      return repository
        ? tr("When a pull request is opened in {repository}", { repository })
        : tr("When a pull request is opened in any repository");
    case "checks.failed":
      return repository
        ? tr("When checks fail in {repository}", { repository })
        : tr("When checks fail in any repository");
    case "item.created":
      return project
        ? tr("When a work item is created in {project}", { project })
        : tr("When a work item is created");
    case "item.ready":
      return project
        ? tr("When a specification becomes Ready in {project}", { project })
        : tr("When a specification becomes Ready");
    case "specification.approved":
      return project
        ? tr("When a specification is accepted for delivery in {project}", {
            project,
          })
        : tr("When a specification is accepted for delivery");
    case "message.posted":
      return channel
        ? tr("When someone posts in {channel}", { channel })
        : tr("When someone posts in a channel");
    case "session.failed":
      return project
        ? tr("When another agent's session fails in {project}", { project })
        : tr("When another agent's session fails");
  }
}
