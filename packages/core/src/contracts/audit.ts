// The audit log's vocabulary, shared by the server and the browser. See
// docs/internals/audit.md.

export const auditCategories = [
  "membership",
  "access",
  "organization",
  "configuration",
  "agent",
] as const;
export type AuditCategory = (typeof auditCategories)[number];

// Every action `audit_event` may hold. Add new actions here (with a category
// and a past-tense label) before recording them; the audit view and CSV use
// the label, filters use the category.
export const auditActions = {
  "sample.removed": {
    category: "organization",
    label: "Removed the sample project",
  },
  "project.administrators_replaced": {
    category: "access",
    label: "Made the organization's owners administrators of a project",
  },
  "organization.created": {
    category: "organization",
    label: "Created the organization",
  },
  "organization.updated": {
    category: "organization",
    label: "Changed the organization's name or handle",
  },
  "audit_log.exported": {
    category: "organization",
    label: "Exported the audit log",
  },
  "data_export.requested": {
    category: "organization",
    label: "Started an export of the organization's data",
  },
  "data_export.downloaded": {
    category: "organization",
    label: "Downloaded an export of the organization's data",
  },
  "organization.deletion_scheduled": {
    category: "organization",
    label: "Scheduled the organization's deletion",
  },
  "organization.deletion_cancelled": {
    category: "organization",
    label: "Cancelled the organization's deletion",
  },
  "member.added": { category: "membership", label: "Added a member" },
  "member.joined": {
    category: "membership",
    label: "Joined by accepting an invitation",
  },
  "member.removed": { category: "membership", label: "Removed a member" },
  "member.left": { category: "membership", label: "Left the organization" },
  "member.account_deleted": {
    category: "membership",
    label: "Deleted their account",
  },
  "member.role_changed": {
    category: "membership",
    label: "Changed an application role",
  },
  "invitation.created": { category: "membership", label: "Invited someone" },
  "invitation.cancelled": {
    category: "membership",
    label: "Withdrew an invitation",
  },
  "invitation.rejected": {
    category: "membership",
    label: "Declined an invitation",
  },
  "access_token.created": {
    category: "access",
    label: "Created an access token",
  },
  "access_token.revoked": {
    category: "access",
    label: "Revoked an access token",
  },
  "agent.created": { category: "access", label: "Created an agent" },
  "agent.updated": { category: "access", label: "Changed an agent" },
  "agent.scope_changed": {
    category: "access",
    label: "Changed an agent's access or projects",
  },
  "agent.archived": { category: "access", label: "Archived an agent" },
  "agent.restored": { category: "access", label: "Restored an agent" },
  "agent.steering_changed": {
    category: "agent",
    label: "Changed an agent's steering",
  },
  "agent.memory_added": {
    category: "agent",
    label: "Added a note to an agent's memory",
  },
  "agent.memory_retired": {
    category: "agent",
    label: "Retired a note from an agent's memory",
  },
  "runner.registration_created": {
    category: "access",
    label: "Created a machine registration token",
  },
  "runner.registered": { category: "access", label: "Connected a machine" },
  "runner.revoked": { category: "access", label: "Removed a machine" },
  // Machines (docs/internals/factory.md#machines).
  "runner.drained": { category: "access", label: "Drained a machine" },
  "runner.resumed": {
    category: "access",
    label: "Put a machine back in service",
  },
  "runner.quarantined": {
    category: "access",
    label: "Took a machine out of service",
  },
  "factory.approval_changed": {
    category: "agent",
    label: "Changed who can approve agent work",
  },
  "factory.task_limits_changed": {
    category: "agent",
    label: "Changed task limits",
  },
  "coding_agent.changed": {
    category: "agent",
    label: "Changed a coding agent's version",
  },
  // Lictory itself: a version some machine could not run.
  "coding_agent.stopped": {
    category: "agent",
    label: "Stopped a coding agent's version",
  },
  // What agents find around a project's repository. Names, never values.
  "project.environment_changed": {
    category: "access",
    label: "Changed a project's environment for agents",
  },
  "project.secret_set": {
    category: "access",
    label: "Set a project's secret",
  },
  "project.secret_deleted": {
    category: "access",
    label: "Deleted a project's secret",
  },
  "agent_session.secrets_assigned": {
    category: "access",
    label: "Gave a machine a project's secrets",
  },
  // Lictory itself: the machine of a live session asked after a crash.
  "agent_session.secrets_reread": {
    category: "access",
    label: "Gave a machine a project's secrets again",
  },
  "organization.agents_stopped": {
    category: "agent",
    label: "Stopped all agents",
  },
  "organization.agents_resumed": {
    category: "agent",
    label: "Let agents work again",
  },
  "organization.parts_changed": {
    category: "access",
    label: "Changed what the organization uses",
  },
  "two_factor.requirement_changed": {
    category: "access",
    label: "Changed the two-factor requirement",
  },
  "two_factor.member_reset": {
    category: "access",
    label: "Reset a member's two-factor authentication",
  },
  // Agent events (docs/internals/agent-events.md): where a person's events
  // leave Lictory.
  "event_webhook.created": {
    category: "access",
    label: "Added an agent event webhook",
  },
  "event_webhook.deleted": {
    category: "access",
    label: "Removed an agent event webhook",
  },
  "event_subscription.created": {
    category: "access",
    label: "An MCP client subscribed to agent events",
  },
  "event_subscription.deleted": {
    category: "access",
    label: "An MCP event subscription ended",
  },
  // Lictory Channels: who can read a conversation. Public channel joins and
  // direct conversations are not security events and are not recorded.
  "channel.created": { category: "access", label: "Created a channel" },
  "channel.archived": { category: "access", label: "Archived a channel" },
  "channel.restored": { category: "access", label: "Restored a channel" },
  "channel.member_added": {
    category: "access",
    label: "Added someone to a private channel",
  },
  "channel.member_removed": {
    category: "access",
    label: "Removed someone from a private channel",
  },
  // Slack: conversations leave Lictory for a workspace the organization
  // controls, so connecting and linking are access events.
  "slack.app_saved": {
    category: "access",
    label: "Saved the Slack app's credentials",
  },
  "slack.installed": { category: "access", label: "Installed the Slack app" },
  "slack.disconnected": { category: "access", label: "Disconnected Slack" },
  "slack.channel_linked": {
    category: "access",
    label: "Linked a channel to Slack",
  },
  "slack.channel_unlinked": {
    category: "access",
    label: "Unlinked a channel from Slack",
  },
  // Connectors (docs/internals/agents-at-work.md#connectors): outside
  // systems an organization's agents may reach with its credential.
  "connector.created": { category: "access", label: "Added a connector" },
  "connector.updated": { category: "access", label: "Changed a connector" },
  "connector.removed": { category: "access", label: "Removed a connector" },
  "connector.tool_changed": {
    category: "access",
    label: "Changed a connector's tool",
  },
  "agent.connectors_changed": {
    category: "access",
    label: "Changed an agent's connectors",
  },
  // Model connections and budgets (docs/internals/models-and-money.md):
  // whose models agents use, and what that may cost.
  "model_connection.added": {
    category: "access",
    label: "Added a model connection",
  },
  "model_connection.work": {
    category: "access",
    label: "Chose the model for Litto and Work & Spaces",
  },
  "model_connection.updated": {
    category: "access",
    label: "Changed a model connection",
  },
  "model_connection.removed": {
    category: "access",
    label: "Removed a model connection",
  },
  "agent_session.workspace_opened": {
    category: "access",
    label: "Opened a session workspace",
  },
  "model_connection.sign_in_started": {
    category: "access",
    label: "Opened a plan sign-in terminal",
  },
  "model_connection.signed_in": {
    category: "access",
    label: "Signed in to a plan on a machine",
  },
  "model_connection.signed_out": {
    category: "access",
    label: "Signed out of a plan",
  },
  "agent.model_changed": {
    category: "agent",
    label: "Chose an agent's model",
  },
  "budget.set": { category: "agent", label: "Set a budget for agents" },
  "budget.removed": { category: "agent", label: "Removed a budget for agents" },
  // Autopilot (docs/internals/claims.md#the-dispatcher): Lictory merged an
  // agent's pull request under a project's autonomy policy. The actor is
  // the administrator whose policy authorized it.
  "autopilot.merged": {
    category: "agent",
    label: "Autopilot merged a pull request",
  },
  // A person merged a commit the code host reported no checks for.
  "code.merged_without_checks": {
    category: "agent",
    label: "Merged a pull request without checks",
  },
  // The Definition of Done (docs/internals/claims.md): a person passed a
  // check without its evidence, or withdrew that. Sign-offs are evidence
  // and stay in the item's history only.
  "done_check.overridden": {
    category: "agent",
    label: "Passed a Definition of Done check by hand",
  },
  "done_check.override_withdrawn": {
    category: "agent",
    label: "Withdrew a Definition of Done override",
  },
  // Responsibilities (docs/internals/agents-at-work.md#responsibilities):
  // work an agent starts without being asked, set by its owner.
  "responsibility.created": {
    category: "agent",
    label: "Gave an agent a responsibility",
  },
  "responsibility.updated": {
    category: "agent",
    label: "Changed an agent's responsibility",
  },
  "responsibility.paused": {
    category: "agent",
    label: "Paused an agent's responsibility",
  },
  "responsibility.resumed": {
    category: "agent",
    label: "Resumed an agent's responsibility",
  },
  "responsibility.archived": {
    category: "agent",
    label: "Removed an agent's responsibility",
  },
  "responsibility.restored": {
    category: "agent",
    label: "Restored an agent's responsibility",
  },
} as const satisfies Record<
  string,
  { category: Exclude<AuditCategory, "configuration">; label: string }
>;
export type AuditAction = keyof typeof auditActions;

// One audit log entry as the server returns it.
export type AuditEntry = {
  id: string;
  source: "event" | "configuration" | "agent" | "connector";
  category: AuditCategory;
  at: string;
  actor: { id: string; name: string | null; email: string | null } | null;
  action: string;
  label: string;
  summary: string;
  target: { type: string; id: string | null; label: string | null } | null;
  detail: Record<string, unknown>;
};
