import { useCallback } from "react";
import type { CodePullRequestEntity } from "@lictory/core/code/entities";
import { paths } from "@lictory/core/lib/paths";
import { identifier } from "@lictory/core/lib/work-items";
import { codePaths } from "@lictory/platform/components/code/parts";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";

// Where a pull request is read: on the page of the one work item it
// belongs to, or on its own when it belongs to none or to several.
export function useChangePlace() {
  const { items, projects, organization } = useWorkspace();
  return useCallback(
    (change: Pick<CodePullRequestEntity, "id" | "links">) => {
      const link = change.links.length === 1 ? change.links[0] : undefined;
      const item = link && items.find((i) => i.id === link.workItemId);
      const project = item && projects.find((p) => p.id === item.projectId);
      if (!project)
        return { href: codePaths.pullRequest(organization.slug, change.id) };
      const key = identifier(project, item.number);
      return {
        key,
        href: paths.item(
          organization.slug,
          project.key,
          key,
          new URLSearchParams({ tab: "changes", change: change.id }),
        ),
      };
    },
    [items, projects, organization.slug],
  );
}
