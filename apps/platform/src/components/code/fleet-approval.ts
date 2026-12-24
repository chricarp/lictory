import { useCallback } from "react";
import {
  canReviewCode,
  fleetApprovalRefusal,
  fleetRequires,
  personApprovals,
} from "@lictory/core/code/merge-rules";
import { isFleet } from "@lictory/core/factory/entities";
import type { CodePullRequestEntity } from "@lictory/core/code/entities";
import { useCodeHosts } from "@lictory/platform/components/code/store";
import { useFactory } from "@lictory/platform/components/factory/store";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";

// What the fleet that made a pull request still requires before it merges
// (`autopilot`: before Autopilot merges it), whether my approval would
// help, and why I may not give one. From the sessions kept here; the
// server's answer decides.
export function useFleetApproval() {
  const { userId, directory } = useWorkspace();
  const { repositories } = useCodeHosts();
  const { sessions, runners } = useFactory();
  return useCallback(
    (pr: CodePullRequestEntity) => {
      if (!runners.some(isFleet))
        return { merge: null, autopilot: null, mine: false, refusal: null };
      const projects =
        repositories.find((r) => r.id === pr.repositoryId)?.projectIds ?? [];
      const refusal = fleetApprovalRefusal(pr, sessions, runners, userId);
      const approved = personApprovals(pr).filter((id) =>
        canReviewCode(directory, id, projects),
      );
      const requires = (approvals: string[]) =>
        fleetRequires(pr, sessions, runners, approvals, pr.checks.runs);
      const required = requires(approved);
      return {
        ...required,
        mine:
          refusal === null &&
          required.autopilot !== null &&
          requires([...approved, userId]).autopilot !== required.autopilot,
        refusal,
      };
    },
    [sessions, runners, userId, directory, repositories],
  );
}
