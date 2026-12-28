import type { OrganizationParts, Part } from "@lictory/core/contracts/parts";
import { msg, type Message } from "@lictory/core/i18n/text";

// The sections of organization settings, in their navigation order. Shared
// by the settings layout and the command palette, which offers each one as a
// destination ("Audit log", "Code hosts") with the words people search for.
// A section with a `part` exists only where that part of Lictory is used.
export const organizationSettingsSections = [
  {
    id: "general",
    label: msg("General"),
    group: msg("Organization"),
    keywords: "name handle logo organization parts work spaces factory",
  },
  {
    id: "members",
    label: msg("Members"),
    group: msg("Organization"),
    keywords: "people invite invitations roles administrators",
  },
  {
    id: "projects",
    label: msg("Projects"),
    group: msg("Organization"),
    keywords: "create archive project list",
  },
  {
    id: "types",
    label: msg("Work item types"),
    part: "work",
    group: msg("Organization"),
    keywords: "types epic story task bug subtask",
  },
  {
    id: "intelligence",
    label: msg("Lictory Intelligence"),
    part: "work",
    group: msg("Organization"),
    keywords: "ai model provider litto intelligence context",
  },
  {
    id: "code",
    label: msg("Code hosts"),
    part: "factory",
    group: msg("Connections"),
    keywords: "github gitlab bitbucket repositories webhook token",
  },
  {
    id: "models",
    label: msg("Models"),
    group: msg("Connections"),
    keywords: "ai provider API key plan model litto",
  },
  {
    id: "spend",
    label: msg("Spend and budgets"),
    group: msg("Connections"),
    keywords: "cost money limits tokens spend budget",
  },
  {
    // Slack is its only content; the address keeps its older name.
    id: "integrations",
    label: msg("Slack"),
    part: "work",
    group: msg("Connections"),
    keywords: "slack chat integrations connect",
  },
  {
    id: "connectors",
    label: msg("Connectors"),
    part: "factory",
    group: msg("Connections"),
    keywords: "mcp connectors tools agents analytics error tracking metrics",
  },
  {
    id: "factory",
    label: msg("Factory"),
    part: "factory",
    group: msg("Safety"),
    keywords: "approve review merge agents tasks limits",
  },
  {
    id: "security",
    label: msg("Security"),
    group: msg("Safety"),
    keywords: "two-factor 2fa sso single sign-on webhooks events",
  },
  {
    id: "audit",
    label: msg("Audit log"),
    group: msg("Safety"),
    keywords: "audit history who changed export csv compliance",
  },
  {
    id: "export",
    label: msg("Data export"),
    group: msg("Safety"),
    keywords: "export download backup archive",
  },
  {
    id: "delete",
    label: msg("Delete organization"),
    group: msg("Safety"),
    keywords: "delete remove organization",
  },
] as const satisfies readonly {
  id: string;
  label: Message;
  group: Message;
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
