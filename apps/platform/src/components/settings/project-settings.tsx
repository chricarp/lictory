import { ProjectEnvironmentSettings } from "@lictory/platform/components/settings/project-environment";
import type { ReactNode } from "react";
import type { Part } from "@lictory/core/contracts/parts";
import {
  useParts,
  useWorkspace,
} from "@lictory/platform/components/workspace/provider";
import { MembersOnlyMark } from "@lictory/platform/components/workspace/project-visibility";
import { PartOff } from "@lictory/platform/components/workspace/part-gate";
import { sectionInUse } from "@lictory/platform/components/settings/organization-sections";
import { useProject } from "@lictory/platform/components/workspace/project-gate";
import {
  ReadOnlyNotice,
  SettingsLayout,
  type SettingsNavItem,
} from "@lictory/platform/components/workspace/settings-section";
import { LabelsAndMilestones } from "@lictory/platform/components/workspace/labels-settings";
import { IntelligenceContextSection } from "@lictory/platform/components/intelligence/context-settings";
import { paths } from "@lictory/core/lib/paths";
import { ProjectGeneral } from "@lictory/platform/components/settings/project-general";
import { ProjectMembers } from "@lictory/platform/components/settings/project-members";
import { AuditLog } from "@lictory/platform/components/settings/org-audit";
import { ProjectVisibilitySection } from "@lictory/platform/components/settings/project-visibility-section";
import { ProjectDisciplines } from "@lictory/platform/components/settings/project-disciplines";
import { ProjectTeams } from "@lictory/platform/components/settings/project-teams";
import { ProjectWorkflow } from "@lictory/platform/components/settings/project-workflow";
import { ProjectReadiness } from "@lictory/platform/components/settings/project-readiness";
import { ProjectPlanning } from "@lictory/platform/components/settings/project-planning";
import { ProjectDelivery } from "@lictory/platform/components/settings/project-delivery";

import { ProjectAutonomy } from "@lictory/platform/components/claims/project-autonomy";
import { ProjectDefinitionOfDone } from "@lictory/platform/components/claims/project-done";
import { msg, tr, type Message } from "@lictory/core/i18n/text";

type SectionId =
  | "general"
  | "members"
  | "disciplines"
  | "teams"
  | "workflow"
  | "readiness"
  | "done"
  | "planning"
  | "pull-requests"
  | "labels"
  | "environment"
  | "autonomy"
  | "context"
  | "audit";

const sections: readonly {
  id: SectionId;
  label: Message;
  group: Message;
  part?: Part;
}[] = [
  { id: "general", label: msg("General"), group: msg("Project") },
  { id: "audit", label: msg("Audit log"), group: msg("Project") },
  { id: "members", label: msg("Members"), group: msg("People") },
  {
    id: "disciplines",
    label: msg("Disciplines"),
    group: msg("People"),
    part: "work",
  },
  { id: "teams", label: msg("Teams"), group: msg("People"), part: "work" },
  { id: "workflow", label: msg("Workflow & types"), group: msg("Work") },
  {
    id: "readiness",
    label: msg("Definition of Ready"),
    group: msg("Work"),
    part: "work",
  },
  {
    id: "done",
    label: msg("Definition of Done"),
    group: msg("Work"),
    part: "factory",
  },
  { id: "planning", label: msg("Planning"), group: msg("Work"), part: "work" },
  {
    id: "pull-requests",
    label: msg("Pull requests"),
    group: msg("Work"),
    part: "work",
  },
  { id: "labels", label: msg("Labels & milestones"), group: msg("Work") },
  {
    id: "environment",
    label: msg("Agents’ environment"),
    group: msg("Agents"),
    part: "factory",
  },
  {
    id: "autonomy",
    label: msg("Autonomy"),
    group: msg("Agents"),
    part: "factory",
  },
  {
    id: "context",
    label: msg("Intelligence context"),
    group: msg("Lictory Intelligence"),
    part: "work",
  },
];

