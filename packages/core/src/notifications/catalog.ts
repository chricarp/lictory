// The notification catalog: every domain event a person may be told about.
// Shared by server (derivation, delivery) and client (inbox, preferences).
//
// Notifications exist to unblock work. Defaults follow that rule: events that
// ask something of the recipient (review requested, mentioned, blocking thread)
// notify in the app and by email; informational events notify in the app only;
// noisy events (every revision) are off until someone opts in.

import type { Part } from "@lictory/core/contracts/parts";
import { msg, type Message } from "@lictory/core/i18n/text";

export const notificationCategories = [
  "review",
  "discussion",
  "suggestions",
  "delivery",
  "iterations",
  "pages",
  "agents",
  "channels",
  "organization",
] as const;
export type NotificationCategory = (typeof notificationCategories)[number];

export const categoryLabels: Record<NotificationCategory, Message> = {
  review: msg("Reviews and approvals"),
  discussion: msg("Discussions and mentions"),
  suggestions: msg("Suggestions and proposed changes"),
  delivery: msg("Work items"),
  iterations: msg("Sprints"),
  pages: msg("Pages"),
  agents: msg("Agent sessions"),
  channels: msg("Channels and direct messages"),
  organization: msg("Organization"),
};

// The part of Lictory a category belongs to; null for what both parts share.
// An organization with the part off is not told about it.
export const categoryParts: Record<NotificationCategory, Part | null> = {
  review: "work",
  discussion: "work",
  suggestions: "work",
  delivery: null,
  iterations: null,
  pages: "work",
  agents: "factory",
  channels: "work",
  organization: null,
};

type Definition = {
  category: NotificationCategory;
  label: Message;
  description: Message;
  inApp: boolean;
  email: boolean;
  // Service notices every member receives in the app and by email, whatever
  // their preferences; not listed in notification settings.
  required?: true;
  // Where the kind belongs to a part its category does not.
  part?: Part;
};

