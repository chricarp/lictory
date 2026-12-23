import {
  fleetAgentOf,
  type AgentEntity,
  type RunnerEntity,
} from "@lictory/core/factory/entities";
import { harnessLabels, type HarnessId } from "@lictory/core/factory/protocol";

// Session states moved to the shared vocabulary (lib/session-state.ts); these
// re-exports keep the Factory's imports working.
export {
  activeStatuses,
  statusLabels,
  statusMeaning,
  statusTone,
} from "@lictory/platform/lib/session-state";

// What runs a runner agent: its harness, or the one agent of a fleet it
// points at.
export function engineLabel(
  agent: Pick<AgentEntity, "harness" | "fleetAgentId">,
  runners: readonly RunnerEntity[],
) {
  if (!agent.fleetAgentId)
    return agent.harness
      ? (harnessLabels[agent.harness as HarnessId] ?? agent.harness)
      : "External";
  for (const runner of runners) {
    const offered = !runner.revokedAt && fleetAgentOf(runner, agent);
    if (offered) return `${offered.name} on ${runner.name}`;
  }
  return "Offered by no runner";
}

export const osLabel = (os: string) =>
  ({ linux: "Linux", darwin: "macOS", win32: "Windows" })[os] ??
  (os || "Unknown");
