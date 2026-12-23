import { useCallback } from "react";
import { fleetBlocker, personApprovals } from "@lictory/core/code/merge-rules";
import type { CodePullRequestEntity } from "@lictory/core/code/entities";
import { useLoginMember } from "@lictory/platform/components/code/host-login";
import { useFactory } from "@lictory/platform/components/factory/store";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";

// What the fleet that made a pull request still requires of a person before
// it merges, and whether my approval would settle it. From the sessions kept
// here; the server's answer decides.
export function useFleetApproval() {
  const { userId } = useWorkspace();
  const { sessions, runners } = useFactory();
  const memberOf = useLoginMember();
  return useCallback(
    (pr: CodePullRequestEntity) => {
      const approvals = personApprovals(pr, memberOf);
      const blocker = fleetBlocker(pr, sessions, runners, approvals);
      return {
        blocker,
        mine:
          blocker !== null &&
          fleetBlocker(pr, sessions, runners, [...approvals, userId]) === null,
      };
    },
    [sessions, runners, memberOf, userId],
  );
}