export const notificationKinds = {
  review_requested: {
    category: "review",
    label: msg("Review requested"),
    description: msg("You or one of your disciplines is asked to review."),
    inApp: true,
    email: true,
  },
  review_cancelled: {
    category: "review",
    label: msg("Review cancelled"),
    description: msg("A review you were asked for is no longer needed."),
    inApp: true,
    email: false,
  },
  review_decided: {
    category: "review",
    label: msg("Review decision"),
    description: msg(
      "A reviewer decided on an item you own or sent for review.",
    ),
    inApp: true,
    email: true,
  },
  approval_invalidated: {
    category: "review",
    label: msg("Your approval went stale"),
    description: msg("The specification changed after you approved it."),
    inApp: true,
    email: true,
  },
  specification_revised: {
    category: "review",
    label: msg("Specification revised"),
    description: msg("A new revision of a specification you are involved in."),
    inApp: false,
    email: false,
  },
  item_ready: {
    category: "review",
    label: msg("Ready for delivery"),
    description: msg(
      "All readiness checks pass for an item you are involved in.",
    ),
    inApp: true,
    email: true,
  },
  item_unready: {
    category: "review",
    label: msg("No longer ready"),
    description: msg("A ready item failed a readiness check."),
    inApp: true,
    email: false,
  },
  mentioned: {
    category: "discussion",
    label: msg("Mentioned"),
    description: msg("Someone @mentioned you in a discussion."),
    inApp: true,
    email: true,
  },
  blocking_thread: {
    category: "discussion",
    label: msg("Blocking discussion"),
    description: msg(
      "A discussion on an item you are involved in became blocking.",
    ),
    inApp: true,
    email: true,
  },
  thread_opened: {
    category: "discussion",
    label: msg("New discussion"),
    description: msg(
      "A non-blocking discussion on an item you are involved in.",
    ),
    inApp: true,
    email: false,
  },
  thread_reply: {
    category: "discussion",
    label: msg("Reply", "noun"),
    description: msg("Someone replied in a discussion you took part in."),
    inApp: true,
    email: false,
  },
  thread_resolved: {
    category: "discussion",
    label: msg("Discussion resolved or reopened"),
    description: msg("A discussion you took part in was resolved or reopened."),
    inApp: true,
    email: false,
  },
  pull_request_review_requested: {
    category: "suggestions",
    label: msg("Proposed change review requested"),
    description: msg(
      "You or one of your disciplines is asked to review a proposed change.",
    ),
    inApp: true,
    email: true,
  },
  pull_request_decided: {
    category: "suggestions",
    label: msg("Proposed change decision"),
    description: msg("A reviewer decided on your proposed change."),
    inApp: true,
    email: true,
  },
  pull_request_mergeable: {
    category: "suggestions",
    label: msg("Proposed change ready to apply"),
    description: msg("Your proposed change meets every requirement to apply."),
    inApp: true,
    email: true,
  },
  pull_request_merged: {
    category: "suggestions",
    label: msg("Proposed change applied"),
    description: msg(
      "A proposed change you contribute to or review was applied.",
    ),
    inApp: true,
    email: false,
  },
  suggestion_review_requested: {
    category: "suggestions",
    label: msg("Suggestion review requested"),
    description: msg("You are asked to review a suggested change."),
    inApp: true,
    email: true,
  },
  suggestion_decided: {
    category: "suggestions",
    label: msg("Suggestion decision"),
    description: msg(
      "A reviewer approved or requested changes on your suggestion.",
    ),
    inApp: true,
    email: true,
  },
  suggestion_updated: {
    category: "suggestions",
    label: msg("Suggestion updated"),
    description: msg("A suggestion you review has a new version."),
    inApp: true,
    email: false,
  },
  suggestion_merged: {
    category: "suggestions",
    label: msg("Suggestion accepted or rejected"),
    description: msg(
      "Your suggestion, or one you review, was accepted or rejected.",
    ),
    inApp: true,
    email: false,
  },
  assigned: {
    category: "delivery",
    label: msg("Assigned to you"),
    description: msg("You became the assignee of a work item."),
    inApp: true,
    email: true,
  },
  status_changed: {
    category: "delivery",
    label: msg("Status changed"),
    description: msg("The status of an item you are involved in changed."),
    inApp: true,
    email: false,
  },
  item_archived: {
    category: "delivery",
    label: msg("Archived or restored"),
    description: msg("An item you are involved in was archived or restored."),
    inApp: true,
    email: false,
  },
  relation_blocked: {
    category: "delivery",
    label: msg("Blocked by another item"),
    description: msg(
      "An item you are involved in became blocked by another item.",
    ),
    inApp: true,
    email: false,
  },
  iteration_started: {
    category: "iterations",
    label: msg("Sprint started"),
    description: msg("A sprint of one of your teams started."),
    inApp: true,
    email: false,
  },
  iteration_completed: {
    category: "iterations",
    label: msg("Sprint completed"),
    description: msg("A sprint of one of your teams was completed."),
    inApp: true,
    email: false,
  },
  // Lictory Spaces. Delivered only to people who can read the space, and
  // hidden again from anyone who loses that access.
  page_review_requested: {
    category: "pages",
    label: msg("Page review requested"),
    description: msg("You are asked to review a proposed change to a page."),
    inApp: true,
    email: true,
  },
  page_approval_invalidated: {
    category: "pages",
    label: msg("Your page approval went stale"),
    description: msg("A page change you approved changed."),
    inApp: true,
    email: true,
  },
  page_mentioned: {
    category: "pages",
    label: msg("Mentioned on a page"),
    description: msg("Someone @mentioned you in a page discussion."),
    inApp: true,
    email: true,
  },
  page_blocking_thread: {
    category: "pages",
    label: msg("Blocking page discussion"),
    description: msg("A discussion on a page you wrote became blocking."),
    inApp: true,
    email: true,
  },
  page_thread_reply: {
    category: "pages",
    label: msg("Page discussion reply"),
    description: msg("Someone replied in a page discussion you took part in."),
    inApp: true,
    email: false,
  },
  // The Factory: what agent sessions ask of the person who started them and
  // the agent's owner.
  agent_approval_requested: {
    category: "agents",
    label: msg("An agent asks for your decision"),
    description: msg(
      "An agent session you started, or whose agent you own, waits for your approval or answer. It always appears in Waiting on you.",
    ),
    inApp: true,
    email: true,
  },
  agent_session_waiting: {
    category: "agents",
    label: msg("An agent waits for your message"),
    description: msg(
      "An agent session you started waits for your next message. It always appears in Waiting on you.",
    ),
    inApp: true,
    email: true,
  },
  agent_session_finished: {
    category: "agents",
    label: msg("Agent session finished"),
    description: msg("An agent session you started completed or failed."),
    inApp: true,
    email: false,
  },
  responsibility_failed: {
    category: "agents",
    label: msg("A responsibility did not run"),
    description: msg(
      "A responsibility you set was refused or could not start its session.",
    ),
    inApp: true,
    email: true,
  },
  dispatch_held: {
    category: "agents",
    label: msg("Dispatch on hold"),
    description: msg(
      "The dispatcher stopped retrying an item of a project whose autonomy policy you set.",
    ),
    inApp: true,
    email: true,
  },
  // Lictory Channels. Ordinary channel traffic notifies nobody unless the
  // member chose "all messages" for the channel; delivered only to people
  // who can read the channel, and hidden again from anyone who loses access.
  channel_mentioned: {
    category: "channels",
    label: msg("Mentioned in a channel"),
    description: msg(
      "Someone @mentioned you in a channel or a direct message.",
    ),
    inApp: true,
    email: true,
  },
  direct_message: {
    category: "channels",
    label: msg("Direct message"),
    description: msg("Someone sent you a direct message."),
    inApp: true,
    email: false,
  },
  channel_thread_reply: {
    category: "channels",
    label: msg("Thread reply"),
    description: msg("Someone replied in a thread you take part in or follow."),
    inApp: true,
    email: false,
  },
  channel_message: {
    category: "channels",
    label: msg("Channel message"),
    description: msg("A new message in a channel set to all messages."),
    inApp: true,
    email: false,
  },
  organization_deletion_scheduled: {
    category: "organization",
    label: msg("Organization scheduled for deletion"),
    description: msg(
      "An owner scheduled the organization's deletion; it is locked until then.",
    ),
    inApp: true,
    email: true,
    required: true,
  },
  organization_deletion_cancelled: {
    category: "organization",
    label: msg("Organization deletion cancelled"),
    description: msg(
      "An owner cancelled the organization's scheduled deletion.",
    ),
    inApp: true,
    email: true,
    required: true,
  },
  // Code (docs/internals/code-hosts.md): a write Lictory sent to a code
  // host for you (a branch, a pull request, a comment, a merge) failed.
  code_write_failed: {
    category: "delivery",
    label: msg("Code host change failed"),
    description: msg(
      "The code host refused or never received a branch, pull request, comment or merge you asked for.",
    ),
    inApp: true,
    email: true,
    part: "factory",
  },
} as const satisfies Record<string, Definition>;

