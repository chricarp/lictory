// The sections of organization settings, in their navigation order. Shared
// by the settings layout and the command palette, which offers each one as a
// destination ("Audit log", "Code hosts") with the words people search for.
export const organizationSettingsSections = [
  {
    id: "general",
    label: "General",
    group: "Organization",
    keywords: "name handle logo organization",
  },
  {
    id: "members",
    label: "Members",
    group: "Organization",
    keywords: "people invite invitations roles administrators agents",
  },
  {
    id: "projects",
    label: "Projects",
    group: "Organization",
    keywords: "create archive project list",
  },
  {
    id: "types",
    label: "Work item types",
    group: "Organization",
    keywords: "types epic story task bug subtask",
  },
  {
    id: "intelligence",
    label: "Lictory Intelligence",
    group: "Organization",
    keywords: "ai model provider litto intelligence context",
  },
  {
    id: "code",
    label: "Code hosts",
    group: "Connections",
    keywords: "github gitlab bitbucket repositories webhook token",
  },
  {
    // Slack is its only content; the address keeps its older name.
    id: "integrations",
    label: "Slack",
    group: "Connections",
    keywords: "slack chat integrations connect",
  },
  {
    id: "connectors",
    label: "Connectors",
    group: "Connections",
    keywords: "mcp connectors tools agents analytics error tracking metrics",
  },
  {
    id: "security",
    label: "Security",
    group: "Safety",
    keywords: "two-factor 2fa sso single sign-on webhooks agent events",
  },
  {
    id: "audit",
    label: "Audit log",
    group: "Safety",
    keywords: "audit history who changed export csv compliance",
  },
  {
    id: "export",
    label: "Data export",
    group: "Safety",
    keywords: "export download backup archive",
  },
  {
    id: "delete",
    label: "Delete organization",
    group: "Safety",
    keywords: "delete remove organization",
  },
] as const;
export type OrganizationSettingsSectionId =
  (typeof organizationSettingsSections)[number]["id"];