const forAdministrators: ReadonlySet<SectionId> = new Set([
  "environment",
  "audit",
]);

// The header and section navigation live in the settings layout so they stay
// mounted while people move between sections; only the section re-renders.
export function ProjectSettingsLayout({ children }: { children: ReactNode }) {
  const project = useProject();
  const { organization, directory, canManage } = useWorkspace();
  const members = directory.projectMembers.filter(
    (m) => m.projectId === project.id,
  ).length;
  const nav: SettingsNavItem[] = sections
    .filter(
      (s) =>
        sectionInUse(s, organization.parts) &&
        (!forAdministrators.has(s.id) || canManage(project.id)),
    )
    .map((s) => ({
      id: s.id,
      label:
        s.id === "labels" && !organization.parts.work
          ? tr("Labels")
          : tr(s.label),
      group: tr(s.group),
      href: paths.projectSettings(organization.slug, project.key, s.id),
    }));
  return (
    <SettingsLayout
      title={project.name}
      subtitle={
        <>
          {tr(
            {
              one: "Project settings · {count} member",
              other: "Project settings · {count} members",
            },
            { count: members },
          )}
          {project.visibility === "members" && (
            <>
              {" · "}
              <MembersOnlyMark />
            </>
          )}
        </>
      }
      nav={nav}
    >
      {children}
    </SettingsLayout>
  );
}

export function ProjectSettingsSection({ section }: { section: string }) {
  const project = useProject();
  const { canManage, capabilitiesIn } = useWorkspace();
  const parts = useParts();
  const found = sections.find((s) => s.id === section);
  const active: SectionId = found?.id ?? "general";
  const canEdit = canManage(project.id);
  const canEditLabels =
    canEdit ||
    (!project.archivedAt && capabilitiesIn(project.id).changeProperties);
  const readOnly =
    active === "labels" ? !canEditLabels : active !== "context" && !canEdit;
  if (found?.part && !parts[found.part]) return <PartOff part={found.part} />;
  return (
    <>
      {readOnly && (
        <ReadOnlyNotice>
          {active === "labels"
            ? tr(
                "Only project administrators and people who change properties can edit labels.",
              )
            : project.visibility === "members"
              ? tr(
                  "Only this project’s administrators can change these settings.",
                )
              : tr(
                  "Only project and organization administrators can change these settings.",
                )}
        </ReadOnlyNotice>
      )}
      {active === "general" && (
        <ProjectGeneral project={project} canEdit={canEdit} />
      )}
      {active === "members" && (
        <>
          <ProjectVisibilitySection project={project} canEdit={canEdit} />
          <ProjectMembers project={project} canEdit={canEdit} />
        </>
      )}
      {active === "disciplines" && (
        <ProjectDisciplines project={project} canEdit={canEdit} />
      )}
      {active === "teams" && (
        <ProjectTeams project={project} canEdit={canEdit} />
      )}
      {active === "workflow" && (
        <ProjectWorkflow project={project} canEdit={canEdit} />
      )}
      {active === "readiness" && (
        <ProjectReadiness project={project} canEdit={canEdit} />
      )}
      {active === "done" && (
        <ProjectDefinitionOfDone project={project} canEdit={canEdit} />
      )}
      {active === "environment" && canEdit && (
        <ProjectEnvironmentSettings key={project.id} projectId={project.id} />
      )}
      {active === "autonomy" && (
        <ProjectAutonomy project={project} canEdit={canEdit} />
      )}
      {active === "planning" && (
        <ProjectPlanning project={project} canEdit={canEdit} />
      )}
      {active === "pull-requests" && (
        <ProjectDelivery project={project} canEdit={canEdit} />
      )}
      {active === "labels" && (
        <LabelsAndMilestones project={project} canEdit={canEditLabels} />
      )}
      {active === "audit" && canEdit && (
        <AuditLog key={project.id} projectId={project.id} />
      )}
      {active === "context" && (
        <IntelligenceContextSection
          pinned={{ scope: "project", projectId: project.id }}
        />
      )}
    </>
  );
}
