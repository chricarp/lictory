import { useCallback } from "react";
import {
  fleetApprovalRefusal,
  fleetRequires,
  personApprovals,
} from "@lictory/core/code/merge-rules";
import { isFleet } from "@lictory/core/factory/entities";
import type { CodePullRequestEntity } from "@lictory/core/code/entities";
import { useFactory } from "@lictory/platform/components/factory/store";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";

// What the fleet that made a pull request still requires before it merges
// (`autopilot`: before Autopilot merges it), whether my approval would
// settle that, and why I may not give one. From the sessions kept here; the
// server's answer decides.
export function useFleetApproval() {
  const { userId } = useWorkspace();
  const { sessions, runners } = useFactory();
  return useCallback(
    (pr: CodePullRequestEntity) => {
      if (!runners.some(isFleet))
        return { merge: null, autopilot: null, mine: false, refusal: null };
      const refusal = fleetApprovalRefusal(pr, sessions, runners, userId);
      const required = fleetRequires(
        pr,
        sessions,
        runners,
        personApprovals(pr),
        pr.checks.runs,
      );
      return {
        ...required,
        mine: required.autopilot !== null && refusal === null,
        refusal,
      };
    },
    [sessions, runners, userId],
  );
}
