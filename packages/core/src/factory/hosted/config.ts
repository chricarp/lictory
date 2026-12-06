import { envInteger, type Environment } from "@lictory/core/lib/env";

// Budgets of hosted sessions (docs/internals/agents-at-work.md#workplaces).
// Each is a whole number; zero or unset takes the default.

export const HOSTED_RUNNER_NAME = "Lictory (hosted)";

const setting = (
  name: string,
  fallback: number,
  max: number,
  source: Environment,
) => Math.min(max, envInteger(name, source) || fallback);

export function hostedConfig(source: Environment = process.env) {
  return {
    // Hosted sessions of one organization working at once (the hosted
    // runner's capacity): a session waiting on a person takes no slot.
    perOrganization: setting(
      "LICTORY_HOSTED_SESSIONS_PER_ORGANIZATION",
      2,
      64,
      source,
    ),
    // Model steps one run of a session may take (a retry starts over).
    maxSteps: setting("LICTORY_HOSTED_SESSION_MAX_STEPS", 40, 500, source),
    // How long a session may work without waiting on a person.
    maxWorkMs:
      setting("LICTORY_HOSTED_SESSION_MAX_MINUTES", 20, 24 * 60, source) *
      60_000,
    // Hosted sessions one worker process executes at once.
    perWorker: setting("WORKER_HOSTED_AGENTS", 2, 32, source),
  };
}
export type HostedConfig = ReturnType<typeof hostedConfig>;
