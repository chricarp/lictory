import type { OrganizationParts, Part } from "@lictory/core/contracts/parts";

// The sections of organization settings, in their navigation order. Shared
// by the settings layout and the command palette, which offers each one as a
// destination ("Audit log", "Code hosts") with the words people search for.
// A section with a `part` exists only where that part of Lictory is used.
export const organizationSettingsSections = [
  {
    id: "general",
    label: "General",
    group: "Organization",
    keywords: "name handle logo organization parts work spaces factory",
  },
  {
    id: "members",
    label: "Members",
    group: "Organization",
    keywords: "people invite invitations roles administrators",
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
    part: "work",
    group: "Organization",
    keywords: "types epic story task bug subtask",
  },
  {
    id: "intelligence",
    label: "Lictory Intelligence",
    part: "work",
    group: "Organization",
    keywords: "ai model provider litto intelligence context",
  },
  {
    id: "code",
    label: "Code hosts",
    part: "factory",
    group: "Connections",
    keywords: "github gitlab bitbucket repositories webhook token",
  },
  {
    id: "models",
    label: "Models",
    group: "Connections",
    keywords: "ai provider API key plan model litto",
  },
  {
    id: "spend",
    label: "Spend and budgets",
    group: "Connections",
    keywords: "cost money limits tokens spend budget",
  },
  {
    // Slack is its only content; the address keeps its older name.
    id: "integrations",
    label: "Slack",
    part: "work",
    group: "Connections",
    keywords: "slack chat integrations connect",
  },
  {
    id: "connectors",
    label: "Connectors",
    part: "factory",
    group: "Connections",
    keywords: "mcp connectors tools agents analytics error tracking metrics",
  },
  {
    id: "factory",
    label: "Factory",
    part: "factory",
    group: "Safety",
    keywords: "approve review merge agents tasks limits",
  },
  {
    id: "security",
    label: "Security",
    group: "Safety",
    keywords: "two-factor 2fa sso single sign-on webhooks events",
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
] as const satisfies readonly {
  id: string;
  label: string;
  group: string;
  part?: Part;
  keywords: string;
}[];
export type OrganizationSettingsSectionId =
  (typeof organizationSettingsSections)[number]["id"];

// Whether a settings section exists where these parts are used.
export const sectionInUse = (
  section: { id: string; part?: Part },
  parts: OrganizationParts,
) =>
  (!section.part || parts[section.part]) &&
  (section.id !== "connectors" || parts.work);
