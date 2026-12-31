import { ChartColumn } from "lucide-react";
import { msg, tr } from "@lictory/core/i18n/text";
import { paths } from "@lictory/core/lib/paths";
import type { NavSection } from "@lictory/platform/components/shell/nav-registry";
import {
  SidebarLink,
  useNavActive,
} from "@lictory/platform/components/shell/sidebar-parts";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";

function UsageSection() {
  const { organization } = useWorkspace();
  const active = useNavActive();
  const href = paths.usage(organization.slug);
  return (
    <SidebarLink href={href} active={active(href)} icon={<ChartColumn />}>
      {tr("Usage")}
    </SidebarLink>
  );
}

// What models and coding plans were used, for everyone: Litto and reviews use
// models too, so it needs no part of Lictory.
export const usageSection: NavSection = {
  id: "usage",
  label: msg("Usage"),
  icon: ChartColumn,
  href: paths.usage,
  follows: true,
  Section: UsageSection,
};