export type NotificationKind = keyof typeof notificationKinds;
export const notificationKindList = Object.keys(
  notificationKinds,
) as NotificationKind[];
export function partOfKind(kind: NotificationKind): Part | null {
  const definition: Definition = notificationKinds[kind];
  return definition.part ?? categoryParts[definition.category];
}
export function isNotificationKind(kind: string): kind is NotificationKind {
  return kind in notificationKinds;
}

// Kinds whose live state is an entry of the Inbox's Waiting on you: an agent's
// question waits there, with its Approve and Deny, until someone answers it,
// and a session waiting for its requester's next message until they send it.
// Their notifications still email (an approval request also wakes agents),
// but the Updates feed
// neither lists nor counts them, so one ask is never two rows and never a
// stale unread dot. Updates keeps the outcome (the session finished or
// failed). See docs/internals/notifications.md#inbox.
export const waitingKinds: readonly NotificationKind[] = [
  "agent_approval_requested",
  "agent_session_waiting",
];

const isRequired = (kind: NotificationKind) =>
  (notificationKinds[kind] as Definition).required === true;
// Kinds a person can turn on or off in notification settings.
export const configurableKinds = notificationKindList.filter(
  (kind) => !isRequired(kind),
);

// Preferences are layered: team, then project, then organization, then the
// catalog default. The most specific rule for a kind wins. A team rule wins
// over a project rule because a team is where a person does the work.
export type PreferenceScope = "organization" | "project" | "team";
export type PreferenceRule = {
  scope: PreferenceScope;
  scopeId: string;
  kind: NotificationKind;
  inApp: boolean;
  email: boolean;
};
export type Channels = { inApp: boolean; email: boolean };

export function resolveChannels(
  rules: readonly PreferenceRule[],
  kind: NotificationKind,
  context: {
    organizationId: string;
    projectId?: string | null;
    teamId?: string | null;
  },
): Channels {
  const pick = (scope: PreferenceScope, scopeId?: string | null) =>
    scopeId
      ? rules.find(
          (r) => r.kind === kind && r.scope === scope && r.scopeId === scopeId,
        )
      : undefined;
  const rule =
    pick("team", context.teamId) ??
    pick("project", context.projectId) ??
    pick("organization", context.organizationId);
  const fallback = notificationKinds[kind];
  if (isRequired(kind)) return { inApp: true, email: true };
  const channels = rule ?? fallback;
  // Email is a delivery of the in-app notification, never on its own.
  return { inApp: channels.inApp, email: channels.inApp && channels.email };
}
