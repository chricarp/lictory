import { Outlet } from "@tanstack/react-router";
import { ProjectGate } from "@lictory/platform/components/workspace/project-gate";
import { SplitView } from "@lictory/platform/components/items/split-view";

// Project pages (`/{org}/{project}/...`), and the item list that stays beside
// an open item.
export function ProjectLayout() {
  return (
    <ProjectGate>
      <Outlet />
    </ProjectGate>
  );
}

export function ItemsLayout() {
  return (
    <SplitView>
      <Outlet />
    </SplitView>
  );
}
