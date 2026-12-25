import { useMemo } from "react";
import { useQuery } from "@rocicorp/zero/react";
import { queries } from "@lictory/zero/queries";
import type { CodePullRequestEntity } from "@lictory/core/code/entities";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import { useWorkItemCode } from "@lictory/platform/components/code/store";

// The pull requests of a work item in full, the ones to act on first: open,
// then merged, then closed, the newest of each first.
const order = { open: 0, merged: 1, closed: 2 } as const;

export function useWorkItemChanges(workItemId: string, enabled = true) {
  const { organization } = useWorkspace();
  const code = useWorkItemCode(workItemId);
  const ids = useMemo(
    () =>
      [
        ...new Set(
          code.links
            .filter((link) => link.target === "pull_request")
            .map((link) => link.targetId),
        ),
      ].sort(),
    [code.links],
  );
  const wanted = enabled && ids.length > 0;
  const [rows, result] = useQuery(
    queries.codePullRequests({
      organizationId: organization.id,
      pullRequestIds: ids,
    }),
    { enabled: wanted },
  );
  const changes = useMemo(
    () =>
      (wanted ? (rows ?? []) : [])
        .map((row) => row.data as CodePullRequestEntity)
        .sort(
          (a, b) =>
            order[a.state] - order[b.state] ||
            b.hostCreatedAt.localeCompare(a.hostCreatedAt),
        ),
    [rows, wanted],
  );
  return {
    links: code.links,
    writes: code.writes,
    changes,
    complete:
      !enabled || (code.complete && (!wanted || result.type === "complete")),
  };
}
