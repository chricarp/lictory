import { FactoryApproval } from "./factory-approval";
import { OrganizationModels } from "@lictory/platform/components/settings/org-models";
import { OrganizationTaskLimits } from "@lictory/platform/components/settings/task-limits";
import type { ReactNode } from "react";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import { PartOff } from "@lictory/platform/components/workspace/part-gate";
import { People } from "@lictory/platform/components/workspace/roles-settings";
import {
  ReadOnlyNotice,
  SettingsLayout,
  type SettingsNavItem,
} from "@lictory/platform/components/workspace/settings-section";
import { CodeHostSettings } from "@lictory/platform/components/code/code-settings";
import { paths } from "@lictory/core/lib/paths";
import { OrganizationGeneral } from "@lictory/platform/components/settings/org-general";
import { OrganizationProjects } from "@lictory/platform/components/settings/org-projects";
import { OrganizationSecurity } from "@lictory/platform/components/settings/org-security";
import { OrganizationWebhookPolicy } from "@lictory/platform/components/settings/org-webhook-policy";
import { OrganizationTypes } from "@lictory/platform/components/settings/org-types";
import { OrganizationIntelligence } from "@lictory/platform/components/settings/org-intelligence";
import { OrganizationAudit } from "@lictory/platform/components/settings/org-audit";
import { OrganizationExport } from "@lictory/platform/components/settings/org-export";
import { OrganizationDeletion } from "@lictory/platform/components/settings/org-deletion";
import { SlackConnection } from "@lictory/platform/components/settings/org-slack";
import { OrganizationConnectors } from "@lictory/platform/components/settings/org-connectors";
import {
  organizationSettingsSections,
  sectionInUse,
  type OrganizationSettingsSectionId,
} from "@lictory/platform/components/settings/organization-sections";
import { tr } from "@lictory/core/i18n/text";

const sections = organizationSettingsSections;
type Section = OrganizationSettingsSectionId;

// Organization settings own what every project shares: identity, people and
// application roles, the project list, the type registry, integrations
// and whether Lictory Intelligence may run. Everything about how a project
// works lives in its own settings.
export function OrganizationSettingsLayout({
  children,
}: {
  children: ReactNode;
}) {
  const { organization, directory, isAdmin } = useWorkspace();
  const nav: SettingsNavItem[] = sections
    .filter((section) => sectionInUse(section, organization.parts))
    .map(({ id, label, group }) => ({
      id,
      label: tr(label),
      group: tr(group),
      href: paths.settings(organization.slug, id),
    }));
  return (
    <SettingsLayout
      title={tr("Organization settings")}
      subtitle={
        <>
          {tr(
            {
              one: "{organization} · {count} member",
              other: "{organization} · {count} members",
            },
            {
              organization: organization.name,
              count: directory.members.length,
            },
          )}
          {!isAdmin && " · " + tr("administrators manage shared settings")}
        </>
      }
      nav={nav}
    >
      {children}
    </SettingsLayout>
  );
}

export function OrganizationSettingsSection({ section }: { section: string }) {
  const { isAdmin, organization } = useWorkspace();
  const found = sections.find((s) => s.id === section);
  const active: Section = found?.id ?? "general";
  if (found && "part" in found && !sectionInUse(found, organization.parts))
    return (
      <PartOff part={organization.parts[found.part] ? "work" : found.part} />
    );
  return (
    <>
      {active === "general" && <OrganizationGeneral />}
      {active === "members" && <People />}
      {active === "projects" && <OrganizationProjects />}
      {active === "factory" && (
        <>
          <FactoryApproval />
          {isAdmin && <OrganizationTaskLimits />}
        </>
      )}
      {active === "security" && (
        <>
          <OrganizationSecurity />
          {isAdmin && <OrganizationWebhookPolicy />}
        </>
      )}
      {active === "audit" && <OrganizationAudit />}
      {active === "export" && <OrganizationExport />}
      {active === "delete" && <OrganizationDeletion />}
      {active === "types" && <OrganizationTypes />}
      {active === "integrations" && <Integrations />}
      {active === "connectors" && <OrganizationConnectors />}
      {active === "models" && <OrganizationModels />}
      {active === "code" && <CodeHostSettings />}
      {active === "intelligence" && <OrganizationIntelligence />}
    </>
  );
}

function Integrations() {
  const { isAdmin } = useWorkspace();
  return (
    <>
      <SlackConnection />
      {!isAdmin && (
        <ReadOnlyNotice>
          {tr("Only administrators can change integrations.")}
        </ReadOnlyNotice>
      )}
    </>
  );
}
