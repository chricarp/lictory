import { Library, Plus } from "lucide-react";
import { paths } from "@lictory/core/lib/paths";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import { useShell } from "@lictory/platform/components/workspace/shell";
import {
  useNavigationSpaces,
  useSpaces,
} from "@lictory/platform/components/spaces/store";
import { SpaceIcon } from "@lictory/platform/components/spaces/space-meta";
import {
  SidebarAction,
  SidebarGroup,
  SidebarLink,
  useNavActive,
} from "@lictory/platform/components/shell/sidebar-parts";
import type { NavSection } from "@lictory/platform/components/shell/nav-registry";
import { msg, tr } from "@lictory/core/i18n/text";

// Lictory Spaces, listed in one place: every space overview, then the
// spaces of the project in context, the organization's spaces and those of
// my other projects and teams. The project's own rows do not repeat them.
function SpacesSection() {
  const { organization } = useWorkspace();
  const { project } = useShell();
  const { openCreateSpace } = useSpaces();
  const active = useNavActive();
  const spaces = useNavigationSpaces(project?.id).sidebar;
  const org = organization.slug;
  const all = paths.spaces(org);
  return (
    <SidebarGroup
      id="spaces"
      label={tr("Spaces")}
      actions={
        <SidebarAction
          label={tr("New space")}
          onClick={() => openCreateSpace()}
        >
          <Plus aria-hidden />
        </SidebarAction>
      }
    >
      <SidebarLink href={all} active={active(all, true)} icon={<Library />}>
        {tr("All spaces")}
      </SidebarLink>
      {spaces.map((space) => {
        const href = paths.space(org, space.slug);
        return (
          <SidebarLink
            key={space.id}
            href={href}
            active={active(href)}
            icon={<SpaceIcon space={space} className="text-inherit" />}
          >
            {space.name}
          </SidebarLink>
        );
      })}
    </SidebarGroup>
  );
}

export const spacesSection: NavSection = {
  id: "spaces",
  label: msg("Spaces"),
  icon: Library,
  href: paths.spaces,
  part: "work",
  Section: SpacesSection,
};
