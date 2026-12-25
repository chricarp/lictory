import { z } from "zod";
import {
  defineCapability,
  everywhere,
  id,
  organizationId,
  webOnly,
  type AnyCapability,
  type CapabilityContext,
} from "@lictory/core/capabilities/core";
import { agentSession, machine } from "@lictory/core/contracts/state-machines";
import { resumeAgents, stopAllAgents } from "@lictory/core/factory/stop";
import { changeMachine } from "@lictory/core/factory/machines/enroll";
import { sessionResult } from "@lictory/core/factory/machines/results";
import {
  changeCodingAgent,
  listCodingAgents,
} from "@lictory/core/factory/machines/versions";
import { publishSessionAgain } from "@lictory/core/factory/machines/work";
import { agentStep } from "@lictory/machine-protocol/agent-versions";
import { codingTool } from "@lictory/machine-protocol/profiles";

// Machines (docs/internals/factory.md#machines): what people decide about
// them, and what sessions on them made. Registering and revoking one is
// registering and revoking a runner (capabilities/factory.ts).

const actor = (ctx: CapabilityContext) => ({
  userId: ctx.principal.userId,
  agent: ctx.principal.agent ?? null,
});
const machinesWhere = "Factory → Machines";
const sessionId = id.describe("Agent session id (see listAgentSessions).");

const setMachineStateCapability = defineCapability({
  name: "setMachineState",
  title: "Drain a machine or take it out of service",
  description: `\`drain\` lets a machine finish what it has and take nothing new. \`quarantine\` ends its leases at once: its sessions go on elsewhere from what they saved. \`resume\` puts it back. ${machine.rule("quarantine")}`,
  kind: "command",
  surfaces: webOnly,
  humanOnly: { reason: "credentials", where: machinesWhere },
  idempotent: true,
  input: z.object({
    organizationId,
    runnerId: id.describe("Machine id (see listRunners)."),
    step: z.enum(["drain", "resume", "quarantine"]),
  }),
  async run(ctx, input) {
    return { runner: await changeMachine(ctx.db, actor(ctx), input) };
  },
});

const listCodingAgentsCapability = defineCapability({
  name: "listCodingAgents",
  title: "List coding agents on machines",
  description:
    "Claude Code, Codex and the other coding agents machines install: how each is updated, the version machines are to have, the vendor's newest, one that was stopped because a machine could not run it, and what each machine has.",
  kind: "query",
  surfaces: everywhere,
  input: z.object({ organizationId }),
  async run(ctx, input) {
    return {
      codingAgents: await listCodingAgents(
        ctx.db,
        ctx.principal.userId,
        input.organizationId,
      ),
    };
  },
});

const changeCodingAgentCapability = defineCapability({
  name: "changeCodingAgent",
  title: "Change a coding agent's version",
  description:
    "`update` takes the vendor's newest now, `back` returns to the version before, `fix` stays on one version, `automatic` follows the vendor, `off` removes it. One machine runs a session with a new version before the others get it.",
  kind: "command",
  surfaces: webOnly,
  humanOnly: { reason: "autonomy", where: `${machinesWhere} → Coding agents` },
  input: z.object({ organizationId, tool: codingTool, change: agentStep }),
  async run(ctx, input) {
    return {
      codingAgents: await changeCodingAgent(
        ctx.db,
        actor(ctx),
        input.organizationId,
        input.tool,
        input.change,
      ),
    };
  },
});

const sessionResultCapability = defineCapability({
  name: "getAgentSessionResult",
  title: "Get an agent session's change and files",
  description:
    "What a session on a machine made: its change against the base branch (each file with its diff, `live` while the agent still works), the files the agent handed over, and whether its newest work still has to be published (`mayPublish`, see publishAgentSession).",
  kind: "query",
  surfaces: everywhere,
  input: z.object({
    organizationId,
    sessionId,
    patch: z
      .boolean()
      .optional()
      .describe("Also the whole change as a patch for `git am`."),
  }),
  run: (ctx, input) => sessionResult(ctx.db, actor(ctx), input),
});

const publishSessionCapability = defineCapability({
  name: "publishAgentSession",
  title: "Publish an agent session's saved work again",
  description: `Bring work the code host did not take to its branch again, without the agent. ${agentSession.rule("publish")}`,
  kind: "command",
  surfaces: everywhere,
  input: z.object({ organizationId, sessionId }),
  run: (ctx, input) => publishSessionAgain(ctx.db, actor(ctx), input),
});

const everyAgent = {
  kind: "command" as const,
  surfaces: webOnly,
  humanOnly: { reason: "autonomy" as const, where: "Factory" },
  idempotent: true,
  input: z.object({ organizationId }),
};

const stopAllAgentsCapability = defineCapability({
  ...everyAgent,
  name: "stopAllAgents",
  title: "Stop all agents",
  description:
    "Administrators: stop every agent of the organization now. No session begins, no Autopilot merge is asked for, and working sessions end their agent, save what they have and wait in the queue until resumeAgents.",
  run: (ctx, input) => stopAllAgents(ctx.db, actor(ctx), input.organizationId),
});

const resumeAgentsCapability = defineCapability({
  ...everyAgent,
  name: "resumeAgents",
  title: "Let agents work again",
  description:
    "Administrators: undo stopAllAgents. Stopped sessions go on from what they saved.",
  run: (ctx, input) => resumeAgents(ctx.db, actor(ctx), input.organizationId),
});

export const machineCapabilities = [
  stopAllAgentsCapability,
  resumeAgentsCapability,
  setMachineStateCapability,
  listCodingAgentsCapability,
  changeCodingAgentCapability,
  sessionResultCapability,
  publishSessionCapability,
] as AnyCapability[];
