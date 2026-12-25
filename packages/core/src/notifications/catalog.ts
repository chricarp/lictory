// The notification catalog: every domain event a person may be told about.
// Shared by server (derivation, delivery) and client (inbox, preferences).
//
// Notifications exist to unblock work. Defaults follow that rule: events that
// ask something of the recipient (review requested, mentioned, blocking thread)
// notify in the app and by email; informational events notify in the app only;
// noisy events (every revision) are off until someone opts in.

import type { Part } from "@lictory/core/contracts/parts";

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

export const categoryLabels: Record<NotificationCategory, string> = {
  review: "Reviews and approvals",
  discussion: "Discussions and mentions",
  suggestions: "Suggestions and proposed changes",
  delivery: "Work items",
  iterations: "Iterations",
  pages: "Pages",
  agents: "Agent sessions",
  channels: "Channels and direct messages",
  organization: "Organization",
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
  label: string;
  description: string;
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
    label: "Review requested",
    description: "You or one of your disciplines is asked to review.",
    inApp: true,
    email: true,
  },
  review_cancelled: {
    category: "review",
    label: "Review cancelled",
    description: "A review you were asked for is no longer needed.",
    inApp: true,
    email: false,
  },
  review_decided: {
    category: "review",
    label: "Review decision",
    description: "A reviewer decided on an item you own or sent for review.",
    inApp: true,
    email: true,
  },
  approval_invalidated: {
    category: "review",
    label: "Your approval went stale",
    description: "The specification changed after you approved it.",
    inApp: true,
    email: true,
  },
  specification_revised: {
    category: "review",
    label: "Specification revised",
    description: "A new revision of a specification you are involved in.",
    inApp: false,
    email: false,
  },
  item_ready: {
    category: "review",
    label: "Ready for delivery",
    description: "All readiness checks pass for an item you are involved in.",
    inApp: true,
    email: true,
  },
  item_unready: {
    category: "review",
    label: "No longer ready",
    description: "A ready item failed a readiness check.",
    inApp: true,
    email: false,
  },
  mentioned: {
    category: "discussion",
    label: "Mentioned",
    description: "Someone @mentioned you in a discussion.",
    inApp: true,
    email: true,
  },
  blocking_thread: {
    category: "discussion",
    label: "Blocking discussion",
    description: "A discussion on an item you are involved in became blocking.",
    inApp: true,
    email: true,
  },
  thread_opened: {
    category: "discussion",
    label: "New discussion",
    description: "A non-blocking discussion on an item you are involved in.",
    inApp: true,
    email: false,
  },
  thread_reply: {
    category: "discussion",
    label: "Reply",
    description: "Someone replied in a discussion you took part in.",
    inApp: true,
    email: false,
  },
  thread_resolved: {
    category: "discussion",
    label: "Discussion resolved or reopened",
    description: "A discussion you took part in was resolved or reopened.",
    inApp: true,
    email: false,
  },
  pull_request_review_requested: {
    category: "suggestions",
    label: "Proposed change review requested",
    description:
      "You or one of your disciplines is asked to review a proposed change.",
    inApp: true,
    email: true,
  },
  pull_request_decided: {
    category: "suggestions",
    label: "Proposed change decision",
    description: "A reviewer decided on your proposed change.",
    inApp: true,
    email: true,
  },
  pull_request_mergeable: {
    category: "suggestions",
    label: "Proposed change ready to apply",
    description: "Your proposed change meets every requirement to apply.",
    inApp: true,
    email: true,
  },
  pull_request_merged: {
    category: "suggestions",
    label: "Proposed change applied",
    description: "A proposed change you contribute to or review was applied.",
    inApp: true,
    email: false,
  },
  suggestion_review_requested: {
    category: "suggestions",
    label: "Suggestion review requested",
    description: "You are asked to review a suggested change.",
    inApp: true,
    email: true,
  },
  suggestion_decided: {
    category: "suggestions",
    label: "Suggestion decision",
    description: "A reviewer approved or requested changes on your suggestion.",
    inApp: true,
    email: true,
  },
  suggestion_updated: {
    category: "suggestions",
    label: "Suggestion updated",
    description: "A suggestion you review has a new version.",
    inApp: true,
    email: false,
  },
  suggestion_merged: {
    category: "suggestions",
    label: "Suggestion accepted or rejected",
    description:
      "Your suggestion, or one you review, was accepted or rejected.",
    inApp: true,
    email: false,
  },
  assigned: {
    category: "delivery",
    label: "Assigned to you",
    description: "You became the assignee of a work item.",
    inApp: true,
    email: true,
  },
  status_changed: {
    category: "delivery",
    label: "Status changed",
    description: "The status of an item you are involved in changed.",
    inApp: true,
    email: false,
  },
  item_archived: {
    category: "delivery",
    label: "Archived or restored",
    description: "An item you are involved in was archived or restored.",
    inApp: true,
    email: false,
  },
  relation_blocked: {
    category: "delivery",
    label: "Blocked by another item",
    description: "An item you are involved in became blocked by another item.",
    inApp: true,
    email: false,
  },
  iteration_started: {
    category: "iterations",
    label: "Iteration started",
    description: "An iteration of one of your teams started.",
    inApp: true,
    email: false,
  },
  iteration_completed: {
    category: "iterations",
    label: "Iteration completed",
    description: "An iteration of one of your teams was completed.",
    inApp: true,
    email: false,
  },
  // Lictory Spaces. Delivered only to people who can read the space, and
  // hidden again from anyone who loses that access.
  page_review_requested: {
    category: "pages",
    label: "Page review requested",
    description: "You are asked to review a proposed change to a page.",
    inApp: true,
    email: true,
  },
  page_approval_invalidated: {
    category: "pages",
    label: "Your page approval went stale",
    description: "A page change you approved changed.",
    inApp: true,
    email: true,
  },
  page_mentioned: {
    category: "pages",
    label: "Mentioned on a page",
    description: "Someone @mentioned you in a page discussion.",
    inApp: true,
    email: true,
  },
  page_blocking_thread: {
    category: "pages",
    label: "Blocking page discussion",
    description: "A discussion on a page you wrote became blocking.",
    inApp: true,
    email: true,
  },
  page_thread_reply: {
    category: "pages",
    label: "Page discussion reply",
    description: "Someone replied in a page discussion you took part in.",
    inApp: true,
    email: false,
  },
  // The Factory: what agent sessions ask of the person who started them and
  // the agent's owner.
  agent_approval_requested: {
    category: "agents",
    label: "An agent asks for your decision",
    description:
      "An agent session you started, or whose agent you own, waits for your approval or answer. It always appears in Waiting on you.",
    inApp: true,
    email: true,
  },
  agent_session_waiting: {
    category: "agents",
    label: "An agent waits for your message",
    description:
      "An agent session you started waits for your next message. It always appears in Waiting on you.",
    inApp: true,
    email: true,
  },
  agent_session_finished: {
    category: "agents",
    label: "Agent session finished",
    description: "An agent session you started completed or failed.",
    inApp: true,
    email: false,
  },
  responsibility_failed: {
    category: "agents",
    label: "A responsibility did not run",
    description:
      "A responsibility you set was refused or could not start its session.",
    inApp: true,
    email: true,
  },
  dispatch_held: {
    category: "agents",
    label: "Dispatch on hold",
    description:
      "The dispatcher stopped retrying an item of a project whose autonomy policy you set.",
    inApp: true,
    email: true,
  },
  // Lictory Channels. Ordinary channel traffic notifies nobody unless the
  // member chose "all messages" for the channel; delivered only to people
  // who can read the channel, and hidden again from anyone who loses access.
  channel_mentioned: {
    category: "channels",
    label: "Mentioned in a channel",
    description: "Someone @mentioned you in a channel or a direct message.",
    inApp: true,
    email: true,
  },
  direct_message: {
    category: "channels",
    label: "Direct message",
    description: "Someone sent you a direct message.",
    inApp: true,
    email: false,
  },
  channel_thread_reply: {
    category: "channels",
    label: "Thread reply",
    description: "Someone replied in a thread you take part in or follow.",
    inApp: true,
    email: false,
  },
  channel_message: {
    category: "channels",
    label: "Channel message",
    description: "A new message in a channel set to all messages.",
    inApp: true,
    email: false,
  },
  organization_deletion_scheduled: {
    category: "organization",
    label: "Organization scheduled for deletion",
    description:
      "An owner scheduled the organization's deletion; it is locked until then.",
    inApp: true,
    email: true,
    required: true,
  },
  organization_deletion_cancelled: {
    category: "organization",
    label: "Organization deletion cancelled",
    description: "An owner cancelled the organization's scheduled deletion.",
    inApp: true,
    email: true,
    required: true,
  },
  // Code (docs/internals/code-hosts.md): a write Lictory sent to a code
  // host for you (a branch, a pull request, a comment, a merge) failed.
  code_write_failed: {
    category: "delivery",
    label: "Code host change failed",
    description:
      "The code host refused or never received a branch, pull request, comment or merge you asked for.",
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
