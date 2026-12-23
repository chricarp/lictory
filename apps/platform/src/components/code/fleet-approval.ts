import { useCallback } from "react";
import {
  fleetApprovalRefusal,
  fleetBlocker,
  personApprovals,
} from "@lictory/core/code/merge-rules";
import { isFleet } from "@lictory/core/factory/entities";
import type { CodePullRequestEntity } from "@lictory/core/code/entities";
import { useFactory } from "@lictory/platform/components/factory/store";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";

// What the fleet that made a pull request still requires of a person before
// it merges, and whether my approval would settle it. From the sessions kept
// here; the server's answer decides.
export function useFleetApproval() {
  const { userId } = useWorkspace();
  const { sessions, runners } = useFactory();
  return useCallback(
    (pr: CodePullRequestEntity) => {
      if (!runners.some(isFleet))
        return { blocker: null, mine: false, refusal: null };
      const approvals = personApprovals(pr);
      const blocker = fleetBlocker(pr, sessions, runners, approvals);
      return {
        blocker,
        mine:
          blocker !== null &&
          fleetBlocker(pr, sessions, runners, [...approvals, userId]) === null,
        refusal: fleetApprovalRefusal(pr, sessions, runners, userId),
      };
    },
    [sessions, runners, userId],
  );
}
