import { useMemo } from "react";
import { GitMerge, GitPullRequest } from "lucide-react";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import { useCodeList } from "@lictory/platform/components/code/store";
import { codePaths } from "@lictory/platform/components/code/parts";
import type {
  PaletteEntry,
  PaletteProvider,
} from "@lictory/platform/components/shell/nav-registry";
import { msg } from "@lictory/core/i18n/text";

// Pull requests by title, number or branch, once something is typed: open
// ones first, then merged. The palette subscribes only while it is open.
export const codePalette: PaletteProvider = {
  id: "code",
  part: "factory",
  group: msg("Changes"),
  useEntries: (query) => {
    const { organization } = useWorkspace();
    const open = useCodeList("codePullRequest", "open");
    const merged = useCodeList("codePullRequest", "merged");
    const typed = query.length > 0;
    return useMemo(() => {
      if (!typed) return [];
      const org = organization.slug;
      const byUpdate = <T extends { hostUpdatedAt: string }>(rows: T[]) =>
        [...rows].sort((a, b) =>
          b.hostUpdatedAt.localeCompare(a.hostUpdatedAt),
        );
      return [...byUpdate(open.rows), ...byUpdate(merged.rows)].map(
        (pr): PaletteEntry => ({
          id: `pull-request-${pr.id}`,
          label: pr.title,
          hint: `${pr.repositoryFullName}#${pr.number}`,
          icon:
            pr.state === "merged" ? (
              <GitMerge className="size-4" />
            ) : (
              <GitPullRequest className="size-4" />
            ),
          keywords:
            `pull request code #${pr.number} ${pr.headBranch} ${pr.state}`.toLowerCase(),
          href: codePaths.pullRequest(org, pr.id),
        }),
      );
    }, [open.rows, merged.rows, organization.slug, typed]);
  },
};
