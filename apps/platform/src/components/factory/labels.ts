import {
  type AgentEntity,
  type RunnerEntity,
} from "@lictory/core/factory/entities";
import { harnessLabels } from "@lictory/core/factory/protocol";
import { tr } from "@lictory/core/i18n/text";

// Session states moved to the shared vocabulary (lib/session-state.ts); these
// re-exports keep the Factory's imports working.
export {
  activeStatuses,
  statusLabel,
  statusMeaning,
  statusTone,
} from "@lictory/platform/lib/session-state";

export function engineLabel(
  agent: Pick<AgentEntity, "harness">,
  _runners?: readonly RunnerEntity[],
) {
  return agent.harness
    ? (harnessLabels[agent.harness] ?? agent.harness)
    : tr("External");
}

export const osLabel = (os: string) =>
  ({ linux: "Linux", darwin: "macOS", win32: "Windows" })[os] ??
  (os || tr("Unknown"));
